//! Perfil do Master System em modo 4 (Experimental, S3).
//!
//! Os números vêm de código que já conferiu o hardware, não de uma seção nova
//! de `docs/04_HARDWARE_SPECS.md` (esse arquivo continua intocado):
//! - tela 256×192, VRAM útil de 16 KiB, CRAM de 32 cores `--BBGGRR`,
//!   sprites de 8×8 ou 8×16, 64 na tela e 8 por linha: `emulator/vdp_snapshot.rs`;
//! - um plano, duas paletas e PSG: plano S3 registrado em `docs/03_ROADMAP_MVP.md`.

use crate::hardware::HwStatus;
use crate::ugdm::entities::Scene;

pub const SMS_VRAM_BYTES: u32 = 16 * 1024;
pub const SMS_SPRITES_PER_SCREEN: u32 = 64;
pub const SMS_SPRITES_PER_SCANLINE: u32 = 8;
pub const SMS_PALETTE_BANKS: u32 = 2;
pub const SMS_PALETTE_COLORS: usize = 16;
pub const SMS_BG_PLANES: u32 = 1;
pub const SMS_RESOLUTION_W: u32 = 256;
pub const SMS_RESOLUTION_H: u32 = 192;
pub const SMS_TILE_BYTES: u32 = 32;

#[derive(Debug)]
pub struct ValidationError {
    pub message: String,
    pub is_fatal: bool,
}

impl ValidationError {
    fn fatal(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            is_fatal: true,
        }
    }

    fn warning(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            is_fatal: false,
        }
    }
}

/// Colunas de 8 px. `None` quando o quadro não fecha em células de 8×8 ou 8×16.
pub(crate) fn sprite_columns(width: u32, height: u32) -> Option<u32> {
    if width == 0 || height == 0 || !width.is_multiple_of(8) || width > 64 {
        return None;
    }
    if height != 8 && (!height.is_multiple_of(16) || height > 64) {
        return None;
    }
    Some(width / 8)
}

fn hardware_cells(width: u32, height: u32) -> Option<u32> {
    let columns = sprite_columns(width, height)?;
    let rows = if height <= 8 { 1 } else { height / 16 };
    Some(columns * rows)
}

fn sprite_count(scene: &Scene) -> u32 {
    scene
        .entities
        .iter()
        .filter_map(|entity| entity.components.sprite.as_ref())
        .filter_map(|sprite| hardware_cells(sprite.frame_width, sprite.frame_height))
        .sum()
}

fn palette_banks(scene: &Scene) -> u32 {
    let mut slots = std::collections::BTreeSet::new();
    for palette in &scene.palettes {
        slots.insert(palette.slot);
    }
    for entity in &scene.entities {
        if let Some(sprite) = &entity.components.sprite {
            slots.insert(sprite.palette_slot);
        }
    }
    slots.len() as u32
}

/// Pico de células de 8 px cujas caixas dividem a mesma linha.
fn scanline_peak(scene: &Scene) -> u32 {
    let mut events = Vec::new();
    for entity in &scene.entities {
        let Some(sprite) = &entity.components.sprite else {
            continue;
        };
        let Some(columns) = sprite_columns(sprite.frame_width, sprite.frame_height) else {
            continue;
        };
        let top = entity.transform.y;
        let bottom = top.saturating_add(sprite.frame_height.max(16) as i32);
        events.push((top, columns as i32));
        events.push((bottom, -(columns as i32)));
    }
    events.sort_unstable();
    let mut current = 0i32;
    let mut peak = 0i32;
    for (_, delta) in events {
        current += delta;
        peak = peak.max(current);
    }
    peak.max(0) as u32
}

fn vram_bytes(scene: &Scene) -> u32 {
    let mut bytes = 0u32;
    // Reusing a pose (or the same sheet on another actor) doesn't reload
    // patterns. The emitter also interns identical pairs between sheets.
    let mut resident = std::collections::BTreeSet::new();
    for entity in &scene.entities {
        let Some(sprite) = &entity.components.sprite else {
            continue;
        };
        if sprite.frame_width == 0 || sprite.frame_height == 0 {
            continue;
        }
        let tiles_w = (sprite.frame_width / 8).max(1);
        let tiles_h = (sprite.frame_height / 8).max(2);
        if sprite.asset == crate::core::project_mgr::WIND_HERO
            && sprite.frame_width == 32
            && sprite.frame_height == 48
        {
            bytes = bytes.saturating_add(2 * 768);
            continue;
        }
        let mut frames = sprite
            .animations
            .values()
            .flat_map(|animation| animation.frames.iter().copied())
            .peekable();
        let fallback = frames.peek().is_none().then_some(0);
        for index in frames.chain(fallback) {
            if resident.insert((&sprite.asset, tiles_w, tiles_h, index)) {
                bytes = bytes.saturating_add(
                    tiles_w
                        .saturating_mul(tiles_h)
                        .saturating_mul(SMS_TILE_BYTES),
                );
            }
        }
    }
    bytes
}

pub fn validate_scene(scene: &Scene) -> Vec<ValidationError> {
    let mut errors = Vec::new();
    if scene.entities.iter().any(|entity| {
        entity
            .components
            .tilemap
            .as_ref()
            .is_some_and(|map| map.pattern_height == Some(16))
    }) {
        errors.push(ValidationError::fatal(
            "Master System: o modo 4 não usa padrões de 8 × 16 nos planos. Selecione uma biblioteca de 8 × 8.",
        ));
    }
    if scene
        .entities
        .iter()
        .filter_map(|e| e.components.tilemap.as_ref())
        .any(|map| map.map_width == 32 && map.map_height == 28 && map.cells.is_empty())
    {
        errors.push(ValidationError::warning(
            "Master System exibe as primeiras 192 linhas do cenário. As 32 linhas inferiores ficam preservadas para telas de 224 linhas.".to_string(),
        ));
    }
    let sprites = sprite_count(scene);
    if sprites > SMS_SPRITES_PER_SCREEN {
        errors.push(ValidationError::fatal(format!(
            "Master System: {sprites} sprites na cena, teto de {SMS_SPRITES_PER_SCREEN}."
        )));
    }
    let peak = scanline_peak(scene);
    if peak > SMS_SPRITES_PER_SCANLINE {
        errors.push(ValidationError::warning(format!(
            "Master System: {peak} sprites na mesma linha, teto de {SMS_SPRITES_PER_SCANLINE}. O VDP deixa de desenhar a partir do nono."
        )));
    }
    if palette_banks(scene) > SMS_PALETTE_BANKS {
        errors.push(ValidationError::fatal(
            "Master System: o modo 4 tem duas paletas de 16 cores.".to_string(),
        ));
    }
    for palette in &scene.palettes {
        if palette.colors.len() > SMS_PALETTE_COLORS {
            errors.push(ValidationError::fatal(format!(
                "Master System: paleta do slot {} tem {} cores; o teto é {}.",
                palette.slot,
                palette.colors.len(),
                SMS_PALETTE_COLORS
            )));
        }
    }
    if scene.background_layers.len() as u32 > SMS_BG_PLANES {
        errors.push(ValidationError::fatal(
            "Master System: há um plano de fundo. BG_A, BG_B e window são do Mega Drive."
                .to_string(),
        ));
    }
    for entity in &scene.entities {
        let Some(sprite) = &entity.components.sprite else {
            continue;
        };
        if sprite_columns(sprite.frame_width, sprite.frame_height).is_none() {
            errors.push(ValidationError::fatal(format!(
                "Master System: '{}' usa {}×{}. O modo 4 monta o quadro com células de 8×8 ou 8×16, no máximo 8 por linha.",
                entity.entity_id, sprite.frame_width, sprite.frame_height
            )));
        }
    }
    let vram = vram_bytes(scene);
    if vram > SMS_VRAM_BYTES {
        errors.push(ValidationError::fatal(format!(
            "Master System: sprites pedem {vram} bytes de VRAM; o modo 4 tem {SMS_VRAM_BYTES}."
        )));
    }
    errors
}

pub fn hw_status_with_source_kind(scene: &Scene, _source_kind: Option<&str>) -> HwStatus {
    let validation = validate_scene(scene);
    let vram = vram_bytes(scene);
    let swap = if scene.entities.iter().any(|e| {
        e.components
            .sprite
            .as_ref()
            .is_some_and(|s| s.asset == crate::core::project_mgr::WIND_HERO)
    }) {
        768
    } else {
        0
    };
    let streamed = swap * (crate::core::project_mgr::WIND_POSES - 2);
    HwStatus {
        vram_used: vram,
        vram_limit: SMS_VRAM_BYTES,
        analysis_mode: "sms_mode4".to_string(),
        project_asset_bytes: vram + streamed,
        resident_vram_bytes: vram,
        streamable_vram_bytes: streamed,
        dma_frame_bytes: 0,
        sprite_resident_bytes: vram,
        tilemap_resident_bytes: 0,
        hud_resident_bytes: 0,
        streamable_sprite_bytes: streamed,
        animated_swap_bytes: swap,
        managed_concurrent_sprite_banks: 0,
        managed_sprite_cells_used: 0,
        managed_sprite_banks_limit: 0,
        managed_sprite_cells_budget: 0,
        sprite_count: sprite_count(scene),
        sprite_limit: SMS_SPRITES_PER_SCREEN,
        scanline_sprite_peak: scanline_peak(scene),
        scanline_sprite_limit: SMS_SPRITES_PER_SCANLINE,
        dma_used: 0,
        // O plano S3 não registra um teto de DMA. Zero aqui não é um orçamento.
        dma_limit: 0,
        palette_banks_used: palette_banks(scene),
        palette_banks_limit: SMS_PALETTE_BANKS,
        bg_layers: scene.background_layers.len() as u32,
        bg_layers_limit: SMS_BG_PLANES,
        errors: validation
            .iter()
            .filter(|error| error.is_fatal)
            .map(|error| error.message.clone())
            .collect(),
        warnings: validation
            .iter()
            .filter(|error| !error.is_fatal)
            .map(|error| error.message.clone())
            .collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ugdm::components::{Components, SpriteComponent};
    use crate::ugdm::entities::{Entity, Scene, Transform};

    fn empty() -> Scene {
        Scene {
            scene_id: "main".into(),
            schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.into()),
            display_name: None,
            background_layers: Vec::new(),
            entities: Vec::new(),
            palettes: Vec::new(),
            retrofx: None,
            collision_map: None,
            layers: None,
        }
    }

    #[test]
    fn empty_scene_reports_mode4_limits() {
        let status = hw_status_with_source_kind(&empty(), None);
        assert_eq!(status.vram_limit, 16 * 1024);
        assert_eq!(status.sprite_limit, 64);
        assert_eq!(status.scanline_sprite_limit, 8);
        assert_eq!(status.palette_banks_limit, 2);
        assert_eq!(status.bg_layers_limit, 1);
        assert!(status.errors.is_empty());
    }

    #[test]
    fn wide_sprite_is_rejected() {
        let mut scene = empty();
        scene.entities.push(Entity {
            entity_id: "largo".into(),
            display_name: None,
            prefab: None,
            transform: Transform { x: 0, y: 0 },
            components: Components {
                sprite: Some(SpriteComponent {
                    asset: "assets/sprites/largo.ppm".into(),
                    frame_width: 12,
                    frame_height: 16,
                    pivot: None,
                    palette_slot: 0,
                    animations: Default::default(),
                    priority: "foreground".into(),
                    meta_sprite: false,
                    commands: Vec::new(),
                }),
                ..Components::default()
            },
        });
        assert!(validate_scene(&scene)
            .iter()
            .any(|error| error.is_fatal && error.message.contains("8×16")));
    }
}
