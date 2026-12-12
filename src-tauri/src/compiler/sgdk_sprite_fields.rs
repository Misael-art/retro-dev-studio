use std::collections::{BTreeMap, HashSet};
use std::fmt::Write as _;
use std::fs;
use std::path::Path;

use base64::prelude::{Engine as _, BASE64_STANDARD};
use serde::Deserialize;

use super::ast_generator::SpriteAsset;
use super::build_orch::sanitize_relative_asset_path;
use super::sgdk_emitter::sprite_resource_pages;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PixelDocument {
    schema: Option<String>,
    #[serde(default)]
    sprite_fields: bool,
    target: Option<String>,
    width: Option<usize>,
    height: Option<usize>,
    frames: Option<Vec<serde::de::IgnoredAny>>,
    palettes: Option<Vec<Vec<[u8; 3]>>>,
    sprite_field_data: Option<String>,
    sprite_field_palette: Option<usize>,
}

struct FieldSheet {
    width: usize,
    height: usize,
    frames: usize,
    packed: Vec<u8>,
    palette: Vec<[u8; 3]>,
}

impl FieldSheet {
    fn load(project: &Path, asset: &SpriteAsset) -> Result<Option<Self>, String> {
        let relative = sanitize_relative_asset_path(&asset.asset_path)?;
        if !relative.starts_with("assets/sprites/pixel")
            || relative.extension().and_then(|ext| ext.to_str()) != Some("png")
        {
            return Ok(None);
        }
        let doc = project.join(relative.with_extension("rdspixel.json"));
        if !doc.exists() {
            return Ok(None);
        }
        let error = |detail: &str| format!("Sprite '{}': {detail}", asset.asset_path);
        if !doc
            .canonicalize()
            .map_err(|e| error(&e.to_string()))?
            .starts_with(project.canonicalize().map_err(|e| error(&e.to_string()))?)
        {
            return Err(error("o documento de pixels aponta para fora do projeto."));
        }
        let json = fs::File::open(doc).map_err(|e| error(&e.to_string()))?;
        if json.metadata().map_err(|e| error(&e.to_string()))?.len() > 20 * 1024 * 1024 {
            return Err(error("o documento de pixels excede 20 MB."));
        }
        let doc: PixelDocument = serde_json::from_reader(std::io::BufReader::new(json))
            .map_err(|e| error(&e.to_string()))?;
        if !doc.sprite_fields {
            return Ok(None);
        }
        let width = asset.frame_width as usize;
        let height = asset.frame_height as usize;
        let frames = doc.frames.map_or(0, |frames| frames.len());
        if !matches!(
            doc.schema.as_deref(),
            Some("retrodev.pixel/v1" | "retrodev.pixel/v2")
        ) || doc.target.as_deref() != Some("sprite")
            || doc.width != Some(width)
            || doc.height != height.checked_mul(2)
            || !(8..=128).contains(&width)
            || !(8..=128).contains(&height)
            || !width.is_multiple_of(8)
            || !height.is_multiple_of(8)
            || frames == 0
            || frames > (32 * 1024 * 1024) / (width * height)
        {
            return Err(error(
                "o tamanho lógico ou os quadros do documento divergem da Cena.",
            ));
        }
        let missing =
            || error("os campos nativos estão incompletos. Reabra a arte e salve o documento.");
        let packed = BASE64_STANDARD
            .decode(doc.sprite_field_data.ok_or_else(missing)?)
            .map_err(|_| missing())?;
        let palette = doc
            .palettes
            .and_then(|mut banks| {
                doc.sprite_field_palette
                    .filter(|&line| banks.len() == 4 && line < banks.len())
                    .map(|line| std::mem::take(&mut banks[line]))
            })
            .filter(|colors| {
                colors.len() == 16 && colors.iter().flatten().all(|&channel| channel <= 7)
            })
            .ok_or_else(missing)?;
        if packed.len() != width * height * frames {
            return Err(missing());
        }
        Ok(Some(Self {
            width,
            height,
            frames,
            packed,
            palette,
        }))
    }

    fn patterns(&self, frame: usize) -> Vec<[u32; 16]> {
        let stride = self.width / 2 * self.frames;
        (0..self.height / 8)
            .flat_map(|ty| {
                (0..self.width / 8).map(move |tx| {
                    std::array::from_fn(|row| {
                        let at = (ty * 16 + row) * stride + frame * self.width / 2 + tx * 4;
                        u32::from_be_bytes(self.packed[at..at + 4].try_into().unwrap())
                    })
                })
            })
            .collect()
    }
}

#[derive(Clone, Copy)]
struct Piece {
    x: usize,
    y: usize,
    w: usize,
    h: usize,
}

/// SGDK's SAT pieces are at most 4×4 tiles and store patterns column first.
fn emit_patterns(out: &mut String, asset: &FieldSheet, name: &str, frame: u32) -> Vec<Piece> {
    let tiles = asset.patterns(frame as usize);
    let (cols, rows) = (asset.width / 8, asset.height / 8);
    let mut pieces = Vec::new();
    writeln!(out, "static const u32 {name}[] = {{").unwrap();
    for y in (0..rows).step_by(4) {
        for x in (0..cols).step_by(4) {
            let (w, h) = ((cols - x).min(4), (rows - y).min(4));
            let piece = (x..x + w).flat_map(|tx| (y..y + h).map(move |ty| ty * cols + tx));
            if piece.clone().all(|tile| tiles[tile] == [0; 16]) {
                continue;
            }
            pieces.push(Piece { x, y, w, h });
            for tile in piece {
                for line in tiles[tile] {
                    write!(out, "0x{line:08X},").unwrap();
                }
                out.push('\n');
            }
        }
    }
    if pieces.is_empty() {
        out.push_str("0,\n");
    }
    out.push_str("};\n");
    pieces
}

fn emit_definition(
    patterns: &mut String,
    tilesets: &mut Vec<(String, usize)>,
    defs: &mut String,
    sheet: &FieldSheet,
    asset: &SpriteAsset,
) -> Result<(), String> {
    let name = &asset.resource_name;
    let symbol = format!("rds_fields_{name}");
    let mut frames = BTreeMap::new();
    let mut clips = Vec::new();
    let fallback = (0..sheet.frames.min(256) as u32).collect::<Vec<_>>();
    let animations = if asset.animations.is_empty() {
        vec![(fallback.as_slice(), 4, None)]
    } else {
        asset
            .animations
            .iter()
            .map(|clip| {
                (
                    clip.frames.as_slice(),
                    clip.frame_time,
                    clip.frame_times.as_deref(),
                )
            })
            .collect()
    };
    let (mut max_tiles, mut max_pieces) = (0, 0);
    if animations.len() > 255 {
        return Err(format!("Sprite '{name}': limite de 255 animações no SGDK."));
    }
    for (clip, (occurrences, timer, durations)) in animations.into_iter().enumerate() {
        if occurrences.is_empty()
            || occurrences.len() > 255
            || durations.is_some_and(|times| times.len() != occurrences.len())
        {
            return Err(format!(
                "Sprite '{name}': use de 1 a 255 ocorrências com durações válidas."
            ));
        }
        let mut timeline = Vec::new();
        for (occurrence, &source) in occurrences.iter().enumerate() {
            if source as usize >= sheet.frames {
                return Err(format!(
                    "Sprite '{name}': quadro {source} ausente dos campos nativos."
                ));
            }
            let (slot, pieces) = frames.entry(source).or_insert_with(|| {
                let pixels = format!("{symbol}_pixels_{source}");
                let pieces = emit_patterns(patterns, sheet, &pixels, source);
                let count = pieces.iter().map(|p| p.w * p.h).sum();
                let slot = tilesets.len();
                tilesets.push((pixels, count));
                max_tiles = max_tiles.max(count);
                max_pieces = max_pieces.max(pieces.len());
                (slot, pieces)
            });
            let timer = durations.map_or(timer, |times| times[occurrence]);
            if !(1..=255).contains(&timer) {
                return Err(format!(
                    "Sprite '{name}': use de 1 a 255 ticks por ocorrência."
                ));
            }
            let pose = format!("{symbol}_pose_{clip}_{occurrence}");
            writeln!(defs, "static const AnimationFrame {pose} = {{ {}, {timer}, (TileSet*)&rds_native_sprite_tiles[{slot}], NULL, {{", pieces.len()).unwrap();
            for &Piece { x, y, w, h } in pieces.iter() {
                writeln!(
                    defs,
                    "{{ {}, {}, SPRITE_SIZE({w},{h}), {}, {}, {} }},",
                    y * 8,
                    sheet.height - (y + h) * 8,
                    x * 8,
                    sheet.width - (x + w) * 8,
                    w * h
                )
                .unwrap();
            }
            defs.push_str("}};\n");
            timeline.push(format!("(AnimationFrame*)&{pose}"));
        }
        let clip_name = format!("{symbol}_clip_{clip}");
        writeln!(defs, "static AnimationFrame* const {clip_name}_frames[] = {{ {} }};\nstatic const Animation {clip_name} = {{ {}, 0, (AnimationFrame**){clip_name}_frames }};",
            timeline.join(","), timeline.len()).unwrap();
        clips.push(format!("(Animation*)&{clip_name}"));
    }
    let colors = sheet
        .palette
        .iter()
        .map(|&[r, g, b]| {
            format!(
                "0x{:03X}",
                u16::from(b) << 9 | u16::from(g) << 5 | u16::from(r) << 1
            )
        })
        .collect::<Vec<_>>()
        .join(",");
    writeln!(defs, "static const u16 {symbol}_colors[] = {{ {colors} }};\nstatic const Palette {symbol}_palette = {{ 16, (u16*){symbol}_colors }};\nstatic Animation* const {symbol}_clips[] = {{ {} }};\nstatic const SpriteDefinition {name} = {{ {}, {}, (Palette*)&{symbol}_palette, {}, (Animation**){symbol}_clips, {max_tiles}, {max_pieces} }};",
        clips.join(","), sheet.width, sheet.height, clips.len()).unwrap();
    Ok(())
}

pub(super) fn stage_sprite_fields(
    project: &Path,
    src: &Path,
    assets: &[SpriteAsset],
) -> Result<HashSet<String>, String> {
    let mut header = String::from("// Generated by RetroDev Studio.\n");
    let (mut tilesets, mut definitions, mut names) = (Vec::new(), String::new(), HashSet::new());
    for asset in assets {
        let Some(sheet) = FieldSheet::load(project, asset)? else {
            continue;
        };
        for page in sprite_resource_pages(asset) {
            emit_definition(&mut header, &mut tilesets, &mut definitions, &sheet, &page)?;
            names.insert(page.resource_name);
        }
    }
    if tilesets.is_empty() {
        header.push_str("static bool rds_mode2_native_tiles(const TileSet *tiles) { (void)tiles; return FALSE; }\n");
    } else {
        header.push_str("static const TileSet rds_native_sprite_tiles[] = {\n");
        for (pixels, count) in &tilesets {
            writeln!(header, "{{ COMPRESSION_NONE, {count}, (u32*){pixels} }},").unwrap();
        }
        writeln!(header, "}};\nstatic bool rds_mode2_native_tiles(const TileSet *tiles) {{\n    const u32 address = (u32)tiles;\n    return address >= (u32)&rds_native_sprite_tiles[0] && address < (u32)&rds_native_sprite_tiles[{}];\n}}", tilesets.len()).unwrap();
        header.push_str(&definitions);
    }
    fs::write(src.join("rds_interlace_sprite_fields.h"), header).map_err(|e| e.to_string())?;
    Ok(names)
}
