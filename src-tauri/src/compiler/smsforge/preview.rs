//! Read this template's exported SMS tile map and standing poses for the scene canvas.
use super::{json, resolve};
use base64::{engine::general_purpose::STANDARD, Engine};
use image::{Rgba, RgbaImage};
use serde::Serialize;
use std::{fs, path::Path};

const ARENA: &str = "out/diagnostics/alis_espacoporto_e2/panels";
const FIGHTERS: &str = "out/diagnostics/alis_espacoporto_e2/fighters";
#[derive(Serialize)]
pub struct Art {
    arena: String,
    p1: String,
    p2: String,
}

pub(super) fn load(root: &Path) -> Result<Art, String> {
    let image = |name: &str| -> Result<String, String> {
        let path = resolve(root, &Path::new(".mddev").join(name))?;
        if fs::metadata(&path).map_err(|e| e.to_string())?.len() > 256 * 1024 {
            return Err("Prévia do modelo muito grande.".into());
        }
        Ok(format!(
            "data:image/png;base64,{}",
            STANDARD.encode(fs::read(path).map_err(|e| e.to_string())?)
        ))
    };
    Ok(Art {
        arena: image("arena.png")?,
        p1: image("p1.png")?,
        p2: image("p2.png")?,
    })
}

fn number(s: &str) -> Option<usize> {
    let s = s.trim_end_matches('u');
    if let Some(hex) = s.strip_prefix("0x") {
        usize::from_str_radix(hex, 16).ok()
    } else {
        s.parse().ok()
    }
}
fn color(code: u8) -> Rgba<u8> {
    Rgba([
        (code & 3) * 85,
        ((code >> 2) & 3) * 85,
        ((code >> 4) & 3) * 85,
        255,
    ])
}
fn pixel(tile: &[u8], x: usize, y: usize) -> usize {
    (0..4).fold(0, |v, plane| {
        v | (((tile[y * 4 + plane] >> (7 - x)) & 1) as usize) << plane
    })
}
fn values(header: &str, name: &str) -> Result<Vec<u8>, String> {
    let (_, tail) = header
        .split_once(&format!(" {name}["))
        .ok_or("Tabela de cenário ausente.")?;
    let (_, tail) = tail.split_once('{').ok_or("Tabela C inválida.")?;
    let (data, _) = tail.split_once('}').ok_or("Tabela C incompleta.")?;
    data.split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| {
            number(s)
                .and_then(|v| u8::try_from(v).ok())
                .ok_or_else(|| "Valor C inválido.".into())
        })
        .collect()
}
pub(super) fn generate(root: &Path, dest: &Path) -> Result<(), String> {
    let read = |dir: &str, name: &str| {
        fs::read_to_string(resolve(root, &Path::new(dir).join(name))?).map_err(|e| e.to_string())
    };
    let header = read(ARENA, "alis_pages.h")?;
    let field = |name: &str| -> Result<usize, String> {
        let key = format!("#define MOF_{name} ");
        header
            .lines()
            .find_map(|s| s.strip_prefix(&key).and_then(number))
            .filter(|v| *v <= 65535)
            .ok_or_else(|| format!("Campo gráfico inválido: {name}"))
    };
    let bank_bytes = fs::read(resolve(root, &Path::new(ARENA).join("panels.bin"))?)
        .map_err(|e| e.to_string())?;
    let bank = field("ARENA_BANK")?
        .checked_sub(field("PAGE_TITLE")?)
        .ok_or("Banco de arena inválido.")?
        * 16384;
    let data = bank_bytes
        .get(bank..bank + 16384)
        .ok_or("Banco de arena ausente.")?;
    let offset = |name: &str| {
        field(name)?
            .checked_sub(0x8000)
            .ok_or_else(|| "Endereço da janela inválido.".to_string())
    };
    let palette = data
        .get(offset("PORT_PALETTE")?..)
        .and_then(|s| s.get(..16))
        .ok_or("Paleta incompleta.")?;
    let count = field("ARENA_BYTES")?;
    let map = data
        .get(count..count + 1536)
        .ok_or("Mapa de arena incompleto.")?;
    let stage = values(
        &read(FIGHTERS, "duel_mirror_assets.h")?,
        "mof_duel_bg_stage",
    )?;
    let first = field("ARENA_FIRST")?;
    let spare = field("ARENA_SPARE_FIRST")?;
    let width = field("ARENA_SPARE_WIDTH")?;
    let extra = offset("ARENA_SPARE_ADDR")?;
    let spare_count = field("ARENA_SPARE_COUNT")?;
    let mut arena = RgbaImage::new(256, 192);
    for (i, t) in map.chunks_exact(2).enumerate() {
        let index = usize::from(u16::from_le_bytes([t[0], t[1]]) & 0x1ff);
        let tile = if index >= first {
            data.get(..count)
                .and_then(|s| s.get((index - first) * 32..))
        } else if index >= 256 {
            stage.get((index - 256) * 32..)
        } else if index % 32 >= spare && index % 32 - spare < width {
            let n = index / 32 * width + index % 32 - spare;
            (n < spare_count)
                .then(|| data.get(extra + n * 32..))
                .flatten()
        } else {
            None
        };
        let tile = tile
            .and_then(|s| s.get(..32))
            .ok_or_else(|| format!("Tile {index} fora do mapa de arena."))?;
        for y in 0..8 {
            for x in 0..8 {
                arena.put_pixel(
                    (i % 32 * 8 + x) as u32,
                    (i / 32 * 8 + y) as u32,
                    color(palette[pixel(tile, x, y)]),
                );
            }
        }
    }
    arena
        .save(dest.join("arena.png"))
        .map_err(|e| e.to_string())?;
    let poses = json(&resolve(
        root,
        &Path::new(FIGHTERS).join("repertoire-pages.json"),
    )?)?;
    let pal: Vec<u8> =
        serde_json::from_value(poses["palette"].clone()).map_err(|e| e.to_string())?;
    for player in 0..2 {
        let pose = poses["frames"]
            .as_array()
            .and_then(|a| {
                a.iter().find(|f| {
                    f["name"] == "idle" && f["player"] == player && f["right"] == (player == 0)
                })
            })
            .ok_or("Pose inicial ausente.")?;
        let cells: Vec<(i32, i32, String)> =
            serde_json::from_value(pose["sprite_cells"].clone()).map_err(|e| e.to_string())?;
        let mut img = RgbaImage::new(64, 192);
        for (dx, dy, bytes) in cells {
            if bytes.len() != 64
                || !bytes.is_ascii()
                || !(-32..=24).contains(&dx)
                || !(0..=184).contains(&dy)
            {
                return Err("Célula de sprite inválida.".into());
            }
            let tile = (0..32)
                .map(|i| u8::from_str_radix(&bytes[2 * i..2 * i + 2], 16))
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?;
            for y in 0..8 {
                for x in 0..8 {
                    let k = pixel(&tile, x, y);
                    if k > 0 {
                        img.put_pixel(
                            (32 + dx) as u32 + x as u32,
                            dy as u32 + y as u32,
                            color(*pal.get(k).ok_or("Paleta do lutador inválida.")?),
                        );
                    }
                }
            }
        }
        img.save(dest.join(format!("p{}.png", player + 1)))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}
