//! Compile original PNGs, never the preview captures. All offsets are in
//! patterns except the map and CRAM at the end of the second 16 KiB page.
use crate::hardware::sms_color::{rgb888_to_sms, sms_to_rgb888};
use image::{imageops::crop_imm, RgbaImage};
use std::collections::BTreeMap;

pub(super) const BANK: usize = 16384;
pub(super) type Bank = Vec<u8>;
type Tile = [u8; 64];
// Private marker, stripped before emitting the name table. Live patterns
// are already assigned VRAM addresses and do not use the static art budget.
const LIVE: u16 = 0x8000;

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

    palette: Vec<[u8; 16]>,
    lookup: Vec<[(u8, u32); 64]>,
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
    fn table(pal: [u8; 16]) -> [(u8, u32); 64] {
        std::array::from_fn(|c| {
            // Preserve opaque black in OBJ bank. Color zero is the transparent pen.
            (1..16u8)
                .map(|i| (i, distance(c as u8, pal[i as usize])))
                .min_by_key(|a| a.1)
                .unwrap()
        })
    }
    pub fn new(vdp: Vdp, palette: [[u8; 16]; 2]) -> Self {
        let lookup = palette.map(Self::table).to_vec();
        let palette = palette.to_vec();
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
        pal as u16
            * match self.vdp {
                Vdp::H32 => 0x2000,
                Vdp::Mode1 => 0x400,
                Vdp::Mode4 => 0x800,
            }
    }

    pub fn stage(&mut self, image: &RgbaImage) {
        let mut indices = BTreeMap::new();
        for n in 0..768 {
            let (x, y) = ((n % 32) * 8, (n / 32) * 8);
            let a = self.sample(image, x, y, 0);
            let b = self.sample(image, x, y, 1);
            let pal = usize::from(b.1 < a.1 || y < 16);
            let tile = if pal == 0 { a.0 } else { b.0 };
            let index = *indices.entry((pal, tile)).or_insert_with(|| {
                self.tiles.push(tile);
                self.tiles.len() - 1
            });
            self.map[n as usize] = index as u16 | self.flag(pal);
        }
    }
    fn write_palettes(&mut self) {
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

    // Only SMS needs lossy selection. H32 and Mode 1 can keep every cell.
    fn reduce(&mut self) {
        debug_assert!(self.vdp == Vdp::Mode4);
        const FLIPS: [usize; 4] = [0, 7, 56, 63];
        let n = self.tiles.len();
        let mut weights = vec![0u32; n];
        let mut banks = vec![0; n];
        let mut locked = vec![false; n];
        let mut source = [None; 768];
        for (pos, &entry) in self.map.iter().enumerate() {
            if entry & LIVE != 0 {
                continue;
            }
            // These are source IDs, not yet VDP indices with flip bits.
            let i = usize::from(entry & 0x7ff);
            source[pos] = Some(i);
            banks[i] = usize::from(entry & 0x800 != 0);
            weights[i] += 2;
            locked[i] |= pos < 64;
        }
        let active: Vec<_> = (0..n).filter(|&i| weights[i] > 0).collect();
        let colors: Vec<Tile> = self
            .tiles
            .iter()
            .enumerate()
            .map(|(i, t)| t.map(|pen| self.palette[banks[i]][pen as usize]))
            .collect();
        for &i in &active {
            let t = colors[i];
            locked[i] |= t.iter().all(|&p| p == t[0]);
            // Give additional weight to transitions in foliage, mist and
            // cloud shadows, independent of their position in the painting.
            // Blue haze touching teal rock or the bright horizon.
            if t.contains(&57) && (t.contains(&41) || (t.contains(&61) && t.contains(&62))) {
                weights[i] *= 3;
            } else if t.iter().any(|p| matches!(p, 41 | 47 | 26 | 43)) {
                weights[i] += weights[i] / 2;
            }
        }
        let cost: [[u16; 64]; 64] = std::array::from_fn(|a| {
            std::array::from_fn(|b| {
                if a == b {
                    0
                } else {
                    distance(a as u8, b as u8) as u16 + 2
                }
            })
        });
        // Edge weights are reflection symmetric. Evaluate each pair once.
        let mut loss = vec![[u16::MAX; 4]; n * n];
        let mut nearest = vec![u16::MAX; n * n];
        for (k, &i) in active.iter().enumerate() {
            for &j in &active[..=k] {
                if banks[i] != banks[j] {
                    continue;
                }
                let mut scores = [0; 4];
                let other = &colors[j];
                for (p, &c) in colors[i].iter().enumerate() {
                    let w = if !(8..56).contains(&p) || matches!(p % 8, 0 | 7) {
                        4
                    } else {
                        1
                    };
                    let row = &cost[c as usize];
                    scores[0] += w * row[other[p] as usize];
                    scores[1] += w * row[other[p ^ 7] as usize];
                    scores[2] += w * row[other[p ^ 56] as usize];
                    scores[3] += w * row[other[p ^ 63] as usize];
                }
                loss[i * n + j] = scores;
                loss[j * n + i] = scores;
                let d = *scores.iter().min().unwrap();
                nearest[i * n + j] = d;
                nearest[j * n + i] = d;
            }
        }
        // Greedy weighted error reduction. Update gains only for originals
        // whose nearest representative changed on this iteration.
        let mut gain = vec![0u32; n];
        let mut best = vec![50000u16; n];
        for &i in &active {
            for &j in &active {
                gain[j] += weights[i] * u32::from(best[i].saturating_sub(nearest[i * n + j]));
            }
        }
        let mut picks = Vec::new();
        let mut chosen = vec![false; n];
        while picks.len() < self.base {
            let Some(&next) = active
                .iter()
                .filter(|&&i| !chosen[i])
                .max_by_key(|&&i| (locked[i], gain[i], std::cmp::Reverse(i)))
            else {
                break;
            };
            if !locked[next] && gain[next] == 0 {
                break;
            }
            picks.push(next);
            chosen[next] = true;
            for &i in &active {
                let new = nearest[i * n + next];
                if new >= best[i] {
                    continue;
                }
                for &j in &active {
                    gain[j] -=
                        weights[i] * u32::from(best[i].saturating_sub(new.max(nearest[i * n + j])));
                }
                best[i] = new;
            }
        }
        let mut result = [[0; 64]; 768];
        for (pos, id) in source.iter().enumerate() {
            if let Some(i) = id {
                result[pos] = colors[*i];
            }
        }
        for pass in 0..3 {
            for step in 0..768 {
                let pos = if pass == 1 { 767 - step } else { step };
                let Some(i) = source[pos] else { continue };
                let mut joins = Vec::with_capacity(32);
                if !locked[i] {
                    for (delta, start, stride) in [(-1, 0, 8), (1, 7, 8), (-32, 0, 1), (32, 56, 1)]
                    {
                        let side = (pos as isize + delta) as usize;
                        let Some(&Some(adj)) = source.get(side) else {
                            continue;
                        };
                        if (side % 32).abs_diff(pos % 32) > 1 {
                            continue;
                        }
                        for k in 0..8 {
                            let a = start + k * stride;
                            let b = a ^ if stride == 8 { 7 } else { 56 };
                            if colors[i][a] == colors[adj][b] {
                                joins.push((a, result[side][b]));
                            }
                        }
                    }
                }
                let mut min = u16::MAX;
                for (idx, &j) in picks.iter().enumerate() {
                    if nearest[i * n + j] > best[i] + 600 {
                        continue;
                    }
                    for (flip, mask) in FLIPS.iter().enumerate() {
                        let mut score = loss[i * n + j][flip];
                        if score >= min || score > best[i] + 600 {
                            continue;
                        }
                        for &(p, c) in &joins {
                            if colors[j][p ^ mask] != c {
                                score += 26;
                            }
                        }
                        if score < min {
                            min = score;
                            result[pos] = std::array::from_fn(|p| colors[j][p ^ mask]);
                            self.map[pos] = self.flag(banks[i]) | ((flip as u16) << 9) | idx as u16;
                        }
                    }
                }
                debug_assert!(min < u16::MAX);
            }
        }
        self.tiles = picks.iter().map(|&i| self.tiles[i]).collect();
    }

    // Animated background cells keep their bank across all phases. Sprites
    // still use strip(), where zero must always mean transparency.
    pub fn composite(
        &mut self,
        xy: (u32, u32),
        slot: usize,
        from: usize,
        stride: usize,
        frames: &[RgbaImage],
    ) -> u32 {
        let mut residual = 0;
        let (w, h) = (frames[0].width() / 8, frames[0].height() / 8);
        let limit = match self.vdp {
            Vdp::Mode4 => 2,
            Vdp::H32 => 4,
            Vdp::Mode1 => 8,
        };
        if self.palette.len() < limit {
            let mut freq = [0u32; 64];
            for p in frames.iter().flat_map(|f| f.pixels()) {
                freq[rgb888_to_sms(p[0], p[1], p[2]) as usize] += 1;
            }
            let mut inks: [u8; 64] = std::array::from_fn(|c| c as u8);
            inks.sort_by_key(|&c| std::cmp::Reverse(freq[c as usize]));
            let mut pal = [0; 16];
            pal[1..].copy_from_slice(&inks[..15]);
            if !self.palette.contains(&pal) {
                self.palette.push(pal);
                self.lookup.push(Self::table(pal));
            }
        }
        for j in 0..h {
            for i in 0..w {
                let index = (j * w + i) as usize;
                let mut best = u32::MAX;
                for bank in 0..self.palette.len() {
                    let mut total = 0;
                    let tiles: Vec<Tile> = frames
                        .iter()
                        .map(|f| {
                            std::array::from_fn(|k| {
                                let p = f.get_pixel(i * 8 + k as u32 % 8, j * 8 + k as u32 / 8);
                                let c = rgb888_to_sms(p[0], p[1], p[2]);
                                if (bank == 0 || self.vdp == Vdp::Mode4)
                                    && c == self.palette[bank][0]
                                {
                                    return 0;
                                }
                                let (pen, error) = self.lookup[bank][c as usize];
                                // Give ink outlines extra weight to keep small silhouettes legible.
                                total += if c == 0 { 2 * error } else { error };
                                pen
                            })
                        })
                        .collect();
                    if total >= best {
                        continue;
                    }
                    best = total;
                    self.bind(xy.0 + i * 8, xy.1 + j * 8, 1, 1, slot + index, bank);
                    for (phase, tile) in tiles.iter().enumerate() {
                        let at = (from + phase * stride + index) * 32;
                        encode(self.vdp, &mut self.pages[2][at..at + 32], tile);
                    }
                }
                residual += best;
            }
        }
        residual
    }

    pub fn bind(&mut self, x: u32, y: u32, w: u32, h: u32, slot: usize, pal: usize) {
        for j in 0..h {
            for i in 0..w {
                let at = ((y / 8 + j) * 32 + x / 8 + i) as usize;
                self.map[at] =
                    LIVE | (self.base + slot + (j * w + i) as usize) as u16 | self.flag(pal);
            }
        }
    }

    pub fn finish(&mut self) {
        self.write_palettes();
        if self.tiles.len() > self.base {
            self.reduce();
        }
        for (i, tile) in self.tiles.iter().enumerate() {
            let at = (i % 384) * 32;
            encode(self.vdp, &mut self.pages[i / 384][at..at + 32], tile);
        }
        for (i, &v) in self.map.iter().enumerate() {
            let at = 12288 + i * 2;
            let word = self.map_word(v & !LIVE);
            self.pages[1][at..at + 2].copy_from_slice(&word);
        }
    }

    fn map_word(&self, v: u16) -> [u8; 2] {
        if self.vdp == Vdp::H32 {
            (v + 32).to_be_bytes()
        } else {
            v.to_le_bytes()
        }
    }

    // After pickup the artwork under the item needs its own palette again.
    // Store the restored patterns and a packed 2×2 or 3×3 name table patch
    // in the room's effects page, at pattern 416 + destination slot.
    pub fn uncovered(&mut self, from: usize, slot: usize, image: &RgbaImage) {
        let width = image.width() / 8;
        for y in 0..width {
            for x in 0..width {
                let i = (y * width + x) as usize;
                let a = self.sample(image, x * 8, y * 8, 0);
                let b = self.sample(image, x * 8, y * 8, 1);
                let pal = usize::from(b.1 < a.1);
                let tile = if pal == 0 { a.0 } else { b.0 };
                let word = self.map_word((self.base + slot + i) as u16 | self.flag(pal));
                let at = (416 + slot) * 32 + 2 * i;
                self.pages[2][at..at + 2].copy_from_slice(&word);
                let at = (from + i) * 32;
                encode(self.vdp, &mut self.pages[2][at..at + 32], &tile);
            }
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sms_mirrors_keep_bank_and_live_slots_separate() {
        let pal = std::array::from_fn(|i| i as u8);
        let mut a = Atlas::new(Vdp::Mode4, [pal, pal]);
        let tile: Tile = std::array::from_fn(|p| ((p * 7 + p / 8) % 16) as u8);
        a.tiles = vec![tile, [0; 64], tile];
        a.map.fill(1);
        a.map[64] = 0;
        a.map[65] = 2 | 0x800;
        for mask in [7, 56, 63] {
            a.map[66 + a.tiles.len()] = a.tiles.len() as u16;
            a.tiles.push(std::array::from_fn(|p| tile[p ^ mask]));
        }
        a.bind(0, 24, 1, 1, 63, 1);
        a.reduce();
        assert_eq!(a.tiles.len(), 3);
        assert_eq!(a.map[65] & 0x800, 0x800);
        assert_eq!(a.map[96], LIVE | 0x800 | 367);
        for (k, mask) in [7, 56, 63].into_iter().enumerate() {
            let entry = a.map[69 + k];
            let t = a.tiles[(entry & 511) as usize];
            let flip = [0, 7, 56, 63][(entry >> 9) as usize];
            assert!((0..64).all(|p| t[p ^ flip] == tile[p ^ mask]));
        }
    }

    #[test]
    fn sms_background_zero_does_not_make_an_opaque_sprite_transparent() {
        let mut pal = [0; 16];
        pal[0] = 36;
        pal[1] = 20;
        let mut a = Atlas::new(Vdp::Mode4, [[0; 16], pal]);
        let im = RgbaImage::from_pixel(8, 8, image::Rgba([0, 85, 170, 255]));
        a.composite((0, 0), 0, 0, 1, std::slice::from_ref(&im));
        assert_eq!(a.map[0], LIVE | 0x800 | 304);
        assert_eq!(&a.pages[2][..32], &[0; 32]);
        assert_ne!(a.strip(&im, 1, 1), [0; 32]);
    }
}
