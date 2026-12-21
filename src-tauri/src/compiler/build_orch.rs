use std::collections::HashSet;
use std::ffi::OsString;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::process::Command;

use crate::compiler::ast_generator::{
    collect_bgm_tracks, collect_sfx_resources, collect_tilemap_assets, generate_ast,
    generate_ast_with_prefabs, AstOutput, SpriteAsset, TilemapAsset,
};
use crate::compiler::build_provenance::{
    attach_rom_artifact, build_source_map, serialize_source_map, BuildSourceMap,
    SOURCE_MAP_FILE_NAME,
};
use crate::compiler::sgdk_emitter::{
    emit_sgdk_with_video, sprite_resource_pages, SGDK_SPRITE_CANVAS_MAX_PIXELS,
};
use crate::compiler::snes_emitter::emit_snes_with_collision;
use crate::core::diagnostics::{build_diagnostics_from_log, ActionableDiagnostic};
use crate::core::project_mgr::{
    load_project, load_scene, resolve_prefabs, target_spec, TargetSpec,
};
use crate::hardware::md_profile;
use crate::hardware::snes_profile;
use crate::ugdm::entities::{Entity, Project, Scene};

#[derive(Debug, serde::Serialize, Clone)]
pub struct BuildLogLine {
    pub level: String,
    pub message: String,
}

#[derive(Debug, serde::Serialize, Clone)]
pub struct BuildResult {
    pub ok: bool,
    pub rom_path: String,
    pub log: Vec<BuildLogLine>,
    pub diagnostics: Vec<ActionableDiagnostic>,
    pub source_map_path: Option<String>,
    pub build_source_map: Option<BuildSourceMap>,
    /// Vinculo execucao -> projeto desta ROM (`retrodev.runtime_link/v1`, Experimental).
    #[serde(default)]
    pub runtime_link: Option<crate::compiler::runtime_link::RuntimeLink>,
}

#[derive(Debug, serde::Serialize, Clone)]
pub struct MultiTargetBuildEntry {
    pub target: String,
    pub ok: bool,
    pub rom_path: String,
    pub rom_size_bytes: u64,
    pub warnings: Vec<String>,
    pub errors: Vec<String>,
    pub log: Vec<BuildLogLine>,
    pub diagnostics: Vec<ActionableDiagnostic>,
    pub source_map_path: Option<String>,
    pub build_source_map: Option<BuildSourceMap>,
}

#[derive(Debug, serde::Serialize, Clone)]
pub struct MultiTargetBuildResult {
    pub ok: bool,
    pub results: Vec<MultiTargetBuildEntry>,
}

#[derive(Debug, Clone, Default)]
pub struct BuildEnvironment {
    pub sgdk_root: Option<PathBuf>,
    pub sgdk_make_program: Option<PathBuf>,
    pub pvsneslib_root: Option<PathBuf>,
    pub pvsneslib_make_program: Option<PathBuf>,
    pub pvsneslib_bash_program: Option<PathBuf>,
    pub disable_auto_detect: bool,
}

impl BuildEnvironment {
    pub fn detect() -> Self {
        let sgdk_root = detect_root("SGDK_ROOT", "sgdk");
        let pvsneslib_root = detect_root("PVSNESLIB_HOME", "pvsneslib");
        Self {
            sgdk_make_program: sgdk_root.as_deref().and_then(detect_make_program),
            pvsneslib_make_program: pvsneslib_root.as_deref().and_then(detect_make_program),
            pvsneslib_bash_program: detect_bash_program(),
            sgdk_root,
            pvsneslib_root,
            disable_auto_detect: false,
        }
    }
}

#[derive(Debug, Clone)]
struct EmitArtifacts {
    main_c: String,
    resources_res: String,
}

#[derive(Debug, Clone)]
struct BuildWorkspace {
    root: PathBuf,
    out_dir: PathBuf,
    source_map_path: PathBuf,
}

#[derive(Debug, Clone)]
struct Toolchain {
    root: PathBuf,
    make_program: PathBuf,
    bash_program: Option<PathBuf>,
}

#[derive(Debug, Clone)]
struct SgdkCompatibilityProfile {
    scene: Scene,
    active_sprite_count: usize,
    culled_sprite_count: usize,
}

/// Remove ROMs deixadas por builds anteriores em `build/<target>/out`.
fn remove_stale_rom_artifacts(project_dir: &Path, target: &str) -> usize {
    let out = project_dir.join("build").join(target).join("out");
    let Ok(entries) = std::fs::read_dir(&out) else {
        return 0;
    };
    entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            matches!(
                path.extension()
                    .and_then(|ext| ext.to_str())
                    .map(str::to_ascii_lowercase)
                    .as_deref(),
                Some("bin" | "sfc" | "smc" | "md" | "gen")
            )
        })
        .filter(|path| std::fs::remove_file(path).is_ok())
        .count()
}

fn failed_build_result(
    target: &str,
    log: Vec<BuildLogLine>,
    evidence_path: Option<&Path>,
) -> BuildResult {
    let diagnostics = build_diagnostics_from_log(target, &log, evidence_path);
    BuildResult {
        ok: false,
        rom_path: String::new(),
        log,
        diagnostics,
        source_map_path: None,
        build_source_map: None,
        runtime_link: None,
    }
}

fn successful_build_result(
    rom_path: PathBuf,
    log: Vec<BuildLogLine>,
    source_map_path: Option<&Path>,
    build_source_map: Option<BuildSourceMap>,
    runtime_link: Option<crate::compiler::runtime_link::RuntimeLink>,
) -> BuildResult {
    BuildResult {
        ok: true,
        rom_path: rom_path.to_string_lossy().to_string(),
        log,
        diagnostics: Vec::new(),
        source_map_path: source_map_path.map(|path| path.to_string_lossy().to_string()),
        build_source_map,
        runtime_link,
    }
}

fn build_evidence_path(
    project_dir: &Path,
    project: &Project,
    target: TargetSpec,
) -> Option<PathBuf> {
    let output_root = project
        .build
        .as_ref()
        .map(|build| build.output_dir.as_str())
        .unwrap_or("build/");
    sanitize_build_output_dir(output_root)
        .ok()
        .map(|root| project_dir.join(root).join(target.target))
}

fn is_sgdk_compatibility_source(source_kind: Option<&str>) -> bool {
    matches!(source_kind, Some("external_sgdk") | Some("imported_sgdk"))
}

fn build_sgdk_compatibility_profile(
    project_dir: &Path,
    scene: &Scene,
    source_kind: Option<&str>,
    video: md_profile::MdVideoProfile,
) -> Option<SgdkCompatibilityProfile> {
    if !is_sgdk_compatibility_source(source_kind) {
        return None;
    }

    let sprite_count = scene
        .entities
        .iter()
        .filter(|entity| entity.components.sprite.is_some())
        .count();

    let sprite_profiles = if sprite_count == 0 {
        vec![SgdkCompatibilityProfile {
            scene: scene.clone(),
            active_sprite_count: 0,
            culled_sprite_count: 0,
        }]
    } else {
        let conservative_window = video.scanline_limit as usize;
        let initial_limit = sprite_count.min(conservative_window.max(1));
        let mut limits = vec![initial_limit, 16, 8, 4, 1];
        limits.retain(|limit| *limit > 0 && *limit <= sprite_count);
        limits.sort_unstable_by(|a, b| b.cmp(a));
        limits.dedup();
        limits
            .into_iter()
            .map(|limit| cull_sgdk_scene_to_active_sprite_window(scene, limit))
            .collect::<Vec<_>>()
    };

    let tile_budgets = [1024usize, 768, 512, 256, 128, 64, 32, 16];

    let mut fallback = None;
    for sprite_profile in sprite_profiles {
        for max_unique_tiles in tile_budgets {
            let candidate = SgdkCompatibilityProfile {
                scene: limit_sgdk_tilemap_residency(
                    &limit_sgdk_sprite_frame_dimensions(&sprite_profile.scene),
                    max_unique_tiles,
                ),
                active_sprite_count: sprite_profile.active_sprite_count,
                culled_sprite_count: sprite_profile.culled_sprite_count,
            };
            let fatal_count = md_profile::validate_scene_with_video(
                &candidate.scene,
                source_kind,
                video,
                Some(project_dir),
            )
            .into_iter()
            .filter(|error| error.is_fatal)
            .count();
            if fatal_count == 0 {
                return Some(candidate);
            }
            fallback = Some(candidate);
        }
    }

    fallback
}

fn limit_sgdk_sprite_frame_dimensions(scene: &Scene) -> Scene {
    let mut transformed = scene.clone();
    for entity in &mut transformed.entities {
        let Some(sprite) = entity.components.sprite.as_mut() else {
            continue;
        };
        sprite.frame_width = clamp_sgdk_sprite_frame_dimension(sprite.frame_width);
        sprite.frame_height = clamp_sgdk_sprite_frame_dimension(sprite.frame_height);
    }
    transformed
}

fn clamp_sgdk_sprite_frame_dimension(value: u32) -> u32 {
    value.clamp(8, 128) / 8 * 8
}

fn limit_sgdk_tilemap_residency(scene: &Scene, max_unique_tiles: usize) -> Scene {
    let mut transformed = scene.clone();
    for entity in &mut transformed.entities {
        let Some(tilemap) = entity.components.tilemap.as_mut() else {
            continue;
        };
        if tilemap.cells.is_empty() {
            continue;
        }
        let mut unique = tilemap
            .cells
            .iter()
            .copied()
            .filter(|cell| *cell > 0)
            .collect::<Vec<_>>();
        unique.sort_unstable();
        unique.dedup();
        if unique.len() <= max_unique_tiles {
            continue;
        }
        let keep = unique
            .into_iter()
            .take(max_unique_tiles)
            .collect::<std::collections::HashSet<_>>();
        for cell in &mut tilemap.cells {
            if *cell > 0 && !keep.contains(cell) {
                *cell = 0;
            }
        }
    }
    transformed
}

fn cull_sgdk_scene_to_active_sprite_window(
    scene: &Scene,
    active_limit: usize,
) -> SgdkCompatibilityProfile {
    let mut ranked = scene
        .entities
        .iter()
        .enumerate()
        .filter(|(_, entity)| entity.components.sprite.is_some())
        .map(|(index, entity)| (index, sgdk_compatibility_sprite_score(index, entity)))
        .collect::<Vec<_>>();
    ranked.sort_by(|left, right| right.1.cmp(&left.1).then_with(|| left.0.cmp(&right.0)));

    let mut kept_indices = ranked
        .iter()
        .take(active_limit)
        .map(|(index, _)| *index)
        .collect::<Vec<_>>();
    kept_indices.sort_unstable();

    let mut transformed = scene.clone();
    transformed.entities = scene
        .entities
        .iter()
        .enumerate()
        .filter(|(index, entity)| {
            entity.components.sprite.is_none() || kept_indices.binary_search(index).is_ok()
        })
        .map(|(_, entity)| entity.clone())
        .collect();

    SgdkCompatibilityProfile {
        scene: transformed,
        active_sprite_count: kept_indices.len(),
        culled_sprite_count: ranked.len().saturating_sub(kept_indices.len()),
    }
}

fn sgdk_compatibility_sprite_score(index: usize, entity: &Entity) -> i32 {
    let mut score = 10_000i32.saturating_sub(index as i32);
    let id = entity.entity_id.to_ascii_lowercase();
    let name = entity
        .display_name
        .as_deref()
        .unwrap_or("")
        .to_ascii_lowercase();

    if entity.components.input.is_some() {
        score += 5_000;
    }
    if id.contains("player") || id.contains("hero") || name.contains("player") {
        score += 4_000;
    }
    if entity.components.logic.is_some() {
        score += 2_000;
    }
    if entity.components.collision.is_some() {
        score += 1_000;
    }
    if let Some(sprite) = entity.components.sprite.as_ref() {
        let priority = sprite.priority.to_ascii_lowercase();
        if priority.contains("hud") || priority.contains("ui") || priority.contains("overlay") {
            score += 1_500;
        }
        if priority == "foreground" {
            score += 750;
        }
    }
    if entity.transform.x >= -32
        && entity.transform.x <= md_profile::MD_RESOLUTION_W as i32
        && entity.transform.y >= -32
        && entity.transform.y <= md_profile::MD_RESOLUTION_H as i32
    {
        score += 500;
    }

    score
}

pub fn run_build<F>(project_dir: &Path, on_log: F) -> BuildResult
where
    F: Fn(BuildLogLine),
{
    let environment = BuildEnvironment::detect();
    run_build_with_environment(project_dir, &environment, on_log)
}

pub fn run_build_with_environment<F>(
    project_dir: &Path,
    environment: &BuildEnvironment,
    on_log: F,
) -> BuildResult
where
    F: Fn(BuildLogLine),
{
    let mut log = Vec::new();

    macro_rules! emit {
        ($level:expr, $message:expr) => {{
            let entry = BuildLogLine {
                level: $level.to_string(),
                message: $message.to_string(),
            };
            on_log(entry.clone());
            log.push(entry);
        }};
    }

    emit!(
        "info",
        format!("Carregando projeto em: {}", project_dir.display())
    );

    let project = match load_project(project_dir) {
        Ok(project) => project,
        Err(error) => {
            emit!("error", format!("Falha ao carregar project.rds: {}", error));
            return failed_build_result("project", log, Some(project_dir));
        }
    };

    let mut result =
        run_build_for_project_with_environment(project_dir, &project, environment, on_log);
    let mut combined_log = log;
    combined_log.append(&mut result.log);
    result.log = combined_log;
    result
}

/// R3-09/T6: validates a transient "test this scene" intent. Only a relative scene path
/// inside the project that loads is accepted; the override never touches `project.rds`.
pub fn validate_test_scene(project_dir: &Path, scene_path: &str) -> Result<String, String> {
    let trimmed = scene_path.trim().replace('\\', "/");
    if trimmed.is_empty() {
        return Err("cena de teste vazia".to_string());
    }
    let candidate = Path::new(&trimmed);
    if candidate.is_absolute()
        || candidate
            .components()
            .any(|part| !matches!(part, std::path::Component::Normal(_)))
    {
        return Err(format!("cena de teste fora do projeto: '{trimmed}'"));
    }
    load_scene(project_dir, &trimmed)
        .map_err(|error| format!("cena de teste '{trimmed}' invalida: {error}"))?;
    Ok(trimmed)
}

/// Same pipeline as [`run_build_with_environment`], with an optional transient entry scene.
pub fn run_build_with_test_scene<F>(
    project_dir: &Path,
    test_scene: Option<&str>,
    environment: &BuildEnvironment,
    on_log: F,
) -> BuildResult
where
    F: Fn(BuildLogLine),
{
    let Some(requested) = test_scene else {
        return run_build_with_environment(project_dir, environment, on_log);
    };
    let mut log = Vec::new();
    macro_rules! emit {
        ($level:expr, $message:expr) => {{
            let entry = BuildLogLine {
                level: $level.to_string(),
                message: $message.to_string(),
            };
            on_log(entry.clone());
            log.push(entry);
        }};
    }
    let mut project = match load_project(project_dir) {
        Ok(project) => project,
        Err(error) => {
            emit!("error", format!("Falha ao carregar project.rds: {}", error));
            return failed_build_result("project", log, Some(project_dir));
        }
    };
    let scene = match validate_test_scene(project_dir, requested) {
        Ok(scene) => scene,
        Err(error) => {
            emit!(
                "error",
                format!("Inicio de teste recusado: {error}. Nada foi executado.")
            );
            return failed_build_result("project", log, Some(project_dir));
        }
    };
    if scene == project.entry_scene.replace('\\', "/") {
        emit!("info", format!("Inicio de teste: '{scene}' ja e a entrada do projeto (mesmo resultado do teste normal)."));
    } else {
        emit!("info", format!("Inicio de teste: cena '{scene}' pela sua entrada, so nesta ROM de teste (entrada do projeto '{}' inalterada).", project.entry_scene));
        project.entry_scene = scene;
    }
    let mut result =
        run_build_for_project_with_environment(project_dir, &project, environment, on_log);
    let mut combined = log;
    combined.append(&mut result.log);
    result.log = combined;
    result
}

pub fn run_build_multi_target<F>(
    project_dir: &Path,
    targets: &[String],
    on_log: F,
) -> MultiTargetBuildResult
where
    F: Fn(BuildLogLine),
{
    let environment = BuildEnvironment::detect();
    run_build_multi_target_with_environment(project_dir, targets, &environment, on_log)
}

pub fn run_build_multi_target_with_environment<F>(
    project_dir: &Path,
    targets: &[String],
    environment: &BuildEnvironment,
    on_log: F,
) -> MultiTargetBuildResult
where
    F: Fn(BuildLogLine),
{
    let mut log = Vec::new();

    macro_rules! emit {
        ($level:expr, $message:expr) => {{
            let entry = BuildLogLine {
                level: $level.to_string(),
                message: $message.to_string(),
            };
            on_log(entry.clone());
            log.push(entry);
        }};
    }

    emit!(
        "info",
        format!("Carregando projeto em: {}", project_dir.display())
    );

    let project = match load_project(project_dir) {
        Ok(project) => project,
        Err(error) => {
            emit!("error", format!("Falha ao carregar project.rds: {}", error));
            let diagnostics = build_diagnostics_from_log("project", &log, Some(project_dir));
            return MultiTargetBuildResult {
                ok: false,
                results: vec![MultiTargetBuildEntry {
                    target: "load_project".to_string(),
                    ok: false,
                    rom_path: String::new(),
                    rom_size_bytes: 0,
                    warnings: Vec::new(),
                    errors: vec![format!("Falha ao carregar project.rds: {}", error)],
                    log,
                    diagnostics,
                    source_map_path: None,
                    build_source_map: None,
                }],
            };
        }
    };

    let mut results = Vec::new();

    for target_name in targets {
        emit!(
            "info",
            format!("Iniciando build para target '{}'.", target_name)
        );

        let entry = match project_with_target_override(&project, target_name) {
            Ok(project_override) => {
                let prefixed_result = run_build_for_project_with_environment(
                    project_dir,
                    &project_override,
                    environment,
                    |line| {
                        on_log(BuildLogLine {
                            level: line.level.clone(),
                            message: format!("[{}] {}", target_name, line.message),
                        });
                    },
                );

                build_entry_from_result(target_name, prefixed_result)
            }
            Err(error) => {
                let entry_log = vec![BuildLogLine {
                    level: "error".to_string(),
                    message: format!("[{}] target override invalido: {}", target_name, error),
                }];
                let diagnostics =
                    build_diagnostics_from_log(target_name, &entry_log, Some(project_dir));
                MultiTargetBuildEntry {
                    target: target_name.clone(),
                    ok: false,
                    rom_path: String::new(),
                    rom_size_bytes: 0,
                    warnings: Vec::new(),
                    errors: vec![error],
                    log: entry_log,
                    diagnostics,
                    source_map_path: None,
                    build_source_map: None,
                }
            }
        };

        results.push(entry);
    }

    MultiTargetBuildResult {
        ok: !results.is_empty() && results.iter().all(|entry| entry.ok),
        results,
    }
}

fn run_build_for_project_with_environment<F>(
    project_dir: &Path,
    project: &Project,
    environment: &BuildEnvironment,
    on_log: F,
) -> BuildResult
where
    F: Fn(BuildLogLine),
{
    let mut log = Vec::new();

    macro_rules! emit {
        ($level:expr, $message:expr) => {{
            let entry = BuildLogLine {
                level: $level.to_string(),
                message: $message.to_string(),
            };
            on_log(entry.clone());
            log.push(entry);
        }};
    }

    let target = match target_spec(&project.target) {
        Ok(target) => target,
        Err(error) => {
            emit!("error", error.to_string());
            return failed_build_result(&project.target, log, Some(project_dir));
        }
    };

    emit!(
        "info",
        format!(
            "Projeto '{}' carregado. Target: {}",
            project.name, project.target
        )
    );

    if target.target == "sms" {
        let output = crate::compiler::sms_emitter::build_authored(project_dir, project);
        for (level, message) in &output.log {
            emit!(level, message);
        }
        return if output.ok {
            successful_build_result(PathBuf::from(&output.rom_path), log, None, None, None)
        } else {
            let mut result = failed_build_result(target.target, log, Some(project_dir));
            result.diagnostics = output
                .diagnostics
                .into_iter()
                .chain(result.diagnostics)
                .collect();
            result
        };
    }

    let legacy_host_root = match legacy_sgdk_host_root(project_dir, project) {
        Ok(root) => root,
        Err(error) => {
            emit!("error", error);
            return failed_build_result(target.target, log, Some(project_dir));
        }
    };

    if let Some(host_root) = legacy_host_root {
        if target.target != "megadrive" {
            emit!(
                "error",
                "Projetos SGDK legados em modo overlay suportam apenas build Mega Drive."
            );
            return failed_build_result(target.target, log, Some(project_dir));
        }

        if !host_root.is_dir() {
            emit!(
                "error",
                format!(
                    "Raiz do projeto SGDK legado nao encontrada: {}",
                    host_root.display()
                )
            );
            return failed_build_result(target.target, log, Some(&host_root));
        }

        let diverged = diverged_overlay_assets(project_dir, &host_root);
        if !diverged.is_empty() {
            for (destination, source) in &diverged {
                emit!(
                    "error",
                    format!(
                        "Asset '{destination}' foi alterado no Studio mas nao e o arquivo consumido pelo C ('{source}'); a edicao seria ignorada."
                    )
                );
            }
            emit!(
                "error",
                "Build recusado: edicoes do Studio desvinculadas da raiz C original."
            );
            return failed_build_result(target.target, log, Some(&host_root));
        }

        let edited_sources =
            match crate::core::sgdk_c_graph::edited_c_sources(&host_root, project_dir) {
                Ok(edited) => edited,
                Err(error) => {
                    emit!("error", error);
                    return failed_build_result(target.target, log, Some(&host_root));
                }
            };
        let wrapper_bridge = if find_makefile(&host_root).is_none() {
            find_sgdkforge_wrapper_bridge(&host_root)
        } else {
            None
        };
        let staged = !edited_sources.is_empty() || wrapper_bridge.is_some();
        let host_root = if !staged {
            emit!(
                "info",
                "Escopo C original: o build consome o C da raiz (sem edicoes nos grafos C de code/) e os assets projetados de res/; cenas e entidades do Studio nao entram."
            );
            host_root
        } else {
            let stamp = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|elapsed| elapsed.as_millis())
                .unwrap_or_default();
            let c_build = project_dir.join(".rds").join("c_build");
            // So a copia do build atual e mantida (cada copia e regeneravel).
            if let Ok(entries) = fs::read_dir(&c_build) {
                for entry in entries.flatten() {
                    if entry.file_name().to_string_lossy().starts_with("run_") {
                        let _ = fs::remove_dir_all(entry.path());
                    }
                }
            }
            let staging = c_build.join(format!("run_{stamp}"));
            if let Err(error) =
                crate::core::sgdk_c_graph::stage_c_project(&host_root, &staging, &edited_sources)
            {
                emit!(
                    "error",
                    format!("Falha ao preparar copia de build C: {error}")
                );
                return failed_build_result(target.target, log, Some(&host_root));
            }
            for (rel, _) in &edited_sources {
                emit!("info", format!("Fonte regenerada do grafo C: {rel}"));
            }
            emit!(
                "info",
                format!(
                    "Build usa copia da raiz C em '{}' ({} fonte(s) regenerada(s) dos nodes); a raiz original nao e alterada.",
                    staging.display(),
                    edited_sources.len()
                )
            );
            staging
        };

        {
            if let Some(bridge) = wrapper_bridge {
                emit!(
                    "info",
                    format!(
                        "Modo C original (SGDKForge wrapper) detectado. Logica, instancias e cenas sao controladas pelo C em '{}'.",
                        host_root.display()
                    )
                );
                emit!("info", format!("Wrapper oficial: {}", bridge.display()));
                return match run_sgdkforge_wrapper_build(
                    &host_root, &bridge, staged, &mut log, &on_log,
                ) {
                    Ok(rom_path) => {
                        emit!("success", format!("ROM gerada: {}", rom_path.display()));
                        successful_build_result(rom_path, log, None, None, None)
                    }
                    Err(error) => {
                        emit!("error", error);
                        failed_build_result(target.target, log, Some(&host_root))
                    }
                };
            }
        }

        let Some(makefile_path) = find_makefile(&host_root) else {
            emit!(
                "error",
                format!(
                    "Projeto SGDK legado em '{}' nao possui Makefile nativo para delegacao.",
                    host_root.display()
                )
            );
            return failed_build_result(target.target, log, Some(&host_root));
        };

        emit!(
            "info",
            format!(
                "Modo overlay SGDK legado detectado. Delegando build para host '{}'.",
                host_root.display()
            )
        );
        emit!(
            "info",
            format!("Makefile host localizado: {}", makefile_path.display())
        );

        let toolchain = match resolve_toolchain(environment, target) {
            Ok(toolchain) => toolchain,
            Err(error) => {
                emit!("error", error);
                return failed_build_result(target.target, log, Some(&host_root));
            }
        };

        emit!(
            "info",
            format!(
                "Toolchain localizada: {} (make: {})",
                toolchain.root.display(),
                toolchain.make_program.display()
            )
        );

        let workspace = BuildWorkspace {
            root: host_root.clone(),
            out_dir: host_root.join("out"),
            source_map_path: host_root.join(SOURCE_MAP_FILE_NAME),
        };

        if let Err(error) = invoke_make(&toolchain, &workspace, target, &mut log, &on_log) {
            emit!("error", error);
            return failed_build_result(target.target, log, Some(&workspace.root));
        }

        let rom_path = match detect_rom_artifact(&workspace, target) {
            Some(path) => path,
            None => {
                emit!(
                    "error",
                    format!(
                        "Build legado terminou sem artefato de ROM valido em '{}'.",
                        host_root.display()
                    )
                );
                return failed_build_result(target.target, log, Some(&workspace.root));
            }
        };

        match master_rom_artifact(&rom_path, target, project) {
            Ok(Some(message)) => emit!("info", message),
            Ok(None) => {}
            Err(error) => {
                emit!("error", error);
                return failed_build_result(target.target, log, Some(&workspace.root));
            }
        }
        if let Err(error) = validate_rom_signature(&rom_path, target) {
            emit!("warn", error);
        }
        emit!("success", format!("ROM gerada: {}", rom_path.display()));

        return successful_build_result(rom_path, log, None, None, None);
    }

    let scene = match load_scene(project_dir, &project.entry_scene) {
        Ok(scene) => scene,
        Err(error) => {
            emit!(
                "error",
                format!(
                    "Falha ao carregar cena '{}': {}",
                    project.entry_scene, error
                )
            );
            return failed_build_result(target.target, log, Some(project_dir));
        }
    };

    emit!(
        "info",
        format!(
            "Cena '{}' carregada ({} entidade(s)).",
            scene.scene_id,
            scene.entities.len()
        )
    );

    let resolved_scene = match resolve_prefabs(project_dir, &scene) {
        Ok(scene) => scene,
        Err(error) => {
            emit!("error", format!("Falha ao resolver prefabs: {}", error));
            return failed_build_result(target.target, log, Some(project_dir));
        }
    };

    // Contrato de suporte por plataforma: recusa antes de gerar codigo, com diagnostico
    // estruturado, e remove ROMs antigas para nenhum artefato velho parecer o resultado.
    let support_issues =
        crate::compiler::platform_support::scene_support_issues(target.target, &resolved_scene);
    if !support_issues.is_empty() {
        for issue in &support_issues {
            emit!(
                "error",
                format!(
                    "[suporte] {}: entidade '{}' no '{}' ({}) nao suportado: {}.",
                    issue.platform, issue.entity_id, issue.node_id, issue.node_type, issue.reason
                )
            );
        }
        let removed = remove_stale_rom_artifacts(project_dir, target.target);
        if removed > 0 {
            emit!(
                "warn",
                format!(
                    "{removed} ROM(s) de builds anteriores removida(s) da saida (build recusado)."
                )
            );
        }
        emit!(
            "error",
            "Build recusado: logica com nos nao suportados nesta plataforma."
        );
        let mut result = failed_build_result(target.target, log, Some(project_dir));
        result.diagnostics = support_issues
            .iter()
            .map(|issue| {
                crate::compiler::platform_support::scene_diagnostic(&resolved_scene, issue)
            })
            .chain(result.diagnostics)
            .collect();
        return result;
    }

    let source_kind = project
        .template_metadata
        .as_ref()
        .map(|metadata| metadata.source_kind.as_str());
    let md_video = md_profile::MdVideoProfile::for_project(project);
    if target.target == "megadrive" {
        let md_status = md_profile::hw_status_with_video(
            &resolved_scene,
            source_kind,
            md_video,
            Some(project_dir),
        );
        let managed_tail = if md_status.analysis_mode == "sgdk_managed" {
            format!(
                " banks={}/{} cells={}/{}",
                md_status.managed_concurrent_sprite_banks,
                md_profile::MD_MANAGED_MAX_CONCURRENT_BANKS,
                md_status.managed_sprite_cells_used,
                md_profile::MD_MANAGED_SPRITE_CELL_BUDGET
            )
        } else {
            String::new()
        };
        emit!(
            "info",
            format!(
                "MD VRAM analysis: mode={} total={}KB resident={}KB spr_res={}KB tile={}KB hud={}KB strm_spr={}KB anim_sw={}KB streamable={}KB dma/frame={}KB{} (limits: vram={}KB dma={}KB).",
                md_status.analysis_mode,
                md_status.project_asset_bytes / 1024,
                md_status.resident_vram_bytes / 1024,
                md_status.sprite_resident_bytes / 1024,
                md_status.tilemap_resident_bytes / 1024,
                md_status.hud_resident_bytes / 1024,
                md_status.streamable_sprite_bytes / 1024,
                md_status.animated_swap_bytes / 1024,
                md_status.streamable_vram_bytes / 1024,
                md_status.dma_frame_bytes / 1024,
                managed_tail,
                md_status.vram_limit / 1024,
                md_status.dma_limit / 1024
            )
        );
    }
    let vale = super::ipes::enabled(project);
    let mut scene_for_build = if vale {
        super::ipes::objects(&resolved_scene, target.target)
    } else {
        resolved_scene.clone()
    };
    let mut compatibility_profile_applied = false;
    let mut hw_errors = match target.target {
        "megadrive" => md_profile::validate_scene_with_video(
            &scene_for_build,
            source_kind,
            md_video,
            Some(project_dir),
        )
        .into_iter()
        .map(|error| (error.message, error.is_fatal))
        .collect::<Vec<_>>(),
        "snes" => snes_profile::validate_scene_with_source_kind(&scene_for_build, source_kind)
            .into_iter()
            .map(|error| (error.message, error.is_fatal))
            .collect::<Vec<_>>(),
        _ => unreachable!("validated by target_spec"),
    };

    let needs_hardware_compatibility = hw_errors.iter().any(|(_, is_fatal)| *is_fatal);
    let needs_resource_compatibility = target.target == "megadrive"
        && is_sgdk_compatibility_source(source_kind)
        && scene_requires_sgdk_resource_compatibility(&scene_for_build);
    if target.target == "megadrive"
        && (needs_hardware_compatibility || needs_resource_compatibility)
        && is_sgdk_compatibility_source(source_kind)
    {
        if let Some(profile) =
            build_sgdk_compatibility_profile(project_dir, &resolved_scene, source_kind, md_video)
        {
            let compat_errors = md_profile::validate_scene_with_video(
                &profile.scene,
                source_kind,
                md_video,
                Some(project_dir),
            )
            .into_iter()
            .map(|error| (error.message, error.is_fatal))
            .collect::<Vec<_>>();
            if compat_errors.iter().any(|(_, is_fatal)| *is_fatal) {
                emit!(
                    "warn",
                    format!(
                        "SGDK compatibility profile could not clear fatal hardware blockers; original scene remains blocked. attempted active_sprites={} culled_sprites={}.",
                        profile.active_sprite_count, profile.culled_sprite_count
                    )
                );
            } else {
                let original_blockers = hw_errors
                    .iter()
                    .filter(|(_, is_fatal)| *is_fatal)
                    .map(|(message, _)| message.as_str())
                    .collect::<Vec<_>>()
                    .join(" | ");
                emit!(
                    "warn",
                    format!(
                        "SGDK compatibility profile applied: sprite culling + multiplex/tilemap streaming plan keeps {} active sprite(s) and marks {} as streamable; original blockers: {}.",
                        profile.active_sprite_count, profile.culled_sprite_count, original_blockers
                    )
                );
                let compat_status = md_profile::hw_status_with_video(
                    &profile.scene,
                    source_kind,
                    md_video,
                    Some(project_dir),
                );
                emit!(
                    "info",
                    format!(
                        "MD VRAM compatibility: mode={} total={}KB resident={}KB spr_res={}KB tile={}KB hud={}KB strm_spr={}KB anim_sw={}KB streamable={}KB dma/frame={}KB banks={}/{} cells={}/{}.",
                        compat_status.analysis_mode,
                        compat_status.project_asset_bytes / 1024,
                        compat_status.resident_vram_bytes / 1024,
                        compat_status.sprite_resident_bytes / 1024,
                        compat_status.tilemap_resident_bytes / 1024,
                        compat_status.hud_resident_bytes / 1024,
                        compat_status.streamable_sprite_bytes / 1024,
                        compat_status.animated_swap_bytes / 1024,
                        compat_status.streamable_vram_bytes / 1024,
                        compat_status.dma_frame_bytes / 1024,
                        compat_status.managed_concurrent_sprite_banks,
                        md_profile::MD_MANAGED_MAX_CONCURRENT_BANKS,
                        compat_status.managed_sprite_cells_used,
                        md_profile::MD_MANAGED_SPRITE_CELL_BUDGET
                    )
                );
                scene_for_build = profile.scene;
                compatibility_profile_applied = true;
                hw_errors = compat_errors;
            }
        }
    }

    for (message, is_fatal) in &hw_errors {
        emit!(if *is_fatal { "error" } else { "warn" }, message);
    }

    if hw_errors.iter().any(|(_, is_fatal)| *is_fatal) {
        emit!("error", "Build abortado: erros de hardware constraints.");
        return failed_build_result(target.target, log, Some(project_dir));
    }

    emit!(
        "info",
        "Gerando codigo C e manifestos a partir do modelo canónico RDS (cena + project.rds); nao le o C do doador SGDK em runtime."
    );
    let ast = if !compatibility_profile_applied {
        match generate_ast_with_prefabs(project_dir, project, &scene) {
            Ok(ast) => ast,
            Err(error) => {
                emit!(
                    "error",
                    format!("Falha ao gerar AST com prefabs: {}", error)
                );
                return failed_build_result(target.target, log, Some(project_dir));
            }
        }
    } else {
        generate_ast(project, &scene_for_build)
    };
    // Normalise collision map data before passing to emitter (handles null and length mismatches)
    let collision_data = scene_for_build
        .collision_map
        .as_ref()
        .map(|m| m.normalize());
    let collision_slice = collision_data.as_deref();
    // Plano de paletas (Mega Drive): mesma fonte do editor; erro aqui aborta antes do compilador,
    // em vez de deixar um banco sobrescrever outro.
    let palette_plan = if target.target == "megadrive" && !palette_plan_disabled() {
        let resolved = if compatibility_profile_applied {
            Ok(scene_for_build.clone())
        } else {
            crate::core::project_mgr::resolve_prefabs(project_dir, &scene)
        };
        match resolved {
            Ok(resolved) => {
                let plan =
                    crate::compiler::palette_plan::plan_megadrive(project_dir, &resolved, &ast);
                for d in &plan.diagnostics {
                    if d.code == "asset_ilegivel" {
                        continue; // a preparacao dos assets relata o arquivo com o caminho completo
                    }
                    emit!(
                        if d.severity == "error" {
                            "error"
                        } else {
                            "warn"
                        },
                        format!("[Paletas] {} (acoes: {})", d.message, d.actions.join("; "))
                    );
                }
                // Arquivo ausente/ilegivel e relatado pela preparacao dos assets (diagnostico
                // canonico com o caminho); os demais erros do plano param aqui.
                if plan
                    .diagnostics
                    .iter()
                    .any(|d| d.severity == "error" && d.code != "asset_ilegivel")
                {
                    emit!(
                        "error",
                        "Build abortado: plano de paletas com conflito (nada foi sobrescrito)."
                    );
                    return failed_build_result(target.target, log, Some(project_dir));
                }
                emit!(
                    "info",
                    format!(
                        "[Paletas] {} banco(s) ocupado(s) de {}: {}.",
                        plan.banks
                            .iter()
                            .filter(|b| !b.resources.is_empty())
                            .count(),
                        plan.capacity.banks,
                        plan.banks
                            .iter()
                            .filter(|b| !b.resources.is_empty())
                            .map(|b| format!("{}={}", b.bank, b.resources.join("+")))
                            .collect::<Vec<_>>()
                            .join(", ")
                    )
                );
                let ids = |f: &dyn Fn(&crate::ugdm::entities::Entity) -> bool| {
                    resolved
                        .entities
                        .iter()
                        .filter(|e| f(e))
                        .map(|e| e.entity_id.clone())
                        .collect::<Vec<_>>()
                };
                Some(crate::compiler::sgdk_emitter::EmitPalette {
                    sprite_entities: ids(&|e| e.components.sprite.is_some()),
                    tilemap_entities: ids(&|e| e.components.tilemap.is_some()),
                    plan,
                })
            }
            Err(error) => {
                emit!("error", format!("Plano de paletas indisponivel: {error}"));
                return failed_build_result(target.target, log, Some(project_dir));
            }
        }
    } else {
        None
    };
    if (target.target != "megadrive" || md_video.interlace != 2)
        && collect_tilemap_assets(&ast)
            .iter()
            .any(|asset| asset.pattern_height == 16)
    {
        emit!(
            "error",
            "Os mapas com padrões de 8 × 16 exigem Mega Drive em entrelaçamento 2."
        );
        return failed_build_result(target.target, log, Some(project_dir));
    }
    let valley = if vale {
        if target.target == "megadrive"
            && (project.settings.video_interlace == Some(2)
                || project.settings.video_width.is_some_and(|w| w != 256))
        {
            emit!("error", "Vale dos Ipês · escolha H32 sem entrelaçamento.");
            return failed_build_result(target.target, log, Some(project_dir));
        }
        match super::ipes::compile(project_dir, project, target.target) {
            Ok(game) => Some(game),
            Err(e) => {
                emit!("error", e);
                return failed_build_result(target.target, log, Some(project_dir));
            }
        }
    } else {
        None
    };
    let artifacts = if let Some(game) = &valley {
        EmitArtifacts {
            main_c: game.source.clone(),
            resources_res: if target.target == "snes" {
                String::new()
            } else {
                game.resources.clone()
            },
        }
    } else {
        match target.target {
            "snes" => {
                let output = emit_snes_with_collision(&ast, &project.name, collision_slice);
                EmitArtifacts {
                    main_c: output.main_c,
                    resources_res: output.resources_res,
                }
            }
            _ => {
                let output = emit_sgdk_with_video(
                    &ast,
                    &project.name,
                    collision_slice,
                    project,
                    palette_plan.clone(),
                );
                EmitArtifacts {
                    main_c: output.main_c,
                    resources_res: output.resources_res,
                }
            }
        }
    };

    let mut source_map = build_source_map(
        &project.name,
        &scene_for_build,
        target.target,
        &artifacts.main_c,
    );
    let workspace = match prepare_workspace(
        project_dir,
        project,
        target,
        &ast,
        &artifacts,
        &source_map,
        valley.as_ref(),
    ) {
        Ok(workspace) => workspace,
        Err(error) => {
            emit!("error", error);
            let evidence_path = build_evidence_path(project_dir, project, target);
            return failed_build_result(target.target, log, evidence_path.as_deref());
        }
    };

    emit!(
        "success",
        format!(
            "Workspace de build preparado em: {}",
            workspace.root.display()
        )
    );
    if let Some(palette) = &palette_plan {
        let path = workspace.root.join(PALETTE_PLAN_FILE_NAME);
        if let Err(error) = serde_json::to_string_pretty(&palette.plan)
            .map_err(|e| e.to_string())
            .and_then(|json| fs::write(&path, json).map_err(|e| e.to_string()))
        {
            emit!("warn", format!("Plano de paletas nao gravado: {error}"));
        }
    }

    let toolchain = match resolve_toolchain(environment, target) {
        Ok(toolchain) => toolchain,
        Err(error) => {
            emit!("error", error);
            return failed_build_result(target.target, log, Some(&workspace.root));
        }
    };

    emit!(
        "info",
        format!(
            "Toolchain localizada: {} (make: {})",
            toolchain.root.display(),
            toolchain.make_program.display()
        )
    );

    if target.target == "snes" && cfg!(target_os = "windows") && toolchain.bash_program.is_none() {
        emit!(
            "error",
            "Git Bash/MSYS2 real e obrigatorio para builds SNES/PVSnesLib no Windows. Instale Git Bash ou MSYS2; o shim WSL nao e suportado."
        );
        return failed_build_result(target.target, log, Some(&workspace.root));
    }

    if let Err(error) = invoke_make(&toolchain, &workspace, target, &mut log, &on_log) {
        emit!("error", error);
        return failed_build_result(target.target, log, Some(&workspace.root));
    }

    let rom_path = match detect_rom_artifact(&workspace, target) {
        Some(path) => path,
        None => {
            emit!(
                "error",
                format!(
                    "Build terminou sem artefato de ROM valido em '{}'.",
                    workspace.root.display()
                )
            );
            return failed_build_result(target.target, log, Some(&workspace.root));
        }
    };

    match master_rom_artifact(&rom_path, target, project) {
        Ok(Some(message)) => emit!("info", message),
        Ok(None) => {}
        Err(error) => {
            emit!("error", error);
            return failed_build_result(target.target, log, Some(&workspace.root));
        }
    }
    if let Err(error) = validate_rom_signature(&rom_path, target) {
        emit!("warn", error);
    }
    emit!("success", format!("ROM gerada: {}", rom_path.display()));

    if let Err(error) = attach_rom_artifact(&mut source_map, &rom_path).and_then(|_| {
        serialize_source_map(&source_map).and_then(|json| {
            fs::write(&workspace.source_map_path, json).map_err(|write_error| {
                format!(
                    "Falha ao atualizar source map de build '{}': {}",
                    workspace.source_map_path.display(),
                    write_error
                )
            })
        })
    }) {
        emit!("error", error);
        return failed_build_result(target.target, log, Some(&workspace.root));
    }
    emit!(
        "success",
        format!(
            "Proveniência de build observada: {}",
            workspace.source_map_path.display()
        )
    );

    // Vinculo execucao -> projeto: so Mega Drive (simbolos do ELF SGDK). Falha aqui nao derruba o
    // build; a selecao em execucao fica indisponivel e o motivo vai ao log.
    let runtime_link = if target.target == "megadrive" {
        let elf_path = workspace.root.join("out").join("rom.out");
        let link = fs::read(&elf_path)
            .map_err(|error| format!("ELF '{}' ilegivel: {error}", elf_path.display()))
            .and_then(|elf| crate::compiler::runtime_link::elf32_symbols(&elf))
            .and_then(|symbols| {
                let rom_sha = source_map
                    .artifact
                    .sha256
                    .clone()
                    .ok_or_else(|| "ROM sem SHA-256 no source map".to_string())?;
                let hash_asset = |relative: &str| {
                    fs::read(project_dir.join(relative))
                        .ok()
                        .map(|bytes| crate::core::rom_mastering::sha256_hex(&bytes))
                };
                let mut link = crate::compiler::runtime_link::build_runtime_link(
                    &scene_for_build,
                    &ast,
                    target.target,
                    &rom_sha,
                    &source_map.generated_source_sha256,
                    &symbols,
                    &hash_asset,
                );
                link.palette = palette_plan
                    .as_ref()
                    .map(|p| crate::compiler::runtime_link::palette_link(&p.plan, &symbols));
                Ok(link)
            })
            .and_then(|link| {
                let path = workspace
                    .root
                    .join(crate::compiler::runtime_link::RUNTIME_LINK_FILE_NAME);
                serde_json::to_string_pretty(&link)
                    .map_err(|error| error.to_string())
                    .and_then(|json| fs::write(&path, json).map_err(|error| error.to_string()))
                    .map(|_| link)
            });
        match link {
            Ok(link) => {
                emit!(
                    "info",
                    format!(
                        "Vinculo execucao->projeto: {} entidade(s), {} tilemap(s) (Experimental).",
                        link.entities.len(),
                        link.tilemaps.len()
                    )
                );
                Some(link)
            }
            Err(error) => {
                emit!(
                    "warn",
                    format!("Vinculo execucao->projeto indisponivel: {error}")
                );
                None
            }
        }
    } else {
        None
    };

    successful_build_result(
        rom_path,
        log,
        Some(&workspace.source_map_path),
        Some(source_map),
        runtime_link,
    )
}

fn scene_requires_sgdk_resource_compatibility(scene: &Scene) -> bool {
    scene.entities.iter().any(|entity| {
        entity
            .components
            .sprite
            .as_ref()
            .map(|sprite| sprite.frame_width > 128 || sprite.frame_height > 128)
            .unwrap_or(false)
    })
}

fn project_with_target_override(project: &Project, target_name: &str) -> Result<Project, String> {
    let target = target_spec(target_name).map_err(|error| error.to_string())?;
    let mut project_override = project.clone();
    project_override.target = target.target.to_string();
    project_override.resolution = target.resolution();
    project_override.palette_mode = target.palette_mode.to_string();
    Ok(project_override)
}

fn build_entry_from_result(target: &str, result: BuildResult) -> MultiTargetBuildEntry {
    let rom_size_bytes = if result.ok && !result.rom_path.is_empty() {
        fs::metadata(&result.rom_path)
            .map(|metadata| metadata.len())
            .unwrap_or(0)
    } else {
        0
    };
    let warnings = result
        .log
        .iter()
        .filter(|line| line.level == "warn")
        .map(|line| line.message.clone())
        .collect::<Vec<_>>();
    let errors = result
        .log
        .iter()
        .filter(|line| line.level == "error")
        .map(|line| line.message.clone())
        .collect::<Vec<_>>();

    MultiTargetBuildEntry {
        target: target.to_string(),
        ok: result.ok,
        rom_path: result.rom_path,
        rom_size_bytes,
        warnings,
        errors,
        log: result.log,
        diagnostics: result.diagnostics,
        source_map_path: result.source_map_path,
        build_source_map: result.build_source_map,
    }
}

fn legacy_sgdk_host_root(project_dir: &Path, project: &Project) -> Result<Option<PathBuf>, String> {
    let Some(metadata) = project.template_metadata.as_ref() else {
        return Ok(None);
    };

    if metadata.source_kind != "external_sgdk" {
        return Ok(None);
    }

    let is_legacy_overlay = metadata.template_id == "legacy_sgdk_overlay"
        || project_dir.join("legacy_sgdk_index.json").is_file();
    if !is_legacy_overlay {
        return Ok(None);
    }

    let source_path = metadata.source_path.trim();
    if source_path.is_empty() {
        return Err("Projeto SGDK legado sem caminho raiz do host.".to_string());
    }

    Ok(Some(PathBuf::from(source_path)))
}

#[derive(serde::Deserialize)]
struct OverlayImportLedger {
    #[serde(default)]
    mappings: Vec<crate::core::project_mgr::SgdkImportMapping>,
}

/// Assets do overlay cujo conteudo difere do arquivo da raiz C que o build consome
/// (ex.: hardlink quebrado por um editor que salva via rename).
fn diverged_overlay_assets(overlay_dir: &Path, host_root: &Path) -> Vec<(String, String)> {
    let Ok(entries) = fs::read_dir(overlay_dir.join(".rds").join("imports").join("sgdk")) else {
        return Vec::new();
    };
    let mut diverged = Vec::new();
    for entry in entries.flatten() {
        let Ok(ledger) = fs::read_to_string(entry.path())
            .map_err(|_| ())
            .and_then(|raw| serde_json::from_str::<OverlayImportLedger>(&raw).map_err(|_| ()))
        else {
            continue;
        };
        for mapping in ledger.mappings {
            let projected = overlay_dir.join(&mapping.destination);
            let source = host_root.join(&mapping.source_relative);
            if let (Ok(projected_bytes), Ok(source_bytes)) =
                (fs::read(&projected), fs::read(&source))
            {
                if projected_bytes != source_bytes {
                    diverged.push((mapping.destination, mapping.source_relative));
                }
            }
        }
    }
    diverged.sort();
    diverged.dedup();
    diverged
}

/// Projetos do SGDKForge nao possuem Makefile: `build.bat`/`build.sh` delegam para
/// `tools/sgdk_wrapper`. No Linux o wrapper executa `build_sgdk_wine_bridge.sh`.
fn find_sgdkforge_wrapper_bridge(host_root: &Path) -> Option<PathBuf> {
    let delegates = fs::read_to_string(host_root.join("build.bat"))
        .map(|raw| raw.to_ascii_lowercase().contains("sgdk_wrapper"))
        .unwrap_or(false);
    if !delegates {
        return None;
    }
    host_root
        .ancestors()
        .skip(1)
        .map(|ancestor| {
            ancestor
                .join("tools")
                .join("sgdk_wrapper")
                .join("build_sgdk_wine_bridge.sh")
        })
        .find(|candidate| candidate.is_file())
}

#[derive(serde::Deserialize)]
struct SgdkForgeBuildReport {
    status: String,
    exit_code: i64,
    output_dir: String,
    started_at: String,
    rom: SgdkForgeBuildReportRom,
}

#[derive(serde::Deserialize)]
struct SgdkForgeBuildReportRom {
    path: String,
    sha256: Option<String>,
}

/// Executa o build oficial em `out/tests/<run>` unico (contrato do wrapper para builds
/// nao-default) e so aceita a ROM se o recibo deste run e o SHA-256 do arquivo batem.
/// Nao toca `out/rom.bin` do projeto nem reutiliza artefato anterior.
fn run_sgdkforge_wrapper_build<F>(
    host_root: &Path,
    bridge: &Path,
    staged: bool,
    log: &mut Vec<BuildLogLine>,
    on_log: &F,
) -> Result<PathBuf, String>
where
    F: Fn(BuildLogLine),
{
    if !cfg!(target_os = "linux") {
        return Err(
            "Build C original via SGDKForge wrapper so esta integrado no Linux (wine bridge); neste host use o build.bat do projeto fora do Studio."
                .to_string(),
        );
    }
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis())
        .unwrap_or_default();
    // Copia de build nova: saida padrao `out/` (sem depender de `out/rom_head.bin` de um
    // build anterior). Na raiz do doador, run unico em `out/tests/` para nao tocar `out/rom.bin`.
    let (output_rel, report_rel) = if staged {
        ("out".to_string(), "out/logs".to_string())
    } else {
        let run_id = format!("rds_{stamp}");
        (
            format!("out/tests/{run_id}"),
            format!("out/tests/{run_id}_logs"),
        )
    };
    if host_root.join(&output_rel).exists() || host_root.join(&report_rel).exists() {
        return Err(format!(
            "Diretorio de run '{output_rel}' ja existe; build recusado."
        ));
    }

    let output = Command::new("bash")
        .arg(bridge)
        .arg("--project-root")
        .arg(host_root)
        .arg("--output-dir")
        .arg(&output_rel)
        .arg("--report-dir")
        .arg(&report_rel)
        .current_dir(host_root)
        .output()
        .map_err(|e| {
            format!(
                "Falha ao iniciar wrapper SGDKForge '{}': {}",
                bridge.display(),
                e
            )
        })?;
    for (level, stream) in [("info", &output.stdout), ("warn", &output.stderr)] {
        for line in String::from_utf8_lossy(stream).lines() {
            if line.trim().is_empty() {
                continue;
            }
            let level = if line.contains("status=blocked") || line.contains("[ERROR]") {
                "error"
            } else {
                level
            };
            let entry = BuildLogLine {
                level: level.to_string(),
                message: line.to_string(),
            };
            on_log(entry.clone());
            log.push(entry);
        }
    }
    let report_path = host_root
        .join(&report_rel)
        .join("linux_wine_build_report.json");
    if !output.status.success() {
        let build_log = fs::read_to_string(host_root.join(&report_rel).join("build_output.log"))
            .unwrap_or_default();
        // O log do make traz o motivo concreto; o stdout do bridge so diz `sgdk_make_failed`.
        let reason = wrapper_refusal_reason(&build_log)
            .or_else(|| wrapper_refusal_reason(&String::from_utf8_lossy(&output.stdout)))
            .map(|reason| format!(" Motivo: {reason}."))
            .unwrap_or_default();
        return Err(format!(
            "Build C original recusado pelo wrapper (exit {}).{reason} Nenhuma ROM anterior sera executada. Recibo: {}",
            output.status.code().unwrap_or(-1),
            report_path.display()
        ));
    }
    verify_sgdkforge_build_receipt(host_root, &output_rel, &report_path)
}

/// Motivo da recusa do wrapper: a ultima linha `{"status":"blocked","reason":...}`
/// ou `wine_bridge_status=blocked reason=...`.
fn wrapper_refusal_reason(text: &str) -> Option<String> {
    text.lines().rev().find_map(|line| {
        let line = line.trim();
        if let Ok(value) = serde_json::from_str::<serde_json::Value>(line) {
            return value
                .get("reason")
                .and_then(|reason| reason.as_str())
                .map(str::to_string);
        }
        let rest = line.strip_prefix("wine_bridge_status=blocked")?;
        Some(rest.trim().trim_start_matches("reason=").to_string())
    })
}

fn verify_sgdkforge_build_receipt(
    host_root: &Path,
    output_rel: &str,
    report_path: &Path,
) -> Result<PathBuf, String> {
    let raw = fs::read_to_string(report_path).map_err(|e| {
        format!(
            "Wrapper terminou sem recibo de build '{}': {}",
            report_path.display(),
            e
        )
    })?;
    let report: SgdkForgeBuildReport = serde_json::from_str(&raw).map_err(|e| {
        format!(
            "Recibo de build invalido '{}': {}",
            report_path.display(),
            e
        )
    })?;
    if report.status != "buildado" || report.exit_code != 0 {
        return Err(format!(
            "Recibo de build indica falha (status '{}', exit {}).",
            report.status, report.exit_code
        ));
    }
    if report.output_dir != output_rel || report.started_at.trim().is_empty() {
        return Err(format!(
            "Recibo de build nao pertence a este run (output_dir '{}', esperado '{}').",
            report.output_dir, output_rel
        ));
    }
    let expected_rom = host_root.join(output_rel).join("rom.bin");
    if Path::new(&report.rom.path) != expected_rom {
        return Err(format!(
            "Recibo aponta ROM fora do run atual: '{}'.",
            report.rom.path
        ));
    }
    let bytes = fs::read(&expected_rom).map_err(|e| {
        format!(
            "ROM do run atual ausente '{}': {}",
            expected_rom.display(),
            e
        )
    })?;
    let actual = crate::core::rom_mastering::sha256_hex(&bytes);
    if report.rom.sha256.as_deref() != Some(actual.as_str()) {
        return Err(format!(
            "SHA-256 da ROM ({actual}) nao confere com o recibo ({}).",
            report.rom.sha256.as_deref().unwrap_or("ausente")
        ));
    }
    Ok(expected_rom)
}

fn find_makefile(root: &Path) -> Option<PathBuf> {
    ["Makefile", "makefile"]
        .into_iter()
        .map(|candidate| root.join(candidate))
        .find(|candidate| candidate.is_file())
}

fn prepare_workspace(
    project_dir: &Path,
    project: &Project,
    target: TargetSpec,
    ast: &AstOutput,
    artifacts: &EmitArtifacts,
    source_map: &BuildSourceMap,
    valley: Option<&super::ipes::Game>,
) -> Result<BuildWorkspace, String> {
    let output_root = project
        .build
        .as_ref()
        .map(|build| build.output_dir.as_str())
        .unwrap_or("build/");
    let output_root = sanitize_build_output_dir(output_root)?;
    let root = project_dir.join(output_root).join(target.target);
    if root.exists() {
        fs::remove_dir_all(&root).map_err(|e| {
            format!(
                "Nao foi possivel limpar workspace '{}': {}",
                root.display(),
                e
            )
        })?;
    }

    let src_dir = root.join("src");
    let res_dir = root.join("res");
    let out_dir = root.join("out");
    fs::create_dir_all(&src_dir)
        .and_then(|_| fs::create_dir_all(&res_dir))
        .and_then(|_| fs::create_dir_all(&out_dir))
        .map_err(|e| {
            format!(
                "Nao foi possivel criar workspace '{}': {}",
                root.display(),
                e
            )
        })?;

    let makefile_path = root.join("Makefile");
    let project_slug = sanitize_project_name(&project.name);
    let main_c_path = src_dir.join("main.c");
    let resources_res_path = res_dir.join("resources.res");
    let source_map_path = root.join(SOURCE_MAP_FILE_NAME);

    fs::write(&main_c_path, &artifacts.main_c)
        .map_err(|e| format!("Falha ao gravar '{}': {}", main_c_path.display(), e))?;
    let native_sprites = if target.target == "megadrive"
        && project.settings.video_interlace == Some(2)
    {
        super::sgdk_sprite_fields::stage_sprite_fields(project_dir, &src_dir, &ast.sprite_assets)?
    } else {
        HashSet::new()
    };
    let resources = if native_sprites.is_empty() {
        artifacts.resources_res.clone()
    } else {
        artifacts
            .resources_res
            .lines()
            .filter(|line| {
                !line
                    .strip_prefix("SPRITE ")
                    .and_then(|entry| entry.split_whitespace().next())
                    .is_some_and(|symbol| native_sprites.contains(symbol))
            })
            .collect::<Vec<_>>()
            .join("\n")
            + "\n"
    };
    fs::write(&resources_res_path, resources)
        .map_err(|e| format!("Falha ao gravar '{}': {}", resources_res_path.display(), e))?;
    let source_map_json = serialize_source_map(source_map)?;
    fs::write(&source_map_path, source_map_json)
        .map_err(|e| format!("Falha ao gravar '{}': {}", source_map_path.display(), e))?;

    if let Some(game) = valley {
        game.write_pages(&root, target.target == "snes")?;
    }
    match target.target {
        "snes" => {
            let empty = AstOutput {
                nodes: vec![],
                sprite_assets: vec![],
                logic_scripts: vec![],
            };
            let (ast, data_asm, hdr_asm) = if let Some(game) = valley {
                (
                    &empty,
                    game.resources.clone(),
                    render_snes_header(project)
                        .replace(".ROMBANKS 8", ".ROMBANKS 32")
                        .replace("ROMSIZE $08", "ROMSIZE $0A"),
                )
            } else {
                stage_snes_assets(project_dir, &src_dir, ast)?;
                (ast, render_snes_data_asm(ast), render_snes_header(project))
            };
            fs::write(root.join("data.asm"), &data_asm).map_err(|e| {
                format!(
                    "Falha ao gravar 'data.asm' do SNES em '{}': {}",
                    root.display(),
                    e
                )
            })?;
            fs::write(root.join("hdr.asm"), &hdr_asm).map_err(|e| {
                format!(
                    "Falha ao gravar 'hdr.asm' do SNES em '{}': {}",
                    root.display(),
                    e
                )
            })?;
            fs::write(
                &makefile_path,
                render_pvsneslib_makefile(&project_slug, ast),
            )
            .map_err(|e| format!("Falha ao gravar '{}': {}", makefile_path.display(), e))?;
        }
        _ => {
            let mode2 = project.settings.video_interlace == Some(2);
            if valley.is_none() {
                stage_project_assets(project_dir, &res_dir, ast, !mode2, &native_sprites)?;
            }
            if mode2 {
                let video = md_profile::MdVideoProfile::for_project(project);
                stage_sgdk_interlace_maps(project_dir, &src_dir, ast, video)?;
            }
            let project_config_path = src_dir.join("rds_project_config.h");
            fs::write(&project_config_path, render_sgdk_project_config(project)).map_err(|e| {
                format!("Falha ao gravar '{}': {}", project_config_path.display(), e)
            })?;
            fs::write(&makefile_path, render_sgdk_makefile(&project_slug))
                .map_err(|e| format!("Falha ao gravar '{}': {}", makefile_path.display(), e))?;
        }
    }

    Ok(BuildWorkspace {
        root,
        out_dir,
        source_map_path,
    })
}

fn stage_project_assets(
    project_dir: &Path,
    workspace_root: &Path,
    ast: &AstOutput,
    stage_tilemap_images: bool,
    native_sprites: &HashSet<String>,
) -> Result<(), String> {
    let mut names: std::collections::HashSet<String> = ast
        .sprite_assets
        .iter()
        .map(|asset| asset.resource_name.clone())
        .chain(
            collect_tilemap_assets(ast)
                .into_iter()
                .map(|asset| asset.resource_name),
        )
        .chain(collect_sfx_resources(ast).into_iter().map(|(name, _)| name))
        .chain(collect_bgm_tracks(ast).into_iter().map(|(name, _)| name))
        .collect();
    for asset in &ast.sprite_assets {
        let source_rel = sanitize_relative_asset_path(&asset.asset_path)?;
        let source = project_dir.join(&source_rel);
        if !source.exists() {
            return Err(format!(
                "Asset referenciado nao encontrado: '{}'.",
                source.display()
            ));
        }

        let pages = sprite_resource_pages(asset);
        if pages
            .iter()
            .all(|page| native_sprites.contains(&page.resource_name))
        {
            continue;
        }
        if pages.len() > 1 {
            let (source_image, seed) = open_sgdk_sprite_image(&source)?;
            // A single palette, in logical row/raster order, for every physical
            // page. Independently indexing each page would recolor animations.
            let (palette, _, _) = sprite_page_palette(&source_image, &pages, seed)?;
            for page in &pages {
                if !names.insert(page.resource_name.clone()) {
                    return Err(format!(
                        "Recurso SGDK de pagina duplicado: '{}'. Renomeie o recurso em conflito.",
                        page.resource_name
                    ));
                }
                let destination =
                    workspace_root.join(sanitize_relative_asset_path(&page.asset_path)?);
                if let Some(parent) = destination.parent() {
                    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                }
                let image = arrange_sgdk_animation_rows(&source_image, page)?;
                let mut fixed_palette = palette.clone();
                let indexed = index_image_with_palette(
                    &image,
                    image.width(),
                    image.height(),
                    16,
                    &mut fixed_palette,
                    &mut Default::default(),
                    false,
                )?;
                write_indexed_bmp_data(indexed, &destination, image.width(), image.height())?;
            }
            continue;
        }
        let destination_rel = sgdk_bitmap_staging_path(&source_rel);
        let destination = workspace_root.join(&destination_rel);
        if let Some(parent) = destination.parent() {
            fs::create_dir_all(parent).map_err(|e| {
                format!(
                    "Falha ao preparar pasta de asset '{}': {}",
                    parent.display(),
                    e
                )
            })?;
        }

        stage_sgdk_sprite_asset(&source, &destination, asset)?;
    }

    for asset in collect_tilemap_assets(ast)
        .into_iter()
        .filter(|_| stage_tilemap_images)
    {
        let source_rel = sanitize_relative_asset_path(&asset.asset_path)?;
        let source = project_dir.join(&source_rel);
        if !source.exists() {
            return Err(format!(
                "Asset referenciado nao encontrado: '{}'.",
                source.display()
            ));
        }

        let destination_rel = sgdk_tilemap_staging_path(&source_rel);
        let destination = workspace_root.join(&destination_rel);
        if let Some(parent) = destination.parent() {
            fs::create_dir_all(parent).map_err(|e| {
                format!(
                    "Falha ao preparar pasta de asset '{}': {}",
                    parent.display(),
                    e
                )
            })?;
        }

        stage_sgdk_tilemap_asset(&source, &destination)?;
    }

    for (_, asset_path) in collect_sfx_resources(ast) {
        stage_project_raw_asset(project_dir, workspace_root, &asset_path, "SGDK audio")?;
    }
    for (_, asset_path) in collect_bgm_tracks(ast) {
        stage_project_raw_asset(project_dir, workspace_root, &asset_path, "SGDK audio")?;
    }

    Ok(())
}

fn stage_sgdk_interlace_maps(
    project_dir: &Path,
    src_dir: &Path,
    ast: &AstOutput,
    video: md_profile::MdVideoProfile,
) -> Result<(), String> {
    use std::fmt::Write as _;

    let assets = collect_tilemap_assets(ast);
    let large_planes = super::sgdk_emitter::plane_size_for_tilemaps(&assets, video)
        .is_some_and(|(width, height)| u32::from(width) * u32::from(height) > 2048);
    // SGDK places the first VDP table at $C000 or $A800. Leave room below its
    // original font for the 96 glyphs expanded to 64 bytes each.
    let pattern_limit = (if large_planes { 0xA800 } else { 0xC000 } - 96 * 32) / 64 - 96;
    let mut base = 16;
    let mut header = String::from("// Generated by RetroDev Studio.\n");
    for asset in assets {
        let source = project_dir.join(sanitize_relative_asset_path(&asset.asset_path)?);
        let image = image::open(&source)
            .map_err(|error| format!("Falha ao ler o atlas '{}': {error}", source.display()))?;
        let (width, height) = (image.width(), image.height());
        let pattern_height = u32::from(asset.pattern_height);
        if !matches!(pattern_height, 8 | 16)
            || !width.is_multiple_of(8)
            || !height.is_multiple_of(pattern_height)
        {
            return Err(format!(
                "Atlas '{}': alinhe a imagem a padrões de 8 × {pattern_height}.",
                asset.asset_path
            ));
        }
        if asset.map_width == 0
            || asset.map_height == 0
            || asset.map_width > 128
            || asset.map_height > 128
        {
            return Err(format!(
                "Mapa '{}' fora das dimensões dos planos do Mega Drive.",
                asset.resource_name
            ));
        }
        let indexed = index_image(&image, width, height, 16)?;
        let (patterns, cells) = pack_sgdk_interlace_map(&asset, &indexed.indices, width, height)?;
        if base + patterns.len() > pattern_limit {
            return Err(format!("Mapa '{}': os padrões de 8 × 16 excedem a VRAM disponível. Reduza os padrões em uso.", asset.resource_name));
        }
        let symbol = &asset.resource_name;
        writeln!(
            header,
            "#define rds_{symbol}_base {base}\n#define rds_{symbol}_count {}",
            patterns.len()
        )
        .unwrap();
        writeln!(header, "static const u32 rds_{symbol}_patterns[] = {{").unwrap();
        if patterns.is_empty() {
            header.push_str("    0,\n");
        }
        for pattern in &patterns {
            header.push_str("    ");
            for row in pattern {
                write!(header, "0x{row:08X},").unwrap();
            }
            header.push('\n');
        }
        writeln!(header, "}};\nstatic const u16 rds_{symbol}_map[] = {{").unwrap();
        for row in cells.chunks(asset.map_width as usize) {
            header.push_str("    ");
            for slot in row {
                let tile = if *slot == 0 {
                    0
                } else {
                    base + usize::from(*slot) - 1
                };
                write!(header, "{tile},").unwrap();
            }
            header.push('\n');
        }
        writeln!(
            header,
            "}};\nstatic const u16 rds_{symbol}_palette[16] = {{"
        )
        .unwrap();
        for [b, g, r, _] in indexed.palette_bgr0 {
            write!(
                header,
                "0x{:03X},",
                super::palette_plan::md_color([r, g, b])
            )
            .unwrap();
        }
        header.push_str("\n};\n");
        base += patterns.len();
    }
    writeln!(
        header,
        "#define RDS_MODE2_SPRITE_BASE {base}\n#define RDS_MODE2_SPRITE_LIMIT {pattern_limit}"
    )
    .unwrap();
    fs::write(src_dir.join("rds_interlace_maps.h"), header).map_err(|error| error.to_string())
}

fn pack_sgdk_interlace_map(
    asset: &TilemapAsset,
    pixels: &[u8],
    width: u32,
    height: u32,
) -> Result<(Vec<[u32; 16]>, Vec<u16>), String> {
    use super::sgdk_emitter::{TILEMAP_CELL_BASE, TILEMAP_CELL_EMPTY};
    use std::collections::HashMap;

    let (columns, rows) = (width / 8, height / u32::from(asset.pattern_height));
    let mut source_slots = HashMap::new();
    let mut pattern_slots = HashMap::new();
    let mut patterns = Vec::new();
    let mut cells = Vec::new();
    for y in 0..asset.map_height {
        for x in 0..asset.map_width {
            let index = (y * asset.map_width + x) as usize;
            let cell = match asset.cells.get(index).copied().unwrap_or(TILEMAP_CELL_BASE) {
                TILEMAP_CELL_BASE if x < columns && y < rows => y * columns + x + 1,
                TILEMAP_CELL_BASE => TILEMAP_CELL_EMPTY,
                id => id,
            };
            if cell == TILEMAP_CELL_EMPTY {
                cells.push(0);
                continue;
            }
            if cell > columns * rows {
                return Err(format!(
                    "Mapa '{}': o tile #{cell} está fora do atlas '{}'.",
                    asset.resource_name, asset.asset_path
                ));
            }
            let slot = *source_slots.entry(cell).or_insert_with(|| {
                let left = ((cell - 1) % columns * 8) as usize;
                let top = ((cell - 1) / columns * u32::from(asset.pattern_height)) as usize;
                let pattern = std::array::from_fn(|row| {
                    let source_row = row * usize::from(asset.pattern_height) / 16;
                    let start = (top + source_row) * width as usize + left;
                    pixels[start..start + 8]
                        .iter()
                        .fold(0u32, |word, pixel| (word << 4) | u32::from(*pixel))
                });
                if pattern == [0; 16] {
                    return 0;
                }
                *pattern_slots.entry(pattern).or_insert_with(|| {
                    patterns.push(pattern);
                    patterns.len() as u16
                })
            });
            cells.push(slot);
        }
    }
    Ok((patterns, cells))
}

fn stage_snes_assets(project_dir: &Path, src_dir: &Path, ast: &AstOutput) -> Result<(), String> {
    for asset in &ast.sprite_assets {
        let source_rel = sanitize_relative_asset_path(&asset.asset_path)?;
        let source = project_dir.join(source_rel);
        if !source.exists() {
            return Err(format!(
                "Asset referenciado nao encontrado: '{}'.",
                source.display()
            ));
        }

        let destination = src_dir.join(format!("{}.bmp", asset.resource_name));
        if crate::core::project_mgr::is_saci_portable_sheet(&asset.asset_path)
            || crate::core::project_mgr::serra_sheet(&asset.asset_path)
            || crate::core::project_mgr::vale_sheet(&asset.asset_path)
        {
            stage_snes_portable_sheet(&source, &destination, asset)?;
        } else {
            stage_bitmap_asset(&source, &destination, "SNES")?;
        }
    }

    for asset in collect_tilemap_assets(ast) {
        let source_rel = sanitize_relative_asset_path(&asset.asset_path)?;
        let source = project_dir.join(source_rel);
        if !source.exists() {
            return Err(format!(
                "Asset referenciado nao encontrado: '{}'.",
                source.display()
            ));
        }

        let destination = src_dir.join(format!("{}.bmp", asset.resource_name));
        stage_snes_tilemap_asset(&source, &destination, &asset)?;
    }

    for (resource_name, asset_path) in collect_sfx_resources(ast) {
        stage_snes_audio_asset(project_dir, src_dir, &resource_name, &asset_path, "sfx")?;
    }
    for (resource_name, asset_path) in collect_bgm_tracks(ast) {
        stage_snes_audio_asset(project_dir, src_dir, &resource_name, &asset_path, "bgm")?;
    }

    Ok(())
}

fn stage_snes_portable_sheet(
    source: &Path,
    destination: &Path,
    asset: &SpriteAsset,
) -> Result<(), String> {
    let image = image::open(source)
        .map_err(|error| error.to_string())?
        .to_rgba8();
    let (width, height) = (asset.frame_width, asset.frame_height);
    if width == 0 || height == 0 || image.width() % width != 0 || image.height() % height != 0 {
        return Err(format!(
            "SNES: os quadros de '{}' não preenchem a folha.",
            asset.asset_path
        ));
    }
    // O modo linear da OAM consome todos os tiles de um quadro antes do próximo.
    // Empilha os quadros de qualquer folha na ordem em que seus índices os leem.
    let columns = image.width() / width;
    let strip_height = image
        .height()
        .checked_mul(columns)
        .ok_or("Folha SNES grande demais.")?;
    let mut strip = image::RgbaImage::new(width, strip_height);
    for index in 0..strip_height / height {
        let frame = image::imageops::crop_imm(
            &image,
            (index % columns) * width,
            (index / columns) * height,
            width,
            height,
        );
        image::imageops::replace(&mut strip, &*frame, 0, i64::from(index * height));
    }
    // Todos os sprites da cena compartilham a paleta OBJ. Carregar o segundo
    // atlas deve manter a mesma ordem de cores usada pelo primeiro.
    let mut palette = if crate::core::project_mgr::vale_sheet(&asset.asset_path) {
        crate::core::project_mgr::WIND_OBJ
    } else if crate::core::project_mgr::serra_sheet(&asset.asset_path) {
        crate::core::project_mgr::SERRA_OBJ
    } else {
        crate::hardware::sms_art::saci_sprite_palette()
    }
    .into_iter()
    .map(|color| {
        let (r, g, b) = crate::hardware::sms_color::sms_to_rgb888(color);
        [b, g, r, 0]
    })
    .collect::<Vec<_>>();
    let indexed = index_image_with_palette(
        &image::DynamicImage::ImageRgba8(strip),
        width,
        strip_height,
        16,
        &mut palette,
        &mut Default::default(),
        false,
    )?;
    // Keep each block inside a single LoROM bank. Generate the same BMP,
    // .inc, .pic and .pal as a normal sprite, using the official converter.
    if asset.asset_path == crate::core::project_mgr::WIND_HERO {
        if (width, height, strip_height) != (32, 48, 48 * crate::core::project_mgr::WIND_POSES)
            || indexed.quantized_pixels != 0
        {
            return Err(
                "SNES: o atlas do vento precisa de 112 quadros de 32 × 48 na paleta OBJ original."
                    .into(),
            );
        }
        let page_height = 48 * super::wind_runtime::SNES_PAGE;
        for (name, indices) in super::wind_runtime::snes_pages(asset)
            .zip(indexed.indices.chunks_exact((width * page_height) as usize))
        {
            let block = IndexedImage {
                palette_bgr0: indexed.palette_bgr0.clone(),
                indices: indices.to_vec(),
                source_colors: indexed.source_colors,
                quantized_pixels: 0,
            };
            write_indexed_bmp_data(
                block,
                &destination.with_file_name(format!("{name}.bmp")),
                width,
                page_height,
            )?;
        }
        return Ok(());
    }
    write_indexed_bmp_data(indexed, destination, width, strip_height)
}

fn stage_project_raw_asset(
    project_dir: &Path,
    workspace_root: &Path,
    asset_path: &str,
    target_label: &str,
) -> Result<(), String> {
    let source_rel = sanitize_relative_asset_path(asset_path)?;
    let source = project_dir.join(&source_rel);
    if !source.exists() {
        return Err(format!(
            "Asset referenciado nao encontrado: '{}'.",
            source.display()
        ));
    }

    let destination = workspace_root.join(&source_rel);
    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent).map_err(|e| {
            format!(
                "Falha ao preparar pasta de asset '{}': {}",
                parent.display(),
                e
            )
        })?;
    }
    fs::copy(&source, &destination).map_err(|e| {
        format!(
            "Falha ao copiar asset {} '{}' para '{}': {}",
            target_label,
            source.display(),
            destination.display(),
            e
        )
    })?;

    Ok(())
}

fn stage_snes_audio_asset(
    project_dir: &Path,
    src_dir: &Path,
    resource_name: &str,
    asset_path: &str,
    suffix: &str,
) -> Result<(), String> {
    let source_rel = sanitize_relative_asset_path(asset_path)?;
    let source = project_dir.join(&source_rel);
    if !source.exists() {
        return Err(format!(
            "Asset referenciado nao encontrado: '{}'.",
            source.display()
        ));
    }

    let destination = src_dir.join(snes_audio_staging_filename(
        resource_name,
        asset_path,
        suffix,
    ));
    fs::copy(&source, &destination).map_err(|e| {
        format!(
            "Falha ao copiar asset SNES audio '{}' para '{}': {}",
            source.display(),
            destination.display(),
            e
        )
    })?;

    Ok(())
}

fn stage_snes_tilemap_asset(
    source: &Path,
    destination: &Path,
    asset: &TilemapAsset,
) -> Result<(), String> {
    if asset.cells.is_empty() {
        return stage_bitmap_asset(source, destination, "SNES");
    }
    // gfx2snes consumes a composed image. Feeding only the tileset discarded
    // painted cells and left most of the resident hardware map uninitialized.
    if !(1..=64).contains(&asset.map_width) || !(1..=64).contains(&asset.map_height) {
        return Err("SNES: mapa pintado deve caber em até 64×64 tiles residentes.".into());
    }
    let tiles = image::open(source)
        .map_err(|e| format!("Falha ao ler tileset SNES '{}': {e}", source.display()))?
        .to_rgba8();
    let columns = tiles.width() / 8;
    let count = columns * (tiles.height() / 8);
    let (width, height) = (asset.map_width * 8, asset.map_height * 8);
    let mut composed = image::RgbaImage::new(width, height);
    for y in 0..height.min(tiles.height()) {
        for x in 0..width.min(tiles.width()) {
            composed.put_pixel(x, y, *tiles.get_pixel(x, y));
        }
    }
    for (index, &cell) in asset
        .cells
        .iter()
        .enumerate()
        .take((asset.map_width * asset.map_height) as usize)
    {
        if cell == 0 {
            continue;
        } // Preserve the source picture at this cell.
        let (x, y) = (
            index as u32 % asset.map_width * 8,
            index as u32 / asset.map_width * 8,
        );
        let blank = cell == crate::compiler::sgdk_emitter::TILEMAP_CELL_EMPTY;
        if !blank && cell > count {
            return Err(format!(
                "SNES: tile {cell} fora do tileset '{}' ({count} tiles).",
                asset.resource_name
            ));
        }
        for dy in 0..8 {
            for dx in 0..8 {
                let pixel = if blank {
                    image::Rgba([0, 0, 0, 0])
                } else {
                    *tiles.get_pixel((cell - 1) % columns * 8 + dx, (cell - 1) / columns * 8 + dy)
                };
                composed.put_pixel(x + dx, y + dy, pixel);
            }
        }
    }
    write_indexed_bmp_8bit_with_canvas_palette_limit(
        &image::DynamicImage::ImageRgba8(composed),
        destination,
        width,
        height,
        16,
    )
}

fn stage_bitmap_asset(source: &Path, destination: &Path, target_label: &str) -> Result<(), String> {
    let extension = source
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.to_ascii_lowercase());

    match extension.as_deref() {
        Some("bmp") => fs::copy(source, destination).map(|_| ()).map_err(|e| {
            format!(
                "Falha ao copiar asset {} '{}' para '{}': {}",
                target_label,
                source.display(),
                destination.display(),
                e
            )
        }),
        _ => {
            let image = image::open(source).map_err(|e| {
                format!(
                    "Falha ao ler asset {} '{}': {}",
                    target_label,
                    source.display(),
                    e
                )
            })?;
            write_indexed_bmp_8bit(&image, destination).map_err(|e| {
                format!(
                    "Falha ao converter asset {} '{}' para '{}': {}",
                    target_label,
                    source.display(),
                    destination.display(),
                    e
                )
            })
        }
    }
}

fn stage_sgdk_sprite_asset(
    source: &Path,
    destination: &Path,
    asset: &SpriteAsset,
) -> Result<(), String> {
    let frame_width = asset.frame_width.max(8);
    let frame_height = asset.frame_height.max(8);
    let (image, mut seed) = open_sgdk_sprite_image(source).map_err(|e| {
        format!(
            "Falha ao ler asset SGDK sprite para recurso '{}': {}",
            asset.resource_name, e
        )
    })?;
    let image = arrange_sgdk_animation_rows(&image, asset)?;
    let width = image.width();
    let height = image.height();
    let canvas_width = round_up_to_multiple(width, frame_width).max(frame_width);
    let canvas_height = round_up_to_multiple(height, frame_height).max(frame_height);

    index_image_with_palette(
        &image,
        canvas_width,
        canvas_height,
        16,
        &mut seed,
        &mut Default::default(),
        true,
    )
    .and_then(|indexed| write_indexed_bmp_data(indexed, destination, canvas_width, canvas_height))
    .map_err(|e| {
        format!(
            "Falha ao converter asset SGDK sprite '{}' para '{}' (frame {}x{}, canvas {}x{}): {}",
            source.display(),
            destination.display(),
            frame_width,
            frame_height,
            canvas_width,
            canvas_height,
            e
        )
    })
}

fn arrange_sgdk_animation_rows(
    source: &image::DynamicImage,
    asset: &SpriteAsset,
) -> Result<image::DynamicImage, String> {
    if asset.animations.is_empty() {
        return Ok(source.clone());
    }
    let fw = asset.frame_width.max(8);
    let fh = asset.frame_height.max(8);
    let columns = source.width().div_ceil(fw);
    let rows = source.height().div_ceil(fh);
    let available = columns.saturating_mul(rows);
    let longest = asset
        .animations
        .iter()
        .map(|a| a.frames.len())
        .max()
        .unwrap_or(0);
    if longest == 0 || longest > 255 || asset.animations.len() > 255 {
        return Err(format!(
            "Sprite '{}': quantidade de animacoes/frames fora do limite SGDK (1..255).",
            asset.resource_name
        ));
    }
    let width = fw
        .checked_mul(longest as u32)
        .ok_or("Largura de animacao excedida")?;
    let height = fh
        .checked_mul(asset.animations.len() as u32)
        .ok_or("Altura de animacao excedida")?;
    if u64::from(width) * u64::from(height) > SGDK_SPRITE_CANVAS_MAX_PIXELS {
        return Err(format!(
            "Sprite '{}': atlas de animacoes excede 64 megapixels; divida o recurso.",
            asset.resource_name
        ));
    }
    let mut canvas = image::RgbaImage::new(width, height);
    // rescomp assigns one animation index per image row. AST animation order is
    // also the order used by SPR_setAnim, so preserve it and materialize frames.
    // Transparent trailing cells are trimmed by rescomp, preserving row length.
    for (row, animation) in asset.animations.iter().enumerate() {
        for (column, frame) in animation.frames.iter().enumerate() {
            if *frame >= available {
                return Err(format!(
                    "Sprite '{}', animacao '{}': frame {} inexistente ({} frames no asset).",
                    asset.resource_name, animation.name, frame, available
                ));
            }
            let x = (frame % columns) * fw;
            let y = (frame / columns) * fh;
            let crop = source.crop_imm(
                x,
                y,
                fw.min(source.width() - x),
                fh.min(source.height() - y),
            );
            image::imageops::replace(
                &mut canvas,
                &crop.to_rgba8(),
                (column as u32 * fw).into(),
                (row as u32 * fh).into(),
            );
        }
    }
    Ok(image::DynamicImage::ImageRgba8(canvas))
}

fn stage_sgdk_tilemap_asset(source: &Path, destination: &Path) -> Result<(), String> {
    let image = image::open(source).map_err(|e| {
        format!(
            "Falha ao ler asset SGDK tilemap '{}': {}",
            source.display(),
            e
        )
    })?;
    write_indexed_bmp_8bit_with_canvas_palette_limit(
        &image,
        destination,
        image.width(),
        image.height(),
        16,
    )
    .map_err(|e| {
        format!(
            "Falha ao converter asset SGDK tilemap '{}' para '{}': {}",
            source.display(),
            destination.display(),
            e
        )
    })
}

fn round_up_to_multiple(value: u32, multiple: u32) -> u32 {
    if multiple == 0 {
        return value;
    }
    value.saturating_add(multiple.saturating_sub(1)) / multiple * multiple
}

fn sgdk_tilemap_staging_path(asset_path: &Path) -> PathBuf {
    sgdk_bitmap_staging_path(asset_path)
}

fn sgdk_bitmap_staging_path(asset_path: &Path) -> PathBuf {
    let mut staged = asset_path.to_path_buf();
    staged.set_extension("bmp");
    staged
}

fn snes_audio_staging_filename(resource_name: &str, asset_path: &str, suffix: &str) -> String {
    let extension = Path::new(asset_path)
        .extension()
        .and_then(|value| value.to_str())
        .filter(|value| !value.is_empty())
        .unwrap_or("bin");
    format!("{}_{}.{}", resource_name, suffix, extension)
}

fn write_indexed_bmp_8bit(image: &image::DynamicImage, destination: &Path) -> Result<(), String> {
    write_indexed_bmp_8bit_with_canvas(image, destination, image.width(), image.height())
}

fn write_indexed_bmp_8bit_with_canvas(
    image: &image::DynamicImage,
    destination: &Path,
    canvas_width: u32,
    canvas_height: u32,
) -> Result<(), String> {
    write_indexed_bmp_8bit_with_canvas_palette_limit(
        image,
        destination,
        canvas_width,
        canvas_height,
        256,
    )
}

fn write_indexed_bmp_8bit_with_canvas_palette_limit(
    image: &image::DynamicImage,
    destination: &Path,
    canvas_width: u32,
    canvas_height: u32,
    max_palette_colors: usize,
) -> Result<(), String> {
    let indexed = index_image(image, canvas_width, canvas_height, max_palette_colors)?;
    write_indexed_bmp_data(indexed, destination, canvas_width, canvas_height)
}

fn write_indexed_bmp_data(
    indexed: IndexedImage,
    destination: &Path,
    canvas_width: u32,
    canvas_height: u32,
) -> Result<(), String> {
    let width = canvas_width as usize;
    let height = canvas_height as usize;
    let row_stride = (width + 3) & !3;
    let pixel_data_size = row_stride * height;
    let palette_size = 256 * 4;
    let pixel_offset = 14 + 40 + palette_size;
    let file_size = pixel_offset + pixel_data_size;
    let (palette, indices) = (indexed.palette_bgr0, indexed.indices);

    let mut bytes = Vec::with_capacity(file_size);
    bytes.extend_from_slice(b"BM");
    bytes.extend_from_slice(&(file_size as u32).to_le_bytes());
    bytes.extend_from_slice(&0u16.to_le_bytes());
    bytes.extend_from_slice(&0u16.to_le_bytes());
    bytes.extend_from_slice(&(pixel_offset as u32).to_le_bytes());
    bytes.extend_from_slice(&40u32.to_le_bytes());
    bytes.extend_from_slice(&(width as i32).to_le_bytes());
    bytes.extend_from_slice(&(height as i32).to_le_bytes());
    bytes.extend_from_slice(&1u16.to_le_bytes());
    bytes.extend_from_slice(&8u16.to_le_bytes());
    bytes.extend_from_slice(&0u32.to_le_bytes());
    bytes.extend_from_slice(&(pixel_data_size as u32).to_le_bytes());
    bytes.extend_from_slice(&2835u32.to_le_bytes());
    bytes.extend_from_slice(&2835u32.to_le_bytes());
    bytes.extend_from_slice(&256u32.to_le_bytes());
    bytes.extend_from_slice(&0u32.to_le_bytes());

    for color in &palette {
        bytes.extend_from_slice(color);
    }
    for _ in palette.len()..256 {
        bytes.extend_from_slice(&[0, 0, 0, 0]);
    }

    for row in (0..height).rev() {
        let start = row * width;
        let end = start + width;
        bytes.extend_from_slice(&indices[start..end]);
        bytes.resize(bytes.len() + (row_stride - width), 0);
    }

    fs::write(destination, bytes).map_err(|e| {
        format!(
            "falha ao gravar BMP indexado '{}': {}",
            destination.display(),
            e
        )
    })
}

/// Indexacao usada pelo build (e pelo plano de paletas, que precisa das MESMAS cores na MESMA
/// ordem): indice 0 = transparencia; demais cores na ordem de primeira aparicao (varredura por
/// linhas). Com limite < 256, cores excedentes vao para a mais proxima (`quantized_pixels`).
pub(crate) struct IndexedImage {
    pub palette_bgr0: Vec<[u8; 4]>,
    pub indices: Vec<u8>,
    pub quantized_pixels: usize,
    pub source_colors: usize,
}

pub(crate) fn index_image(
    image: &image::DynamicImage,
    canvas_width: u32,
    canvas_height: u32,
    max_palette_colors: usize,
) -> Result<IndexedImage, String> {
    index_image_with_palette(
        image,
        canvas_width,
        canvas_height,
        max_palette_colors,
        &mut vec![[0, 0, 0, 0]],
        &mut Default::default(),
        true,
    )
}

fn index_image_with_palette(
    image: &image::DynamicImage,
    canvas_width: u32,
    canvas_height: u32,
    max_palette_colors: usize,
    palette: &mut Vec<[u8; 4]>,
    distinct: &mut std::collections::HashSet<[u8; 4]>,
    extend_palette: bool,
) -> Result<IndexedImage, String> {
    let rgba = image.to_rgba8();
    let width = canvas_width as usize;
    let height = canvas_height as usize;
    let max_palette_colors = max_palette_colors.clamp(1, 256);
    let mut indices = vec![0u8; width * height];
    let mut quantized_pixels = 0usize;

    for y in 0..rgba.height() as usize {
        for x in 0..rgba.width() as usize {
            let pixel = rgba.get_pixel(x as u32, y as u32);
            if pixel[3] == 0 {
                indices[y * width + x] = 0;
                continue;
            }
            let color = [pixel[2], pixel[1], pixel[0], 0];
            distinct.insert(color);
            let palette_index = palette
                .iter()
                .enumerate()
                .skip(1) // Index zero is transparency, including when RGB is black.
                .find_map(|(index, entry)| (*entry == color).then_some(index))
                .or_else(|| {
                    if extend_palette && palette.len() < max_palette_colors {
                        palette.push(color);
                        Some(palette.len() - 1)
                    } else if max_palette_colors < 256 {
                        quantized_pixels += 1;
                        nearest_palette_index(palette, color)
                    } else {
                        None
                    }
                })
                .ok_or_else(|| {
                    format!(
                        "Asset usa mais de 256 cores e nao pode ser convertido para BMP indexado: {}x{}",
                        rgba.width(),
                        rgba.height()
                    )
                })?;
            indices[y * width + x] = palette_index as u8;
        }
    }
    Ok(IndexedImage {
        palette_bgr0: palette.clone(),
        indices,
        quantized_pixels,
        source_colors: distinct.len(),
    })
}

/// Paleta de um PNG indexado de até 16 cores e presença de transparência explícita no índice 0.
/// Sem tRNS, a convenção legada usa a cor da primeira entrada como chave quando ela é única.
fn indexed_png_palette(path: &Path) -> Option<(Vec<[u8; 3]>, bool)> {
    let bytes = fs::read(path).ok()?;
    if bytes.len() < 8 || &bytes[..8] != b"\x89PNG\r\n\x1a\n" {
        return None;
    }
    let mut offset = 8usize;
    let mut indexed = false;
    let mut colors = Vec::new();
    let mut explicit_zero = false;
    while offset + 8 <= bytes.len() {
        let length = u32::from_be_bytes(bytes[offset..offset + 4].try_into().ok()?) as usize;
        let kind = &bytes[offset + 4..offset + 8];
        let data = bytes.get(offset + 8..offset + 8 + length)?;
        match kind {
            b"IHDR" => indexed = data.get(9) == Some(&3),
            b"PLTE" if indexed => {
                colors = data.chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect();
            }
            b"tRNS" if indexed => {
                explicit_zero =
                    matches!(data.split_first(), Some((0, rest)) if rest.iter().all(|&a| a == 255));
            }
            b"IDAT" | b"IEND" => break,
            _ => {}
        }
        offset += 12 + length;
    }
    let key = *colors.first()?;
    let valid = (2..=16).contains(&colors.len()) && (explicit_zero || !colors[1..].contains(&key));
    valid.then_some((colors, explicit_zero))
}

/// Abre um sprite usando os slots do PNG indexado. Uma chave RGB legada só é aplicada quando
/// o arquivo não declara a transparência do índice 0 por tRNS.
pub(crate) fn open_sgdk_sprite_image(
    path: &Path,
) -> Result<(image::DynamicImage, Vec<[u8; 4]>), String> {
    let image =
        image::open(path).map_err(|e| format!("Falha ao ler '{}': {}", path.display(), e))?;
    let Some((plte, explicit_zero)) = indexed_png_palette(path) else {
        return Ok((image, vec![[0, 0, 0, 0]]));
    };
    let mut seed = vec![[0, 0, 0, 0]];
    seed.extend(plte[1..].iter().map(|c| [c[2], c[1], c[0], 0]));
    if explicit_zero {
        return Ok((image, seed));
    }
    let key = plte[0];
    let mut rgba = image.to_rgba8();
    for pixel in rgba.pixels_mut() {
        if pixel[0] == key[0] && pixel[1] == key[1] && pixel[2] == key[2] {
            pixel[3] = 0;
        }
    }
    Ok((image::DynamicImage::ImageRgba8(rgba), seed))
}

fn sprite_page_palette(
    source: &image::DynamicImage,
    pages: &[SpriteAsset],
    seed: Vec<[u8; 4]>,
) -> Result<(Vec<[u8; 4]>, usize, usize), String> {
    let mut palette = seed;
    let mut distinct = Default::default();
    let mut quantized = 0;
    for page in pages {
        let image = arrange_sgdk_animation_rows(source, page)?;
        let indexed = index_image_with_palette(
            &image,
            image.width(),
            image.height(),
            16,
            &mut palette,
            &mut distinct,
            true,
        )?;
        quantized += indexed.quantized_pixels;
    }
    Ok((palette, quantized, distinct.len()))
}

/// Paleta (RGB, indice 0 = transparencia) que o build gera para um asset SGDK: sprite (com o
/// arranjo de animacoes) ou tilemap, limite de 16 entradas.
pub(crate) fn sgdk_asset_palette(
    project_dir: &Path,
    asset_path: &str,
    sprite: Option<&SpriteAsset>,
) -> Result<(Vec<[u8; 3]>, usize, usize), String> {
    let rel = sanitize_relative_asset_path(asset_path)?;
    let source = project_dir.join(rel);
    let (image, mut seed) = match sprite {
        Some(_) => open_sgdk_sprite_image(&source)?,
        None => (
            image::open(&source)
                .map_err(|e| format!("Falha ao ler '{}': {}", source.display(), e))?,
            vec![[0, 0, 0, 0]],
        ),
    };
    let (image, w, h) = match sprite {
        Some(asset) => {
            let pages = sprite_resource_pages(asset);
            if pages.len() > 1 {
                let (palette, quantized, colors) = sprite_page_palette(&image, &pages, seed)?;
                return Ok((
                    palette.iter().map(|c| [c[2], c[1], c[0]]).collect(),
                    quantized,
                    colors,
                ));
            }
            let image = arrange_sgdk_animation_rows(&image, asset)?;
            let fw = asset.frame_width.max(8);
            let fh = asset.frame_height.max(8);
            let w = round_up_to_multiple(image.width(), fw).max(fw);
            let h = round_up_to_multiple(image.height(), fh).max(fh);
            (image, w, h)
        }
        None => {
            let (w, h) = (image.width(), image.height());
            (image, w, h)
        }
    };
    let indexed =
        index_image_with_palette(&image, w, h, 16, &mut seed, &mut Default::default(), true)?;
    Ok((
        indexed
            .palette_bgr0
            .iter()
            .map(|c| [c[2], c[1], c[0]])
            .collect(),
        indexed.quantized_pixels,
        indexed.source_colors,
    ))
}

fn nearest_palette_index(palette: &[[u8; 4]], color: [u8; 4]) -> Option<usize> {
    palette
        .iter()
        .enumerate()
        .skip(1) // An opaque pixel must never become transparent during quantization.
        .min_by_key(|(_, candidate)| {
            let db = i32::from(candidate[0]) - i32::from(color[0]);
            let dg = i32::from(candidate[1]) - i32::from(color[1]);
            let dr = i32::from(candidate[2]) - i32::from(color[2]);
            db * db + dg * dg + dr * dr
        })
        .map(|(index, _)| index)
}

fn render_sgdk_makefile(project_slug: &str) -> String {
    format!(
        "PROJECT_NAME := {project_slug}\n\
         ROM_NAME := {project_slug}\n\
         SRC := $(wildcard src/*.c)\n\
         RES := $(wildcard res/*.*)\n\
         BINDIR := out\n\
         EXTRA_FLAGS += -include src/rds_project_config.h\n\
         include $(SGDK)/makefile.gen\n"
    )
}

fn render_sgdk_project_config(project: &Project) -> String {
    let settings = &project.settings;
    let title = c_string_literal(&settings.internal_rom_name);
    let region = c_string_literal(megadrive_region_code(&settings.region));
    let video_standard = c_string_literal(&settings.video_standard);
    format!(
        "#ifndef RDS_PROJECT_CONFIG_H\n\
         #define RDS_PROJECT_CONFIG_H\n\n\
         #define RDS_TARGET_MEGADRIVE 1\n\
         #define RDS_REGION_CODE {region}\n\
         #define RDS_VIDEO_STANDARD {video_standard}\n\
         #define RDS_ROM_INTERNAL_NAME {title}\n\
         #define RDS_SRAM_ENABLED {sram_enabled}\n\
         #define RDS_SRAM_SIZE_BYTES {sram_size}\n\
         #define RDS_SAVE_SLOTS {save_slots}\n\
         #define RDS_DEBUG_OVERLAY {debug_overlay}\n\n\
         #endif\n",
        sram_enabled = u8::from(settings.sram.enabled),
        sram_size = settings.sram.size_bytes,
        save_slots = settings.save_slots,
        debug_overlay = u8::from(settings.debug_overlay),
    )
}

fn c_string_literal(value: &str) -> String {
    let escaped = value
        .chars()
        .filter(|ch| ch.is_ascii() && !ch.is_ascii_control())
        .flat_map(|ch| match ch {
            '\\' => "\\\\".chars().collect::<Vec<_>>(),
            '"' => "\\\"".chars().collect::<Vec<_>>(),
            _ => vec![ch],
        })
        .collect::<String>();
    format!("\"{}\"", escaped)
}

fn render_pvsneslib_makefile(project_slug: &str, ast: &AstOutput) -> String {
    let tilemap_assets = collect_tilemap_assets(ast);
    let mut out = String::new();
    out.push_str("ifeq ($(strip $(PVSNESLIB_HOME)),)\n");
    out.push_str("$(error \"Please create an environment variable PVSNESLIB_HOME by following this guide: https://github.com/alekmaul/pvsneslib/wiki/Installation\")\n");
    out.push_str("endif\n\n");
    // ROMNAME precisa vir ANTES do include: versoes recentes de snes_rules
    // abortam com "ROMNAME must be set before including snes_rules".
    out.push_str(&format!("export ROMNAME := {}\n\n", project_slug));
    out.push_str("include ${PVSNESLIB_HOME}/devkitsnes/snes_rules\n\n");
    out.push_str("ifeq ($(OS),Windows_NT)\n");
    out.push_str("ifeq ($(strip $(PVSNESLIB_LIBDIR_WIN)),)\n");
    out.push_str("$(error \"PVSNESLIB_LIBDIR_WIN environment variable is required for Windows SNES builds\")\n");
    out.push_str("endif\n");
    out.push_str("override LIBDIRSOBJSW := $(PVSNESLIB_LIBDIR_WIN)\n");
    out.push_str("endif\n\n");
    out.push_str(".PHONY: bitmaps all postbuild\n\n");
    out.push_str("all: bitmaps postbuild\n\n");
    out.push_str("postbuild: $(ROMNAME).sfc\n");
    out.push_str("\t@mkdir -p out\n");
    out.push_str("\t@cp $(ROMNAME).sfc out/$(ROMNAME).sfc\n");
    out.push_str("\t@if [ -f $(ROMNAME).sym ]; then cp $(ROMNAME).sym out/$(ROMNAME).sym; fi\n\n");
    out.push_str("clean: cleanBuildRes cleanRom cleanGfx\n\n");

    let mut bitmap_targets = Vec::new();
    for (palette_entry, asset) in tilemap_assets.iter().enumerate() {
        let pic_target = format!("src/{}.pic", asset.resource_name);
        let map_target = format!("src/{}.map", asset.resource_name);
        let pal_target = format!("src/{}.pal", asset.resource_name);
        let bmp_target = format!("src/{}.bmp", asset.resource_name);
        bitmap_targets.push(pic_target.clone());
        bitmap_targets.push(map_target.clone());
        bitmap_targets.push(pal_target.clone());
        out.push_str(&format!(
            "{} {} {}: {}\n",
            pic_target, map_target, pal_target, bmp_target
        ));
        out.push_str("\t@echo convert bitmap ... $(notdir $<)\n");
        out.push_str(&format!(
            "\t$(GFXCONV) -s 8 -o 16 -u 16 -e {palette_entry} -p -m -y -t bmp -i $<\n\n"
        ));
    }

    for asset in &ast.sprite_assets {
        for name in super::wind_runtime::snes_pages(asset) {
            let pic_target = format!("src/{}.pic", name);
            let pal_target = format!("src/{}.pal", name);
            let data_target = format!("src/{}_data.as", name);
            let bmp_target = format!("src/{}.bmp", name);
            // Retangulo ou cena mista: `-s 8` grava tiles de 8 na ordem da imagem.
            // O emissor desenha uma celula por tile. Quadrado unico mantem `-s` nativo.
            let linear = ast.sprite_assets.iter().any(|candidate| {
                candidate.frame_width > 0
                    && candidate.frame_height > 0
                    && !(candidate.frame_width == candidate.frame_height
                        && matches!(candidate.frame_width, 8 | 16 | 32 | 64))
            });
            let sprite_size = if linear {
                8
            } else {
                asset.frame_width.max(asset.frame_height)
            };
            bitmap_targets.push(pic_target.clone());
            bitmap_targets.push(pal_target.clone());
            bitmap_targets.push(data_target.clone());
            out.push_str(&format!(
                "{} {} {}: {}\n",
                pic_target, pal_target, data_target, bmp_target
            ));
            out.push_str("\t@echo convert bitmap ... $(notdir $<)\n");
            out.push_str(&format!(
                "\t$(GFXCONV) -s {} -o 16 -u 16 -p -t bmp -i $<\n\n",
                sprite_size
            ));
        }
    }
    if bitmap_targets.is_empty() {
        out.push_str("bitmaps:\n\t@echo no sprite assets to convert for SNES\n");
    } else {
        out.push_str(&format!("bitmaps: {}\n", bitmap_targets.join(" ")));
    }
    out.push('\n');
    out
}

fn render_snes_data_asm(ast: &AstOutput) -> String {
    let mut out = String::new();
    let tilemap_assets = collect_tilemap_assets(ast);
    let sfx_resources = collect_sfx_resources(ast);
    let bgm_tracks = collect_bgm_tracks(ast);
    out.push_str(".include \"hdr.asm\"\n\n");

    if !tilemap_assets.is_empty() {
        out.push_str(".section \".rodata_bg\" superfree\n\n");
        for asset in &tilemap_assets {
            out.push_str(&format!("{}_til:\n", asset.resource_name));
            out.push_str(&format!(".incbin \"src/{}.pic\"\n", asset.resource_name));
            out.push_str(&format!("{}_tilend:\n\n", asset.resource_name));
            out.push_str(&format!("{}_map:\n", asset.resource_name));
            out.push_str(&format!(".incbin \"src/{}.map\"\n", asset.resource_name));
            out.push_str(&format!("{}_mapend:\n\n", asset.resource_name));
            out.push_str(&format!("{}_pal:\n", asset.resource_name));
            out.push_str(&format!(".incbin \"src/{}.pal\"\n", asset.resource_name));
            out.push_str(&format!("{}_palend:\n\n", asset.resource_name));
        }
        out.push_str(".ends\n\n");
    }

    for name in ast
        .sprite_assets
        .iter()
        .flat_map(super::wind_runtime::snes_pages)
    {
        out.push_str(&format!(
            ".section \".rosprite_{name}\" superfree\n.include \"src/{name}_data.as\"\n.ends\n"
        ));
    }

    if !sfx_resources.is_empty() || !bgm_tracks.is_empty() {
        out.push_str("\n\n.section \".roaudio\" superfree\n\n");
        for (resource_name, asset_path) in sfx_resources {
            out.push_str(&format!("{}_sfx:\n", resource_name));
            out.push_str(&format!(
                ".incbin \"src/{}\"\n",
                snes_audio_staging_filename(&resource_name, &asset_path, "sfx")
            ));
            out.push_str(&format!("{}_sfxend:\n\n", resource_name));
        }
        for (resource_name, asset_path) in bgm_tracks {
            out.push_str(&format!("{}_bgm:\n", resource_name));
            out.push_str(&format!(
                ".incbin \"src/{}\"\n",
                snes_audio_staging_filename(&resource_name, &asset_path, "bgm")
            ));
            out.push_str(&format!("{}_bgmend:\n\n", resource_name));
        }
        out.push_str(".ends\n");
    }

    out
}

fn render_snes_header(project: &Project) -> String {
    let mut title = project
        .name
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric() || *ch == ' ' || *ch == '_')
        .collect::<String>()
        .to_ascii_uppercase();
    title.truncate(21);

    format!(
        ".MEMORYMAP\n\
           SLOTSIZE $8000\n\
           DEFAULTSLOT 0\n\
           SLOT 0 $8000\n\
           SLOT 1 $0 $2000\n\
           SLOT 2 $2000 $E000\n\
           SLOT 3 $0 $10000\n\
         .ENDME\n\n\
         .ROMBANKSIZE $8000\n\
         .ROMBANKS 8\n\n\
         .SNESHEADER\n\
           ID \"SNES\"\n\
           NAME \"{title:<21}\"\n\
           SLOWROM\n\
           LOROM\n\
           CARTRIDGETYPE $00\n\
           ROMSIZE $08\n\
           SRAMSIZE $00\n\
           COUNTRY $01\n\
           LICENSEECODE $00\n\
           VERSION $00\n\
         .ENDSNES\n\n\
         .SNESNATIVEVECTOR\n\
           COP EmptyHandler\n\
           BRK EmptyHandler\n\
           ABORT EmptyHandler\n\
           NMI VBlank\n\
           IRQ EmptyHandler\n\
         .ENDNATIVEVECTOR\n\n\
         .SNESEMUVECTOR\n\
           COP EmptyHandler\n\
           ABORT EmptyHandler\n\
           NMI EmptyHandler\n\
           RESET tcc__start\n\
           IRQBRK EmptyHandler\n\
         .ENDEMUVECTOR\n"
    )
}

fn resolve_toolchain(
    environment: &BuildEnvironment,
    target: TargetSpec,
) -> Result<Toolchain, String> {
    match target.target {
        "megadrive" => {
            let root = environment
                .sgdk_root
                .clone()
                .or_else(|| (!environment.disable_auto_detect).then(|| detect_root("SGDK_ROOT", "sgdk")).flatten())
                .ok_or_else(|| {
                    "Toolchain SGDK nao encontrada. Configure SGDK_ROOT/GDK ou instale em toolchains/sgdk/."
                        .to_string()
                })?;
            let make_program = environment
                .sgdk_make_program
                .clone()
                .or_else(|| {
                    (!environment.disable_auto_detect)
                        .then(|| detect_make_program(&root))
                        .flatten()
                })
                .ok_or_else(|| {
                    format!(
                        "Nao foi possivel localizar 'make' para SGDK em '{}'.",
                        root.display()
                    )
                })?;
            Ok(Toolchain {
                root,
                make_program,
                bash_program: None,
            })
        }
        "snes" => {
            let root = environment
                .pvsneslib_root
                .clone()
                .or_else(|| (!environment.disable_auto_detect).then(|| detect_root("PVSNESLIB_HOME", "pvsneslib")).flatten())
                .ok_or_else(|| {
                    "Toolchain PVSnesLib nao encontrada. Configure PVSNESLIB_HOME ou instale em toolchains/pvsneslib/."
                        .to_string()
                })?;
            let make_program = environment
                .pvsneslib_make_program
                .clone()
                .or_else(|| {
                    (!environment.disable_auto_detect)
                        .then(|| detect_make_program(&root))
                        .flatten()
                })
                .or_else(|| {
                    (!environment.disable_auto_detect)
                        .then(|| find_in_path(&["make", "mingw32-make"]))
                        .flatten()
                })
                .or_else(|| {
                    (!environment.disable_auto_detect)
                        .then(|| {
                            detect_root("SGDK_ROOT", "sgdk")
                                .as_deref()
                                .and_then(detect_make_program)
                        })
                        .flatten()
                })
                .ok_or_else(|| {
                    format!(
                        "Nao foi possivel localizar 'make' para PVSnesLib em '{}'.",
                        root.display()
                    )
                })?;
            Ok(Toolchain {
                root,
                make_program,
                bash_program: environment.pvsneslib_bash_program.clone().or_else(|| {
                    (!environment.disable_auto_detect)
                        .then(detect_bash_program)
                        .flatten()
                }),
            })
        }
        other => Err(format!("Target '{}' nao suportado.", other)),
    }
}

/// True when a make/link failure is the SGDK `libmd.a` LTO-version mismatch, i.e.
/// the prebuilt library's LTO bytecode was generated by a different gcc than the
/// one linking now (common on Linux gcc 16 vs the bundled gcc 13 library).
fn is_lto_version_mismatch(stderr: &str) -> bool {
    let lower = stderr.to_ascii_lowercase();
    lower.contains("lto version")
        && (lower.contains("bytecode stream") || lower.contains("generated with lto version"))
}

fn invoke_make<F>(
    toolchain: &Toolchain,
    workspace: &BuildWorkspace,
    target: TargetSpec,
    log: &mut Vec<BuildLogLine>,
    on_log: &F,
) -> Result<(), String>
where
    F: Fn(BuildLogLine),
{
    macro_rules! emit {
        ($level:expr, $message:expr) => {{
            let entry = BuildLogLine {
                level: $level.to_string(),
                message: $message.to_string(),
            };
            on_log(entry.clone());
            log.push(entry);
        }};
    }

    let make_extension = toolchain
        .make_program
        .extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| extension.to_ascii_lowercase());
    let should_use_bash = target.target == "snes"
        && cfg!(target_os = "windows")
        && toolchain.bash_program.is_some()
        && !matches!(make_extension.as_deref(), Some("cmd") | Some("bat"));

    // Builds and runs the make command. `make_vars` are extra `NAME=value`
    // arguments (make command-line overrides), used by the LTO fallback below.
    let build_and_run = |make_vars: &[&str]| -> Result<std::process::Output, String> {
        if should_use_bash {
            if let Some(bash_program) = &toolchain.bash_program {
                let bash_make = to_shell_friendly_path(&toolchain.make_program);
                let mut command = Command::new(bash_program);
                command.current_dir(&workspace.root);
                command.env("PVSNESLIB_HOME", to_shell_friendly_path(&toolchain.root));
                command.env(
                    "PVSNESLIB_LIBDIR_WIN",
                    snes_library_dir_windows(&toolchain.root),
                );
                command
                    .arg("-lc")
                    .arg(format!("'{}'", bash_make.replace('\'', "'\\''")));
                command.output().map_err(|e| {
                    format!(
                        "Falha ao iniciar build SNES em '{}': {}",
                        workspace.root.display(),
                        e
                    )
                })
            } else {
                let mut command = Command::new(&toolchain.make_program);
                command.current_dir(&workspace.root);
                command.env("PVSNESLIB_HOME", to_shell_friendly_path(&toolchain.root));
                command.env(
                    "PVSNESLIB_LIBDIR_WIN",
                    snes_library_dir_windows(&toolchain.root),
                );
                command.output().map_err(|e| {
                    format!(
                        "Falha ao iniciar build SNES em '{}': {}",
                        workspace.root.display(),
                        e
                    )
                })
            }
        } else {
            let mut command = Command::new(&toolchain.make_program);
            command.current_dir(&workspace.root);
            if cfg!(target_os = "windows") {
                command.env("OS", "Windows_NT");
            }
            match target.target {
                "snes" => {
                    if cfg!(target_os = "windows") {
                        command.env("PVSNESLIB_HOME", to_shell_friendly_path(&toolchain.root));
                        command.env(
                            "PVSNESLIB_LIBDIR_WIN",
                            snes_library_dir_windows(&toolchain.root),
                        );
                    } else {
                        command.env("PVSNESLIB_HOME", &toolchain.root);
                    }
                }
                _ => {
                    let sgdk_env = sgdk_make_safe_path(&toolchain.root);
                    command.env("SGDK", &sgdk_env);
                    command.env("GDK", &sgdk_env);
                    configure_native_sgdk_path(&mut command, &toolchain.root);
                    if configure_windows_shell(&mut command).is_some() {
                        // SGDK's common.mk assigns SHELL with `:=`, so the
                        // command-line variable is required to override it.
                        // Keep the value space-free; the Git Bash bin dir is
                        // already first in PATH by configure_windows_shell.
                        // The bundled Windows make can crash when concurrent
                        // Cygwin recipes use the alternate shell.
                        command.arg("-j1");
                        command.arg("SHELL=sh.exe");
                    }
                    configure_java_for_sgdk(&mut command);
                    if let Ok(extra_flags) = std::env::var("RDS_EXTRA_FLAGS") {
                        let extra_flags = extra_flags.trim();
                        if !extra_flags.is_empty() {
                            command.env("EXTRA_FLAGS", extra_flags);
                        }
                    }
                }
            }
            command.args(make_vars);
            command.output().map_err(|e| {
                format!(
                    "Falha ao iniciar build em '{}': {}",
                    workspace.root.display(),
                    e
                )
            })
        }
    };

    let mut output = build_and_run(&[])?;

    // LTO-version fallback: the prebuilt SGDK release `libmd.a` embeds LTO
    // bytecode tied to the gcc it was built with. On a host whose cross-gcc has a
    // different LTO version (e.g. Linux gcc 16 vs the bundled gcc 13 library), the
    // release LTO link aborts with "bytecode stream ... generated with LTO version
    // N". The `debug` target links against `libmd_debug.a` (no LTO), which is
    // compatible, and still produces a runnable, padded/checksummed ROM.
    // `CONVSYM=true` neutralizes the debug symbol-injection step, whose native
    // `convsym` tool is Windows-only (the padROM step uses the Java `sizebnd`,
    // which works everywhere). Only retried for the SGDK path.
    if !output.status.success()
        && target.target != "snes"
        && is_lto_version_mismatch(&String::from_utf8_lossy(&output.stderr))
    {
        // The debug/no-LTO fallback changes the artifact profile (DEBUG=1, -O1,
        // no LTO), so it must NEVER silently replace a production release build.
        // It is gated behind an explicit Experimental opt-in; without opt-in an
        // LTO incompatibility is an actionable error.
        let fallback_opt_in = std::env::var("RDS_ALLOW_SGDK_DEBUG_FALLBACK")
            .map(|value| {
                let value = value.trim();
                value == "1" || value.eq_ignore_ascii_case("true")
            })
            .unwrap_or(false);
        if fallback_opt_in {
            emit!(
                "warn",
                "[experimental] fallback_used=true build_profile=debug debug_define=DEBUG=1: libmd.a (release) e LTO-incompativel com o m68k-elf-gcc detectado; RDS_ALLOW_SGDK_DEBUG_FALLBACK ativo -> rebuild pelo caminho debug/no-LTO (libmd_debug.a). Limitacao: NAO e o artefato de producao release (DEBUG=1, -O1, sem LTO); simbolos MDDBG nao injetados (convsym Windows-only ausente no Linux)."
            );
            output = build_and_run(&["debug", "CONVSYM=true"])?;
        } else {
            emit!(
                "error",
                "build_profile=release fallback_used=false: libmd.a (release) foi compilada com uma versao de LTO incompativel com o m68k-elf-gcc detectado (ex.: Linux gcc 16 vs lib gcc 13). Recompile a biblioteca SGDK com o mesmo gcc (release no-LTO) OU reexecute com RDS_ALLOW_SGDK_DEBUG_FALLBACK=1 para um build Experimental debug/no-LTO. Ver docs/11 e docs/12."
            );
            // Keep the failed release output; the block below returns the error.
        }
    }

    for line in String::from_utf8_lossy(&output.stdout).lines() {
        if !line.trim().is_empty() {
            emit!("info", line);
        }
    }

    for line in String::from_utf8_lossy(&output.stderr).lines() {
        if line.trim().is_empty() {
            continue;
        }
        if line.to_ascii_lowercase().contains("error") {
            emit!("error", line);
        } else {
            emit!("warn", line);
        }
    }

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let classified = classify_make_failure(stderr.as_ref());
        return Err(format!(
            "[{}] Build externo falhou com codigo {:?}.",
            classified,
            output.status.code()
        ));
    }

    Ok(())
}

fn classify_make_failure(stderr: &str) -> &'static str {
    let lower = stderr.to_ascii_lowercase();
    if lower.contains("resources.res") || lower.contains("rescomp") {
        return "emitter_resources_failed";
    }
    if lower.contains("java") && (lower.contains("not found") || lower.contains("nao encontrado")) {
        return "java_missing";
    }
    if lower.contains("make") && (lower.contains("not found") || lower.contains("nao reconhecido"))
    {
        return "toolchain_missing";
    }
    if lower.contains("asset referenciado nao encontrado") {
        return "asset_staging_failed";
    }
    "build_failed"
}

fn megadrive_region_code(region: &str) -> &'static str {
    match region {
        "usa" => "U  ",
        "japan" => "J  ",
        "europe" => "E  ",
        _ => "JUE",
    }
}

fn master_rom_artifact(
    rom_path: &Path,
    target: TargetSpec,
    project: &Project,
) -> Result<Option<String>, String> {
    if target.target != "megadrive" {
        return Ok(None);
    }

    let mut bytes = fs::read(rom_path).map_err(|error| {
        format!(
            "ROM mastering: falha ao ler '{}': {}",
            rom_path.display(),
            error
        )
    })?;
    if bytes.len() < 0x200 {
        return Ok(Some(format!(
            "ROM mastering: ROM Mega Drive pequena demais para header canonico; SRAM/internal title nao aplicados em '{}'.",
            rom_path.display()
        )));
    }

    apply_megadrive_project_header(&mut bytes, project);
    // sizebnd's SGDK checksum covers the header too. Recompute after applying
    // the project's title/region/SRAM, before exposing the final ROM artifact.
    if let Some(checksum) = crate::core::rom_mastering::sgdk_checksum(&bytes) {
        bytes[0x18E..0x190].copy_from_slice(&checksum.to_be_bytes());
    }
    fs::write(rom_path, &bytes).map_err(|error| {
        format!(
            "ROM mastering: falha ao gravar '{}': {}",
            rom_path.display(),
            error
        )
    })?;

    let sram_message = if project.settings.sram.enabled {
        format!(
            "SRAM {}KB declarada no header.",
            project.settings.sram.size_bytes / 1024
        )
    } else {
        "SRAM off no header.".to_string()
    };
    Ok(Some(format!(
        "ROM mastering Mega Drive: internal='{}' region='{}' {}",
        project.settings.internal_rom_name,
        megadrive_region_code(&project.settings.region).trim(),
        sram_message
    )))
}

fn apply_megadrive_project_header(bytes: &mut [u8], project: &Project) {
    fn write_padded_ascii(bytes: &mut [u8], range: std::ops::Range<usize>, value: &str) {
        bytes[range.clone()].fill(b' ');
        for (index, byte) in value
            .bytes()
            .filter(|byte| matches!(byte, 0x20..=0x7E))
            .take(range.len())
            .enumerate()
        {
            bytes[range.start + index] = byte.to_ascii_uppercase();
        }
    }

    let title = project.settings.internal_rom_name.trim();
    write_padded_ascii(bytes, 0x120..0x150, title);
    write_padded_ascii(bytes, 0x150..0x180, title);

    let region = megadrive_region_code(&project.settings.region).as_bytes();
    bytes[0x1F0..0x1F3].copy_from_slice(region);

    if project.settings.sram.enabled {
        bytes[0x1B0..0x1B2].copy_from_slice(b"RA");
        bytes[0x1B2] = 0xF8;
        bytes[0x1B3] = 0x20;
        let start = 0x0020_0000u32;
        let end = start + project.settings.sram.size_bytes.saturating_sub(1);
        bytes[0x1B4..0x1B8].copy_from_slice(&start.to_be_bytes());
        bytes[0x1B8..0x1BC].copy_from_slice(&end.to_be_bytes());
    } else {
        bytes[0x1B0..0x1B4].fill(b' ');
        bytes[0x1B4..0x1BC].fill(0);
    }
}

fn validate_rom_signature(rom_path: &Path, target: TargetSpec) -> Result<(), String> {
    if target.target != "megadrive" {
        return Ok(());
    }
    let bytes = fs::read(rom_path).map_err(|error| {
        format!(
            "Falha ao ler ROM gerada para validar assinatura '{}': {}",
            rom_path.display(),
            error
        )
    })?;
    let has_sega = bytes.windows(4).any(|window| window == b"SEGA");
    if !has_sega {
        return Err(format!(
            "[rom_signature_missing] ROM Mega Drive sem assinatura 'SEGA': '{}'.",
            rom_path.display()
        ));
    }
    Ok(())
}

fn detect_rom_artifact(workspace: &BuildWorkspace, target: TargetSpec) -> Option<PathBuf> {
    let mut files = collect_files(&workspace.out_dir).ok()?;
    files.extend(collect_files(&workspace.root).ok()?);
    files.sort();
    files.dedup();

    files.into_iter().find(|path| {
        target.rom_extensions.iter().any(|extension| {
            path.extension()
                .and_then(|ext| ext.to_str())
                .map(|ext| ext.eq_ignore_ascii_case(extension))
                .unwrap_or(false)
        })
    })
}

fn collect_files(dir: &Path) -> Result<Vec<PathBuf>, String> {
    let mut files = Vec::new();
    if !dir.exists() {
        return Ok(files);
    }

    for entry in
        fs::read_dir(dir).map_err(|e| format!("Falha ao listar '{}': {}", dir.display(), e))?
    {
        let entry =
            entry.map_err(|e| format!("Falha ao ler entrada em '{}': {}", dir.display(), e))?;
        let path = entry.path();
        if path.is_dir() {
            files.extend(collect_files(&path)?);
        } else {
            files.push(path);
        }
    }

    Ok(files)
}

fn sanitize_project_name(name: &str) -> String {
    let slug = name
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() {
                character.to_ascii_lowercase()
            } else {
                '_'
            }
        })
        .collect::<String>();

    let sanitized: String = slug.trim_matches('_').chars().take(48).collect();
    if sanitized.is_empty() {
        "retrodev_project".to_string()
    } else {
        sanitized
    }
}

pub const PALETTE_PLAN_FILE_NAME: &str = "rds-palette-plan.v1.json";

#[cfg(test)]
thread_local! {
    /// Controle negativo dos testes: emissao antiga, sem plano de paletas (so em `cfg(test)`).
    pub(crate) static DISABLE_PALETTE_PLAN_FOR_TEST: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

fn palette_plan_disabled() -> bool {
    #[cfg(test)]
    {
        DISABLE_PALETTE_PLAN_FOR_TEST.with(|c| c.get())
    }
    #[cfg(not(test))]
    {
        false
    }
}

pub(super) fn sanitize_relative_asset_path(asset_path: &str) -> Result<PathBuf, String> {
    let path = Path::new(asset_path.trim());
    if asset_path.trim().is_empty() {
        return Err("Asset com caminho vazio encontrado no projeto.".to_string());
    }
    if path.is_absolute() {
        return Err(format!(
            "Asset '{}' deve usar caminho relativo ao projeto.",
            asset_path
        ));
    }
    if path.components().any(|component| {
        matches!(
            component,
            Component::ParentDir | Component::RootDir | Component::Prefix(_)
        )
    }) {
        return Err(format!(
            "Asset '{}' nao pode escapar da raiz do projeto.",
            asset_path
        ));
    }
    Ok(path.to_path_buf())
}

fn sanitize_build_output_dir(output_dir: &str) -> Result<PathBuf, String> {
    let trimmed = output_dir.trim();
    if trimmed.is_empty() {
        return Err("Build.output_dir nao pode ser vazio.".to_string());
    }

    let path = Path::new(trimmed);
    if path.is_absolute() {
        return Err(format!(
            "Build.output_dir '{}' deve permanecer relativo ao projeto.",
            output_dir
        ));
    }

    if path.components().any(|component| {
        matches!(
            component,
            Component::ParentDir | Component::RootDir | Component::Prefix(_)
        )
    }) {
        return Err(format!(
            "Build.output_dir '{}' nao pode escapar da raiz do projeto.",
            output_dir
        ));
    }

    let normalized = path
        .components()
        .filter_map(|component| match component {
            Component::CurDir => None,
            Component::Normal(segment) => Some(segment),
            _ => None,
        })
        .collect::<PathBuf>();

    if normalized.as_os_str().is_empty() {
        return Err(format!(
            "Build.output_dir '{}' nao pode resolver para a raiz do projeto.",
            output_dir
        ));
    }

    Ok(normalized)
}

fn detect_root(env_var: &str, local_dir_name: &str) -> Option<PathBuf> {
    let env_vars = if local_dir_name == "sgdk" {
        vec![env_var, "GDK", "GDK_WIN"]
    } else {
        vec![env_var]
    };

    for candidate_env_var in env_vars {
        if let Ok(path) = std::env::var(candidate_env_var) {
            let path = PathBuf::from(path);
            if path.exists() && (local_dir_name != "sgdk" || is_sgdk_root_usable_on_host(&path)) {
                return Some(path);
            }
        }
    }

    if let Some(managed) = active_host_toolchain_root(local_dir_name) {
        let usable = if local_dir_name == "sgdk" {
            is_sgdk_root_usable_on_host(&managed)
        } else {
            managed.join("devkitsnes").join("snes_rules").exists()
        };
        if usable {
            return Some(managed);
        }
    }

    let local = repo_root().join("toolchains").join(local_dir_name);
    if local_dir_name == "sgdk" {
        if is_sgdk_root_usable_on_host(&local) {
            return Some(local);
        }
    } else if local_dir_name == "pvsneslib" && local.join("devkitsnes").join("snes_rules").exists()
    {
        return Some(local);
    }

    None
}

#[derive(serde::Deserialize)]
struct ActiveHostPointer {
    native_cache: PathBuf,
}

fn active_host_toolchain_root(local_dir_name: &str) -> Option<PathBuf> {
    let readiness_id = match local_dir_name {
        "sgdk" => Some("sgdk"),
        "pvsneslib" => Some("pvsneslib"),
        _ => None,
    };
    if let Some(path) = readiness_id.and_then(host_readiness_check_path) {
        return Some(path);
    }

    let cache_base = std::env::var_os("RDS_HOST_CACHE")
        .map(PathBuf::from)
        .or_else(|| {
            if cfg!(target_os = "windows") {
                std::env::var_os("LOCALAPPDATA")
                    .map(PathBuf::from)
                    .map(|path| path.join("RetroDevStudio").join("cache"))
            } else {
                std::env::var_os("XDG_CACHE_HOME")
                    .map(PathBuf::from)
                    .or_else(|| {
                        std::env::var_os("HOME").map(|path| PathBuf::from(path).join(".cache"))
                    })
                    .map(|path| path.join("retrodevstudio"))
            }
        })?;
    let pointer_path = cache_base.join("active-host.json");
    let pointer = fs::read_to_string(pointer_path)
        .ok()
        .and_then(|raw| serde_json::from_str::<ActiveHostPointer>(&raw).ok())?;
    Some(pointer.native_cache.join("toolchains").join(local_dir_name))
}

#[derive(serde::Deserialize)]
struct HostReadinessReport {
    checks: Vec<HostReadinessCheck>,
}

#[derive(serde::Deserialize)]
struct HostReadinessCheck {
    id: String,
    status: String,
    path: Option<PathBuf>,
}

fn host_readiness_check_path(check_id: &str) -> Option<PathBuf> {
    let report_path = std::env::var_os("RDS_HOST_READINESS_REPORT")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            repo_root()
                .join("src-tauri")
                .join("target-test")
                .join("validation")
                .join("host-readiness.json")
        });
    let raw = fs::read_to_string(report_path).ok()?;
    let report = serde_json::from_str::<HostReadinessReport>(&raw).ok()?;
    report
        .checks
        .into_iter()
        .find(|check| check.id == check_id && check.status == "ready")
        .and_then(|check| check.path)
}

fn is_sgdk_root_usable_on_host(root: &Path) -> bool {
    root.join("makefile.gen").is_file() && detect_sgdk_compiler(root).is_some()
}

fn detect_sgdk_compiler(root: &Path) -> Option<PathBuf> {
    let mut candidates = if cfg!(target_os = "windows") {
        vec![
            root.join("bin").join("gcc.exe"),
            root.join("bin").join("m68k-elf-gcc.exe"),
            root.join("bin").join("m68k-elf-gcc"),
        ]
    } else {
        vec![root.join("bin").join("m68k-elf-gcc")]
    };
    candidates.extend(find_in_path(&["m68k-elf-gcc"]));
    candidates.extend(host_readiness_check_path("m68k_gcc"));
    candidates.into_iter().find(|candidate| candidate.exists())
}

fn configure_native_sgdk_path(command: &mut Command, root: &Path) {
    if cfg!(target_os = "windows") {
        return;
    }
    // Desktop launches do not inherit the managed PATH injected by the E2E
    // runner. SGDK's native makefiles invoke compiler and helper tools by name.
    prepend_to_path(command, &root.join("bin"));
    if let Some(compiler) = detect_sgdk_compiler(root) {
        if let Some(bin) = compiler.parent() {
            prepend_to_path(command, bin);
        }
    }
}

fn configure_java_for_sgdk(command: &mut Command) {
    let Some(java_home) = detect_java_home() else {
        return;
    };

    command.env("JAVA_HOME", &java_home);
    prepend_to_path(command, &java_home.join("bin"));
}

fn configure_windows_shell(command: &mut Command) -> Option<PathBuf> {
    if !cfg!(target_os = "windows") {
        return None;
    }

    let bash_program = detect_bash_program()?;
    let bin_dir = bash_program.parent()?;
    let sh_program = bin_dir.join("sh.exe");
    if !sh_program.is_file() {
        return None;
    }

    // The SGDK Windows archive bundles a Cygwin shell that crashes on the
    // hosted Windows runner. GNU make honors SHELL, so prefer the installed
    // Git Bash/MSYS shell while keeping the official SGDK make/compiler.
    command.env("SHELL", "sh.exe");
    prepend_to_path(command, bin_dir);
    Some(sh_program)
}

fn detect_make_program(root: &Path) -> Option<PathBuf> {
    if cfg!(target_os = "windows") {
        // The SGDK release bundles a Cygwin make that can crash on newer
        // hosted Windows images. Prefer the runner's native MinGW make when
        // present, while retaining the official bundled fallback below.
        if let Some(system_make) = find_in_path(&["mingw32-make"]) {
            return Some(system_make);
        }
    }

    let mut candidates = vec![
        root.join("bin").join(platform_make_name()),
        root.join(platform_make_name()),
    ];
    if cfg!(target_os = "windows") {
        candidates.extend([
            root.join("bin").join("mingw32-make.exe"),
            root.join("mingw32-make.exe"),
        ]);
    }
    for candidate in candidates {
        if candidate.exists() {
            return Some(candidate);
        }
    }

    if cfg!(target_os = "windows") {
        find_in_path(&["make", "mingw32-make"])
    } else {
        find_in_path(&["make"])
    }
}

fn detect_java_home() -> Option<PathBuf> {
    std::env::var_os("JAVA_HOME")
        .map(PathBuf::from)
        .filter(|path| is_java_home_candidate(path))
        .or_else(|| active_host_toolchain_root("jdk").filter(|path| is_java_home_candidate(path)))
        .or_else(|| {
            let local = repo_root().join("toolchains").join("jdk");
            is_java_home_candidate(&local).then_some(local)
        })
}

fn detect_bash_program() -> Option<PathBuf> {
    [
        r"C:\Program Files\Git\usr\bin\bash.exe",
        r"C:\Program Files\Git\bin\bash.exe",
        r"C:\msys64\usr\bin\bash.exe",
    ]
    .into_iter()
    .map(PathBuf::from)
    .find(|path| path.exists())
    .or_else(|| {
        let output = Command::new("where").arg("bash").output().ok()?;
        if !output.status.success() {
            return None;
        }
        String::from_utf8_lossy(&output.stdout)
            .lines()
            .map(PathBuf::from)
            .find(|path| {
                path.exists()
                    && !path
                        .to_string_lossy()
                        .to_ascii_lowercase()
                        .contains("\\windows\\system32\\bash.exe")
            })
    })
}

fn is_java_home_candidate(path: &Path) -> bool {
    path.join("bin").join(platform_java_name()).exists()
}

fn platform_java_name() -> &'static str {
    if cfg!(target_os = "windows") {
        "java.exe"
    } else {
        "java"
    }
}

fn prepend_to_path(command: &mut Command, entry: &Path) {
    if !entry.exists() {
        return;
    }

    // Compose with the child environment, not the parent PATH. SGDK selects
    // Git Bash first and then adds Java: resetting PATH on the second call
    // loses the selected shell and can resolve sh.exe to SGDK's bundled one.
    let existing = command
        .get_envs()
        .find(|(key, _)| {
            if cfg!(target_os = "windows") {
                key.to_string_lossy().eq_ignore_ascii_case("PATH")
            } else {
                *key == "PATH"
            }
        })
        .map(|(_, value)| value.unwrap_or_default().to_os_string())
        .unwrap_or_else(|| std::env::var_os("PATH").unwrap_or_default());
    let mut path_value = OsString::new();
    path_value.push(entry.as_os_str());
    if !existing.is_empty() {
        path_value.push(if cfg!(target_os = "windows") {
            ";"
        } else {
            ":"
        });
        path_value.push(existing);
    }

    command.env("PATH", path_value);
}

fn to_shell_friendly_path(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

/// Em Windows, resolve o caminho 8.3 (short path) sem espacos quando o caminho
/// original contem espacos. Necessario porque os makefiles do SGDK fazem
/// `include $(SGDK)/makefile.gen` e o GNU make quebra com `*** empty variable
/// name. Stop.` quando `$(SGDK)` (ou outras variaveis interpoladas no make)
/// contem espacos. Nao esconde a falha: se a conversao 8.3 nao estiver
/// disponivel, o chamador usa o caminho longo e a falha real continua visivel.
#[cfg(target_os = "windows")]
fn windows_space_free_path(path: &Path) -> Option<PathBuf> {
    if !path.to_string_lossy().contains(' ') {
        return None;
    }
    // 1) Caminho 8.3 (short name) quando o volume tiver geracao 8dot3 ativa.
    if let Some(short) = windows_short_path_8dot3(path) {
        return Some(short);
    }
    // 2) Fallback resiliente: junction (mklink /J) num diretorio temporario
    //    sem espacos. Cobre volumes com geracao 8dot3 desabilitada.
    windows_junction_to(path)
}

/// Resolve o caminho 8.3 via `cmd` (`%~sI`). Retorna `None` se o resultado
/// ainda contiver espacos (geracao 8dot3 desabilitada no volume).
#[cfg(target_os = "windows")]
fn windows_short_path_8dot3(path: &Path) -> Option<PathBuf> {
    let output = Command::new("cmd")
        .args(["/C", "for %I in (\"%RDS_LONG_PATH%\") do @echo %~sI"])
        .env("RDS_LONG_PATH", path.as_os_str())
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let short = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if short.is_empty() || short.contains(' ') {
        return None;
    }
    let candidate = PathBuf::from(short);
    candidate.exists().then_some(candidate)
}

/// Cria (idempotente) uma junction sem espacos apontando para `target` e
/// retorna o caminho da junction. Usado para alimentar makefiles do SGDK que
/// nao toleram espacos em `$(SGDK)`/`$(GDK)`.
#[cfg(target_os = "windows")]
fn windows_junction_to(target: &Path) -> Option<PathBuf> {
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};

    let base = std::env::temp_dir();
    if base.to_string_lossy().contains(' ') {
        return None;
    }
    let mut hasher = DefaultHasher::new();
    target.to_string_lossy().to_lowercase().hash(&mut hasher);
    let link = base.join(format!("rds-sgdk-{:016x}", hasher.finish()));

    // Reutiliza a junction se ja resolve para uma toolchain valida.
    if link.join("bin").exists() || link.join("makefile.gen").exists() {
        return (!link.to_string_lossy().contains(' ')).then_some(link);
    }
    if link.exists() {
        let _ = std::fs::remove_dir_all(&link);
    }

    let status = Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .arg(&link)
        .arg(target)
        .output()
        .ok()?;
    if !status.status.success() {
        return None;
    }
    (link.exists() && !link.to_string_lossy().contains(' ')).then_some(link)
}

#[cfg(not(target_os = "windows"))]
fn windows_space_free_path(_path: &Path) -> Option<PathBuf> {
    None
}

/// Caminho seguro para interpolacao em makefiles do SGDK: usa 8.3 se houver
/// espacos, senao mantem o caminho original.
fn sgdk_make_safe_path(path: &Path) -> PathBuf {
    windows_space_free_path(path).unwrap_or_else(|| path.to_path_buf())
}

fn snes_library_dir_windows(root: &Path) -> String {
    root.join("pvsneslib")
        .join("lib")
        .join("LoROM_SlowROM")
        .to_string_lossy()
        .replace('\\', "/")
}

fn platform_make_name() -> &'static str {
    if cfg!(target_os = "windows") {
        "make.exe"
    } else {
        "make"
    }
}

fn find_in_path(candidates: &[&str]) -> Option<PathBuf> {
    let locator = if cfg!(target_os = "windows") {
        "where"
    } else {
        "which"
    };
    for candidate in candidates {
        if let Ok(output) = Command::new(locator).arg(candidate).output() {
            if output.status.success() {
                let path = String::from_utf8_lossy(&output.stdout)
                    .lines()
                    .next()
                    .map(PathBuf::from)?;
                if path.exists() {
                    return Some(path);
                }
            }
        }
    }
    None
}

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")))
}

#[cfg(test)]
mod tests {
    #[test]
    fn mode2_packing_deduplicates_patterns_and_preserves_the_two_field_rows() {
        use super::{pack_sgdk_interlace_map, TilemapAsset};

        let mut asset = TilemapAsset {
            asset_path: "fields.png".into(),
            resource_name: "fields".into(),
            pattern_height: 16,
            map_width: 3,
            map_height: 1,
            cells: vec![2, u32::MAX, 1],
        };
        let pixels: Vec<u8> = (0..256).map(|offset| 1 + (offset / 16 % 2) as u8).collect();
        let (patterns, cells) = pack_sgdk_interlace_map(&asset, &pixels, 16, 16).unwrap();
        assert_eq!(cells, [1, 0, 1]);
        assert_eq!(patterns.len(), 1);
        assert_eq!(
            patterns[0],
            std::array::from_fn(|row| if row % 2 == 0 {
                0x1111_1111
            } else {
                0x2222_2222
            })
        );

        asset.pattern_height = 8;
        let (legacy, _) = pack_sgdk_interlace_map(&asset, &pixels[..128], 16, 8).unwrap();
        assert_eq!(
            &legacy[0][..4],
            &[0x1111_1111, 0x1111_1111, 0x2222_2222, 0x2222_2222]
        );
    }

    #[test]
    fn wrapper_refusal_reason_reads_json_and_bridge_lines() {
        let log = "make: ok\n{\"status\": \"blocked\", \"reason\": \"domestic ROM title is still a template placeholder: SAMPLE PROGRAM\"}\n";
        assert_eq!(
            super::wrapper_refusal_reason(log).as_deref(),
            Some("domestic ROM title is still a template placeholder: SAMPLE PROGRAM")
        );
        assert_eq!(
            super::wrapper_refusal_reason(
                "x\nwine_bridge_status=blocked reason=sgdk_missing path=/x\n"
            )
            .as_deref(),
            Some("sgdk_missing path=/x")
        );
        assert_eq!(super::wrapper_refusal_reason("all good\n"), None);
    }

    #[test]
    fn indexed_bitmap_keeps_opaque_black_distinct_from_transparency() {
        let destination = std::env::temp_dir().join(format!("rds-mask-{}.bmp", std::process::id()));
        let image = image::DynamicImage::ImageRgba8(
            image::RgbaImage::from_raw(3, 1, vec![0, 0, 0, 0, 0, 0, 0, 255, 255, 0, 0, 255])
                .unwrap(),
        );
        super::write_indexed_bmp_8bit_with_canvas_palette_limit(&image, &destination, 3, 1, 3)
            .unwrap();
        let bytes = std::fs::read(&destination).unwrap();
        let offset = u32::from_le_bytes(bytes[10..14].try_into().unwrap()) as usize;
        assert_eq!(bytes[offset], 0);
        assert_ne!(
            bytes[offset + 1],
            0,
            "opaque black disappeared into the mask"
        );
        assert_ne!(bytes[offset + 2], 0);
        assert_eq!(
            super::nearest_palette_index(&[[0, 0, 0, 0], [1, 1, 1, 0]], [0, 0, 0, 0]),
            Some(1)
        );
        std::fs::remove_file(destination).unwrap();
    }
    use super::*;

    /// PNG indexado de 4x1 (8 bits/pixel), PLTE dado, sem compressao (deflate "stored").
    fn indexed_png(plte: &[[u8; 3]], pixels: &[u8], explicit_zero: bool) -> Vec<u8> {
        fn crc32(data: &[u8]) -> u32 {
            let mut crc = 0xFFFF_FFFFu32;
            for byte in data {
                crc ^= u32::from(*byte);
                for _ in 0..8 {
                    crc = if crc & 1 != 0 {
                        (crc >> 1) ^ 0xEDB8_8320
                    } else {
                        crc >> 1
                    };
                }
            }
            !crc
        }
        fn chunk(out: &mut Vec<u8>, kind: &[u8], data: &[u8]) {
            out.extend_from_slice(&(data.len() as u32).to_be_bytes());
            let mut body = kind.to_vec();
            body.extend_from_slice(data);
            out.extend_from_slice(&body);
            out.extend_from_slice(&crc32(&body).to_be_bytes());
        }
        let mut raw = vec![0u8];
        raw.extend_from_slice(pixels);
        let (mut a, mut b) = (1u32, 0u32);
        for byte in &raw {
            a = (a + u32::from(*byte)) % 65521;
            b = (b + a) % 65521;
        }
        let mut zlib = vec![0x78, 0x01, 0x01];
        zlib.extend_from_slice(&(raw.len() as u16).to_le_bytes());
        zlib.extend_from_slice(&(!(raw.len() as u16)).to_le_bytes());
        zlib.extend_from_slice(&raw);
        zlib.extend_from_slice(&((b << 16) | a).to_be_bytes());
        let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
        let mut ihdr = (pixels.len() as u32).to_be_bytes().to_vec();
        ihdr.extend_from_slice(&1u32.to_be_bytes());
        ihdr.extend_from_slice(&[8, 3, 0, 0, 0]);
        chunk(&mut out, b"IHDR", &ihdr);
        chunk(&mut out, b"PLTE", &plte.concat());
        if explicit_zero {
            chunk(&mut out, b"tRNS", &[0]);
        }
        chunk(&mut out, b"IDAT", &zlib);
        chunk(&mut out, b"IEND", &[]);
        out
    }

    #[test]
    fn indexed_png_keeps_file_palette_order_and_index_zero_is_transparent() {
        let dir = std::env::temp_dir().join(format!("rds-plte-{}", std::process::id()));
        fs::create_dir_all(&dir).expect("dir");
        // Magenta no indice 0 (chave), cores em ordem que difere da ordem de aparicao.
        let plte = [[255, 0, 255], [10, 20, 30], [40, 50, 60], [70, 80, 90]];
        let path = dir.join("frame.png");
        fs::write(&path, indexed_png(&plte, &[3, 0, 1, 3], false)).expect("png");
        assert_eq!(indexed_png_palette(&path), Some((plte.to_vec(), false)));
        let (colors, quantized, distinct) = sgdk_asset_palette(&dir, "frame.png", None)
            .map(|_| ())
            .and_then(|_| {
                let (image, mut seed) = open_sgdk_sprite_image(&path)?;
                let indexed = index_image_with_palette(
                    &image,
                    4,
                    1,
                    16,
                    &mut seed,
                    &mut Default::default(),
                    true,
                )?;
                assert_eq!(
                    indexed.indices,
                    vec![3, 0, 1, 3],
                    "indices do arquivo; magenta transparente"
                );
                Ok((
                    indexed.palette_bgr0,
                    indexed.quantized_pixels,
                    indexed.source_colors,
                ))
            })
            .expect("index");
        assert_eq!(colors.len(), 4, "magenta nao vira cor visivel");
        assert_eq!(colors[1], [30, 20, 10, 0]);
        assert_eq!((quantized, distinct), (0, 2));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn indexed_png_with_explicit_transparency_keeps_shared_slots_after_erasing_a_color() {
        let dir = std::env::temp_dir().join(format!("rds-plte-trns-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let plte = [[0, 0, 0], [214, 31, 88], [122, 201, 105], [0, 0, 0]];
        let original = dir.join("original.png");
        let changed = dir.join("changed.png");
        fs::write(&original, indexed_png(&plte, &[2, 1, 0, 3], true)).unwrap();
        fs::write(&changed, indexed_png(&plte, &[2, 0, 0, 3], true)).unwrap();

        let (base_image, base_seed) = open_sgdk_sprite_image(&original).unwrap();
        let (image, mut seed) = open_sgdk_sprite_image(&changed).unwrap();
        assert_eq!(base_seed, seed);
        assert_eq!(base_image.to_rgba8().get_pixel(3, 0).0, [0, 0, 0, 255]);
        let indexed =
            index_image_with_palette(&image, 4, 1, 16, &mut seed, &mut Default::default(), true)
                .unwrap();
        assert_eq!(indexed.indices, [2, 0, 0, 3]);
        assert_eq!(indexed.palette_bgr0, base_seed);
        let _ = fs::remove_dir_all(&dir);
    }

    use crate::core::diagnostics::{ActionableDiagnostic, DiagnosticArea, DiagnosticSeverity};
    use crate::tools::photo2sgdk::import_art_asset_internal;
    use crate::ugdm::entities::{ProjectSettings, SaveRamConfig};
    use image::{ImageBuffer, Rgba};
    use std::sync::{Mutex, OnceLock};
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn snes_resident_layers_use_matching_distinct_palette_entries() {
        use crate::compiler::ast_generator::AstNode;
        let mut ast = AstOutput {
            nodes: Vec::new(),
            sprite_assets: Vec::new(),
            logic_scripts: Vec::new(),
        };
        for name in ["foreground", "background"] {
            ast.nodes.push(AstNode::LoadTilemap {
                pattern_height: 8,
                resource_name: name.into(),
                asset_path: format!("{name}.png"),
                map_width: 64,
                map_height: 64,
                cells: Vec::new(),
            });
            ast.nodes.push(AstNode::DrawTilemap {
                resource_name: name.into(),
                x: 0,
                y: 0,
                scroll_x: 0,
                scroll_y: 0,
                plane: None,
                priority_high: false,
                priority_regions: Vec::new(),
            });
        }
        ast.nodes.extend([
            AstNode::GameLoopBegin,
            AstNode::SpriteUpdate,
            AstNode::VSync,
            AstNode::GameLoopEnd,
        ]);
        let makefile = render_pvsneslib_makefile("layers", &ast);
        assert!(makefile.contains("-e 0 -p -m -y"));
        assert!(makefile.contains("-e 1 -p -m -y"));
        let output = super::super::snes_emitter::emit_snes(&ast, "Layers");
        assert!(output
            .main_c
            .contains("bgInitTileSet(0, &foreground_til, &foreground_pal, 0,"));
        assert!(output
            .main_c
            .contains("bgInitTileSet(1, &background_til, &background_pal, 1,"));
        assert!(output.main_c.contains("SC_64x64, 0x1000)"));
    }

    #[test]
    fn pvsneslib_makefile_sets_romname_before_including_snes_rules() {
        // Regressao: versoes recentes de snes_rules abortam o build com
        // "ROMNAME must be set before including snes_rules". O gerador emitia o
        // include antes do ROMNAME, entao o build SNES quebrava assim que a
        // toolchain baixada do upstream trazia esse guard. Nada cobria a ordem.
        let ast = AstOutput {
            nodes: Vec::new(),
            sprite_assets: Vec::new(),
            logic_scripts: Vec::new(),
        };
        let makefile = render_pvsneslib_makefile("demo_slug", &ast);

        let romname_at = makefile
            .find("export ROMNAME :=")
            .expect("makefile deve exportar ROMNAME");
        let include_at = makefile
            .find("include ${PVSNESLIB_HOME}/devkitsnes/snes_rules")
            .expect("makefile deve incluir snes_rules");

        assert!(
            romname_at < include_at,
            "ROMNAME precisa ser definido antes do include de snes_rules \
             (romname={romname_at}, include={include_at})"
        );
        assert!(makefile.contains("export ROMNAME := demo_slug"));
    }

    fn test_serial_guard() -> std::sync::MutexGuard<'static, ()> {
        static TEST_SERIAL: OnceLock<Mutex<()>> = OnceLock::new();
        TEST_SERIAL
            .get_or_init(|| Mutex::new(()))
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    struct EnvVarGuard {
        key: &'static str,
        previous: Option<std::ffi::OsString>,
    }

    impl EnvVarGuard {
        fn remove(key: &'static str) -> Self {
            let previous = std::env::var_os(key);
            std::env::remove_var(key);
            Self { key, previous }
        }

        fn set_path(key: &'static str, value: &Path) -> Self {
            let previous = std::env::var_os(key);
            std::env::set_var(key, value);
            Self { key, previous }
        }

        fn set(key: &'static str, value: &str) -> Self {
            let previous = std::env::var_os(key);
            std::env::set_var(key, value);
            Self { key, previous }
        }
    }

    impl Drop for EnvVarGuard {
        fn drop(&mut self) {
            if let Some(previous) = &self.previous {
                std::env::set_var(self.key, previous);
            } else {
                std::env::remove_var(self.key);
            }
        }
    }

    #[test]
    fn prepending_java_preserves_the_selected_shell_path() {
        let root = temp_dir("command-path-order");
        let shell_bin = root.join("git-shell");
        let java_bin = root.join("java-bin");
        let bundled_bin = root.join("bundled-shell");
        for directory in [&shell_bin, &java_bin, &bundled_bin] {
            fs::create_dir_all(directory).unwrap();
        }
        let mut command = Command::new("unused");
        command.env("PATH", &bundled_bin);
        prepend_to_path(&mut command, &shell_bin);
        prepend_to_path(&mut command, &java_bin);
        let actual = command
            .get_envs()
            .find(|(key, _)| *key == "PATH")
            .and_then(|(_, value)| value)
            .unwrap();
        assert_eq!(
            std::env::split_paths(actual).collect::<Vec<_>>(),
            vec![java_bin, shell_bin, bundled_bin]
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn selected_shell_executes_after_java_path_configuration() {
        use std::os::unix::fs::PermissionsExt;
        let root = temp_dir("selected-shell-exec");
        let shell_bin = root.join("git-shell");
        let java_bin = root.join("java-bin");
        let bundled_bin = root.join("bundled-shell");
        for directory in [&shell_bin, &java_bin, &bundled_bin] {
            fs::create_dir_all(directory).unwrap();
        }
        for (directory, content) in [
            (&shell_bin, "#!/bin/sh\nprintf selected-shell\n"),
            (&bundled_bin, "#!/bin/sh\nexit 5\n"),
        ] {
            let script = directory.join("rds-selected-shell");
            fs::write(&script, content).unwrap();
            fs::set_permissions(&script, fs::Permissions::from_mode(0o755)).unwrap();
        }
        let mut command = Command::new("/bin/sh");
        command.args(["-c", "rds-selected-shell"]);
        command.env("PATH", &bundled_bin);
        prepend_to_path(&mut command, &shell_bin);
        prepend_to_path(&mut command, &java_bin);
        let output = command.output().unwrap();
        assert!(output.status.success(), "selected shell lost: {:?}", output);
        assert_eq!(output.stdout, b"selected-shell");
        fs::remove_dir_all(root).unwrap();
    }

    fn temp_dir(prefix: &str) -> PathBuf {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system time before unix epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!(
            "retro-dev-studio-build-{}-{}-{}",
            prefix,
            std::process::id(),
            nonce
        ));
        fs::create_dir_all(&path).expect("failed to create temp dir");
        path
    }

    fn fixture_dir(name: &str) -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests")
            .join("fixtures")
            .join("projects")
            .join(name)
    }

    fn copy_dir_all(src: &Path, dst: &Path) {
        fs::create_dir_all(dst).expect("create fixture dst");
        for entry in fs::read_dir(src).expect("read fixture dir") {
            let entry = entry.expect("read fixture entry");
            let src_path = entry.path();
            let dst_path = dst.join(entry.file_name());
            if src_path.is_dir() {
                if entry.file_name() == std::ffi::OsStr::new("build") {
                    continue;
                }
                copy_dir_all(&src_path, &dst_path);
            } else {
                fs::copy(&src_path, &dst_path).expect("copy fixture file");
            }
        }
    }

    fn workspace_copy(fixture_name: &str) -> PathBuf {
        let dst = temp_dir(fixture_name);
        copy_dir_all(&fixture_dir(fixture_name), &dst);
        dst
    }

    #[test]
    fn test_scene_override_is_validated_and_never_touches_project_rds() {
        let project_dir = workspace_copy("megadrive_dummy");
        let before = fs::read(project_dir.join("project.rds")).expect("read project.rds");
        assert_eq!(
            validate_test_scene(&project_dir, "scenes/main.json").as_deref(),
            Ok("scenes/main.json")
        );
        for bad in [
            "",
            "../outside.json",
            "/etc/passwd",
            "scenes/../../x.json",
            "scenes/missing.json",
        ] {
            assert!(
                validate_test_scene(&project_dir, bad).is_err(),
                "accepted {bad:?}"
            );
        }
        let environment = BuildEnvironment::detect();
        let result =
            run_build_with_test_scene(&project_dir, Some("../outside.json"), &environment, |_| {});
        assert!(!result.ok);
        assert!(result.rom_path.is_empty());
        assert!(result
            .log
            .iter()
            .any(|line| line.message.contains("Inicio de teste recusado")));
        assert_eq!(
            fs::read(project_dir.join("project.rds")).expect("reread"),
            before
        );
        let _ = fs::remove_dir_all(&project_dir);
    }

    fn write_project_fixture(project_dir: &Path, project: &Project) {
        fs::write(
            project_dir.join("project.rds"),
            serde_json::to_string_pretty(project).expect("serialize fixture project"),
        )
        .expect("write fixture project");
    }

    fn fake_make_script(dir: &Path, extension: &str) -> PathBuf {
        let path = if cfg!(target_os = "windows") {
            dir.join("fake-make.cmd")
        } else {
            dir.join("fake-make.sh")
        };

        let content = if cfg!(target_os = "windows") {
            format!(
                "@echo off\r\n\
                 if not exist out mkdir out\r\n\
                 echo fake build for %CD%\r\n\
                 echo ROM> out\\artifact.{extension}\r\n\
                 exit /b 0\r\n"
            )
        } else {
            format!(
                "#!/bin/sh\n\
                 mkdir -p out\n\
                 echo \"fake build for $(pwd)\"\n\
                 printf 'ROM' > out/artifact.{extension}\n"
            )
        };

        fs::write(&path, content).expect("write fake make script");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut permissions = fs::metadata(&path).expect("stat fake make").permissions();
            permissions.set_mode(0o755);
            fs::set_permissions(&path, permissions).expect("chmod fake make");
        }
        path
    }

    fn fake_toolchain(root_name: &str, extension: &str) -> (PathBuf, PathBuf) {
        let root = temp_dir(root_name);
        let bin_dir = root.join("bin");
        fs::create_dir_all(&bin_dir).expect("create fake toolchain bin");
        fs::write(root.join("makefile.gen"), "# fake SGDK makefile\n")
            .expect("write fake SGDK makefile marker");
        let compiler_marker = bin_dir.join(if cfg!(target_os = "windows") {
            "gcc.exe"
        } else {
            "m68k-elf-gcc"
        });
        fs::write(&compiler_marker, "").expect("write fake compiler marker");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut permissions = fs::metadata(&compiler_marker)
                .expect("stat fake compiler marker")
                .permissions();
            permissions.set_mode(0o755);
            fs::set_permissions(&compiler_marker, permissions).expect("chmod fake compiler marker");
        }
        let make_program = fake_make_script(&bin_dir, extension);
        (root, make_program)
    }

    #[test]
    fn build_environment_detects_sgdk_from_gdk_env_alias() {
        let _serial = test_serial_guard();
        let (sgdk_root, make_program) = fake_toolchain("sgdk-gdk-env-alias", "md");
        let detected_make = sgdk_root.join("bin").join(platform_make_name());
        fs::copy(&make_program, &detected_make).expect("copy fake make to canonical name");
        let _sgdk_root_env = EnvVarGuard::remove("SGDK_ROOT");
        let _gdk_win_env = EnvVarGuard::remove("GDK_WIN");
        let _gdk_env = EnvVarGuard::set_path("GDK", &sgdk_root);

        let env = BuildEnvironment::detect();

        assert_eq!(env.sgdk_root.as_deref(), Some(sgdk_root.as_path()));
        let expected_make = if cfg!(target_os = "windows") {
            find_in_path(&["mingw32-make"]).unwrap_or_else(|| detected_make.clone())
        } else {
            detected_make.clone()
        };
        assert_eq!(
            env.sgdk_make_program.as_deref(),
            Some(expected_make.as_path())
        );

        let _ = fs::remove_dir_all(sgdk_root);
    }

    #[cfg(unix)]
    #[test]
    fn desktop_launch_finds_managed_compiler_without_shell_setup() {
        let _serial = test_serial_guard();
        let root = temp_dir("desktop-managed-compiler");
        let sgdk = root.join("sgdk");
        let compiler_bin = root.join("m68k-elf/bin");
        fs::create_dir_all(sgdk.join("bin")).unwrap();
        fs::create_dir_all(&compiler_bin).unwrap();
        fs::write(sgdk.join("makefile.gen"), "# fixture").unwrap();
        let compiler = compiler_bin.join("m68k-elf-gcc");
        fs::write(&compiler, "fixture").unwrap();
        let report = root.join("host-readiness.json");
        fs::write(
            &report,
            serde_json::to_vec(&serde_json::json!({
                "checks": [{"id": "m68k_gcc", "status": "ready", "path": compiler}]
            }))
            .unwrap(),
        )
        .unwrap();
        let _report = EnvVarGuard::set_path("RDS_HOST_READINESS_REPORT", &report);
        let _path = EnvVarGuard::set_path("PATH", &root.join("empty-path"));

        assert!(is_sgdk_root_usable_on_host(&sgdk));
        let mut command = Command::new("unused");
        command.env_remove("PATH");
        configure_native_sgdk_path(&mut command, &sgdk);
        let child_path = command
            .get_envs()
            .find(|(key, _)| *key == "PATH")
            .and_then(|(_, value)| value)
            .unwrap();
        assert_eq!(
            std::env::split_paths(child_path).collect::<Vec<_>>(),
            vec![compiler_bin, sgdk.join("bin")]
        );

        fs::remove_file(&compiler).unwrap();
        assert!(
            !is_sgdk_root_usable_on_host(&sgdk),
            "stale READY must not hide missing compiler"
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn sgdk_animation_rows_follow_named_frame_sequences_and_reject_missing_frames() {
        use crate::compiler::ast_generator::SpriteAnimation;
        let source =
            image::RgbaImage::from_fn(32, 8, |x, _| image::Rgba([(x / 8 + 1) as u8, 0, 0, 255]));
        let mut asset = SpriteAsset {
            resource_name: "hero".into(),
            asset_path: "hero.png".into(),
            frame_width: 8,
            frame_height: 8,
            palette_slot: 0,
            animation_count: 2,
            default_animation: None,
            animations: vec![
                SpriteAnimation {
                    name: "idle".into(),
                    frames: vec![0],
                    frame_time: 10,
                    looping: true,
                    frame_times: None,
                    mugen: None,
                },
                SpriteAnimation {
                    name: "run".into(),
                    frames: vec![3, 1, 2],
                    frame_time: 5,
                    looping: true,
                    frame_times: None,
                    mugen: None,
                },
            ],
        };
        let result =
            arrange_sgdk_animation_rows(&image::DynamicImage::ImageRgba8(source.clone()), &asset)
                .unwrap()
                .to_rgba8();
        assert_eq!(result.dimensions(), (24, 16));
        assert_eq!(result.get_pixel(0, 0).0, [1, 0, 0, 255]);
        assert_eq!(result.get_pixel(8, 0).0, [0, 0, 0, 0]);
        assert_eq!(result.get_pixel(0, 8).0, [4, 0, 0, 255]);
        assert_eq!(result.get_pixel(8, 8).0, [2, 0, 0, 255]);
        assert_eq!(result.get_pixel(16, 8).0, [3, 0, 0, 255]);
        asset.animations[1].frames.push(4);
        let error = arrange_sgdk_animation_rows(&image::DynamicImage::ImageRgba8(source), &asset)
            .unwrap_err();
        assert!(error.contains("frame 4 inexistente"));
    }

    #[test]
    fn sgdk_paged_animation_atlas_preserves_every_occurrence_pixel_and_palette() {
        use crate::compiler::ast_generator::SpriteAnimation;
        let root = workspace_copy("megadrive_dummy");
        let source = image::RgbaImage::from_fn(480, 168, |x, y| {
            if y < 2 {
                return Rgba([0, 0, 0, 0]);
            }
            if x % 160 == 3 {
                return Rgba([0, 0, 0, 255]);
            }
            match x / 160 {
                0 => Rgba([224, 0, 0, 255]),
                1 => Rgba([0, 0, 224, 255]),
                _ => Rgba([0, 224, 0, 255]),
            }
        });
        fs::create_dir_all(root.join("assets/sprites")).unwrap();
        source.save(root.join("assets/sprites/paged.png")).unwrap();
        let asset = SpriteAsset {
            resource_name: "hero".into(),
            asset_path: "assets/sprites/paged.png".into(),
            frame_width: 160,
            frame_height: 168,
            palette_slot: 0,
            animation_count: 103,
            default_animation: None,
            animations: (0..103)
                .map(|i| SpriteAnimation {
                    name: format!("action_{i}"),
                    frame_time: i + 1,
                    looping: true,
                    frame_times: None,
                    mugen: None,
                    frames: if i == 0 {
                        (0..64).map(|f| f % 2).collect()
                    } else {
                        vec![2; if i <= 47 { 4 } else { 3 }]
                    },
                })
                .collect(),
        };
        assert_eq!(
            asset
                .animations
                .iter()
                .map(|a| a.frames.len())
                .sum::<usize>(),
            417
        );
        assert!(arrange_sgdk_animation_rows(
            &image::DynamicImage::ImageRgba8(source.clone()),
            &asset
        )
        .unwrap_err()
        .contains("64 megapixels"));
        let ast = AstOutput {
            nodes: vec![],
            sprite_assets: vec![asset.clone()],
            logic_scripts: vec![],
        };
        let resources = root.join("page-resources");
        stage_project_assets(&root, &resources, &ast, true, &HashSet::new()).unwrap();
        let (planned, quantized, colors) =
            sgdk_asset_palette(&root, &asset.asset_path, Some(&asset)).unwrap();
        assert_eq!((quantized, colors), (0, 4));
        let mut baseline_palette = None;
        for (i, page) in sprite_resource_pages(&asset).iter().enumerate() {
            assert_eq!(page.animations[0], asset.animations[i]);
            let bmp = fs::read(resources.join(&page.asset_path)).unwrap();
            let palette = &bmp[54..1078];
            if let Some(ref expected) = baseline_palette {
                assert_eq!(palette, expected);
            } else {
                baseline_palette = Some(palette.to_vec());
            }
            for (index, rgb) in planned.iter().enumerate() {
                assert_eq!(
                    &palette[index * 4..index * 4 + 3],
                    &[rgb[2], rgb[1], rgb[0]]
                );
            }
            let width = u32::from_le_bytes(bmp[18..22].try_into().unwrap()) as usize;
            let height = u32::from_le_bytes(bmp[22..26].try_into().unwrap()) as usize;
            let offset = u32::from_le_bytes(bmp[10..14].try_into().unwrap()) as usize;
            assert_eq!(
                (width, height),
                (asset.animations[i].frames.len() * 160, 168)
            );
            assert!(width * height <= SGDK_SPRITE_CANVAS_MAX_PIXELS as usize);
            for (column, frame) in asset.animations[i].frames.iter().enumerate() {
                for y in 0..168 {
                    for x in 0..160 {
                        let pixel = source.get_pixel(frame * 160 + x, y).0;
                        let index = bmp
                            [offset + (167 - y as usize) * width + column * 160 + x as usize]
                            as usize;
                        if pixel[3] == 0 {
                            assert_eq!(index, 0);
                        } else {
                            assert_ne!(index, 0);
                            assert_eq!(
                                &palette[index * 4..index * 4 + 3],
                                &[pixel[2], pixel[1], pixel[0]]
                            );
                        }
                    }
                }
            }
        }
        let emitted = crate::compiler::sgdk_emitter::emit_sgdk_with_collision(&ast, "Paged", None);
        assert_eq!(
            emitted
                .resources_res
                .lines()
                .filter(|l| l.starts_with("SPRITE "))
                .count(),
            103
        );
        assert!(emitted.resources_res.contains(
            "SPRITE hero__rds_page_1 \"rds_generated/sprites/hero/animation_1.bmp\" 20 21 NONE 2"
        ));
        assert!(emitted.main_c.contains("hero.numAnimation = 103;"));
        assert!(emitted
            .main_c
            .contains("rds_hero_animation_refs[102] = hero__rds_page_102.animations[0];"));
        assert!(!emitted.main_c.contains("malloc("));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn sgdk_paged_animation_atlas_keeps_the_individual_page_allocation_guard() {
        use crate::compiler::ast_generator::SpriteAnimation;
        assert_eq!(SGDK_SPRITE_CANVAS_MAX_PIXELS, 67_108_864);
        let asset = SpriteAsset {
            resource_name: "oversized".into(),
            asset_path: "oversized.png".into(),
            frame_width: 2048,
            frame_height: 2048,
            palette_slot: 0,
            animation_count: 2,
            default_animation: None,
            animations: (0..2)
                .map(|i| SpriteAnimation {
                    name: format!("a{i}"),
                    frame_time: 1,
                    looping: false,
                    frame_times: None,
                    mugen: None,
                    frames: vec![0; 17],
                })
                .collect(),
        };
        let pages = sprite_resource_pages(&asset);
        assert_eq!(pages.len(), 2);
        let source = image::DynamicImage::new_rgba8(1, 1);
        assert!(sprite_page_palette(&source, &pages, vec![[0, 0, 0, 0]])
            .unwrap_err()
            .contains("64 megapixels"));
    }

    #[test]
    fn mastering_updates_sgdk_checksum_after_project_header_changes() {
        let root = workspace_copy("megadrive_dummy");
        let mut project = load_project(&root).unwrap();
        project.settings.internal_rom_name = "FINAL HEADER".to_string();
        let rom = root.join("checksum-test.bin");
        let mut bytes = vec![0u8; 1024];
        bytes[0x100..0x104].copy_from_slice(b"SEGA");
        bytes[0x110..0x117].copy_from_slice(b"(C)SGDK");
        bytes[0x200] = 0x12;
        fs::write(&rom, &bytes).unwrap();
        master_rom_artifact(&rom, target_spec("megadrive").unwrap(), &project).unwrap();
        let report = crate::core::rom_mastering::inspect_rom_mastering(&rom).unwrap();
        assert_eq!(report.checksum.status, "matching_sgdk");
        assert!(report.blockers.is_empty());
        let final_bytes = fs::read(&rom).unwrap();
        assert_eq!(&final_bytes[0x120..0x12C], b"FINAL HEADER");
        assert_eq!(&final_bytes[0x200..], &bytes[0x200..]);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn actionable_diagnostic_serializes_common_contract() {
        let diagnostic = ActionableDiagnostic {
            severity: DiagnosticSeverity::Error,
            area: DiagnosticArea::BuildSgdk,
            source_path: Some("F:/Games/Demo/src/main.c".to_string()),
            line: Some(42),
            column: Some(7),
            user_message: "Build falhou porque o compilador SGDK encontrou um erro em main.c:42.".to_string(),
            technical_detail: "src/main.c:42:7: error: expected ';' before '}' token".to_string(),
            suggested_action: "Abra F:/Games/Demo/src/main.c na linha 42 e corrija a sintaxe indicada pelo compilador.".to_string(),
            blocking: true,
            evidence_path: Some("F:/Games/Demo/build/megadrive".to_string()),
        };

        let value = serde_json::to_value(&diagnostic).expect("serialize diagnostic");

        assert_eq!(value["severity"], "error");
        assert_eq!(value["area"], "build_sgdk");
        assert_eq!(value["source_path"], "F:/Games/Demo/src/main.c");
        assert_eq!(value["line"], 42);
        assert_eq!(value["column"], 7);
        assert_eq!(value["blocking"], true);
        assert_eq!(value["evidence_path"], "F:/Games/Demo/build/megadrive");
    }

    #[test]
    fn missing_asset_build_returns_actionable_diagnostic() {
        let _serial = test_serial_guard();
        let project_dir = workspace_copy("megadrive_dummy");
        install_megadrive_sprite_fixture(&project_dir);
        let missing_asset = project_dir
            .join("assets")
            .join("sprites")
            .join("onboarding_player.ppm");
        fs::remove_file(&missing_asset).expect("remove sprite fixture");

        let (sgdk_root, make_program) = fake_toolchain("sgdk-missing-asset", "md");
        let environment = BuildEnvironment {
            sgdk_root: Some(sgdk_root),
            sgdk_make_program: Some(make_program),
            disable_auto_detect: true,
            ..BuildEnvironment::default()
        };

        let result = run_build_with_environment(&project_dir, &environment, |_| {});

        assert!(!result.ok);
        let diagnostic = result
            .diagnostics
            .iter()
            .find(|diagnostic| diagnostic.area == DiagnosticArea::BuildSgdk)
            .expect("build diagnostic");
        assert_eq!(diagnostic.severity, DiagnosticSeverity::Error);
        let missing_asset_label = missing_asset.to_string_lossy().replace('\\', "/");
        assert_eq!(
            diagnostic
                .source_path
                .as_deref()
                .map(|path| path.replace('\\', "/")),
            Some(missing_asset_label)
        );
        assert!(diagnostic.user_message.contains("Build falhou porque"));
        assert!(diagnostic.user_message.contains("asset"));
        assert!(diagnostic.suggested_action.contains("Restaure"));
        assert!(diagnostic.blocking);
        assert!(diagnostic.evidence_path.as_deref().is_some_and(|path| path
            .ends_with("build\\megadrive")
            || path.ends_with("build/megadrive")));

        let _ = fs::remove_dir_all(project_dir);
    }

    fn fake_bash_program() -> PathBuf {
        let root = temp_dir("fake-git-bash");
        let bin_dir = root.join("bin");
        fs::create_dir_all(&bin_dir).expect("create fake bash bin");
        let path = if cfg!(target_os = "windows") {
            bin_dir.join("bash.cmd")
        } else {
            bin_dir.join("bash")
        };
        let content = if cfg!(target_os = "windows") {
            "@echo off\r\nexit /b 0\r\n"
        } else {
            "#!/bin/sh\nexit 0\n"
        };
        fs::write(&path, content).expect("write fake bash");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut permissions = fs::metadata(&path).expect("stat fake bash").permissions();
            permissions.set_mode(0o755);
            fs::set_permissions(&path, permissions).expect("chmod fake bash");
        }
        path
    }

    fn fake_toolchain_with_sega_rom(root_name: &str, extension: &str) -> (PathBuf, PathBuf) {
        let root = temp_dir(root_name);
        let bin_dir = root.join("bin");
        fs::create_dir_all(&bin_dir).expect("create fake toolchain bin");
        let make_program = if cfg!(target_os = "windows") {
            let path = bin_dir.join("fake-make.cmd");
            fs::write(
                &path,
                format!(
                    "@echo off\r\n\
                     if not exist out mkdir out\r\n\
                     powershell -NoProfile -Command \"$bytes = New-Object byte[] 512; [System.Text.Encoding]::ASCII.GetBytes('SEGA MEGA DRIVE').CopyTo($bytes, 256); [IO.File]::WriteAllBytes('out\\artifact.{extension}', $bytes)\"\r\n\
                     exit /b 0\r\n"
                ),
            )
            .expect("write fake sega make script");
            path
        } else {
            let path = bin_dir.join("fake-make.sh");
            fs::write(
                &path,
                format!(
                    "#!/bin/sh\n\
                     mkdir -p out\n\
                     python3 - <<'PY'\n\
import pathlib\n\
rom = bytearray(512)\n\
rom[0x100:0x10F] = b'SEGA MEGA DRIVE'\n\
pathlib.Path('out/artifact.{extension}').write_bytes(rom)\n\
PY\n"
                ),
            )
            .expect("write fake sega make script");
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let mut permissions = fs::metadata(&path).expect("stat fake make").permissions();
                permissions.set_mode(0o755);
                fs::set_permissions(&path, permissions).expect("chmod fake make");
            }
            path
        };
        (root, make_program)
    }

    fn install_nocode_sgdk_game_fixture(project_dir: &Path) {
        let sprite_dir = project_dir.join("assets").join("sprites");
        let tilemap_dir = project_dir.join("assets").join("tilemaps");
        let audio_dir = project_dir.join("assets").join("audio");
        fs::create_dir_all(&sprite_dir).expect("create sprite dir");
        fs::create_dir_all(&tilemap_dir).expect("create tilemap dir");
        fs::create_dir_all(&audio_dir).expect("create audio dir");
        let source_sprite = fixture_dir("snes_dummy")
            .join("assets")
            .join("sprites")
            .join("hero.ppm");
        // Four actual 16x16 frames, matching idle [0] and run [1, 2, 3].
        image::RgbImage::from_fn(64, 16, |x, y| {
            image::Rgb([(40 + (x / 16) * 40) as u8, (y * 8) as u8, 80])
        })
        .save(sprite_dir.join("player.ppm"))
        .expect("write four-frame player sprite");
        fs::copy(sprite_dir.join("player.ppm"), sprite_dir.join("enemy.ppm"))
            .expect("copy four-frame enemy sprite");
        fs::copy(&source_sprite, tilemap_dir.join("stage.ppm")).expect("copy stage tilemap");
        fs::write(audio_dir.join("step.wav"), b"RIFFstep").expect("write step sfx");
        fs::write(audio_dir.join("fire.wav"), b"RIFFfire").expect("write fire sfx");

        let graph = serde_json::json!({
            "version": 1,
            "nodes": [
                { "id": "start", "type": "event_start", "label": "Start", "x": 0, "y": 0, "params": {} },
                { "id": "spawn_enemy", "type": "spawn_entity", "label": "Spawn", "x": 140, "y": 0, "params": { "prefab": "enemy", "x": 200, "y": 96 } },
                { "id": "paint_floor", "type": "set_tile", "label": "Set Tile", "x": 280, "y": 0, "params": { "layer": "BG_A", "tile": 12, "x": 3, "y": 14 } },
                { "id": "update", "type": "event_update", "label": "Update", "x": 0, "y": 160, "params": {} },
                { "id": "right", "type": "input_held", "label": "Right", "x": 140, "y": 160, "params": { "pad": "JOY_1", "button": "BUTTON_RIGHT" } },
                { "id": "velocity", "type": "set_velocity", "label": "Velocity", "x": 280, "y": 160, "params": { "target": "player", "vx": 2, "vy": 0 } },
                { "id": "position", "type": "set_position", "label": "Position", "x": 420, "y": 160, "params": { "target": "player", "x": 72, "y": 96 } },
                { "id": "run_anim", "type": "set_animation_state", "label": "Animation", "x": 560, "y": 160, "params": { "target": "player", "state": "run" } },
                { "id": "camera_follow", "type": "camera_follow", "label": "Camera", "x": 700, "y": 160, "params": { "target": "player", "damping": 0 } },
                { "id": "budget", "type": "hardware_budget_check", "label": "Budget", "x": 840, "y": 160, "params": { "vram_kb": 64, "sprites": 80, "scanline_sprites": 20 } },
                { "id": "step_sfx", "type": "action_sound", "label": "Step", "x": 980, "y": 160, "params": { "sfx": "step" } },
                { "id": "destroy_enemy", "type": "destroy_entity", "label": "Destroy", "x": 1120, "y": 160, "params": { "target": "enemy" } },
                { "id": "update_fire", "type": "event_update", "label": "Update Fire", "x": 0, "y": 320, "params": {} },
                { "id": "fire", "type": "input_pressed", "label": "Fire", "x": 140, "y": 320, "params": { "pad": "JOY_1", "button": "BUTTON_A" } },
                { "id": "fire_sfx", "type": "action_sound", "label": "Fire SFX", "x": 280, "y": 320, "params": { "sfx": "fire" } }
            ],
            "edges": [
                { "id": "s1", "fromNode": "start", "fromPort": "exec", "toNode": "spawn_enemy", "toPort": "exec" },
                { "id": "s2", "fromNode": "spawn_enemy", "fromPort": "exec", "toNode": "paint_floor", "toPort": "exec" },
                { "id": "u1", "fromNode": "update", "fromPort": "exec", "toNode": "right", "toPort": "exec" },
                { "id": "u2", "fromNode": "right", "fromPort": "true", "toNode": "velocity", "toPort": "exec" },
                { "id": "u3", "fromNode": "velocity", "fromPort": "exec", "toNode": "position", "toPort": "exec" },
                { "id": "u4", "fromNode": "position", "fromPort": "exec", "toNode": "run_anim", "toPort": "exec" },
                { "id": "u5", "fromNode": "run_anim", "fromPort": "exec", "toNode": "camera_follow", "toPort": "exec" },
                { "id": "u6", "fromNode": "camera_follow", "fromPort": "exec", "toNode": "budget", "toPort": "exec" },
                { "id": "u7", "fromNode": "budget", "fromPort": "ok", "toNode": "step_sfx", "toPort": "exec" },
                { "id": "u8", "fromNode": "step_sfx", "fromPort": "exec", "toNode": "destroy_enemy", "toPort": "exec" },
                { "id": "f1", "fromNode": "update_fire", "fromPort": "exec", "toNode": "fire", "toPort": "exec" },
                { "id": "f2", "fromNode": "fire", "fromPort": "true", "toNode": "fire_sfx", "toPort": "exec" }
            ]
        });
        let scene = serde_json::json!({
            "scene_id": "main",
            "schema_version": "1.6.0",
            "display_name": "No-Code SGDK Game",
            "background_layers": [],
            "entities": [
                {
                    "entity_id": "world",
                    "prefab": null,
                    "transform": { "x": 0, "y": 0 },
                    "components": {
                        "sprite": null,
                        "collision": null,
                        "input": null,
                        "physics": null,
                        "audio": null,
                        "logic": null,
                        "camera": null,
                        "tilemap": {
                            "tileset": "assets/tilemaps/stage.ppm",
                            "map_width": 64,
                            "map_height": 32,
                            "scroll_x": 0,
                            "scroll_y": 0
                        }
                    }
                },
                {
                    "entity_id": "player",
                    "prefab": null,
                    "transform": { "x": 40, "y": 96 },
                    "components": {
                        "sprite": {
                            "asset": "assets/sprites/player.ppm",
                            "frame_width": 16,
                            "frame_height": 16,
                            "pivot": null,
                            "palette_slot": 0,
                            "animations": {
                                "idle": { "frames": [0], "fps": 6, "loop": true },
                                "run": { "frames": [1, 2, 3], "fps": 12, "loop": true }
                            },
                            "priority": "foreground",
                            "meta_sprite": false
                        },
                        "collision": { "shape": "aabb", "width": 16, "height": 16, "offset": null, "solid": true, "layer": "player", "collides_with": ["enemy"] },
                        "input": { "device": "joypad_1", "mapping": {} },
                        "physics": null,
                        "audio": { "sfx": { "step": "assets/audio/step.wav", "fire": "assets/audio/fire.wav" }, "bgm": null },
                        "logic": { "graph": graph.to_string(), "variables": {} },
                        "camera": null,
                        "tilemap": null
                    }
                },
                {
                    "entity_id": "enemy",
                    "prefab": null,
                    "transform": { "x": 160, "y": 96 },
                    "components": {
                        "sprite": {
                            "asset": "assets/sprites/enemy.ppm",
                            "frame_width": 16,
                            "frame_height": 16,
                            "pivot": null,
                            "palette_slot": 1,
                            "animations": {
                                "idle": { "frames": [0], "fps": 6, "loop": true },
                                "run": { "frames": [1, 2, 3], "fps": 12, "loop": true }
                            },
                            "priority": "foreground",
                            "meta_sprite": false
                        },
                        "collision": { "shape": "aabb", "width": 16, "height": 16, "offset": null, "solid": true, "layer": "enemy", "collides_with": ["player"] },
                        "input": null,
                        "physics": null,
                        "audio": null,
                        "logic": null,
                        "camera": null,
                        "tilemap": null
                    }
                }
            ],
            "palettes": [],
            "retrofx": null,
            "collision_map": null,
            "layers": null
        });
        fs::write(
            project_dir.join("scenes").join("main.json"),
            serde_json::to_string_pretty(&scene).expect("serialize no-code scene"),
        )
        .expect("write no-code scene");
    }

    fn install_tilemap_fixture(project_dir: &Path) {
        let tilemap_asset = project_dir
            .join("assets")
            .join("tilesets")
            .join("level.ppm");
        fs::create_dir_all(
            tilemap_asset
                .parent()
                .expect("tilemap asset should have parent directory"),
        )
        .expect("create tilemap asset dir");
        fs::copy(
            fixture_dir("snes_dummy")
                .join("assets")
                .join("sprites")
                .join("hero.ppm"),
            &tilemap_asset,
        )
        .expect("copy tilemap fixture");

        let scene_json = r#"{
  "scene_id": "main",
  "display_name": "Main Scene",
  "background_layers": [],
  "entities": [
    {
      "entity_id": "background",
      "prefab": null,
      "transform": {
        "x": 16,
        "y": 24
      },
      "components": {
        "sprite": null,
        "collision": null,
        "input": null,
        "physics": null,
        "audio": null,
        "logic": null,
        "camera": null,
        "tilemap": {
          "tileset": "assets/tilesets/level.ppm",
          "map_width": 64,
          "map_height": 32,
          "scroll_x": 8,
          "scroll_y": 4
        }
      }
    }
  ],
  "palettes": []
}"#;
        fs::write(project_dir.join("scenes").join("main.json"), scene_json)
            .expect("write tilemap scene fixture");
    }

    fn install_megadrive_sprite_fixture(project_dir: &Path) {
        let sprite_asset = project_dir
            .join("assets")
            .join("sprites")
            .join("onboarding_player.ppm");
        fs::create_dir_all(
            sprite_asset
                .parent()
                .expect("sprite asset should have parent directory"),
        )
        .expect("create megadrive sprite asset dir");
        fs::copy(
            fixture_dir("snes_dummy")
                .join("assets")
                .join("sprites")
                .join("hero.ppm"),
            &sprite_asset,
        )
        .expect("copy megadrive sprite fixture");

        let scene_json = r#"{
  "scene_id": "main",
  "display_name": "Main Scene",
  "background_layers": [],
  "entities": [
    {
      "entity_id": "player",
      "prefab": null,
      "transform": {
        "x": 48,
        "y": 64
      },
      "components": {
        "sprite": {
          "asset": "assets/sprites/onboarding_player.ppm",
          "frame_width": 16,
          "frame_height": 16,
          "pivot": null,
          "palette_slot": 0,
          "animations": {},
          "priority": "foreground"
        },
        "collision": null,
        "input": null,
        "physics": null,
        "audio": null,
        "logic": null,
        "camera": null,
        "tilemap": null
      }
    }
  ],
  "palettes": []
}"#;
        fs::write(project_dir.join("scenes").join("main.json"), scene_json)
            .expect("write megadrive sprite scene fixture");
    }

    fn install_megadrive_vram_overflow_fixture(project_dir: &Path) {
        let sprite_asset = project_dir
            .join("assets")
            .join("sprites")
            .join("vram_stress.ppm");
        fs::create_dir_all(
            sprite_asset
                .parent()
                .expect("sprite asset should have parent directory"),
        )
        .expect("create megadrive vram stress sprite dir");
        // Keep 600 distinct frame references (75 KiB raw sprite data), split
        // into legal SGDK animation rows of 200 frames each.
        image::RgbImage::from_fn(320, 480, |x, y| {
            image::Rgb([(x % 255) as u8, (y % 255) as u8, 80])
        })
        .save(&sprite_asset)
        .expect("write 600-frame VRAM stress sprite");
        let animations = serde_json::json!({
            "idle": { "frames": (0..200).collect::<Vec<_>>(), "fps": 12, "loop": true },
            "run": { "frames": (200..400).collect::<Vec<_>>(), "fps": 12, "loop": true },
            "jump": { "frames": (400..600).collect::<Vec<_>>(), "fps": 12, "loop": true }
        });
        let scene_json = format!(
            r#"{{
  "scene_id": "main",
  "display_name": "Main Scene",
  "background_layers": [],
  "entities": [
    {{
      "entity_id": "vram_stress",
      "prefab": null,
      "transform": {{
        "x": 48,
        "y": 64
      }},
      "components": {{
        "sprite": {{
          "asset": "assets/sprites/vram_stress.ppm",
          "frame_width": 16,
          "frame_height": 16,
          "pivot": null,
          "palette_slot": 0,
          "animations": {animations},
          "priority": "foreground",
          "meta_sprite": false
        }},
        "collision": null,
        "input": null,
        "physics": null,
        "audio": null,
        "logic": null,
        "camera": null,
        "tilemap": null
      }}
    }}
  ],
  "palettes": []
}}"#
        );
        fs::write(project_dir.join("scenes").join("main.json"), scene_json)
            .expect("write megadrive vram overflow scene fixture");
    }

    fn write_artstudio_source_png(path: &Path) {
        let image = ImageBuffer::from_fn(32, 16, |x, y| {
            if (2..14).contains(&x) && (2..14).contains(&y) {
                Rgba([255u8, 255, 255, 255])
            } else if (18..30).contains(&x) && (2..14).contains(&y) {
                Rgba([255u8, 0, 0, 255])
            } else {
                Rgba([0u8, 0, 0, 0])
            }
        });
        image
            .save(path)
            .expect("write synthetic ArtStudio source image");
    }

    fn install_artstudio_scene_fixture(
        project_dir: &Path,
        relative_asset_path: &str,
        frame_width: u32,
        frame_height: u32,
    ) {
        let scene_json = format!(
            r#"{{
  "scene_id": "main",
  "schema_version": "1.6.0",
  "display_name": "Main Scene",
  "background_layers": [],
  "entities": [
    {{
      "entity_id": "artstudio_hero",
      "display_name": "ArtStudio Hero",
      "prefab": null,
      "transform": {{
        "x": 48,
        "y": 64
      }},
      "components": {{
        "sprite": {{
          "asset": "{relative_asset_path}",
          "frame_width": {frame_width},
          "frame_height": {frame_height},
          "pivot": null,
          "palette_slot": 0,
          "animations": {{
            "idle": {{
              "frames": [0, 1],
              "fps": 15,
              "loop": true
            }}
          }},
          "priority": "foreground",
          "meta_sprite": false
        }},
        "collision": null,
        "input": null,
        "physics": null,
        "audio": null,
        "logic": null,
        "camera": null,
        "tilemap": null
      }}
    }}
  ],
  "palettes": [],
  "retrofx": null,
  "collision_map": null,
  "layers": null
}}"#
        );
        fs::write(project_dir.join("scenes").join("main.json"), scene_json)
            .expect("write ArtStudio scene fixture");
    }

    fn install_megadrive_audio_fixture(project_dir: &Path) {
        let audio_dir = project_dir.join("assets").join("audio");
        fs::create_dir_all(&audio_dir).expect("create megadrive audio dir");
        fs::write(audio_dir.join("jump.wav"), b"RIFFretro").expect("write jump wav");
        fs::write(audio_dir.join("stage_theme.xgm"), b"XGMretro").expect("write stage theme xgm");

        let scene_json = r#"{
  "scene_id": "main",
  "display_name": "Main Scene",
  "background_layers": [],
  "entities": [
    {
      "entity_id": "audio_driver",
      "prefab": null,
      "transform": {
        "x": 0,
        "y": 0
      },
      "components": {
        "sprite": null,
        "collision": null,
        "input": null,
        "physics": null,
        "audio": {
          "sfx": {
            "jump": "assets/audio/jump.wav"
          },
          "bgm": "assets/audio/stage_theme.xgm"
        },
        "logic": null,
        "camera": null,
        "tilemap": null
      }
    }
  ],
  "palettes": []
}"#;
        fs::write(project_dir.join("scenes").join("main.json"), scene_json)
            .expect("write megadrive audio scene fixture");
    }

    fn install_snes_audio_fixture(project_dir: &Path) {
        let audio_dir = project_dir.join("assets").join("audio");
        fs::create_dir_all(&audio_dir).expect("create snes audio dir");
        fs::write(audio_dir.join("jump.brr"), b"BRRretro").expect("write jump brr");
        fs::write(audio_dir.join("stage_theme.spc"), b"SPCretro").expect("write stage theme spc");

        let scene_json = r#"{
  "scene_id": "main",
  "display_name": "Main Scene",
  "background_layers": [],
  "entities": [
    {
      "entity_id": "audio_driver",
      "prefab": null,
      "transform": {
        "x": 0,
        "y": 0
      },
      "components": {
        "sprite": null,
        "collision": null,
        "input": null,
        "physics": null,
        "audio": {
          "sfx": {
            "jump": "assets/audio/jump.brr"
          },
          "bgm": "assets/audio/stage_theme.spc"
        },
        "logic": null,
        "camera": null,
        "tilemap": null
      }
    }
  ],
  "palettes": []
}"#;
        fs::write(project_dir.join("scenes").join("main.json"), scene_json)
            .expect("write snes audio scene fixture");
    }

    #[test]
    fn sanitize_build_output_dir_rejects_paths_outside_project_root() {
        let _serial = test_serial_guard();
        assert!(sanitize_build_output_dir("../outside").is_err());
        assert!(sanitize_build_output_dir("./build/output").is_ok());

        if cfg!(target_os = "windows") {
            assert!(sanitize_build_output_dir(r"C:\outside").is_err());
        } else {
            assert!(sanitize_build_output_dir("/outside").is_err());
        }
    }

    #[test]
    fn build_fails_when_toolchain_is_missing() {
        let _serial = test_serial_guard();
        let project_dir = workspace_copy("megadrive_dummy");
        let environment = BuildEnvironment {
            disable_auto_detect: true,
            ..BuildEnvironment::default()
        };
        let result = run_build_with_environment(&project_dir, &environment, |_| {});

        assert!(!result.ok);
        assert!(result.rom_path.is_empty());
        assert!(result
            .log
            .iter()
            .any(|entry| entry.message.contains("Toolchain SGDK nao encontrada")));

        let _ = fs::remove_dir_all(project_dir);
    }

    #[test]
    #[ignore = "prova operacional: exige SGDK e m68k-elf-gcc oficiais do host certificado"]
    fn official_sgdk_build_rejects_unsupported_math_without_returning_old_rom() {
        let _serial = test_serial_guard();
        let project_dir = workspace_copy("megadrive_dummy");
        let sgdk_root = std::env::var_os("SGDK_ROOT")
            .or_else(|| std::env::var_os("GDK"))
            .map(PathBuf::from)
            .filter(|path| path.join("makefile.gen").is_file())
            .expect("SGDK_ROOT/GDK deve apontar para SGDK oficial");
        let make_program =
            detect_make_program(&sgdk_root).expect("make oficial deve estar disponivel");

        let graph = serde_json::json!({
            "version": 1,
            "nodes": [
                { "id": "update", "type": "event_update", "label": "Update", "x": 0, "y": 0, "params": {} },
                { "id": "math_percent", "type": "logic_math", "label": "Modulo deliberadamente fora do subset", "x": 140, "y": 0, "params": { "operator": "%", "a": 7, "b": 3 } },
                { "id": "store", "type": "var_set", "label": "Store", "x": 280, "y": 0, "params": { "var_name": "unsupported_result" } }
            ],
            "edges": [
                { "id": "exec", "fromNode": "update", "fromPort": "exec", "toNode": "store", "toPort": "exec" },
                { "id": "value", "fromNode": "math_percent", "fromPort": "value", "toNode": "store", "toPort": "value" }
            ]
        });
        let scene_path = project_dir.join("scenes").join("main.json");
        let mut scene: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&scene_path).expect("read fixture scene"))
                .expect("parse fixture scene");
        scene["entities"][0]["components"]["logic"] = serde_json::json!({
            "graph": graph.to_string(),
            "variables": {}
        });
        fs::write(
            &scene_path,
            serde_json::to_vec_pretty(&scene).expect("serialize negative fixture"),
        )
        .expect("write negative fixture");

        let stale_rom = project_dir
            .join("build")
            .join("megadrive")
            .join("out")
            .join("old.md");
        fs::create_dir_all(stale_rom.parent().expect("stale ROM parent"))
            .expect("create stale ROM parent");
        fs::write(
            &stale_rom,
            b"old ROM must never be returned as this build result",
        )
        .expect("write stale ROM marker");

        let result = run_build_with_environment(
            &project_dir,
            &BuildEnvironment {
                sgdk_root: Some(sgdk_root),
                sgdk_make_program: Some(make_program),
                disable_auto_detect: true,
                ..BuildEnvironment::default()
            },
            |_| {},
        );

        assert!(
            !result.ok,
            "operador % nao suportado nao pode compilar: {:?}",
            result.log
        );
        assert!(
            result.rom_path.is_empty(),
            "build falho nao pode retornar ROM antiga ou nova"
        );
        assert!(!result
            .log
            .iter()
            .any(|entry| entry.message.contains("ROM gerada:")));
        assert!(result.log.iter().any(|entry| {
            entry.message.contains("Unsupported logic_math")
                || entry.message.contains("operador '%' de logic_math")
        }));

        let generated_c = fs::read_to_string(
            project_dir
                .join("build")
                .join("megadrive")
                .join("src")
                .join("main.c"),
        )
        .expect("C gerado pelo pipeline");
        assert!(generated_c.contains("#error"));
        assert!(generated_c.contains("logic_math"));

        let source_map: serde_json::Value = serde_json::from_str(
            &fs::read_to_string(
                project_dir
                    .join("build")
                    .join("megadrive")
                    .join(SOURCE_MAP_FILE_NAME),
            )
            .expect("source map do build negativo"),
        )
        .expect("parse source map do build negativo");
        let math_entry = source_map["graphs"]
            .as_array()
            .expect("graphs do source map")
            .iter()
            .flat_map(|graph| graph["entries"].as_array().into_iter().flatten())
            .find(|entry| entry["node_id"] == "math_percent")
            .expect("proveniencia do no math_percent");
        assert_eq!(math_entry["status"], "unsupported");
        assert!(math_entry["generated_locations"]
            .as_array()
            .is_none_or(Vec::is_empty));

        let _ = fs::remove_dir_all(project_dir);
    }

    #[test]
    fn build_rejects_output_dir_that_escapes_project_without_touching_sibling_dir() {
        let _serial = test_serial_guard();
        let project_dir = workspace_copy("megadrive_dummy");
        install_megadrive_sprite_fixture(&project_dir);

        let sibling_name = format!(
            "retro-dev-studio-build-sibling-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system time before unix epoch")
                .as_nanos()
        );
        let sibling_dir = project_dir
            .parent()
            .expect("workspace should have parent dir")
            .join(&sibling_name);
        fs::create_dir_all(&sibling_dir).expect("create sibling dir");
        let sibling_marker = sibling_dir.join("marker.txt");
        fs::write(&sibling_marker, "keep").expect("write sibling marker");

        let mut project = load_project(&project_dir).expect("load project fixture");
        project
            .build
            .as_mut()
            .expect("fixture should contain build config")
            .output_dir = format!("../{}", sibling_name);
        write_project_fixture(&project_dir, &project);

        let (sgdk_root, make_program) = fake_toolchain("sgdk-output-dir-escape", "md");
        let environment = BuildEnvironment {
            sgdk_root: Some(sgdk_root),
            sgdk_make_program: Some(make_program),
            disable_auto_detect: true,
            ..BuildEnvironment::default()
        };

        let result = run_build_with_environment(&project_dir, &environment, |_| {});

        assert!(!result.ok);
        assert!(result
            .log
            .iter()
            .any(|entry| entry.message.contains("Build.output_dir '../")
                && entry
                    .message
                    .contains("nao pode escapar da raiz do projeto")));
        assert!(sibling_dir.exists());
        assert_eq!(
            fs::read_to_string(&sibling_marker).expect("read sibling marker"),
            "keep"
        );

        let _ = fs::remove_dir_all(project_dir);
        let _ = fs::remove_dir_all(sibling_dir);
    }

    #[test]
    fn build_generates_megadrive_rom_artifact_with_fake_toolchain() {
        let _serial = test_serial_guard();
        let project_dir = workspace_copy("megadrive_dummy");
        install_megadrive_sprite_fixture(&project_dir);
        let (sgdk_root, make_program) = fake_toolchain("sgdk", "md");
        let environment = BuildEnvironment {
            sgdk_root: Some(sgdk_root),
            sgdk_make_program: Some(make_program),
            disable_auto_detect: true,
            ..BuildEnvironment::default()
        };

        let result = run_build_with_environment(&project_dir, &environment, |_| {});

        assert!(result.ok, "build log: {:?}", result.log);
        assert!(result.rom_path.ends_with(".md"));
        assert!(project_dir
            .join("build")
            .join("megadrive")
            .join("src")
            .join("main.c")
            .exists());
        assert!(project_dir
            .join("build")
            .join("megadrive")
            .join("res")
            .join("resources.res")
            .exists());
        assert!(project_dir
            .join("build")
            .join("megadrive")
            .join("res")
            .join("assets")
            .join("sprites")
            .join("onboarding_player.bmp")
            .exists());
        let resources_res = fs::read_to_string(
            project_dir
                .join("build")
                .join("megadrive")
                .join("res")
                .join("resources.res"),
        )
        .expect("read SGDK resources");
        assert!(resources_res
            .contains("SPRITE player \"assets/sprites/onboarding_player.bmp\" 2 2 NONE 4"));

        let _ = fs::remove_dir_all(project_dir);
    }

    #[test]
    fn build_generates_sgdk_project_config_with_sram_disabled() {
        let _serial = test_serial_guard();
        let project_dir = workspace_copy("megadrive_dummy");
        install_megadrive_sprite_fixture(&project_dir);
        let mut project = load_project(&project_dir).expect("load fixture project");
        project.settings = ProjectSettings {
            internal_rom_name: "NO SAVE BUILD".to_string(),
            sram: SaveRamConfig {
                enabled: false,
                size_bytes: 8192,
            },
            ..project.settings.clone()
        };
        write_project_fixture(&project_dir, &project);

        let (sgdk_root, make_program) = fake_toolchain_with_sega_rom("sgdk-sram-off", "md");
        let environment = BuildEnvironment {
            sgdk_root: Some(sgdk_root),
            sgdk_make_program: Some(make_program),
            disable_auto_detect: true,
            ..BuildEnvironment::default()
        };

        let result = run_build_with_environment(&project_dir, &environment, |_| {});

        assert!(result.ok, "build log: {:?}", result.log);
        let config = fs::read_to_string(
            project_dir
                .join("build")
                .join("megadrive")
                .join("src")
                .join("rds_project_config.h"),
        )
        .expect("read SGDK project config");
        assert!(config.contains("#define RDS_SRAM_ENABLED 0"));
        assert!(config.contains("#define RDS_SAVE_SLOTS 1"));
        let rom = fs::read(project_dir.join(&result.rom_path)).expect("read ROM");
        assert_ne!(&rom[0x1B0..0x1B2], b"RA");
        assert!(String::from_utf8_lossy(&rom[0x150..0x180]).contains("NO SAVE BUILD"));

        let _ = fs::remove_dir_all(project_dir);
    }

    #[test]
    fn build_generates_sgdk_project_config_and_rom_header_with_sram_enabled() {
        let _serial = test_serial_guard();
        let project_dir = workspace_copy("megadrive_dummy");
        install_megadrive_sprite_fixture(&project_dir);
        let mut project = load_project(&project_dir).expect("load fixture project");
        project.settings = ProjectSettings {
            region: "europe".to_string(),
            video_standard: "pal".to_string(),
            video_width: None,
            video_height: None,
            video_interlace: None,
            internal_rom_name: "SAVE SLOT TEST".to_string(),
            sram: SaveRamConfig {
                enabled: true,
                size_bytes: 32768,
            },
            save_slots: 4,
            debug_overlay: true,
        };
        project.fps = 50;
        write_project_fixture(&project_dir, &project);

        let (sgdk_root, make_program) = fake_toolchain_with_sega_rom("sgdk-sram-on", "md");
        let environment = BuildEnvironment {
            sgdk_root: Some(sgdk_root),
            sgdk_make_program: Some(make_program),
            disable_auto_detect: true,
            ..BuildEnvironment::default()
        };

        let result = run_build_with_environment(&project_dir, &environment, |_| {});

        assert!(result.ok, "build log: {:?}", result.log);
        let config = fs::read_to_string(
            project_dir
                .join("build")
                .join("megadrive")
                .join("src")
                .join("rds_project_config.h"),
        )
        .expect("read SGDK project config");
        assert!(config.contains("#define RDS_SRAM_ENABLED 1"));
        assert!(config.contains("#define RDS_SRAM_SIZE_BYTES 32768"));
        assert!(config.contains("#define RDS_SAVE_SLOTS 4"));
        assert!(config.contains("#define RDS_DEBUG_OVERLAY 1"));

        let rom = fs::read(project_dir.join(&result.rom_path)).expect("read ROM");
        assert_eq!(&rom[0x1B0..0x1B2], b"RA");
        assert_eq!(
            u32::from_be_bytes(rom[0x1B4..0x1B8].try_into().expect("sram start bytes")),
            0x0020_0000
        );
        assert_eq!(
            u32::from_be_bytes(rom[0x1B8..0x1BC].try_into().expect("sram end bytes")),
            0x0020_7FFF
        );
        assert_eq!(&rom[0x1F0..0x1F3], b"E  ");

        let _ = fs::remove_dir_all(project_dir);
    }

    #[test]
    fn build_generates_fake_rom_from_nocode_sgdk_game_nodes_as_unit_fallback() {
        let _serial = test_serial_guard();
        let project_dir = workspace_copy("megadrive_dummy");
        install_nocode_sgdk_game_fixture(&project_dir);
        let (sgdk_root, make_program) = fake_toolchain_with_sega_rom("sgdk-nocode-game", "md");
        let environment = BuildEnvironment {
            sgdk_root: Some(sgdk_root),
            sgdk_make_program: Some(make_program),
            disable_auto_detect: true,
            ..BuildEnvironment::default()
        };

        let first = run_build_with_environment(&project_dir, &environment, |_| {});

        assert!(first.ok, "build log: {:?}", first.log);
        assert!(first.rom_path.ends_with(".md"));
        let main_c_path = project_dir
            .join("build")
            .join("megadrive")
            .join("src")
            .join("main.c");
        let resources_res_path = project_dir
            .join("build")
            .join("megadrive")
            .join("res")
            .join("resources.res");
        let main_c = fs::read_to_string(&main_c_path).expect("read no-code SGDK main.c");
        let resources_res =
            fs::read_to_string(&resources_res_path).expect("read no-code SGDK resources.res");
        let rom = fs::read(project_dir.join(&first.rom_path)).expect("read no-code SGDK ROM");

        assert!(main_c.contains("if ((JOY_readJoypad(JOY_1) & BUTTON_RIGHT)) {"));
        assert!(main_c.contains("logic_var_player_vx = 2;"));
        assert!(main_c.contains("SPR_setPosition(spr_player, spr_player_x, spr_player_y);"));
        assert!(main_c.contains("SPR_setAnim(spr_player, 1);"));
        assert!(main_c.contains("s32 cx = (s32)(spr_player_x - 160);"));
        assert!(main_c.contains(", -rds_camera_x);"));
        assert!(main_c.contains("rds_camera_apply_scroll();"));
        assert!(main_c.contains(
            "VDP_setTileMapXY(BG_A, TILE_ATTR_FULL(PAL0, FALSE, FALSE, FALSE, 12), 3, 14);"
        ));
        assert!(
            main_c.contains("// Hardware budget check: VRAM 64KB, sprites 80, sprites/scanline 20")
        );
        assert!(main_c.contains("SPR_setVisibility(spr_enemy, VISIBLE);"));
        assert!(main_c.contains("SPR_setVisibility(spr_enemy, HIDDEN);"));
        assert!(resources_res.contains("SPRITE player \"assets/sprites/player.bmp\" 2 2 NONE"));
        assert!(resources_res.contains("SPRITE enemy \"assets/sprites/enemy.bmp\" 2 2 NONE"));
        assert!(resources_res.contains("IMAGE world_tilemap \"assets/tilemaps/stage.bmp\" NONE"));
        assert!(resources_res.contains("WAV step \"assets/audio/step.wav\" XGM"));
        assert!(resources_res.contains("WAV fire \"assets/audio/fire.wav\" XGM"));
        assert!(
            rom.windows(4).any(|window| window == b"SEGA"),
            "ROM deve conter assinatura SEGA para smoke de emulacao/build"
        );
        let source_map_path = first
            .source_map_path
            .as_deref()
            .map(PathBuf::from)
            .expect("successful build source map path");
        assert!(source_map_path.is_file());
        let source_map = first
            .build_source_map
            .as_ref()
            .expect("successful build source map");
        assert_eq!(
            source_map.artifact.path.as_deref(),
            Some(first.rom_path.as_str())
        );
        assert_eq!(
            source_map.artifact.sha256.as_deref().map(str::len),
            Some(64)
        );
        let graph_map = source_map.graphs.first().expect("mapped NodeGraph");
        let velocity = graph_map
            .entries
            .iter()
            .find(|entry| entry.node_id == "velocity")
            .expect("velocity mapping");
        assert_eq!(
            velocity.status,
            crate::compiler::build_provenance::BuildMappingStatus::Mapped
        );
        let velocity_location = velocity
            .generated_locations
            .first()
            .expect("velocity generated location");
        assert!(main_c
            .lines()
            .skip(velocity_location.start_line - 1)
            .take(velocity_location.end_line - velocity_location.start_line + 1)
            .any(|line| line.contains("logic_var_player_vx = 2;")));
        let start = graph_map
            .entries
            .iter()
            .find(|entry| entry.node_id == "start")
            .expect("event entry mapping state");
        assert_eq!(
            start.status,
            crate::compiler::build_provenance::BuildMappingStatus::Unsupported
        );
        assert!(start.unsupported_reason.is_some());
        let persisted_source_map: BuildSourceMap = serde_json::from_str(
            &fs::read_to_string(&source_map_path).expect("read persisted source map"),
        )
        .expect("parse persisted source map");
        assert_eq!(&persisted_source_map, source_map);

        let second = run_build_with_environment(&project_dir, &environment, |_| {});
        assert!(second.ok, "second build log: {:?}", second.log);
        let second_main_c =
            fs::read_to_string(&main_c_path).expect("read regenerated no-code SGDK main.c");
        assert_eq!(
            main_c, second_main_c,
            "SGDK C gerado deve ser deterministico"
        );
        assert_eq!(first.build_source_map, second.build_source_map);

        let _ = fs::remove_dir_all(project_dir);
    }

    #[test]
    fn megadrive_build_forces_windows_os_env_for_sgdk_make() {
        if !cfg!(target_os = "windows") {
            return;
        }

        let _serial = test_serial_guard();
        let project_dir = workspace_copy("megadrive_dummy");
        install_megadrive_sprite_fixture(&project_dir);

        let root = temp_dir("sgdk-windows-os-env");
        let bin_dir = root.join("bin");
        fs::create_dir_all(&bin_dir).expect("create fake toolchain bin");
        let make_program = bin_dir.join("capture-os.cmd");
        fs::write(
            &make_program,
            "@echo off\r\n\
             if not exist out mkdir out\r\n\
             echo %OS%> out\\os-env.txt\r\n\
             echo ROM> out\\artifact.md\r\n\
             exit /b 0\r\n",
        )
        .expect("write os capture make");

        let environment = BuildEnvironment {
            sgdk_root: Some(root.clone()),
            sgdk_make_program: Some(make_program),
            disable_auto_detect: true,
            ..BuildEnvironment::default()
        };

        let result = run_build_with_environment(&project_dir, &environment, |_| {});

        assert!(result.ok, "build log: {:?}", result.log);
        let recorded = fs::read_to_string(
            project_dir
                .join("build")
                .join("megadrive")
                .join("out")
                .join("os-env.txt"),
        )
        .expect("read recorded os env");
        assert_eq!(recorded.trim(), "Windows_NT");

        let _ = fs::remove_dir_all(root);
        let _ = fs::remove_dir_all(project_dir);
    }

    #[test]
    fn megadrive_build_passes_space_free_sgdk_paths_to_make() {
        if !cfg!(target_os = "windows") {
            return;
        }

        let _serial = test_serial_guard();
        let project_dir = workspace_copy("megadrive_dummy");
        install_megadrive_sprite_fixture(&project_dir);

        // Raiz da toolchain deliberadamente com espaco no nome para reproduzir
        // o bug "*** empty variable name. Stop." dos makefiles do SGDK.
        let base = temp_dir("sgdk windows spaced root");
        let root = base.join("sdk with space");
        let bin_dir = root.join("bin");
        fs::create_dir_all(&bin_dir).expect("create fake spaced toolchain bin");
        let make_program = bin_dir.join("capture-sgdk-env.cmd");
        fs::write(
            &make_program,
            "@echo off\r\n\
             if not exist out mkdir out\r\n\
             echo %SGDK%> out\\sgdk-env.txt\r\n\
             echo %GDK%> out\\gdk-env.txt\r\n\
             echo ROM> out\\artifact.md\r\n\
             exit /b 0\r\n",
        )
        .expect("write sgdk env capture make");

        let environment = BuildEnvironment {
            sgdk_root: Some(root.clone()),
            sgdk_make_program: Some(make_program),
            disable_auto_detect: true,
            ..BuildEnvironment::default()
        };

        let result = run_build_with_environment(&project_dir, &environment, |_| {});

        assert!(result.ok, "build log: {:?}", result.log);
        let out_dir = project_dir.join("build").join("megadrive").join("out");
        let sgdk_env = fs::read_to_string(out_dir.join("sgdk-env.txt")).expect("read sgdk env");
        let gdk_env = fs::read_to_string(out_dir.join("gdk-env.txt")).expect("read gdk env");
        assert!(
            !sgdk_env.trim().is_empty() && !sgdk_env.trim().contains(' '),
            "SGDK env nao pode conter espacos para o make do SGDK: {:?}",
            sgdk_env
        );
        assert!(
            !gdk_env.trim().is_empty() && !gdk_env.trim().contains(' '),
            "GDK env nao pode conter espacos para o make do SGDK: {:?}",
            gdk_env
        );

        let _ = fs::remove_dir_all(base);
        let _ = fs::remove_dir_all(project_dir);
    }

    #[test]
    fn sgdk_managed_vram_overflow_warns_but_native_still_aborts() {
        let _serial = test_serial_guard();
        let native_dir = workspace_copy("megadrive_dummy");
        let imported_dir = workspace_copy("megadrive_dummy");
        install_megadrive_vram_overflow_fixture(&native_dir);
        install_megadrive_vram_overflow_fixture(&imported_dir);

        let mut imported_project = load_project(&imported_dir).expect("load imported project");
        imported_project.template_metadata = Some(crate::ugdm::entities::TemplateMetadata {
            template_id: "sgdk_import".to_string(),
            template_version: "1.0.0".to_string(),
            source_kind: "imported_sgdk".to_string(),
            source_path: r"F:\Projects\MegaDrive_DEV\SGDK_Engines\NEXZR MD [VER.001] [SGDK 211] [GEN] [GAME] [SHMUP]".to_string(),
            source_engine: Some("sgdk".to_string()),
            import_profile: Some("sgdk".to_string()),
            imported_at_ms: 0,
        });
        write_project_fixture(&imported_dir, &imported_project);

        let (sgdk_root, make_program) = fake_toolchain("sgdk-vram-source-kind", "md");
        let environment = BuildEnvironment {
            sgdk_root: Some(sgdk_root.clone()),
            sgdk_make_program: Some(make_program),
            disable_auto_detect: true,
            ..BuildEnvironment::default()
        };

        let native_result = run_build_with_environment(&native_dir, &environment, |_| {});
        assert!(
            !native_result.ok,
            "native deve abortar; log: {:?}",
            native_result.log
        );
        assert!(native_result
            .log
            .iter()
            .any(|entry| { entry.level == "error" && entry.message.contains("VRAM Overflow") }));
        assert!(native_result.log.iter().any(|entry| {
            entry.level == "error"
                && entry
                    .message
                    .contains("Build abortado: erros de hardware constraints")
        }));

        let imported_result = run_build_with_environment(&imported_dir, &environment, |_| {});
        assert!(
            imported_result.ok,
            "imported_sgdk nao deve abortar apenas por VRAM; log: {:?}",
            imported_result.log
        );
        assert!(imported_result.log.iter().any(|entry| {
            entry.level == "warn"
                && entry.message.contains("Asset total acima da VRAM")
                && entry.message.contains("[SGDK Gerenciado]")
        }));
        assert!(imported_result.log.iter().any(|entry| {
            entry.level == "info"
                && entry
                    .message
                    .contains("MD VRAM analysis: mode=sgdk_managed")
                && entry.message.contains("spr_res=")
                && entry.message.contains("strm_spr=")
                && entry.message.contains("anim_sw=")
        }));
        assert!(
            !imported_result.log.iter().any(|entry| {
                entry.level == "error"
                    && entry
                        .message
                        .contains("Build abortado: erros de hardware constraints")
            }),
            "imported_sgdk nao deve abortar por overflow de VRAM; log: {:?}",
            imported_result.log
        );

        let _ = fs::remove_dir_all(native_dir);
        let _ = fs::remove_dir_all(imported_dir);
        let _ = fs::remove_dir_all(sgdk_root);
    }

    /// Quando `SGDK_ROOT`/`GDK` ou `toolchains/sgdk` apontam para uma instalação real com `makefile.gen`
    /// e `make` funcional, prova build canónico sem fake-make. Esta prova usa a
    /// toolchain real do host e, portanto, fica fora do baseline unitário:
    /// instalações SGDK locais podem estar presentes mas incompatíveis com o
    /// compilador m68k do host (por exemplo, libmd.a com LTO de outra versão).
    #[test]
    #[ignore = "host-local SGDK real: pode falhar por incompatibilidade LTO/compilador da instalação local; rode via validação upstream/manual"]
    fn megadrive_build_runs_with_detected_sgdk_toolchain_when_present() {
        let _serial = test_serial_guard();
        // Opt in to the Experimental debug/no-LTO fallback so the build still
        // completes on hosts where the prebuilt release libmd.a is LTO-
        // incompatible with the detected gcc. On hosts where the release link
        // works, the fallback is never triggered and this var is inert.
        let _fallback = EnvVarGuard::set("RDS_ALLOW_SGDK_DEBUG_FALLBACK", "1");
        let env = BuildEnvironment::detect();
        let Some(root) = env.sgdk_root.as_ref() else {
            return;
        };
        if !root.join("makefile.gen").is_file() {
            return;
        }
        if env.sgdk_make_program.is_none() {
            return;
        }

        let project_dir = workspace_copy("megadrive_dummy");
        install_megadrive_sprite_fixture(&project_dir);

        let result = run_build_with_environment(&project_dir, &env, |_| {});

        assert!(
            result.ok,
            "build com SGDK real deve concluir quando toolchain completa; log: {:?}",
            result.log
        );
        assert!(!result.rom_path.is_empty());
        let rom_full = project_dir.join(&result.rom_path);
        assert!(rom_full.is_file(), "rom em {}", rom_full.display());
        let rom_bytes = fs::read(&rom_full).expect("read rom bytes");
        assert!(
            rom_bytes.windows(4).any(|w| w == b"SEGA"),
            "ROM Mega Drive deve conter marca SEGA (cabecalho MD ou bootstrap); len={} primeiros 64B={:02x?}",
            rom_bytes.len(),
            &rom_bytes[..rom_bytes.len().min(64)]
        );

        let _ = fs::remove_dir_all(project_dir);
    }

    /// Sem o opt-in `RDS_ALLOW_SGDK_DEBUG_FALLBACK`, uma incompatibilidade de LTO
    /// entre a `libmd.a` release e o gcc detectado deve falhar com erro acionavel,
    /// NUNCA cair silenciosamente no perfil debug. So exercita a assercao em hosts
    /// onde o mismatch realmente ocorre; caso contrario, retorna cedo.
    #[test]
    fn megadrive_build_errors_on_lto_mismatch_without_optin() {
        let _serial = test_serial_guard();
        let _no_optin = EnvVarGuard::remove("RDS_ALLOW_SGDK_DEBUG_FALLBACK");
        let env = BuildEnvironment::detect();
        let Some(root) = env.sgdk_root.as_ref() else {
            return;
        };
        if !root.join("makefile.gen").is_file() || env.sgdk_make_program.is_none() {
            return;
        }

        let project_dir = workspace_copy("megadrive_dummy");
        install_megadrive_sprite_fixture(&project_dir);
        let result = run_build_with_environment(&project_dir, &env, |_| {});
        let _ = fs::remove_dir_all(&project_dir);

        // Only hosts whose release link actually hits the LTO mismatch exercise
        // this path; on a matching toolchain the release build simply succeeds.
        let hit_lto = result.log.iter().any(|line| {
            line.message
                .contains("build_profile=release fallback_used=false")
                || line.message.to_ascii_lowercase().contains("lto version")
        });
        if !hit_lto {
            return;
        }
        assert!(
            !result.ok,
            "sem opt-in, mismatch de LTO deve falhar, nao fazer fallback silencioso; log: {:?}",
            result.log
        );
        assert!(
            result.log.iter().any(|line| line.level == "error"
                && line.message.contains("RDS_ALLOW_SGDK_DEBUG_FALLBACK=1")),
            "erro deve ser acionavel e orientar o opt-in explicito; log: {:?}",
            result.log
        );
    }

    #[test]
    fn build_generates_megadrive_workspace_for_artstudio_imported_asset() {
        let _serial = test_serial_guard();
        let project_dir = workspace_copy("megadrive_dummy");
        let source_image = temp_dir("artstudio-source").join("artstudio_hero.png");
        write_artstudio_source_png(&source_image);

        let import_result = import_art_asset_internal(
            source_image.to_string_lossy().into_owned(),
            project_dir.to_string_lossy().into_owned(),
            Some("artstudio_hero".to_string()),
            Some(16),
            Some(16),
            Some("grid".to_string()),
        )
        .expect("import ArtStudio asset into canonical project tree");

        assert!(import_result.ok);
        assert_eq!(
            import_result.relative_path.as_deref(),
            Some("assets/sprites/artstudio_hero.png")
        );
        assert_eq!(import_result.frame_width, Some(16));
        assert_eq!(import_result.frame_height, Some(16));
        assert_eq!(import_result.frame_count, 2);

        install_artstudio_scene_fixture(
            &project_dir,
            import_result
                .relative_path
                .as_deref()
                .expect("relative asset path should be present"),
            import_result.frame_width.expect("imported frame width"),
            import_result.frame_height.expect("imported frame height"),
        );

        let (sgdk_root, make_program) = fake_toolchain("sgdk-artstudio", "md");
        let environment = BuildEnvironment {
            sgdk_root: Some(sgdk_root),
            sgdk_make_program: Some(make_program),
            disable_auto_detect: true,
            ..BuildEnvironment::default()
        };

        let result = run_build_with_environment(&project_dir, &environment, |_| {});

        assert!(result.ok, "build log: {:?}", result.log);
        assert!(result.rom_path.ends_with(".md"));
        let resources_res = fs::read_to_string(
            project_dir
                .join("build")
                .join("megadrive")
                .join("res")
                .join("resources.res"),
        )
        .expect("read SGDK resources");
        assert!(resources_res
            .contains("SPRITE artstudio_hero \"assets/sprites/artstudio_hero.bmp\" 2 2 NONE 4"));
        assert!(project_dir
            .join("build")
            .join("megadrive")
            .join("res")
            .join("assets")
            .join("sprites")
            .join("artstudio_hero.bmp")
            .exists());
        assert!(result
            .log
            .iter()
            .any(|entry| entry.message.contains("Workspace de build preparado")));
        assert!(result
            .log
            .iter()
            .any(|entry| entry.message.contains("ROM gerada")));

        let _ = fs::remove_file(source_image);
        let _ = fs::remove_dir_all(project_dir);
    }

    #[test]
    #[ignore = "manual proof with official SGDK toolchain"]
    fn artstudio_imported_asset_builds_with_detected_sgdk() {
        let _serial = test_serial_guard();
        let project_dir = workspace_copy("megadrive_dummy");
        let source_image = temp_dir("artstudio-live-source").join("artstudio_live.png");
        write_artstudio_source_png(&source_image);

        let import_result = import_art_asset_internal(
            source_image.to_string_lossy().into_owned(),
            project_dir.to_string_lossy().into_owned(),
            Some("artstudio_live".to_string()),
            Some(16),
            Some(16),
            Some("grid".to_string()),
        )
        .expect("import ArtStudio asset with live SGDK");

        install_artstudio_scene_fixture(
            &project_dir,
            import_result
                .relative_path
                .as_deref()
                .expect("relative asset path should exist"),
            import_result.frame_width.expect("frame width"),
            import_result.frame_height.expect("frame height"),
        );

        let environment = BuildEnvironment::detect();
        let result = run_build_with_environment(&project_dir, &environment, |line| {
            println!("[build:{}] {}", line.level, line.message);
        });

        assert!(result.ok, "live build log: {:?}", result.log);
        let resources_res = fs::read_to_string(
            project_dir
                .join("build")
                .join("megadrive")
                .join("res")
                .join("resources.res"),
        )
        .expect("read live SGDK resources");
        println!("[resources.res]\n{}", resources_res);
        assert!(resources_res
            .contains("SPRITE artstudio_hero \"assets/sprites/artstudio_live.bmp\" 2 2 NONE 4"));

        let _ = fs::remove_file(source_image);
        let _ = fs::remove_dir_all(project_dir);
    }

    #[test]
    fn build_generates_snes_workspace_with_real_asset_staging() {
        let _serial = test_serial_guard();
        let project_dir = workspace_copy("snes_dummy");
        let (pvsneslib_root, make_program) = fake_toolchain("pvsneslib", "sfc");
        fs::create_dir_all(pvsneslib_root.join("devkitsnes")).expect("create fake devkitsnes");
        fs::write(
            pvsneslib_root.join("devkitsnes").join("snes_rules"),
            "dummy rules",
        )
        .expect("write fake snes_rules");
        let environment = BuildEnvironment {
            pvsneslib_root: Some(pvsneslib_root),
            pvsneslib_make_program: Some(make_program),
            pvsneslib_bash_program: Some(fake_bash_program()),
            disable_auto_detect: true,
            ..BuildEnvironment::default()
        };

        let result = run_build_with_environment(&project_dir, &environment, |_| {});

        assert!(result.ok, "build log: {:?}", result.log);
        assert!(result.rom_path.ends_with(".sfc"));
        assert!(project_dir
            .join("build")
            .join("snes")
            .join("Makefile")
            .exists());
        let hdr_path = project_dir.join("build").join("snes").join("hdr.asm");
        let data_path = project_dir.join("build").join("snes").join("data.asm");
        let bmp_path = project_dir
            .join("build")
            .join("snes")
            .join("src")
            .join("controller_root.bmp");
        assert!(bmp_path.exists());
        assert!(hdr_path.exists());
        assert!(data_path.exists());
        assert!(!project_dir
            .join("build")
            .join("snes")
            .join("src")
            .join("data.asm")
            .exists());
        assert!(!project_dir
            .join("build")
            .join("snes")
            .join("src")
            .join("hdr.asm")
            .exists());
        let bmp_bytes = fs::read(&bmp_path).expect("read staged bmp");
        assert_eq!(&bmp_bytes[0..2], b"BM");
        assert_eq!(u16::from_le_bytes([bmp_bytes[28], bmp_bytes[29]]), 8);
        let data_asm = fs::read_to_string(&data_path).expect("read snes data asm");
        assert!(data_asm.contains(".include \"hdr.asm\""));
        assert!(data_asm.contains(".include \"src/controller_root_data.as\""));
        let makefile = fs::read_to_string(project_dir.join("build").join("snes").join("Makefile"))
            .expect("read SNES makefile");
        assert!(makefile.contains(
            "bitmaps: src/controller_root.pic src/controller_root.pal src/controller_root_data.as"
        ));
        assert!(makefile.contains("src/controller_root.pic src/controller_root.pal src/controller_root_data.as: src/controller_root.bmp"));

        let _ = fs::remove_dir_all(project_dir);
    }

    #[test]
    fn snes_build_refuses_unsupported_logic_before_codegen_and_drops_stale_roms() {
        let _serial = test_serial_guard();
        let set_logic = |project_dir: &Path, graph: &str| {
            let scene_path = project_dir.join("scenes").join("main.json");
            let mut scene: serde_json::Value =
                serde_json::from_str(&fs::read_to_string(&scene_path).expect("read scene"))
                    .expect("scene json");
            scene["entities"][0]["components"]["logic"] = serde_json::json!({ "graph": graph });
            fs::write(&scene_path, serde_json::to_string_pretty(&scene).unwrap())
                .expect("write scene");
        };
        let environment = || {
            let (pvsneslib_root, make_program) = fake_toolchain("pvsneslib", "sfc");
            fs::create_dir_all(pvsneslib_root.join("devkitsnes")).expect("create fake devkitsnes");
            fs::write(
                pvsneslib_root.join("devkitsnes").join("snes_rules"),
                "dummy rules",
            )
            .expect("write fake snes_rules");
            BuildEnvironment {
                pvsneslib_root: Some(pvsneslib_root),
                pvsneslib_make_program: Some(make_program),
                pvsneslib_bash_program: Some(fake_bash_program()),
                disable_auto_detect: true,
                ..BuildEnvironment::default()
            }
        };

        // Com o no: recusado antes de gerar codigo, diagnostico estruturado, ROM velha removida.
        let project_dir = workspace_copy("snes_dummy");
        set_logic(
            &project_dir,
            r#"{"version":1,"nodes":[{"id":"tick","type":"event_update","params":{}},{"id":"g","type":"condition_crushed","params":{"target":"controller_root"}}],"edges":[{"id":"e","fromNode":"tick","fromPort":"exec","toNode":"g","toPort":"exec"}]}"#,
        );
        let stale = project_dir.join("build").join("snes").join("out");
        fs::create_dir_all(&stale).expect("create out");
        fs::write(stale.join("old.sfc"), b"stale").expect("write stale rom");
        let refused = run_build_with_environment(&project_dir, &environment(), |_| {});
        assert!(!refused.ok, "log: {:?}", refused.log);
        assert!(refused.rom_path.is_empty());
        assert!(
            !stale.join("old.sfc").exists(),
            "stale ROM must not survive a refused build"
        );
        assert!(
            !project_dir
                .join("build")
                .join("snes")
                .join("Makefile")
                .exists(),
            "no codegen after refusal"
        );
        let diagnostic = refused
            .diagnostics
            .iter()
            .find(|diagnostic| {
                diagnostic.blocking
                    && diagnostic.technical_detail.contains(
                        "platform=snes entity=controller_root node=g type=condition_crushed",
                    )
            })
            .expect("structured support diagnostic");
        assert!(diagnostic.user_message.contains("controller_root"));
        let _ = fs::remove_dir_all(&project_dir);

        // Sem o no: continua compilando.
        let project_dir = workspace_copy("snes_dummy");
        set_logic(
            &project_dir,
            r#"{"version":1,"nodes":[{"id":"tick","type":"event_update","params":{}},{"id":"m","type":"sprite_move","params":{"target":"controller_root","dx":1,"dy":0}}],"edges":[{"id":"e","fromNode":"tick","fromPort":"exec","toNode":"m","toPort":"exec"}]}"#,
        );
        let built = run_build_with_environment(&project_dir, &environment(), |_| {});
        assert!(built.ok, "log: {:?}", built.log);
        assert!(built.rom_path.ends_with(".sfc"));
        let _ = fs::remove_dir_all(&project_dir);
    }

    #[test]
    fn snes_windows_build_requires_git_bash_or_msys2() {
        if !cfg!(target_os = "windows") {
            return;
        }

        let _serial = test_serial_guard();
        let project_dir = workspace_copy("snes_dummy");
        let (pvsneslib_root, make_program) = fake_toolchain("pvsneslib-no-bash", "sfc");
        fs::create_dir_all(pvsneslib_root.join("devkitsnes")).expect("create fake devkitsnes");
        fs::write(
            pvsneslib_root.join("devkitsnes").join("snes_rules"),
            "dummy rules",
        )
        .expect("write fake snes_rules");
        let environment = BuildEnvironment {
            pvsneslib_root: Some(pvsneslib_root),
            pvsneslib_make_program: Some(make_program),
            pvsneslib_bash_program: None,
            disable_auto_detect: true,
            ..BuildEnvironment::default()
        };

        let result = run_build_with_environment(&project_dir, &environment, |_| {});

        assert!(
            !result.ok,
            "SNES build must not continue without Git Bash/MSYS2"
        );
        assert!(
            result.log.iter().any(|line| line.level == "error"
                && line.message.contains("Git Bash/MSYS2")
                && line.message.contains("SNES")),
            "expected actionable Git Bash/MSYS2 error, got {:?}",
            result.log
        );

        let _ = fs::remove_dir_all(project_dir);
    }

    #[test]
    fn build_generates_megadrive_workspace_with_tilemap_assets() {
        let _serial = test_serial_guard();
        let project_dir = workspace_copy("megadrive_dummy");
        install_tilemap_fixture(&project_dir);
        let (sgdk_root, make_program) = fake_toolchain("sgdk-tilemap", "md");
        let environment = BuildEnvironment {
            sgdk_root: Some(sgdk_root),
            sgdk_make_program: Some(make_program),
            disable_auto_detect: true,
            ..BuildEnvironment::default()
        };

        let result = run_build_with_environment(&project_dir, &environment, |_| {});

        assert!(result.ok, "build log: {:?}", result.log);
        let staged_tilemap = project_dir
            .join("build")
            .join("megadrive")
            .join("res")
            .join("assets")
            .join("tilesets")
            .join("level.bmp");
        assert!(staged_tilemap.exists());
        let resources_res = fs::read_to_string(
            project_dir
                .join("build")
                .join("megadrive")
                .join("res")
                .join("resources.res"),
        )
        .expect("read SGDK resources");
        assert!(
            resources_res.contains("IMAGE background_tilemap \"assets/tilesets/level.bmp\" NONE")
        );
        let main_c = fs::read_to_string(
            project_dir
                .join("build")
                .join("megadrive")
                .join("src")
                .join("main.c"),
        )
        .expect("read SGDK main.c");
        assert!(main_c.contains("VDP_drawImageEx(BG_B, &background_tilemap"));

        let _ = fs::remove_dir_all(project_dir);
    }

    #[test]
    fn build_generates_snes_workspace_with_tilemap_data_files() {
        let _serial = test_serial_guard();
        let project_dir = workspace_copy("snes_dummy");
        install_tilemap_fixture(&project_dir);
        let (pvsneslib_root, make_program) = fake_toolchain("pvsneslib-tilemap", "sfc");
        fs::create_dir_all(pvsneslib_root.join("devkitsnes")).expect("create fake devkitsnes");
        fs::write(
            pvsneslib_root.join("devkitsnes").join("snes_rules"),
            "dummy rules",
        )
        .expect("write fake snes_rules");
        let environment = BuildEnvironment {
            pvsneslib_root: Some(pvsneslib_root),
            pvsneslib_make_program: Some(make_program),
            pvsneslib_bash_program: Some(fake_bash_program()),
            disable_auto_detect: true,
            ..BuildEnvironment::default()
        };

        let result = run_build_with_environment(&project_dir, &environment, |_| {});

        assert!(result.ok, "build log: {:?}", result.log);
        let staged_bmp = project_dir
            .join("build")
            .join("snes")
            .join("src")
            .join("background_tilemap.bmp");
        assert!(staged_bmp.exists());
        let data_asm = fs::read_to_string(project_dir.join("build").join("snes").join("data.asm"))
            .expect("read SNES data asm");
        assert!(data_asm.contains("background_tilemap_map:"));
        assert!(data_asm.contains(".incbin \"src/background_tilemap.map\""));
        let makefile = fs::read_to_string(project_dir.join("build").join("snes").join("Makefile"))
            .expect("read SNES makefile");
        assert!(makefile.contains("$(GFXCONV) -s 8 -o 16 -u 16 -e 0 -p -m -y -t bmp -i $<"));
        let bitmaps_line = makefile
            .lines()
            .find(|line| line.starts_with("bitmaps:"))
            .expect("SNES Makefile must expose a bitmaps target");
        for expected in [
            "src/background_tilemap.pic",
            "src/background_tilemap.map",
            "src/background_tilemap.pal",
        ] {
            assert!(
                bitmaps_line.contains(expected),
                "SNES bitmaps target missing {expected}: {bitmaps_line}"
            );
        }
        assert!(makefile.contains("src/background_tilemap.pic src/background_tilemap.map src/background_tilemap.pal: src/background_tilemap.bmp"));
        let main_c = fs::read_to_string(
            project_dir
                .join("build")
                .join("snes")
                .join("src")
                .join("main.c"),
        )
        .expect("read SNES main.c");
        assert!(main_c.contains("bgInitMapSet(0, (u8*)&background_tilemap_map"));

        let _ = fs::remove_dir_all(project_dir);
    }

    #[test]
    fn snes_painted_map_staging_preserves_base_blank_and_tile_identity() {
        let dir = temp_dir("snes-painted-map");
        let source = dir.join("tiles.png");
        let destination = dir.join("map.bmp");
        image::RgbImage::from_fn(16, 8, |x, _| {
            image::Rgb(if x < 8 { [240, 32, 32] } else { [32, 32, 240] })
        })
        .save(&source)
        .unwrap();
        let mut asset = TilemapAsset {
            pattern_height: 8,
            resource_name: "painted".into(),
            asset_path: "tiles.png".into(),
            map_width: 2,
            map_height: 2,
            cells: vec![0, 2, u32::MAX, 1],
        };
        stage_snes_tilemap_asset(&source, &destination, &asset).unwrap();
        let result = image::open(&destination).unwrap().to_rgb8();
        assert_eq!(result.dimensions(), (16, 16));
        for (x, y, rgb) in [
            (3, 3, [240, 32, 32]),
            (11, 3, [32, 32, 240]),
            (3, 11, [0, 0, 0]),
            (11, 11, [240, 32, 32]),
        ] {
            assert_eq!(result.get_pixel(x, y).0, rgb);
        }
        asset.cells[1] = 3;
        assert!(stage_snes_tilemap_asset(&source, &destination, &asset)
            .unwrap_err()
            .contains("fora do tileset"));
        asset.map_width = 65;
        assert!(stage_snes_tilemap_asset(&source, &destination, &asset)
            .unwrap_err()
            .contains("64×64"));
        asset.cells.clear();
        stage_snes_tilemap_asset(&source, &destination, &asset).unwrap();
        assert_eq!(image::open(&destination).unwrap().width(), 16);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn build_generates_megadrive_workspace_with_audio_assets() {
        let _serial = test_serial_guard();
        let project_dir = workspace_copy("megadrive_dummy");
        install_megadrive_audio_fixture(&project_dir);
        let (sgdk_root, make_program) = fake_toolchain("sgdk-audio", "md");
        let environment = BuildEnvironment {
            sgdk_root: Some(sgdk_root),
            sgdk_make_program: Some(make_program),
            disable_auto_detect: true,
            ..BuildEnvironment::default()
        };

        let result = run_build_with_environment(&project_dir, &environment, |_| {});

        assert!(result.ok, "build log: {:?}", result.log);
        assert!(project_dir
            .join("build")
            .join("megadrive")
            .join("res")
            .join("assets")
            .join("audio")
            .join("jump.wav")
            .exists());
        assert!(project_dir
            .join("build")
            .join("megadrive")
            .join("res")
            .join("assets")
            .join("audio")
            .join("stage_theme.xgm")
            .exists());
        let resources_res = fs::read_to_string(
            project_dir
                .join("build")
                .join("megadrive")
                .join("res")
                .join("resources.res"),
        )
        .expect("read SGDK audio resources");
        assert!(resources_res.contains("WAV jump \"assets/audio/jump.wav\" XGM"));
        assert!(resources_res.contains("XGM stage_theme \"assets/audio/stage_theme.xgm\""));

        let _ = fs::remove_dir_all(project_dir);
    }

    #[test]
    fn build_generates_snes_workspace_with_audio_data_files() {
        let _serial = test_serial_guard();
        let project_dir = workspace_copy("snes_dummy");
        install_snes_audio_fixture(&project_dir);
        let (pvsneslib_root, make_program) = fake_toolchain("pvsneslib-audio", "sfc");
        fs::create_dir_all(pvsneslib_root.join("devkitsnes")).expect("create fake devkitsnes");
        fs::write(
            pvsneslib_root.join("devkitsnes").join("snes_rules"),
            "dummy rules",
        )
        .expect("write fake snes_rules");
        let environment = BuildEnvironment {
            pvsneslib_root: Some(pvsneslib_root),
            pvsneslib_make_program: Some(make_program),
            pvsneslib_bash_program: Some(fake_bash_program()),
            disable_auto_detect: true,
            ..BuildEnvironment::default()
        };

        let result = run_build_with_environment(&project_dir, &environment, |_| {});

        assert!(result.ok, "build log: {:?}", result.log);
        assert!(project_dir
            .join("build")
            .join("snes")
            .join("src")
            .join("jump_sfx.brr")
            .exists());
        assert!(project_dir
            .join("build")
            .join("snes")
            .join("src")
            .join("stage_theme_bgm.spc")
            .exists());
        let data_asm = fs::read_to_string(project_dir.join("build").join("snes").join("data.asm"))
            .expect("read SNES audio data asm");
        assert!(data_asm.contains("jump_sfx:"));
        assert!(data_asm.contains(".incbin \"src/jump_sfx.brr\""));
        assert!(data_asm.contains("stage_theme_bgm:"));
        assert!(data_asm.contains(".incbin \"src/stage_theme_bgm.spc\""));
        let main_c = fs::read_to_string(
            project_dir
                .join("build")
                .join("snes")
                .join("src")
                .join("main.c"),
        )
        .expect("read SNES audio main.c");
        assert!(main_c.contains(
            "spcSetSoundEntry(15, 8, 6, (&jump_sfxend - &jump_sfx), (u8*)&jump_sfx, &jump_sfx_sample);"
        ));
        assert!(main_c.contains("spcLoad((u8*)&stage_theme_bgm);"));

        let _ = fs::remove_dir_all(project_dir);
    }

    #[test]
    fn multi_target_build_generates_reports_for_megadrive_and_snes() {
        let _serial = test_serial_guard();
        let project_dir = workspace_copy("megadrive_dummy");
        let (sgdk_root, sgdk_make_program) = fake_toolchain("sgdk-multi", "md");
        let (pvsneslib_root, pvsneslib_make_program) = fake_toolchain("pvsneslib-multi", "sfc");
        fs::create_dir_all(pvsneslib_root.join("devkitsnes")).expect("create fake devkitsnes");
        fs::write(
            pvsneslib_root.join("devkitsnes").join("snes_rules"),
            "dummy rules",
        )
        .expect("write fake snes_rules");
        let environment = BuildEnvironment {
            sgdk_root: Some(sgdk_root),
            sgdk_make_program: Some(sgdk_make_program),
            pvsneslib_root: Some(pvsneslib_root),
            pvsneslib_make_program: Some(pvsneslib_make_program),
            pvsneslib_bash_program: Some(fake_bash_program()),
            disable_auto_detect: true,
            ..BuildEnvironment::default()
        };

        let result = run_build_multi_target_with_environment(
            &project_dir,
            &["megadrive".to_string(), "snes".to_string()],
            &environment,
            |_| {},
        );

        assert!(result.ok, "multi-target result: {:?}", result.results);
        assert_eq!(result.results.len(), 2);
        assert_eq!(result.results[0].target, "megadrive");
        assert!(
            result.results[0].ok,
            "megadrive log: {:?}",
            result.results[0].log
        );
        assert!(result.results[0].rom_path.ends_with(".md"));
        assert!(result.results[0].rom_size_bytes > 0);
        assert_eq!(result.results[1].target, "snes");
        assert!(
            result.results[1].ok,
            "snes log: {:?}",
            result.results[1].log
        );
        assert!(result.results[1].rom_path.ends_with(".sfc"));
        assert!(result.results[1].rom_size_bytes > 0);

        let _ = fs::remove_dir_all(project_dir);
    }

    #[test]
    fn multi_target_build_reports_partial_failure_when_one_toolchain_is_missing() {
        let _serial = test_serial_guard();
        let project_dir = workspace_copy("megadrive_dummy");
        let (sgdk_root, sgdk_make_program) = fake_toolchain("sgdk-multi-partial", "md");
        let environment = BuildEnvironment {
            sgdk_root: Some(sgdk_root),
            sgdk_make_program: Some(sgdk_make_program),
            disable_auto_detect: true,
            ..BuildEnvironment::default()
        };

        let result = run_build_multi_target_with_environment(
            &project_dir,
            &["megadrive".to_string(), "snes".to_string()],
            &environment,
            |_| {},
        );

        assert!(!result.ok);
        assert_eq!(result.results.len(), 2);
        assert!(result.results[0].ok);
        assert!(!result.results[1].ok);
        assert!(result.results[1]
            .errors
            .iter()
            .any(|error| error.contains("Toolchain PVSnesLib nao encontrada")));

        let _ = fs::remove_dir_all(project_dir);
    }

    #[test]
    fn legacy_sgdk_overlay_build_delegates_to_host_workspace() {
        let _serial = test_serial_guard();
        let host_dir = temp_dir("legacy-host-build");
        fs::create_dir_all(host_dir.join("src")).expect("create legacy src");
        fs::create_dir_all(host_dir.join("inc")).expect("create legacy inc");
        fs::write(
            host_dir.join("src").join("main.c"),
            b"int main(void){return 0;}",
        )
        .expect("write legacy main.c");
        fs::write(host_dir.join("inc").join("game.h"), b"void game(void);")
            .expect("write legacy header");
        fs::write(host_dir.join("Makefile"), "PROJECT_NAME := legacy_host\n")
            .expect("write legacy makefile");

        let overlay_dir = crate::core::project_mgr::import_legacy_sgdk_project(
            &host_dir,
            Some("Legacy Host Wrapper"),
        )
        .expect("wrap legacy sgdk host");
        println!(
            "[legacy-build-delegate] host='{}' overlay='{}'",
            host_dir.display(),
            overlay_dir.display()
        );

        let (sgdk_root, sgdk_make_program) = fake_toolchain("sgdk-legacy-host", "md");
        let environment = BuildEnvironment {
            sgdk_root: Some(sgdk_root),
            sgdk_make_program: Some(sgdk_make_program),
            disable_auto_detect: true,
            ..BuildEnvironment::default()
        };

        let result = run_build_with_environment(&overlay_dir, &environment, |_| {});

        assert!(result.ok, "legacy build log: {:?}", result.log);
        assert!(host_dir.join("out").join("artifact.md").is_file());
        assert!(PathBuf::from(&result.rom_path).starts_with(host_dir.join("out")));
        assert!(!overlay_dir.join("build").join("megadrive").exists());
        assert!(result
            .log
            .iter()
            .any(|line| line.message.contains("Delegando build para host")));

        let _ = fs::remove_dir_all(host_dir);
    }

    /// Layout SGDKForge minimo: `<forge>/tools/sgdk_wrapper/build_sgdk_wine_bridge.sh`
    /// falso e `<forge>/SGDK_projects/game` com `build.bat` delegando ao wrapper e uma
    /// ROM antiga em `out/rom.bin`. `mode` controla o comportamento do wrapper falso.
    #[cfg(target_os = "linux")]
    fn sgdkforge_wrapper_fixture(label: &str, mode: &str) -> (PathBuf, PathBuf) {
        let forge = temp_dir(label);
        let wrapper_dir = forge.join("tools").join("sgdk_wrapper");
        let host = forge.join("SGDK_projects").join("game");
        fs::create_dir_all(&wrapper_dir).expect("create wrapper dir");
        fs::create_dir_all(host.join("src")).expect("create host src");
        fs::create_dir_all(host.join("out")).expect("create host out");
        fs::write(
            host.join("src").join("main.c"),
            "int main(void){return 0;}\n",
        )
        .expect("write main.c");
        fs::write(
            host.join("build.bat"),
            "call \"%~dp0..\\..\\tools\\sgdk_wrapper\\build.bat\" \"%~dp0.\"\r\n",
        )
        .expect("write build.bat");
        fs::write(host.join("out").join("rom.bin"), b"STALE ROM").expect("write stale rom");
        let script = format!(
            r#"#!/usr/bin/env bash
set -eu
mode="{mode}"
while [ $# -gt 0 ]; do
  case "$1" in
    --project-root) root="$2"; shift 2 ;;
    --output-dir) out="$2"; shift 2 ;;
    --report-dir) rep="$2"; shift 2 ;;
    *) shift ;;
  esac
done
if [ "$mode" = fail ]; then echo "wine_bridge_status=blocked reason=sgdk_make_failed"; exit 2; fi
if [ "$mode" = stale ]; then echo "wine_bridge_status=buildado"; exit 0; fi
mkdir -p "$root/$out" "$root/$rep"
printf 'SEGA MEGA DRIVE fresh' > "$root/$out/rom.bin"
if [ "$mode" = embed ]; then cat "$root/src/main.c" >> "$root/$out/rom.bin"; fi
sha="$(sha256sum "$root/$out/rom.bin" | cut -d ' ' -f 1)"
if [ "$mode" = tamper ]; then sha=0000; fi
printf '{{"status":"buildado","exit_code":0,"output_dir":"%s","started_at":"2026-10-27T00:00:00Z","rom":{{"path":"%s","sha256":"%s"}}}}\n' "$out" "$root/$out/rom.bin" "$sha" > "$root/$rep/linux_wine_build_report.json"
echo "wine_bridge_status=buildado"
"#
        );
        fs::write(wrapper_dir.join("build_sgdk_wine_bridge.sh"), script).expect("write bridge");
        let overlay =
            crate::core::project_mgr::import_legacy_sgdk_project(&host, Some("Forge Game"))
                .expect("wrap sgdkforge host");
        (forge, overlay)
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn legacy_sgdk_overlay_delegates_to_sgdkforge_wrapper_with_verified_receipt() {
        let _serial = test_serial_guard();
        let (forge, overlay) = sgdkforge_wrapper_fixture("sgdkforge-wrapper-ok", "ok");
        let host = forge.join("SGDK_projects").join("game");

        let result = run_build(&overlay, |_| {});

        assert!(result.ok, "wrapper build log: {:?}", result.log);
        let rom = PathBuf::from(&result.rom_path);
        assert!(rom.starts_with(overlay.join(".rds").join("c_build")));
        assert!(rom.ends_with("out/rom.bin"));
        assert!(
            !host.join("out").join("tests").exists(),
            "host nao recebe saida do build"
        );
        assert_eq!(
            fs::read(&rom).expect("read fresh rom"),
            b"SEGA MEGA DRIVE fresh"
        );
        assert_eq!(
            fs::read(host.join("out").join("rom.bin")).unwrap(),
            b"STALE ROM"
        );
        assert!(result
            .log
            .iter()
            .any(|line| line.message.contains("Modo C original (SGDKForge wrapper)")));

        let _ = fs::remove_dir_all(forge);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn legacy_sgdk_overlay_builds_c_regenerated_from_edited_c_graph() {
        let _serial = test_serial_guard();
        let (forge, overlay) = sgdkforge_wrapper_fixture("sgdkforge-cgraph-edit", "embed");
        let host = forge.join("SGDK_projects").join("game");
        let graph_path = crate::core::sgdk_c_graph::graph_path_for(&overlay, "src/main.c");
        let raw = fs::read_to_string(&graph_path).expect("c graph written on import");
        let edited = raw.replace("return 0;", "return 7;");
        assert_ne!(raw, edited, "grafo deve conter o statement original");
        fs::write(&graph_path, edited).expect("edit graph");

        let result = run_build(&overlay, |_| {});

        assert!(result.ok, "wrapper build log: {:?}", result.log);
        let rom = fs::read(&result.rom_path).expect("read rom");
        assert!(String::from_utf8_lossy(&rom).contains("return 7;"));
        assert!(PathBuf::from(&result.rom_path).starts_with(overlay.join(".rds").join("c_build")));
        assert_eq!(
            fs::read_to_string(host.join("src").join("main.c")).unwrap(),
            "int main(void){return 0;}\n",
            "raiz C original nao e alterada"
        );
        assert!(result.log.iter().any(|line| line
            .message
            .contains("Fonte regenerada do grafo C: src/main.c")));

        // Fonte alterada fora do Studio com grafo editado: recusa sem ROM.
        fs::write(
            host.join("src").join("main.c"),
            "int main(void){return 1;}\n",
        )
        .unwrap();
        let refused = run_build(&overlay, |_| {});
        assert!(!refused.ok);

        let _ = fs::remove_dir_all(forge);
    }

    /// Prova real: `RDS_SGDK_C_GRAPH_BUILD_ROOT` = raiz SGDKForge original. (1) ROM do C
    /// original == ROM do C regenerado dos nodes com edicao neutra; (2) edicao semantica por
    /// bloco (literal inteiro de uma atribuicao em `src/`) compila e muda a ROM.
    #[cfg(target_os = "linux")]
    #[test]
    #[ignore]
    fn legacy_sgdk_overlay_c_graph_real_rom_equivalence() {
        use crate::core::sgdk_c_graph as cg;
        let host = PathBuf::from(std::env::var("RDS_SGDK_C_GRAPH_BUILD_ROOT").expect("root"));
        let overlay = crate::core::project_mgr::import_legacy_sgdk_project(&host, None).unwrap();
        let index = cg::load_c_graph_index(&overlay).unwrap();
        let main_file = index.entry_points[0].split(':').next().unwrap().to_string();
        let sha = |path: &str| crate::core::rom_mastering::sha256_hex(&fs::read(path).unwrap());
        let restore: Vec<(PathBuf, String)> = index
            .files
            .iter()
            .map(|e| overlay.join(&e.graph_file))
            .map(|p| {
                let raw = fs::read_to_string(&p).unwrap();
                (p, raw)
            })
            .collect();
        let restore_all = || {
            for (path, raw) in &restore {
                fs::write(path, raw).unwrap();
            }
            cg::refresh_c_graph_index(&overlay).unwrap();
        };

        let original = run_build(&overlay, |_| {});
        assert!(original.ok, "{:?}", original.log);
        let original_sha = sha(&original.rom_path);

        let graph_path = cg::graph_path_for(&overlay, &main_file);
        let mut graph = cg::load_c_graph(&graph_path).unwrap();
        fn first_syntax(node: &mut cg::CGraphNode) -> Option<&mut String> {
            if node.kind == "syntax" && node.text.as_deref().is_some_and(|t| t.ends_with('\n')) {
                return node.text.as_mut();
            }
            node.children.iter_mut().find_map(first_syntax)
        }
        first_syntax(&mut graph.root)
            .unwrap()
            .push_str("/* rds c-graph */\n");
        fs::write(&graph_path, serde_json::to_string(&graph).unwrap()).unwrap();
        let regenerated = run_build(&overlay, |_| {});
        restore_all();
        assert!(regenerated.ok, "{:?}", regenerated.log);
        let regenerated_sha = sha(&regenerated.rom_path);

        // Bloco de atribuicao com literal inteiro dentro de uma funcao de `src/*.c`.
        fn find_literal(node: &cg::CGraphNode, in_fn: bool) -> Option<(String, cg::CBlock)> {
            let in_fn = in_fn || node.kind == "function_definition";
            if let Some(block) = node.block.as_ref().filter(|b| {
                in_fn
                    && b.form == "assign"
                    && b.operator == "="
                    && b.args
                        .first()
                        .is_some_and(|v| v.parse::<u8>().is_ok_and(|n| n > 0 && n < 100))
            }) {
                return Some((node.id.clone(), block.clone()));
            }
            node.children.iter().find_map(|c| find_literal(c, in_fn))
        }
        let (file, node_id, block) = index
            .files
            .iter()
            .filter(|e| e.source_file.starts_with("src/") && e.source_file.ends_with(".c"))
            .find_map(|e| {
                let g = cg::load_c_graph(&overlay.join(&e.graph_file)).ok()?;
                find_literal(&g.root, false).map(|(id, b)| (e.source_file.clone(), id, b))
            })
            .expect("bloco de atribuicao literal");
        let mut edited = block.clone();
        let value: u8 = edited.args[0].parse().unwrap();
        edited.args[0] = (value + 1).to_string();
        cg::update_c_graph_block(&overlay, &file, &node_id, &edited).unwrap();
        let semantic = run_build(&overlay, |_| {});
        restore_all();
        assert!(semantic.ok, "{:?}", semantic.log);
        let semantic_sha = sha(&semantic.rom_path);
        println!(
            "CGRAPH_ROM original={original_sha} regenerated={regenerated_sha} semantic={semantic_sha} edit={file}:{node_id} {} = {} -> {}",
            block.target, value, value + 1
        );
        assert_eq!(original_sha, regenerated_sha);
        assert_ne!(
            original_sha, semantic_sha,
            "edicao semantica deve chegar a ROM"
        );
        assert!(
            cg::edited_c_sources(&host, &overlay).unwrap().is_empty(),
            "grafos restaurados"
        );
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn legacy_sgdk_overlay_sgdkforge_wrapper_never_falls_back_to_stale_rom() {
        let _serial = test_serial_guard();
        for mode in ["fail", "stale", "tamper"] {
            let (forge, overlay) =
                sgdkforge_wrapper_fixture(&format!("sgdkforge-wrapper-{mode}"), mode);
            let host = forge.join("SGDK_projects").join("game");

            let result = run_build(&overlay, |_| {});

            assert!(!result.ok, "mode {mode} must fail: {:?}", result.log);
            assert!(
                result.rom_path.is_empty(),
                "mode {mode}: {}",
                result.rom_path
            );
            assert_eq!(
                fs::read(host.join("out").join("rom.bin")).unwrap(),
                b"STALE ROM"
            );
            let _ = fs::remove_dir_all(forge);
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn legacy_sgdk_overlay_refuses_build_when_studio_asset_is_detached_from_c_root() {
        let _serial = test_serial_guard();
        let (forge, overlay) = sgdkforge_wrapper_fixture("sgdkforge-wrapper-detached", "ok");
        let host = forge.join("SGDK_projects").join("game");
        fs::create_dir_all(host.join("res")).expect("create res");
        fs::write(host.join("res").join("hero.png"), b"original").expect("write source");
        fs::create_dir_all(overlay.join("assets").join("sprites")).expect("create assets");
        fs::write(
            overlay.join("assets").join("sprites").join("hero.png"),
            b"edited",
        )
        .expect("write detached edit");
        let ledger_dir = overlay.join(".rds").join("imports").join("sgdk");
        fs::create_dir_all(&ledger_dir).expect("create ledger dir");
        fs::write(
            ledger_dir.join("detached.json"),
            r#"{"mappings":[{"resource_kind":"SPRITE","resource_name":"hero","source_relative":"res/hero.png","destination":"assets/sprites/hero.png"}]}"#,
        )
        .expect("write ledger");

        let result = run_build(&overlay, |_| {});

        assert!(
            !result.ok,
            "detached edit must refuse build: {:?}",
            result.log
        );
        assert!(result
            .log
            .iter()
            .any(|line| line.message.contains("a edicao seria ignorada")));
        assert!(!host.join("out").join("tests").exists());

        let _ = fs::remove_dir_all(forge);
    }

    #[test]
    fn legacy_sgdk_overlay_multi_target_marks_snes_as_unsupported() {
        let _serial = test_serial_guard();
        let host_dir = temp_dir("legacy-host-multi-target");
        fs::create_dir_all(host_dir.join("src")).expect("create legacy src");
        fs::create_dir_all(host_dir.join("inc")).expect("create legacy inc");
        fs::write(
            host_dir.join("src").join("main.c"),
            b"int main(void){return 0;}",
        )
        .expect("write legacy main.c");
        fs::write(host_dir.join("inc").join("game.h"), b"void game(void);")
            .expect("write legacy header");
        fs::write(host_dir.join("Makefile"), "PROJECT_NAME := legacy_host\n")
            .expect("write legacy makefile");

        let overlay_dir = crate::core::project_mgr::import_legacy_sgdk_project(
            &host_dir,
            Some("Legacy Host Multi"),
        )
        .expect("wrap legacy sgdk host");
        let (sgdk_root, sgdk_make_program) = fake_toolchain("sgdk-legacy-host-multi", "md");
        let environment = BuildEnvironment {
            sgdk_root: Some(sgdk_root),
            sgdk_make_program: Some(sgdk_make_program),
            disable_auto_detect: true,
            ..BuildEnvironment::default()
        };

        let result = run_build_multi_target_with_environment(
            &overlay_dir,
            &["megadrive".to_string(), "snes".to_string()],
            &environment,
            |_| {},
        );

        assert!(!result.ok);
        assert_eq!(result.results.len(), 2);
        assert!(
            result.results[0].ok,
            "legacy megadrive log: {:?}",
            result.results[0].log
        );
        assert!(!result.results[1].ok);
        assert!(result.results[1]
            .errors
            .iter()
            .any(|error| error.contains("apenas build Mega Drive")));

        let _ = fs::remove_dir_all(host_dir);
    }

    #[test]
    fn shell_friendly_path_conversion_matches_windows_layout() {
        let _serial = test_serial_guard();
        if cfg!(target_os = "windows") {
            assert_eq!(
                to_shell_friendly_path(Path::new(r"C:\Retro\toolchains\pvsneslib")),
                "C:/Retro/toolchains/pvsneslib"
            );
            assert_eq!(
                snes_library_dir_windows(Path::new(r"C:\Retro\toolchains\pvsneslib")),
                "C:/Retro/toolchains/pvsneslib/pvsneslib/lib/LoROM_SlowROM"
            );
        }
    }

    // ── Step 1: ArtStudio multi-frame animation → runtime proof ─────────────

    #[test]
    fn artstudio_multiframe_animation_reaches_resources_res_and_main_c() {
        let _serial = test_serial_guard();
        let project_dir = workspace_copy("megadrive_dummy");
        let source_image = temp_dir("artstudio-multiframe").join("hero_anim.png");
        // 64x16 PNG → 4 frames of 16x16
        let image = ImageBuffer::from_fn(64, 16, |x, _y| {
            let frame = x / 16;
            match frame {
                0 => Rgba([255u8, 0, 0, 255]),
                1 => Rgba([0u8, 255, 0, 255]),
                2 => Rgba([0u8, 0, 255, 255]),
                _ => Rgba([255u8, 255, 0, 255]),
            }
        });
        image.save(&source_image).expect("write multiframe source");

        let import_result = import_art_asset_internal(
            source_image.to_string_lossy().into_owned(),
            project_dir.to_string_lossy().into_owned(),
            Some("hero_anim".to_string()),
            Some(16),
            Some(16),
            Some("grid".to_string()),
        )
        .expect("import multiframe asset");
        assert!(import_result.ok);
        assert_eq!(import_result.frame_count, 4);

        // Scene with two named animations referencing the 4 frames
        let scene_json = format!(
            r#"{{
  "scene_id": "main",
  "schema_version": "1.6.0",
  "display_name": "Main Scene",
  "background_layers": [],
  "entities": [
    {{
      "entity_id": "hero_anim",
      "display_name": "Hero Animated",
      "prefab": null,
      "transform": {{ "x": 48, "y": 64 }},
      "components": {{
        "sprite": {{
          "asset": "{}",
          "frame_width": 16,
          "frame_height": 16,
          "pivot": null,
          "palette_slot": 0,
          "animations": {{
            "idle": {{ "frames": [0, 1], "fps": 8, "loop": true }},
            "run": {{ "frames": [2, 3], "fps": 15, "loop": true }}
          }},
          "priority": "foreground",
          "meta_sprite": false
        }},
        "collision": null,
        "input": null,
        "physics": null,
        "audio": null,
        "logic": null,
        "camera": null,
        "tilemap": null
      }}
    }}
  ],
  "palettes": [],
  "retrofx": null,
  "collision_map": null,
  "layers": null
}}"#,
            import_result
                .relative_path
                .as_deref()
                .expect("relative path")
        );
        fs::write(project_dir.join("scenes").join("main.json"), scene_json)
            .expect("write multiframe scene");

        let (sgdk_root, make_program) = fake_toolchain("sgdk-multiframe", "md");
        let environment = BuildEnvironment {
            sgdk_root: Some(sgdk_root),
            sgdk_make_program: Some(make_program),
            disable_auto_detect: true,
            ..BuildEnvironment::default()
        };

        let result = run_build_with_environment(&project_dir, &environment, |_| {});
        assert!(result.ok, "multiframe build log: {:?}", result.log);

        // Verify resources.res contains the SPRITE with correct tile dimensions
        let resources_res = fs::read_to_string(
            project_dir
                .join("build")
                .join("megadrive")
                .join("res")
                .join("resources.res"),
        )
        .expect("read resources.res");
        assert!(
            resources_res.contains("SPRITE hero_anim \"assets/sprites/hero_anim.bmp\""),
            "resources.res should reference the ArtStudio sprite: {}",
            resources_res
        );

        // Verify main.c contains animation setup (SPR_setAnim)
        let main_c = fs::read_to_string(
            project_dir
                .join("build")
                .join("megadrive")
                .join("src")
                .join("main.c"),
        )
        .expect("read main.c");
        assert!(
            main_c.contains("SPR_setAnim("),
            "main.c should set initial animation: {}",
            main_c
        );
        // Verify the sprite is spawned
        assert!(
            main_c.contains("SPR_addSprite("),
            "main.c should spawn the sprite: {}",
            main_c
        );

        let _ = fs::remove_file(source_image);
        let _ = fs::remove_dir_all(project_dir);
    }

    // ── Step 2: RetroFX scene config → parallax/raster in main.c ────────────

    #[test]
    fn retrofx_scene_config_generates_parallax_and_raster_in_main_c() {
        let _serial = test_serial_guard();
        let project_dir = workspace_copy("megadrive_dummy");
        install_megadrive_sprite_fixture(&project_dir);

        // Overwrite scene with RetroFX parallax + raster config
        let scene_json = r#"{
  "scene_id": "main",
  "schema_version": "1.6.0",
  "display_name": "Main Scene",
  "background_layers": [],
  "entities": [
    {
      "entity_id": "player",
      "prefab": null,
      "transform": { "x": 48, "y": 64 },
      "components": {
        "sprite": {
          "asset": "assets/sprites/onboarding_player.ppm",
          "frame_width": 16,
          "frame_height": 16,
          "pivot": null,
          "palette_slot": 0,
          "animations": {},
          "priority": "foreground"
        },
        "collision": null,
        "input": null,
        "physics": null,
        "audio": null,
        "logic": null,
        "camera": null,
        "tilemap": null
      }
    }
  ],
  "palettes": [],
  "retrofx": {
    "parallax_layers": [
      {
        "id": "layer_far",
        "name": "BG_B",
        "speed_x": 1,
        "speed_y": 0,
        "enabled": true
      },
      {
        "id": "layer_near",
        "name": "BG_A",
        "speed_x": 3,
        "speed_y": 0,
        "enabled": true
      }
    ],
    "raster_lines": [
      {
        "id": "raster_1",
        "scanline": 100,
        "offset_x": 4,
        "enabled": true
      }
    ]
  },
  "collision_map": null,
  "layers": null
}"#;
        fs::write(project_dir.join("scenes").join("main.json"), scene_json)
            .expect("write retrofx scene");

        let (sgdk_root, make_program) = fake_toolchain("sgdk-retrofx", "md");
        let environment = BuildEnvironment {
            sgdk_root: Some(sgdk_root),
            sgdk_make_program: Some(make_program),
            disable_auto_detect: true,
            ..BuildEnvironment::default()
        };

        let result = run_build_with_environment(&project_dir, &environment, |_| {});
        assert!(result.ok, "retrofx build log: {:?}", result.log);

        let main_c = fs::read_to_string(
            project_dir
                .join("build")
                .join("megadrive")
                .join("src")
                .join("main.c"),
        )
        .expect("read main.c");

        // RetroFX init: HSCROLL_LINE mode
        assert!(
            main_c.contains("VDP_setScrollingMode(HSCROLL_LINE, VSCROLL_PLANE)"),
            "main.c should init line scrolling: {}",
            main_c
        );

        // Parallax offset updates in game loop
        assert!(
            main_c.contains("retro_parallax_offset_0_x += 1"),
            "main.c should update far layer offset: {}",
            main_c
        );
        assert!(
            main_c.contains("retro_parallax_offset_1_x += 3"),
            "main.c should update near layer offset: {}",
            main_c
        );

        // Raster line offset applied
        assert!(
            main_c.contains("retro_hscroll_table[100] += 4"),
            "main.c should apply raster offset at scanline 100: {}",
            main_c
        );

        // Scroll table declaration
        assert!(
            main_c.contains("static s16 retro_hscroll_table[224]"),
            "main.c should declare hscroll table: {}",
            main_c
        );

        // DMA push for scroll
        assert!(
            main_c.contains("VDP_setHorizontalScrollLine("),
            "main.c should push scroll table via DMA: {}",
            main_c
        );

        let _ = fs::remove_dir_all(project_dir);
    }

    // ── Step 2b: RetroFX SNES smoke ─────────────────────────────────────────

    #[test]
    fn retrofx_scene_config_generates_hdma_parallax_in_snes_main_c() {
        let _serial = test_serial_guard();
        let project_dir = workspace_copy("snes_dummy");

        let scene_json = r#"{
  "scene_id": "main",
  "schema_version": "1.6.0",
  "display_name": "Main Scene",
  "background_layers": [],
  "entities": [
    {
      "entity_id": "controller_root",
      "prefab": null,
      "transform": { "x": 16, "y": 24 },
      "components": {
        "sprite": {
          "asset": "assets/sprites/hero.ppm",
          "frame_width": 16,
          "frame_height": 16,
          "pivot": null,
          "palette_slot": 0,
          "animations": {},
          "priority": "foreground"
        },
        "collision": null,
        "input": null,
        "physics": null,
        "audio": null,
        "logic": null,
        "camera": null,
        "tilemap": null
      }
    }
  ],
  "palettes": [],
  "retrofx": {
    "parallax_layers": [
      {
        "id": "bg_slow",
        "name": "BG_A",
        "speed_x": 2,
        "speed_y": 0,
        "enabled": true
      }
    ],
    "raster_lines": []
  },
  "collision_map": null,
  "layers": null
}"#;
        fs::write(project_dir.join("scenes").join("main.json"), scene_json)
            .expect("write snes retrofx scene");

        let (pvsneslib_root, make_program) = fake_toolchain("pvsneslib-retrofx", "sfc");
        fs::create_dir_all(pvsneslib_root.join("devkitsnes")).expect("create fake devkitsnes");
        fs::write(
            pvsneslib_root.join("devkitsnes").join("snes_rules"),
            "dummy rules",
        )
        .expect("write fake snes_rules");
        let environment = BuildEnvironment {
            pvsneslib_root: Some(pvsneslib_root),
            pvsneslib_make_program: Some(make_program),
            pvsneslib_bash_program: Some(fake_bash_program()),
            disable_auto_detect: true,
            ..BuildEnvironment::default()
        };

        let result = run_build_with_environment(&project_dir, &environment, |_| {});
        assert!(result.ok, "snes retrofx build log: {:?}", result.log);

        let main_c = fs::read_to_string(
            project_dir
                .join("build")
                .join("snes")
                .join("src")
                .join("main.c"),
        )
        .expect("read snes main.c");

        // SNES RetroFX uses HDMA parallax (HDMATable16 / setParallaxScrolling)
        assert!(
            main_c.contains("HDMATable16")
                || main_c.contains("setParallaxScrolling")
                || main_c.contains("retro_parallax"),
            "snes main.c should contain HDMA parallax setup: {}",
            main_c
        );

        let _ = fs::remove_dir_all(project_dir);
    }
}
