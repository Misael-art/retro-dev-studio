//! Emissor de cartucho Master System a partir do grafo (Experimental, S3).
//!
//! O C gerado não usa `malloc`. A velocidade do salto é o literal do nó
//! `set_velocity`, não uma constante `-D`. Os números de tela vêm de
//! `emulator/vdp_snapshot.rs` e do plano S3: 256×192, células de 8×16,
//! um plano. O Saci é um metasprite; o cenário é o nametable.
//! `docs/04_HARDWARE_SPECS.md` não foi alterado.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

use crate::compiler::ast_generator::{
    collect_tilemap_assets, generate_ast, AstNode, AstOutput, HardwareEventKind, LogicBoolExpr,
    LogicCollisionTarget, LogicMathExpr, LogicOp, LogicPositionSource, LogicScript,
};
use crate::compiler::sms_toolchain::{self, SmsToolchain};
use crate::core::project_mgr::{
    load_scene, resolve_prefabs, saci_preview_animations, saci_sheet, SaciSheet,
};
use crate::hardware::sms_art;
use crate::hardware::sms_color::{parse_hex_color, rgb888_to_sms};
use crate::hardware::sms_profile;
use crate::ugdm::entities::{Project, Scene};

/// A grama começa em y = 176. Sem mapa de colisão, o topo em pé é
/// 176 menos a altura do quadro. A tela do modo 4 tem 192 px.

#[derive(Debug)]
pub struct SmsBuildOutput {
    pub ok: bool,
    pub rom_path: String,
    pub log: Vec<(String, String)>,
    pub diagnostics: Vec<crate::core::diagnostics::ActionableDiagnostic>,
}

struct SpriteRec {
    var_name: String,
    sheet: SaciSheet,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
}

struct PhysicsRec {
    var_name: String,
    gravity: bool,
    gravity_strength: i32,
    max_velocity_x: i32,
    max_velocity_y: i32,
    friction: i32,
    floor_y: Option<i32>,
}

struct EmitState {
    errors: Vec<String>,
    sprites: Vec<SpriteRec>,
    physics: Vec<PhysicsRec>,
    notes: Vec<String>,
    frame: String,
    sheets: BTreeMap<String, (SaciSheet, i32, i32)>,
}

/// Compila o projeto `sms` para um `.sms`. Não passa pelo SGDK.
pub fn build_authored(project_dir: &Path, project: &Project) -> SmsBuildOutput {
    let mut log = Vec::new();
    let scene = match load_scene(project_dir, &project.entry_scene) {
        Ok(scene) => scene,
        Err(error) => {
            log.push(("error".into(), error.to_string()));
            return failed(log);
        }
    };
    let mut resolved = match resolve_prefabs(project_dir, &scene) {
        Ok(scene) => scene,
        Err(error) => {
            log.push(("error".into(), error.to_string()));
            return failed(log);
        }
    };

    let mut issues = super::platform_support::scene_support_issues("sms", &resolved);
    let mut verified = BTreeMap::new();
    for entity in &resolved.entities {
        let Some(sprite) = &entity.components.sprite else {
            continue;
        };
        let asset = sprite.asset.as_str();
        if !*verified
            .entry(asset)
            .or_insert_with(|| crate::core::project_mgr::matches_saci_sheet(project_dir, asset))
        {
            issues.push(super::platform_support::LogicSupportIssue {
                platform: "sms".into(),
                entity_id: entity.entity_id.clone(),
                node_id: "sprite.asset".into(),
                node_type: "sprite".into(),
                reason: format!("a folha '{asset}' não corresponde à arte embutida. Neste emissor SMS, use uma folha original do Saci do Vento para testar na ROM. Sua edição está preservada no projeto"),
            });
        }
    }
    if !issues.is_empty() {
        for issue in &issues {
            log.push((
                "error".into(),
                format!(
                    "[suporte] {}: cena '{}' entidade '{}' nó '{}' ({}) não suportado: {}.",
                    issue.platform,
                    resolved.scene_id,
                    issue.entity_id,
                    issue.node_id,
                    issue.node_type,
                    issue.reason
                ),
            ));
        }
        log.push((
            "error".into(),
            "Build recusado: há recursos ou regras sem tradução para este emissor.".into(),
        ));
        return SmsBuildOutput {
            diagnostics: issues
                .iter()
                .map(|issue| super::platform_support::scene_diagnostic(&resolved, issue))
                .collect(),
            ..failed(log)
        };
    }

    let mut fatal = false;
    for error in sms_profile::validate_scene(&resolved) {
        log.push((
            if error.is_fatal { "error" } else { "warn" }.into(),
            error.message,
        ));
        fatal |= error.is_fatal;
    }
    if fatal {
        log.push((
            "error".into(),
            "Build abortado: erros de hardware do Master System.".into(),
        ));
        return failed(log);
    }

    if project.template_metadata.as_ref().is_some_and(|metadata| {
        metadata.template_id == "saci_do_vento" && metadata.source_kind == "builtin"
    }) {
        for sprite in resolved
            .entities
            .iter_mut()
            .filter_map(|entity| entity.components.sprite.as_mut())
        {
            // The cartridge advances its built-in cycles itself. Suppress only
            // the unchanged preview declarations in the copy sent to the AST.
            // Edited animations and graph commands still reach the emitter.
            if saci_preview_animations(&sprite.asset)
                .is_some_and(|preview| preview == sprite.animations)
            {
                sprite.animations.clear();
            }
        }
    }
    let ast = generate_ast(project, &resolved);
    let source = match emit_c(project_dir, &ast, &resolved) {
        Ok(source) => source,
        Err(errors) => {
            let text = error_source(&errors);
            let _ = write_main(project_dir, &text);
            for error in errors {
                log.push(("error".into(), error));
            }
            log.push((
                "error".into(),
                "Build abortado antes do SDCC: o grafo pede o que este emissor não faz.".into(),
            ));
            return failed(log);
        }
    };

    if let Err(error) = write_main(project_dir, &source) {
        log.push(("error".into(), error));
        return failed(log);
    }
    let workdir = sms_workdir(project_dir);
    if let Err(error) = fs::write(workdir.join("manifest.json"), "{\"toolchain\":{}}\n") {
        log.push(("error".into(), format!("manifesto: {error}")));
        return failed(log);
    }
    log.push((
        "info".into(),
        "Emissor Master System (Experimental). O salto é o literal do grafo, sem -D.".into(),
    ));

    let toolchain = match SmsToolchain::locate() {
        Ok(toolchain) => toolchain,
        Err(error) => {
            log.push(("error".into(), error));
            return failed(log);
        }
    };
    let manifest = serde_json::json!({ "toolchain": {} });
    let plan = match sms_toolchain::plan(
        &toolchain,
        &workdir,
        &manifest,
        &project.name,
        Path::new("."),
    ) {
        Ok(plan) => plan,
        Err(error) => {
            log.push(("error".into(), error));
            return failed(log);
        }
    };
    if let Err(error) = fs::create_dir_all(workdir.join("obj"))
        .and_then(|_| fs::create_dir_all(workdir.join("rom")))
    {
        log.push(("error".into(), error.to_string()));
        return failed(log);
    }
    if let Err(error) = sms_toolchain::execute(&plan) {
        log.push(("error".into(), error));
        return failed(log);
    }
    match fs::read(&plan.rom) {
        Ok(bytes) => {
            if let Err(error) =
                sms_toolchain::verify_padding(bytes.len() as u64, plan.padding.as_deref())
            {
                log.push(("error".into(), error));
                return failed(log);
            }
            if bytes.len() < 0x7FF8 || &bytes[0x7FF0..0x7FF8] != b"TMR SEGA" {
                log.push((
                    "error".into(),
                    "O cartucho não tem o cabeçalho TMR SEGA em 0x7FF0.".into(),
                ));
                return failed(log);
            }
        }
        Err(error) => {
            log.push(("error".into(), format!("ROM ausente: {error}")));
            return failed(log);
        }
    }
    log.push((
        "success".into(),
        format!("ROM Master System: {}", plan.rom.display()),
    ));
    SmsBuildOutput {
        ok: true,
        rom_path: plan.rom.to_string_lossy().to_string(),
        log,
        diagnostics: Vec::new(),
    }
}

/// Traduz a AST. Erro em vez de aproximar um nó que o hardware não faz.
fn emit_c(project_dir: &Path, ast: &AstOutput, scene: &Scene) -> Result<String, Vec<String>> {
    let sprite_palette = palette_bytes(scene, 0, sms_art::saci_sprite_palette())?;
    let background_palette = palette_bytes(scene, 1, sms_art::saci_background_palette())?;
    let background = authored_background(project_dir, ast, &background_palette)?;
    let floor_y = flat_floor(scene)?;
    let authored_stage = background.is_some() || scene.collision_map.is_some();
    let mut state = EmitState {
        errors: Vec::new(),
        sprites: Vec::new(),
        physics: Vec::new(),
        notes: Vec::new(),
        frame: String::new(),
        sheets: BTreeMap::new(),
    };
    for node in &ast.nodes {
        match node {
            AstNode::SpriteSystemInit
            | AstNode::GameLoopBegin
            | AstNode::GameLoopEnd
            | AstNode::SpriteUpdate
            | AstNode::VSync
            | AstNode::LoadTilemap { .. } => {}
            AstNode::DrawText { text, .. } => {
                state.notes.push(format!("/* {text} */"));
            }
            AstNode::LoadSpritesheet {
                frame_width,
                frame_height,
                resource_name,
                asset_path,
                ..
            } => {
                let Some(sheet) = saci_sheet(asset_path) else {
                    state.errors.push(format!(
                        "Cena '{}' · recurso '{resource_name}' · sprite.asset '{asset_path}' · a ROM SMS ainda usa apenas as folhas do modelo Saci do Vento. A arte própria permanece disponível no editor.",
                        scene.scene_id
                    ));
                    continue;
                };
                let (width, height) = match sheet {
                    SaciSheet::Saci => (sms_art::SACI_WIDTH, sms_art::SACI_HEIGHT),
                    SaciSheet::Whirl => (sms_art::WHIRL_WIDTH, sms_art::WHIRL_HEIGHT),
                };
                if *frame_width != width as u32 || *frame_height != height as u32 {
                    state.errors.push(format!(
                        "A folha '{asset_path}' exige {width}×{height}. O quadro de '{resource_name}' mede {frame_width}×{frame_height}."
                    ));
                }
                state
                    .sheets
                    .insert(resource_name.clone(), (sheet, width, height));
            }
            AstNode::SpawnSprite {
                var_name,
                resource_name,
                x,
                y,
                ..
            } => {
                require_ident(&mut state, var_name);
                let Some(&(sheet, width, height)) = state.sheets.get(resource_name) else {
                    state.errors.push(format!(
                        "Sprite '{var_name}' sem folha utilizável em '{resource_name}'."
                    ));
                    continue;
                };
                state.sprites.push(SpriteRec {
                    var_name: var_name.clone(),
                    sheet,
                    x: *x,
                    y: *y,
                    width,
                    height,
                });
            }
            AstNode::ApplyPhysics {
                var_name,
                gravity,
                gravity_strength,
                max_velocity_x,
                max_velocity_y,
                friction,
                bounce,
                floor_y: legacy_floor_y,
                ..
            } => {
                if *bounce != 0 {
                    state
                        .errors
                        .push(format!("bounce de '{var_name}' ainda não é emitido"));
                }
                let body_height = state
                    .sprites
                    .iter()
                    .find(|sprite| sprite.var_name == *var_name)
                    .map_or(16, |sprite| sprite.height);
                if authored_stage && *gravity && floor_y.is_none() {
                    state.errors.push(format!(
                        "'{var_name}' precisa do chão no mapa de colisão do Master System."
                    ));
                }
                state.physics.push(PhysicsRec {
                    var_name: var_name.clone(),
                    gravity: *gravity,
                    gravity_strength: *gravity_strength,
                    max_velocity_x: *max_velocity_x,
                    max_velocity_y: *max_velocity_y,
                    friction: *friction,
                    floor_y: floor_y.map(|floor| floor - body_height).or(*legacy_floor_y),
                });
            }
            AstNode::DrawTilemap { plane, .. } => {
                let name = plane.as_deref().unwrap_or("");
                if md_plane(name) {
                    state.errors.push(format!(
                        "{name} não existe no Master System: há um nametable"
                    ));
                }
            }
            AstNode::ScrollTilemap { layer, .. } => {
                let kind = if md_plane(layer) {
                    format!("{layer} não existe no Master System")
                } else {
                    "scroll de tilemap ainda não é emitido".into()
                };
                state.errors.push(kind);
            }
            AstNode::SetAnimation { .. } => {
                state
                    .errors
                    .push("animação de sprite ainda não é emitida".into());
            }
            other => state.errors.push(refusal(other)),
        }
    }
    // Os nomes são copiados antes de emitir: o quadro mutável não pode
    // conviver com um empréstimo das mesmas strings.
    let physics_owned: Vec<String> = state
        .physics
        .iter()
        .map(|item| item.var_name.clone())
        .collect();
    let sprite_owned: Vec<String> = state
        .sprites
        .iter()
        .map(|item| item.var_name.clone())
        .collect();
    let physics_vars: BTreeSet<&str> = physics_owned.iter().map(String::as_str).collect();
    let sprite_vars: BTreeSet<&str> = sprite_owned.iter().map(String::as_str).collect();
    for script in &ast.logic_scripts {
        emit_script(script, &physics_vars, &sprite_vars, &mut state);
    }
    if !state.errors.is_empty() {
        return Err(state.errors);
    }
    assemble(
        &state,
        &sprite_palette,
        &background_palette,
        background.unwrap_or_else(sms_art::background),
        authored_stage,
    )
}

pub(crate) fn flat_floor(scene: &Scene) -> Result<Option<i32>, Vec<String>> {
    let Some(map) = &scene.collision_map else {
        return Ok(None);
    };
    let row = |row_index: usize| &map.data[row_index * 32..(row_index + 1) * 32];
    if (map.width, map.height, map.tile_width, map.tile_height) != (32, 24, 8, 8)
        || map.data.len() != 32 * 24
    {
        return Err(vec![
            "Master System: use um chão de 32 × 24 células de 8 × 8.".into(),
        ]);
    }
    let floor = (0..24).find(|&index| row(index).iter().any(|&cell| cell != 0));
    if floor.is_some_and(|index| (index..24).any(|y| row(y).iter().any(|&cell| cell != 1))) {
        return Err(vec![
            "Master System: o chão desta cena precisa de linhas sólidas contínuas até a base. O emissor plano não preserva vãos."
                .into(),
        ]);
    }
    Ok(floor.map(|row| (row * 8) as i32))
}

fn authored_background(
    project_dir: &Path,
    ast: &AstOutput,
    palette: &[u8; 16],
) -> Result<Option<sms_art::Background>, Vec<String>> {
    let maps = collect_tilemap_assets(ast);
    let map = match maps.as_slice() {
        [] => return Ok(None),
        [map] if (map.map_width, map.map_height) == (32, 24) && map.cells.is_empty() => map,
        _ => {
            return Err(vec![
                "Master System: use um único cenário de 32 × 24 células com imagem composta."
                    .into(),
            ])
        }
    };
    if ast.nodes.iter().any(|node| {
        matches!(
            node, AstNode::DrawTilemap { x, y, scroll_x, scroll_y, .. }
                if (*x, *y, *scroll_x, *scroll_y) != (0, 0, 0, 0)
        )
    }) {
        return Err(vec![
            "Master System: o cenário residente deve começar em X 0, Y 0 e ficar sem scroll."
                .into(),
        ]);
    }
    let rel = super::build_orch::sanitize_relative_asset_path(&map.asset_path)
        .map_err(|error| vec![error])?;
    let path = project_dir.join(rel);
    let image = image::open(&path)
        .map_err(|error| {
            vec![format!(
                "Master System: não foi possível ler o cenário '{}': {error}",
                path.display()
            )]
        })?
        .to_rgb8();
    if image.dimensions() != (256, 192) {
        return Err(vec![
            "Master System: a imagem do cenário precisa ter 256 × 192 pixels.".into(),
        ]);
    }
    let mut tiles = Vec::new();
    let mut names = Vec::new();
    let mut indexes = BTreeMap::new();
    for top in (0..192).step_by(8) {
        for left in (0..256).step_by(8) {
            let mut pixels = [[0u8; 8]; 8];
            for (dy, row) in pixels.iter_mut().enumerate() {
                for (dx, index) in row.iter_mut().enumerate() {
                    let [red, green, blue] = image.get_pixel(left + dx as u32, top + dy as u32).0;
                    let color = rgb888_to_sms(red, green, blue);
                    *index = palette.iter().position(|&entry| entry == color)
                        .ok_or_else(|| vec![format!("Master System: a cor RGB222 {color:#04x} do cenário não está na paleta de fundo (PAL1).")])? as u8;
                }
            }
            let tile = sms_art::pack_tile(&pixels);
            let index = *indexes.entry(tile).or_insert_with(|| {
                let index = (tiles.len() / 32) as u16;
                tiles.extend_from_slice(&tile);
                index
            });
            names.push(index);
        }
    }
    Ok(Some(sms_art::Background { tiles, names }))
}

fn failed(log: Vec<(String, String)>) -> SmsBuildOutput {
    SmsBuildOutput {
        ok: false,
        rom_path: String::new(),
        log,
        diagnostics: Vec::new(),
    }
}

fn sms_workdir(project_dir: &Path) -> PathBuf {
    project_dir.join("build").join("sms")
}

fn write_main(project_dir: &Path, source: &str) -> Result<(), String> {
    let dir = sms_workdir(project_dir).join("src");
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    fs::write(dir.join("main.c"), source).map_err(|error| error.to_string())
}

fn error_source(errors: &[String]) -> String {
    let mut text = String::from("/* emissão recusada; o SDCC não foi chamado */\n");
    for error in errors {
        text.push_str(&format!("#error \"{}\"\n", error.replace('"', "'")));
    }
    text
}

fn md_plane(name: &str) -> bool {
    matches!(
        name.to_ascii_uppercase().as_str(),
        "BG_A" | "BG_B" | "WINDOW" | "BGA" | "BGB"
    )
}

fn translation_error(kind: &str) -> String {
    match super::platform_support::translation_refusal("sms", kind) {
        Some(reason) => format!("{kind}: {reason}"),
        None => format!("{kind} não é emitido neste Master System"),
    }
}

fn refusal(node: &AstNode) -> String {
    let kind = match node {
        AstNode::ConfigureCamera(_) => "camera",
        AstNode::LoadTilemap { .. } => "load_tilemap",
        AstNode::AuthoredPosePlayback { .. } => "authored_pose",
        AstNode::PoseAttachment(_) => "pose_attachment",
        AstNode::SurfaceMaterials { .. } => "surface_materials",
        AstNode::SetupParallax { .. } => "effect_parallax",
        AstNode::SetupRasterEffect { .. } => "effect_raster",
        AstNode::BindRetroFxPlane { .. } => "retrofx_scroll",
        AstNode::SetupWaveBand { .. } => "retrofx_wave",
        AstNode::InitAudio { .. } => "audio",
        AstNode::PlayBgm { .. } => "bgm",
        AstNode::ReadInputDevice { .. } | AstNode::MapInputAction { .. } => "input_device",
        AstNode::CheckCollisionAabb { .. } => "collision",
        AstNode::MoveCamera { .. } => "move_camera",
        AstNode::ObjectPath { .. } => "path",
        AstNode::HudText { .. } => "hud",
        _ => "no",
    };
    translation_error(kind)
}

fn require_ident(state: &mut EmitState, name: &str) {
    let ok = name
        .chars()
        .next()
        .is_some_and(|ch| ch.is_ascii_alphabetic() || ch == '_')
        && name
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '_');
    if !ok {
        state.errors.push(format!("identificador inválido: {name}"));
    }
}

fn emit_script(
    script: &LogicScript,
    physics_vars: &BTreeSet<&str>,
    sprite_vars: &BTreeSet<&str>,
    state: &mut EmitState,
) {
    emit_ops(&script.ops, 8, true, physics_vars, sprite_vars, state);
}

fn emit_ops(
    ops: &[LogicOp],
    indent: usize,
    live: bool,
    physics_vars: &BTreeSet<&str>,
    sprite_vars: &BTreeSet<&str>,
    state: &mut EmitState,
) {
    for op in ops {
        emit_op(op, indent, live, physics_vars, sprite_vars, state);
    }
}

fn emit_op(
    op: &LogicOp,
    indent: usize,
    live: bool,
    physics_vars: &BTreeSet<&str>,
    sprite_vars: &BTreeSet<&str>,
    state: &mut EmitState,
) {
    let pad = " ".repeat(indent);
    match op {
        LogicOp::SourceMapped {
            instance_id,
            node_id,
            semantic_stage,
            op,
            ..
        } => {
            let before = state.errors.len();
            emit_op(op, indent, live, physics_vars, sprite_vars, state);
            for error in &mut state.errors[before..] {
                *error = format!("{instance_id} → {node_id} ({semantic_stage}) → {error}");
            }
        }
        LogicOp::MoveSprite {
            target_var,
            dx,
            dy,
            face,
        } => {
            if *face {
                state.errors.push(
                    "o SAT do Master System não espelha sprite; face_direction não é emitido"
                        .into(),
                );
            }
            if !sprite_vars.contains(target_var.as_str()) {
                state
                    .errors
                    .push(format!("sprite_move em '{target_var}' sem sprite"));
            }
            if live {
                state
                    .frame
                    .push_str(&format!("{pad}{target_var}_x += {dx};\n"));
                state
                    .frame
                    .push_str(&format!("{pad}{target_var}_y += {dy};\n"));
            }
        }
        LogicOp::SetVelocity {
            target_name,
            vx,
            vy,
            runtime_var,
        } => {
            let var_name = runtime_var
                .clone()
                .unwrap_or_else(|| format!("spr_{target_name}"));
            if !physics_vars.contains(var_name.as_str()) {
                state
                    .errors
                    .push(format!("set_velocity em '{var_name}' sem física"));
            }
            let vx = literal(vx, state);
            let vy = literal(vy, state);
            if live {
                state
                    .frame
                    .push_str(&format!("{pad}{var_name}_vel_x = {vx};\n"));
                state
                    .frame
                    .push_str(&format!("{pad}{var_name}_vel_y = {vy};\n"));
            }
        }
        LogicOp::HideSprite { target_var } => {
            if !sprite_vars.contains(target_var.as_str()) {
                state
                    .errors
                    .push(format!("destroy_entity em '{target_var}' sem sprite"));
            } else if live {
                state
                    .frame
                    .push_str(&format!("{pad}{target_var}_visible = 0;\n"));
            }
        }
        LogicOp::ConditionOverlap {
            left,
            right,
            if_true,
            if_false,
        } => {
            emit_branches(
                Some(overlap_expr(left, right)),
                (if_true, if_false),
                indent,
                live,
                physics_vars,
                sprite_vars,
                state,
            );
        }
        LogicOp::ConditionBool {
            condition,
            if_true,
            if_false,
        } => {
            let test = bool_expr(condition, state);
            emit_branches(
                test,
                (if_true, if_false),
                indent,
                live,
                physics_vars,
                sprite_vars,
                state,
            );
        }
        LogicOp::HardwareEvent { event, ops } => match event {
            HardwareEventKind::VBlank => {
                if live {
                    state.frame.push_str(&format!(
                        "{pad}/* event_vblank: o quadro já espera SMS_waitForVBlank */\n"
                    ));
                }
                emit_ops(ops, indent, live, physics_vars, sprite_vars, state);
            }
            HardwareEventKind::HBlank => {
                state.errors.push(translation_error("event_hblank"));
                emit_ops(ops, indent, false, physics_vars, sprite_vars, state);
            }
            HardwareEventKind::DmaDone => {
                state.errors.push(translation_error("event_dma_done"));
                emit_ops(ops, indent, false, physics_vars, sprite_vars, state);
            }
        },
        other => state.errors.push(translation_error(op_name(other))),
    }
}

fn emit_branches(
    test: Option<String>,
    (if_true, if_false): (&[LogicOp], &[LogicOp]),
    indent: usize,
    live: bool,
    physics_vars: &BTreeSet<&str>,
    sprite_vars: &BTreeSet<&str>,
    state: &mut EmitState,
) {
    if let Some(test) = test.filter(|_| live) {
        let pad = " ".repeat(indent);
        state.frame.push_str(&format!("{pad}if ({test}) {{\n"));
        emit_ops(if_true, indent + 4, true, physics_vars, sprite_vars, state);
        state.frame.push_str(&format!("{pad}}} else {{\n"));
        emit_ops(if_false, indent + 4, true, physics_vars, sprite_vars, state);
        state.frame.push_str(&format!("{pad}}}\n"));
    } else {
        emit_ops(if_true, indent, false, physics_vars, sprite_vars, state);
        emit_ops(if_false, indent, false, physics_vars, sprite_vars, state);
    }
}

fn overlap_expr(left: &LogicCollisionTarget, right: &LogicCollisionTarget) -> String {
    let coordinates = |target: &LogicCollisionTarget| {
        let (x, y, visible) = match &target.position {
            LogicPositionSource::SpriteVar { var_name } => (
                format!("{var_name}_x + ({})", target.offset_x),
                format!("{var_name}_y + ({})", target.offset_y),
                format!("{var_name}_visible"),
            ),
            LogicPositionSource::Static { x, y } => (
                x.saturating_add(target.offset_x).to_string(),
                y.saturating_add(target.offset_y).to_string(),
                "1".into(),
            ),
        };
        (
            format!("{x}, {y}, {}, {}", target.width, target.height),
            visible,
        )
    };
    let (left, left_visible) = coordinates(left);
    let (right, right_visible) = coordinates(right);
    format!("({left_visible} && {right_visible} && sms_touch({left}, {right}))")
}

fn literal(expr: &LogicMathExpr, state: &mut EmitState) -> String {
    match expr {
        LogicMathExpr::Literal(value) => value.to_string(),
        LogicMathExpr::Unsupported { reason, .. } => {
            state
                .errors
                .push(format!("só literais neste emissor: {reason}"));
            "0".into()
        }
        _ => {
            state.errors.push("só literais neste emissor".into());
            "0".into()
        }
    }
}

fn bool_expr(expr: &LogicBoolExpr, state: &mut EmitState) -> Option<String> {
    match expr {
        LogicBoolExpr::Literal(value) => Some(if *value { "1" } else { "0" }.into()),
        LogicBoolExpr::Grounded { var_name } => Some(format!("{var_name}_on_ground")),
        LogicBoolExpr::Overlap { left, right } => Some(overlap_expr(left, right)),
        LogicBoolExpr::Input {
            pad,
            button,
            pressed,
        } => sms_key(pad, button)
            .map(|mask| {
                let sample = if *pressed { "sms_pressed" } else { "sms_held" };
                format!("({sample} & {mask})")
            })
            .map_err(|error| state.errors.push(error))
            .ok(),
        LogicBoolExpr::Unsupported { reason, .. } => {
            state
                .errors
                .push(format!("condição não traduzida: {reason}"));
            None
        }
        other => {
            state.errors.push(translation_error(bool_name(other)));
            None
        }
    }
}

fn sms_key(pad: &str, button: &str) -> Result<&'static str, String> {
    let port = match pad {
        "JOY_1" | "PAD_1" | "PORT_A" | "1" => "A",
        "JOY_2" | "PAD_2" | "PORT_B" | "2" => "B",
        other => {
            return Err(format!("controle '{other}' não existe neste emissor"));
        }
    };
    let key = match button {
        "BUTTON_LEFT" | "LEFT" => "LEFT",
        "BUTTON_RIGHT" | "RIGHT" => "RIGHT",
        "BUTTON_UP" | "UP" => "UP",
        "BUTTON_DOWN" | "DOWN" => "DOWN",
        "BUTTON_B" | "B" | "START" | "BUTTON_START" => "1",
        "BUTTON_A" | "A" | "BUTTON_C" | "C" => "2",
        other => return Err(format!("botão '{other}' não existe neste emissor")),
    };
    Ok(match (port, key) {
        ("A", "LEFT") => "PORT_A_KEY_LEFT",
        ("A", "RIGHT") => "PORT_A_KEY_RIGHT",
        ("A", "UP") => "PORT_A_KEY_UP",
        ("A", "DOWN") => "PORT_A_KEY_DOWN",
        ("A", "1") => "PORT_A_KEY_1",
        ("A", "2") => "PORT_A_KEY_2",
        ("B", "LEFT") => "PORT_B_KEY_LEFT",
        ("B", "RIGHT") => "PORT_B_KEY_RIGHT",
        ("B", "UP") => "PORT_B_KEY_UP",
        ("B", "DOWN") => "PORT_B_KEY_DOWN",
        ("B", "1") => "PORT_B_KEY_1",
        (_, _) => "PORT_B_KEY_2",
    })
}

fn op_name(op: &LogicOp) -> &'static str {
    match op {
        LogicOp::SetSpritePosition { .. } => "set_position",
        LogicOp::SetAnimationState { .. } => "set_animation",
        LogicOp::MugenSetVelocityX { .. } => "mugen_set_velocity",
        LogicOp::AuthoredStrike { .. } => "authored_strike",
        LogicOp::PalettePulse { .. } => "palette_swap",
        LogicOp::MugenProgramStep { .. } => "mugen_state_program",
        LogicOp::SetTile { .. } => "set_tile",
        LogicOp::CameraFollow { .. } => "camera_follow",
        LogicOp::CameraControl { .. } => "camera_control",
        LogicOp::ShowSprite { .. } | LogicOp::HideSprite { .. } => "show_sprite",
        LogicOp::PathControl { .. } => "path",
        LogicOp::ConditionOverlap { .. } => "condition_overlap",
        LogicOp::PlaySound { .. } => "action_sound",
        LogicOp::PlayMusic { .. } => "action_music",
        LogicOp::SetVar { .. } => "var_set",
        LogicOp::RawC { .. } => "code_block",
        LogicOp::SourceBridgeError { .. } => "source_bridge",
        _ => "no",
    }
}

fn bool_name(expr: &LogicBoolExpr) -> &'static str {
    match expr {
        LogicBoolExpr::Crushed { .. } => "condition_crushed",
        LogicBoolExpr::InputCommand { .. } => "input_command",
        LogicBoolExpr::Overlap { .. } => "condition_overlap",
        LogicBoolExpr::Compare { .. } => "compare",
        _ => "condicao",
    }
}

fn palette_bytes(scene: &Scene, slot: u8, fallback: [u8; 16]) -> Result<[u8; 16], Vec<String>> {
    if scene.palettes.is_empty() {
        return Ok(fallback);
    }
    let Some(entry) = scene.palettes.iter().find(|palette| palette.slot == slot) else {
        return Err(vec![format!("paleta do slot {slot} ausente")]);
    };
    if entry.colors.len() > 16 {
        return Err(vec![format!(
            "paleta do slot {slot} tem {} cores; o teto é 16",
            entry.colors.len()
        )]);
    }
    let mut bytes = [0u8; 16];
    for (index, color) in entry.colors.iter().enumerate() {
        let Some((red, green, blue)) = parse_hex_color(color) else {
            return Err(vec![format!("cor inválida '{color}'")]);
        };
        bytes[index] = rgb888_to_sms(red, green, blue);
    }
    Ok(bytes)
}

fn standing_top(height: i32) -> i32 {
    sms_art::GROUND_Y - height
}

fn c_bytes(name: &str, bytes: &[u8]) -> String {
    let mut out = format!("static const unsigned char {name}[] = {{\n");
    for (index, byte) in bytes.iter().enumerate() {
        if index % 12 == 0 {
            out.push_str("  ");
        }
        out.push_str(&format!("0x{byte:02X},"));
        if index % 12 == 11 || index + 1 == bytes.len() {
            out.push('\n');
        }
    }
    out.push_str("};\n");
    out
}

fn c_words(name: &str, words: &[u16]) -> String {
    let mut out = format!("static const unsigned int {name}[] = {{\n");
    for (index, word) in words.iter().enumerate() {
        if index % 16 == 0 {
            out.push_str("  ");
        }
        out.push_str(&format!("{word},"));
        if index % 16 == 15 || index + 1 == words.len() {
            out.push('\n');
        }
    }
    out.push_str("};\n");
    out
}

fn assemble(
    state: &EmitState,
    sprite_palette: &[u8; 16],
    background_palette: &[u8; 16],
    scene: sms_art::Background,
    authored_stage: bool,
) -> Result<String, Vec<String>> {
    let mut tiles = scene.tiles;
    // O modo alto ignora o bit 0. append_sprite_tiles alinha o par 8×16
    // e devolve o índice absoluto. Células iguais compartilham o par.
    let (saci_frames, whirl_frames) = sms_art::append_sprite_tiles(&mut tiles);
    if tiles.len() / 32 > 256 {
        return Err(vec![format!(
            "Master System: cenário e sprites pedem {} tiles do banco de 256.",
            tiles.len() / 32
        )]);
    }
    let mut source = String::from(
        "/* Saci do Vento — Master System, Experimental. */\n\
         #include \"SMSlib.h\"\n\
         /* Cabeçalho de exportação em 0x7FF0. O nibble alto 4 é o Master System\n\
            que o Studio já reconhece em has_master_system_header. O makesms\n\
            preenche o checksum. Sem isto o cartucho de 16 KiB não arranca. */\n\
         SMS_EMBED_SEGA_ROM_HEADER(0, 0);\n\n",
    );
    source.push_str(&c_bytes("sms_pal_sprite", sprite_palette));
    source.push_str(&c_bytes("sms_pal_bg", background_palette));
    source.push_str(&c_bytes("sms_tiles", &tiles));
    source.push_str(&c_words("sms_names", &scene.names));
    source.push_str("static unsigned int sms_pressed;\nstatic unsigned int sms_held;\n");
    source.push_str("static unsigned char sms_anim_tick;\nstatic unsigned char sms_whirl_anim;\n");
    for sprite in &state.sprites {
        if sprite.sheet == SaciSheet::Whirl {
            continue;
        }
        source.push_str(&format!(
            "static unsigned char {v}_anim;\n",
            v = sprite.var_name
        ));
    }
    for sprite in &state.sprites {
        source.push_str(&format!(
            "static int {v}_x = {x};\nstatic int {v}_y = {y};\nstatic unsigned char {v}_visible = 1;\n",
            v = sprite.var_name,
            x = sprite.x,
            y = sprite.y
        ));
    }
    for body in &state.physics {
        source.push_str(&format!(
            "static int {v}_vel_x = 0;\nstatic int {v}_vel_y = 0;\nstatic unsigned char {v}_on_ground = 1;\n",
            v = body.var_name
        ));
    }
    source.push_str(
        "\nstatic unsigned char sms_touch(int ax, int ay, int aw, int ah, int bx, int by, int bw, int bh) {\n\
           return (ax < bx + bw) && (bx < ax + aw) && (ay < by + bh) && (by < ay + ah);\n}\n\n",
    );
    source.push_str("void main(void) {\n");
    source.push_str("  SMS_init();\n  SMS_useFirstHalfTilesforSprites(1);\n  SMS_setSpriteMode(SPRITEMODE_TALL);\n");
    source.push_str("  SMS_loadBGPalette(sms_pal_bg);\n  SMS_loadSpritePalette(sms_pal_sprite);\n  SMS_setBackdropColor(0);\n");
    source.push_str("  SMS_loadTiles(sms_tiles, 0, sizeof(sms_tiles));\n  SMS_loadTileMapArea(0, 0, sms_names, 32, 24);\n  SMS_displayOn();\n");
    for note in &state.notes {
        source.push_str(&format!("  {note}\n"));
    }
    source.push_str("  while (1) {\n    sms_pressed = SMS_getKeysPressed();\n    sms_held = SMS_getKeysHeld();\n");
    source.push_str(&state.frame);
    // Cenas autorais usam a mesma escala de velocidade do SGDK/PVSnesLib.
    let step = if authored_stage { " / 16" } else { "" };
    for body in &state.physics {
        let var_name = &body.var_name;
        if body.gravity {
            source.push_str(&format!(
                "    if (!{var_name}_on_ground) {var_name}_vel_y += {g};\n",
                g = body.gravity_strength
            ));
        }
        source.push_str(&format!(
            "    if ({var_name}_vel_x > {max}) {var_name}_vel_x = {max};\n    if ({var_name}_vel_x < -{max}) {var_name}_vel_x = -{max};\n    if ({var_name}_vel_y > {maxy}) {var_name}_vel_y = {maxy};\n    if ({var_name}_vel_y < -{maxy}) {var_name}_vel_y = -{maxy};\n",
            max = body.max_velocity_x,
            maxy = body.max_velocity_y
        ));
        if body.friction > 0 {
            source.push_str(&format!(
                "    if ({var_name}_vel_x > 0) {{ {var_name}_vel_x -= {f}; if ({var_name}_vel_x < 0) {var_name}_vel_x = 0; }}\n    if ({var_name}_vel_x < 0) {{ {var_name}_vel_x += {f}; if ({var_name}_vel_x > 0) {var_name}_vel_x = 0; }}\n",
                f = body.friction
            ));
        }
        let height = state
            .sprites
            .iter()
            .find(|sprite| sprite.var_name == *var_name)
            .map(|sprite| sprite.height)
            .unwrap_or(16);
        let floor = body.floor_y.unwrap_or_else(|| standing_top(height));
        source.push_str(&format!(
            "    {var_name}_x += {var_name}_vel_x{step};\n    {var_name}_y += {var_name}_vel_y{step};\n    if ({var_name}_y >= {floor}) {{ {var_name}_y = {floor}; {var_name}_vel_y = 0; {var_name}_on_ground = 1; }} else {{ {var_name}_on_ground = 0; }}\n",
        ));
    }
    let bodies: Vec<&SpriteRec> = state
        .sprites
        .iter()
        .filter(|sprite| {
            state
                .physics
                .iter()
                .any(|body| body.var_name == sprite.var_name)
        })
        .collect();
    let loose: Vec<&SpriteRec> = state
        .sprites
        .iter()
        .filter(|sprite| {
            state
                .physics
                .iter()
                .all(|body| body.var_name != sprite.var_name)
        })
        .collect();
    if !authored_stage && !bodies.is_empty() && !loose.is_empty() {
        source.push_str("    /* gancho de toque: sprite sem física some ao cruzar o corpo com física. Não é dano nem golpe. */\n");
        for item in &loose {
            for body in &bodies {
                source.push_str(&format!(
                    "    if ({item}_visible && {body}_visible && sms_touch({item}_x, {item}_y, {iw}, {ih}, {body}_x, {body}_y, {bw}, {bh})) {item}_visible = 0;\n",
                    item = item.var_name,
                    body = body.var_name,
                    iw = item.width,
                    ih = item.height,
                    bw = body.width,
                    bh = body.height
                ));
            }
        }
    }
    // 0 em pé, 1 piscar, 2 agachar, 3 pé no ar. sprite_move não grava vel_x.
    source.push_str("    sms_anim_tick++;\n    sms_whirl_anim = (sms_anim_tick & 8) ? 1 : 0;\n");
    for body in &state.physics {
        let Some(sprite) = state
            .sprites
            .iter()
            .find(|sprite| sprite.var_name == body.var_name)
        else {
            continue;
        };
        if sprite.sheet == SaciSheet::Whirl {
            continue;
        }
        let var_name = &body.var_name;
        source.push_str(&format!(
            "    if (!{var_name}_on_ground) {var_name}_anim = 3;\n    else if (sms_held & (PORT_A_KEY_LEFT | PORT_A_KEY_RIGHT)) {var_name}_anim = (sms_anim_tick & 8) ? 2 : 3;\n    else {var_name}_anim = ((sms_anim_tick & 63) < 8) ? 1 : 0;\n"
        ));
    }
    source.push_str("    SMS_initSprites();\n");
    for sprite in &state.sprites {
        let whirl = sprite.sheet == SaciSheet::Whirl;
        let frames = if whirl { &whirl_frames } else { &saci_frames };
        let anim = if whirl {
            "sms_whirl_anim".to_string()
        } else {
            format!("{}_anim", sprite.var_name)
        };
        for (index, cells) in frames.iter().enumerate() {
            for cell in cells {
                source.push_str(&format!(
                    "    if ({v}_visible && {anim} == {index}) SMS_addSpriteClipping({v}_x + {dx}, {v}_y + {dy}, {tile});\n",
                    v = sprite.var_name,
                    anim = anim,
                    index = index,
                    dx = cell.dx,
                    dy = cell.dy,
                    tile = cell.tile_offset
                ));
            }
        }
    }
    source.push_str("    SMS_copySpritestoSAT();\n    SMS_waitForVBlank();\n  }\n}\n");
    Ok(source)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ugdm::components::{Components, LogicComponent, PhysicsComponent, SpriteComponent};
    use crate::ugdm::entities::{Entity, Resolution, Scene, Transform};

    fn project() -> Project {
        Project {
            rds_version: "1.0.0".into(),
            schema_version: crate::ugdm::entities::CURRENT_SCHEMA_VERSION.into(),
            name: "Saci do Vento".into(),
            target: "sms".into(),
            resolution: Resolution {
                width: 256,
                height: 192,
            },
            fps: 60,
            palette_mode: "2x16-rgb222".into(),
            entry_scene: "scenes/main.json".into(),
            build: None,
            settings: Default::default(),
            template_metadata: None,
        }
    }

    fn sprite(
        id: &str,
        asset: &str,
        x: i32,
        y: i32,
        physics: bool,
        graph: Option<String>,
    ) -> Entity {
        Entity {
            entity_id: id.into(),
            display_name: None,
            prefab: None,
            transform: Transform { x, y },
            components: Components {
                sprite: Some(SpriteComponent {
                    asset: asset.into(),
                    frame_width: 32,
                    frame_height: 48,
                    pivot: None,
                    palette_slot: 0,
                    animations: Default::default(),
                    priority: "foreground".into(),
                    meta_sprite: false,
                    commands: Vec::new(),
                }),
                physics: physics.then(|| PhysicsComponent {
                    gravity: true,
                    gravity_strength: 1,
                    max_velocity: None,
                    friction: 0,
                    bounce: 0,
                }),
                logic: graph.map(|graph| LogicComponent {
                    graph: Some(graph),
                    ..LogicComponent::default()
                }),
                ..Components::default()
            },
        }
    }

    fn scene(vy: i32) -> Scene {
        let graph = serde_json::json!({
            "version": 1,
            "nodes": [
                { "id": "hop", "type": "event_update", "label": "Hop", "x": 0, "y": 0, "params": {} },
                { "id": "press", "type": "input_pressed", "label": "Press", "x": 0, "y": 0, "params": { "pad": "JOY_1", "button": "BUTTON_B" } },
                { "id": "ground", "type": "condition_on_ground", "label": "Ground", "x": 0, "y": 0, "params": { "target": "saci" } },
                { "id": "jump", "type": "set_velocity", "label": "Jump", "x": 0, "y": 0, "params": { "target": "saci", "vx": 0, "vy": vy } }
            ],
            "edges": [
                { "id": "e1", "fromNode": "hop", "fromPort": "exec", "toNode": "press", "toPort": "exec" },
                { "id": "e2", "fromNode": "press", "fromPort": "exec", "toNode": "ground", "toPort": "exec" },
                { "id": "e3", "fromNode": "ground", "fromPort": "true", "toNode": "jump", "toPort": "exec" }
            ]
        })
        .to_string();
        Scene {
            scene_id: "main".into(),
            schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.into()),
            display_name: None,
            background_layers: Vec::new(),
            entities: vec![sprite(
                "saci",
                "assets/sprites/saci.ppm",
                32,
                160,
                true,
                Some(graph),
            )],
            palettes: Vec::new(),
            retrofx: None,
            collision_map: None,
            layers: None,
        }
    }

    fn emit(scene: &Scene) -> Result<String, Vec<String>> {
        emit_c(Path::new("."), &generate_ast(&project(), scene), scene)
    }

    #[test]
    fn refuses_to_fill_a_gap_in_the_authored_floor() {
        let mut room = scene(-6);
        let mut data = vec![0; 32 * 24];
        data[20 * 32..].fill(1);
        room.collision_map = Some(crate::ugdm::entities::CollisionMap {
            tile_width: 8,
            tile_height: 8,
            width: 32,
            height: 24,
            data,
            materials: vec![],
        });
        assert_eq!(flat_floor(&room), Ok(Some(160)));
        emit(&room).expect("continuous floor");
        for row in 20..24 {
            room.collision_map.as_mut().unwrap().data[row * 32 + 12] = 0;
        }
        let errors = emit(&room).expect_err("a gap must stay open");
        assert_eq!(errors, flat_floor(&room).unwrap_err());
        assert!(errors[0].contains("vãos"));
    }

    #[test]
    fn sheet_identity_comes_from_the_asset_even_when_the_actor_name_matches_a_template() {
        let mut room = scene(-6);
        let actor = &mut room.entities[0];
        actor.components.sprite.as_mut().unwrap().asset = "assets/sprites/novo.png".into();
        let errors = emit(&room).expect_err("arte própria não pode virar a arte embutida");
        assert!(errors
            .iter()
            .any(|error| error.contains("sprite.asset") && error.contains("novo.png")));
        room.entities[0].components.sprite.as_mut().unwrap().asset =
            "assets/sprites/saci_portable.png".into();
        room.entities.push(sprite(
            "outro_redemoinho",
            "assets/sprites/saci.ppm",
            80,
            120,
            false,
            None,
        ));
        let code = emit(&room).unwrap();
        assert!(code.contains("spr_outro_redemoinho_anim == 3"));
    }

    #[test]
    fn directional_control_reaches_the_correct_pad_and_reports_unavailable_options() {
        for (joy, port) in [("JOY_1", "A"), ("JOY_2", "B")] {
            let mut room = scene(-6);
            let mut graph = serde_json::json!({
                "version":1,
                "nodes":[
                    {"id":"tick","type":"event_update"},
                    {"id":"held","type":"input_held","params":{"pad":joy,"button":"BUTTON_LEFT"}},
                    {"id":"walk","type":"sprite_move","params":{"target":"self","dx":-2,"dy":0}}
                ],
                "edges":[
                    {"fromNode":"tick","fromPort":"exec","toNode":"held"},
                    {"fromNode":"held","fromPort":"exec","toNode":"walk"}
                ]
            });
            room.entities[0].components.logic.as_mut().unwrap().graph = Some(graph.to_string());
            assert!(
                crate::compiler::platform_support::scene_support_issues("sms", &room).is_empty()
            );
            let code = emit(&room).expect("controle horizontal");
            assert!(code.contains(&format!("sms_held & PORT_{port}_KEY_LEFT")));
            assert!(code.contains("spr_saci_x += -2;"));
            graph["nodes"][2]["params"]["face_direction"] = serde_json::json!(1);
            room.entities[0].components.logic.as_mut().unwrap().graph = Some(graph.to_string());
            let errors = emit(&room).expect_err("inversão sem suporte");
            assert!(
                errors.iter().any(
                    |e| e.contains("saci → walk (sprite_move)") && e.contains("face_direction")
                ),
                "{errors:?}"
            );
        }
    }

    #[test]
    fn jump_literal_changes_the_emitted_c() {
        let low = emit(&scene(-6)).expect("emit -6");
        let high = emit(&scene(-4)).expect("emit -4");
        assert!(low.contains("spr_saci_vel_y = -6;"), "{low}");
        assert!(high.contains("spr_saci_vel_y = -4;"), "{high}");
        assert!(!high.contains("spr_saci_vel_y = -6;"), "{high}");
        assert!(low.contains("spr_saci_vel_y += 1;"), "{low}");
        assert!(low.contains("PORT_A_KEY_1"), "{low}");
        assert!(low.contains("SMS_EMBED_SEGA_ROM_HEADER(0, 0)"), "{low}");
        assert!(low.contains("spr_saci_y >= 128"), "{low}");
        assert!(
            low.contains("SMS_loadTileMapArea(0, 0, sms_names, 32, 24)"),
            "{low}"
        );
        assert!(
            low.contains("SMS_addSpriteClipping(spr_saci_x + 8, spr_saci_y + 16,"),
            "{low}"
        );
        assert!(
            low.contains("SMS_addSpriteClipping(spr_saci_x + 24, spr_saci_y + 32,"),
            "{low}"
        );
        assert!(low.contains("spr_saci_anim = 3"), "{low}");
        assert!(low.contains("sms_whirl_anim"), "{low}");
        assert!(!low.contains("malloc"), "{low}");
        assert!(!low.contains("-D"), "{low}");
    }

    #[test]
    fn megadrive_plane_and_dma_are_errors() {
        let mut ast = generate_ast(&project(), &scene(-6));
        ast.nodes.push(AstNode::DrawTilemap {
            resource_name: "fundo".into(),
            x: 0,
            y: 0,
            scroll_x: 0,
            scroll_y: 0,
            plane: Some("BG_B".into()),
            priority_high: false,
            priority_regions: Vec::new(),
        });
        let errors = emit_c(Path::new("."), &ast, &scene(-6)).expect_err("BG_B");
        assert!(
            errors.iter().any(|error| error.contains("BG_B")),
            "{errors:?}"
        );

        let mut dma = scene(-6);
        dma.entities[0].components.logic = Some(LogicComponent {
            graph: Some(
                serde_json::json!({
                    "version": 1,
                    "nodes": [
                        { "id": "dma", "type": "event_dma_done", "label": "DMA", "x": 0, "y": 0, "params": {} }
                    ],
                    "edges": []
                })
                .to_string(),
            ),
            ..LogicComponent::default()
        });
        let errors = emit(&dma).expect_err("dma");
        assert!(
            errors.iter().any(|error| error.contains("event_dma_done")),
            "{errors:?}"
        );
    }
}
