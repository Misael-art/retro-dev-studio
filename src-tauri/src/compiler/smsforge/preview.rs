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

fn png_url(image: &RgbaImage) -> Result<String, String> {
    let mut png = std::io::Cursor::new(Vec::new());
    image
        .write_to(&mut png, image::ImageFormat::Png)
        .map_err(|e| e.to_string())?;
    Ok(format!(
        "data:image/png;base64,{}",
        STANDARD.encode(png.into_inner())
    ))
}

pub(super) fn load(root: &Path) -> Result<Art, String> {
    let Ok(tables) = palettes(root) else {
        return legacy_art(root);
    };
    let pose = |name: &str| -> Result<String, String> {
        // The opaque colors of the two cached G6e/v1 poses uniquely identify slots 1..15.
        const G6E_POSE: [u8; 16] = [0, 0, 1, 6, 11, 16, 19, 21, 22, 27, 35, 42, 56, 63, 24, 44];
        let path = resolve(root, &Path::new(".mddev").join(name))?;
        if image::image_dimensions(&path).map_err(|e| e.to_string())? != (64, 192) {
            return Err("Dimensão de pose inválida.".into());
        }
        let mut img = image::open(path).map_err(|e| e.to_string())?.into_rgba8();
        for pixel in img.pixels_mut().filter(|p| p[3] != 0) {
            if let Some(slot) = G6E_POSE
                .iter()
                .enumerate()
                .skip(1)
                .find_map(|(i, v)| (color(*v) == *pixel).then_some(i))
            {
                *pixel = color(tables[1][slot]);
            }
        }
        png_url(&img)
    };
    Ok(Art {
        arena: png_url(&render_arena(root)?)?,
        p1: pose("p1.png")?,
        p2: pose("p2.png")?,
    })
}

fn legacy_art(root: &Path) -> Result<Art, String> {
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
pub type Palettes = [[u8; 16]; 2];
const SYMBOLS: [&str; 2] = ["mof_duel_bg_palette", "mof_duel_sprite_palette"];
fn palette_file(root: &Path) -> Result<std::path::PathBuf, String> {
    resolve(root, &Path::new(FIGHTERS).join("duel_mirror_assets.h"))
}
fn read_palette_tables(header: &str) -> Result<Palettes, String> {
    let mut banks = [[0; 16]; 2];
    for (bank, name) in banks.iter_mut().zip(SYMBOLS) {
        *bank = values(header, name)?
            .try_into()
            .map_err(|_| "Paleta SMS requer 16 cores.")?;
        if bank.iter().any(|v| *v >= 64) {
            return Err("Cor fora da CRAM SMS.".into());
        }
    }
    Ok(banks)
}
fn panel_field(header: &str, name: &str) -> Result<usize, String> {
    let key = format!("#define MOF_{name} ");
    header
        .lines()
        .find_map(|s| s.strip_prefix(&key).and_then(number))
        .filter(|v| *v <= 65535)
        .ok_or_else(|| format!("Campo gráfico inválido: {name}"))
}
fn bg_storage(root: &Path) -> Result<(std::path::PathBuf, usize), String> {
    let header = fs::read_to_string(resolve(root, &Path::new(ARENA).join("alis_pages.h"))?)
        .map_err(|e| e.to_string())?;
    let bank = panel_field(&header, "ARENA_BANK")?
        .checked_sub(panel_field(&header, "PAGE_TITLE")?)
        .ok_or("Banco inválido.")?;
    let offset = panel_field(&header, "PORT_PALETTE")?
        .checked_sub(0x8000)
        .filter(|v| *v <= 16384 - 16)
        .ok_or("Endereço de paleta inválido.")?;
    Ok((
        resolve(root, &Path::new(ARENA).join("panels.bin"))?,
        bank * 16384 + offset,
    ))
}
pub(super) fn palettes(root: &Path) -> Result<Palettes, String> {
    let mut tables =
        read_palette_tables(&fs::read_to_string(palette_file(root)?).map_err(|e| e.to_string())?)?;
    let (path, offset) = bg_storage(root)?;
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    tables[0].copy_from_slice(
        bytes
            .get(offset..offset + 16)
            .ok_or("Paleta da arena incompleta.")?,
    );
    if tables[0].iter().any(|v| *v >= 64) {
        return Err("Cor fora da CRAM.".into());
    }
    Ok(tables)
}

#[tauri::command]
pub fn smsforge_save_color(
    directory: String,
    bank: usize,
    slot: usize,
    previous: u8,
    next: u8,
) -> Result<Palettes, String> {
    let _build = super::BUILD
        .try_lock()
        .map_err(|_| "Aguarde o build atual.")?;
    if bank >= 2 || slot >= 16 || (bank == 1 && slot == 0) || next >= 64 {
        return Err("Entrada de paleta incompatível com o Master System.".into());
    }
    let root = Path::new(&directory)
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let manifest = resolve(&root, Path::new(super::NOMINAL))?;
    let lock = fs::File::open(manifest.parent().ok_or("Pasta do projeto ausente.")?)
        .map_err(|e| e.to_string())?;
    lock.try_lock()
        .map_err(|_| "Outro Studio está salvando este jogo.")?;
    if super::fighting::positions(&json(&manifest)?)?.is_none() {
        return Err("A edição requer um jogo criado pelo template de luta.".into());
    }
    let path = palette_file(&root)?;
    let mut header = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let mut tables = palettes(&root)?;
    if tables[bank][slot] != previous {
        return Err("A cor mudou no disco. Reabra o projeto.".into());
    }
    tables[bank][slot] = next;
    if bank == 0 {
        let (path, offset) = bg_storage(&root)?;
        let mut data = fs::read(&path).map_err(|e| e.to_string())?;
        *data.get_mut(offset + slot).ok_or("Paleta incompleta.")? = next;
        crate::core::project_mgr::write_bytes_atomically_with_retry(&path, &data)
            .map_err(|e| e.to_string())?;
        return Ok(tables);
    }
    let start = header
        .find(&format!(" {}[", SYMBOLS[bank]))
        .ok_or("Tabela ausente.")?;
    let start = start + header[start..].find('{').ok_or("Tabela inválida.")? + 1;
    let end = start + header[start..].find('}').ok_or("Tabela incompleta.")?;
    let body = tables[bank]
        .iter()
        .map(|v| format!("0x{v:02x}"))
        .collect::<Vec<_>>()
        .join(", ");
    header.replace_range(start..end, &format!("\n    {body}\n"));
    crate::core::project_mgr::write_text_atomically_with_retry(&path, &header)
        .map_err(|e| e.to_string())?;
    Ok(tables)
}

fn render_arena(root: &Path) -> Result<RgbaImage, String> {
    let read = |dir: &str, name: &str| {
        fs::read_to_string(resolve(root, &Path::new(dir).join(name))?).map_err(|e| e.to_string())
    };
    let header = read(ARENA, "alis_pages.h")?;
    let field = |name: &str| panel_field(&header, name);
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
    Ok(arena)
}
pub(super) fn generate(root: &Path, dest: &Path) -> Result<(), String> {
    render_arena(root)?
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
