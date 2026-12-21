//! Compile original PNGs, never the preview captures. All offsets are in
//! patterns except the map and CRAM at the end of the second 16 KiB page.
use crate::hardware::sms_color::{rgb888_to_sms, sms_to_rgb888};
use image::{imageops::crop_imm, RgbaImage};
use std::collections::BTreeMap;

pub(super) const BANK: usize = 16384;
pub(super) type Bank = Vec<u8>;
type Tile = [u8; 64];

#[derive(Clone, Copy, PartialEq)]
pub(super) enum Vdp {
    Mode4,
    H32,
    Mode1,
}

pub(super) struct Atlas {
    pub vdp: Vdp,
    pub pages: [Bank; 3],
    pub base: usize,

    palette: [[u8; 16]; 2],
    lookup: [[(u8, u32); 64]; 2],
    map: Vec<u16>,
    tiles: Vec<Tile>,
}

fn distance(a: u8, b: u8) -> u32 {
    let d = |i: u32| u32::from(((a >> i) & 3).abs_diff((b >> i) & 3)).pow(2);
    2 * d(0) + 3 * d(2) + d(4)
}

fn encode(vdp: Vdp, data: &mut [u8], tile: &Tile) {
    data.fill(0);
    for (i, &c) in tile.iter().enumerate() {
        let (x, y) = (i % 8, i / 8);
        if vdp == Vdp::H32 {
            data[i / 2] |= c << ((1 - i % 2) * 4);
            continue;
        }
        for p in 0..4 {
            let at = if vdp == Vdp::Mode4 {
                y * 4 + p
            } else {
                (p / 2) * 16 + y * 2 + p % 2
            };
            data[at] |= ((c >> p) & 1) << (7 - x);
        }
    }
}

impl Atlas {
    pub fn new(vdp: Vdp, palette: [[u8; 16]; 2]) -> Self {
        let lookup = palette.map(|pal| {
            std::array::from_fn(|c| {
                // Preserve opaque black in OBJ bank. Color zero is the transparent pen.
                (1..16u8)
                    .map(|i| (i, distance(c as u8, pal[i as usize])))
                    .min_by_key(|a| a.1)
                    .unwrap()
            })
        });
        Self {
            vdp,
            pages: std::array::from_fn(|_| vec![0; BANK]),
            base: if vdp == Vdp::Mode4 { 304 } else { 768 },
            palette,
            lookup,
            map: vec![0; 768],
            tiles: Vec::new(),
        }
    }

    fn sample(&self, image: &RgbaImage, x: u32, y: u32, pal: usize) -> (Tile, u32) {
        let mut cost = 0;
        let tile = std::array::from_fn(|i| {
            let [r, g, b, a] = image.get_pixel(x + i as u32 % 8, y + i as u32 / 8).0;
            if a < 128 {
                return 0;
            }
            let color = rgb888_to_sms(r, g, b);
            if pal == 0 && color == self.palette[0][0] {
                return 0;
            }
            let (idx, err) = self.lookup[pal][color as usize];
            cost += err;
            idx
        });
        (tile, cost)
    }

    fn flag(&self, pal: usize) -> u16 {
        if pal == 0 {
            0
        } else {
            match self.vdp {
                Vdp::H32 => 0x2000,
                Vdp::Mode1 => 0x400,
                Vdp::Mode4 => 0x800,
            }
        }
    }

    pub fn stage(&mut self, image: &RgbaImage) {
        let mut indices = BTreeMap::new();
        let mut weights = Vec::<u32>::new();
        for n in 0..768 {
            let (x, y) = ((n % 32) * 8, (n / 32) * 8);
            let a = self.sample(image, x, y, 0);
            let b = self.sample(image, x, y, 1);
            let pal = usize::from(b.1 < a.1 || y < 16);
            let tile = if pal == 0 { a.0 } else { b.0 };
            let index = *indices.entry(tile).or_insert_with(|| {
                self.tiles.push(tile);
                weights.push(0);
                self.tiles.len() - 1
            });
            weights[index] += if y < 16 { 1000 } else { 1 };
            self.map[n as usize] = index as u16 | self.flag(pal);
        }
        if self.tiles.len() > self.base {
            self.reduce(weights);
        }

        for (i, tile) in self.tiles.iter().enumerate() {
            let at = (i % 384) * 32;
            encode(self.vdp, &mut self.pages[i / 384][at..at + 32], tile);
        }
        for (i, &color) in self.palette.iter().flatten().enumerate() {
            let (r, g, b) = sms_to_rgb888(color);
            if self.vdp == Vdp::Mode4 {
                self.pages[1][13824 + i] = color;
                continue;
            }
            let scale = |c: u8| u16::from(c) >> 3;
            let word = if self.vdp == Vdp::H32 {
                (u16::from(b >> 5) << 9) | (u16::from(g >> 5) << 5) | (u16::from(r >> 5) << 1)
            } else {
                (scale(b) << 10) | (scale(g) << 5) | scale(r)
            };
            let at = 13824 + 2 * i;
            self.pages[1][at..at + 2].copy_from_slice(&if self.vdp == Vdp::H32 {
                word.to_be_bytes()
            } else {
                word.to_le_bytes()
            });
        }
    }

    // Pair nearby 4x4 colour descriptors. Retain the more frequent pattern.
    // The original 8x8 pixels stay intact in the project and on 16-bit targets.
    fn reduce(&mut self, mut weights: Vec<u32>) {
        let keys: Vec<[u8; 16]> = self
            .tiles
            .iter()
            .map(|t| {
                std::array::from_fn(|i| {
                    let start = i / 4 * 16 + i % 4 * 2;
                    let mut mean = [0u8; 3];
                    for p in [start, start + 1, start + 8, start + 9] {
                        let c = self.palette[0][t[p] as usize];
                        for (j, m) in mean.iter_mut().enumerate() {
                            *m += (c >> (j * 2)) & 3;
                        }
                    }
                    ((mean[0] + 2) / 4) | (((mean[1] + 2) / 4) << 2) | (((mean[2] + 2) / 4) << 4)
                })
            })
            .collect();
        let mut active: Vec<_> = (0..keys.len()).collect();
        let mut owners = active.clone();
        while active.len() > self.base {
            let mut pairs = Vec::new();
            active.sort_unstable_by_key(|&i| (keys[i], i));
            for (k, &i) in active.iter().enumerate() {
                for &j in active.iter().skip(k + 1).take(24) {
                    let score: u32 = keys[i]
                        .iter()
                        .zip(keys[j])
                        .map(|(&a, b)| distance(a, b))
                        .sum();
                    pairs.push(((score + 1) * weights[i].min(weights[j]), i, j));
                }
            }
            pairs.sort_unstable();
            let mut removed = 0;
            let mut touched = vec![false; keys.len()];
            for (_, mut i, mut j) in pairs {
                if touched[i] || touched[j] {
                    continue;
                }
                if weights[i] > weights[j] {
                    std::mem::swap(&mut i, &mut j);
                }
                weights[j] += weights[i];
                weights[i] = 0;
                touched[i] = true;
                touched[j] = true;
                for o in &mut owners {
                    if *o == i {
                        *o = j;
                    }
                }
                removed += 1;
                if active.len() - removed == self.base {
                    break;
                }
            }
            active.retain(|&i| weights[i] > 0);
        }
        let mut pos = vec![0; keys.len()];
        self.tiles = active
            .iter()
            .enumerate()
            .map(|(n, &i)| {
                pos[i] = n as u16;
                self.tiles[i]
            })
            .collect();
        for n in &mut self.map {
            *n = (*n & 0x800) | pos[owners[usize::from(*n & 0x7ff)]];
        }
    }

    pub fn bind(&mut self, x: u32, y: u32, w: u32, h: u32, slot: usize, pal: usize) {
        for j in 0..h {
            for i in 0..w {
                let at = ((y / 8 + j) * 32 + x / 8 + i) as usize;
                self.map[at] = (self.base + slot + (j * w + i) as usize) as u16 | self.flag(pal);
            }
        }
    }

    pub fn finish(&mut self) {
        for (i, v) in self.map.iter().enumerate() {
            let at = 12288 + i * 2;
            let v = if self.vdp == Vdp::H32 { *v + 32 } else { *v };
            self.pages[1][at..at + 2].copy_from_slice(&if self.vdp == Vdp::H32 {
                v.to_be_bytes()
            } else {
                v.to_le_bytes()
            });
        }
    }

    pub fn strip(&self, im: &RgbaImage, pal: usize, frames: u32) -> Bank {
        let mut out = Vec::new();
        let w = im.width() / frames;
        for n in 0..frames {
            for y in (0..im.height()).step_by(8) {
                for x in (0..w).step_by(8) {
                    let mut bytes = [0; 32];
                    encode(self.vdp, &mut bytes, &self.sample(im, x + n * w, y, pal).0);
                    out.extend_from_slice(&bytes);
                }
            }
        }
        out
    }

    pub fn fx(&mut self, slot: usize, im: &RgbaImage, pal: usize, frames: u32) {
        let data = self.strip(im, pal, frames);
        self.pages[2][slot * 32..slot * 32 + data.len()].copy_from_slice(&data);
    }

    pub fn patch(
        &mut self,
        slot: usize,
        im: &RgbaImage,
        xy: (u32, u32),
        size: (u32, u32),
        pal: usize,
    ) {
        self.fx(
            slot,
            &crop_imm(im, xy.0, xy.1, size.0, size.1).to_image(),
            pal,
            1,
        );
    }
}
