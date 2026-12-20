use super::wind_runtime;
use crate::compiler::ast_generator::{
    collect_bgm_tracks, collect_collision_checks, collect_logic_sound_names,
    collect_parallax_layers, collect_physics_applications, collect_raster_lines,
    collect_sfx_resources, collect_tilemap_assets, uses_explicit_atlas_layout, AabbCollisionCheck,
    AstNode, AstOutput, CompareOp, GroundProbe, HardwareEventKind, LogicBoolExpr,
    LogicCollisionTarget, LogicFsmState, LogicFsmTransition, LogicMathExpr, LogicOp,
    LogicPositionSource, LogicScript, LogicTimelineSlot, ParallaxLayerConfig, PhysicsApplication,
    RasterLineConfig, SpriteAsset, TilemapAsset,
};
use crate::compiler::build_provenance::{begin_marker, end_marker};
use crate::core::input_commands::parse_command_notation;
use crate::hardware::md_profile::MdVideoProfile;
use std::collections::BTreeMap;

#[derive(Debug)]
pub struct EmitOutput {
    pub main_c: String,
    pub resources_res: String,
}

/// Build-host allocation guard, not a VDP budget. Large sparse animation grids
/// are staged as one row per resource; the logical animation indices stay intact.
pub(crate) const SGDK_SPRITE_CANVAS_MAX_PIXELS: u64 = 64 * 1024 * 1024;

pub(crate) fn sprite_resource_pages(asset: &SpriteAsset) -> Vec<SpriteAsset> {
    let longest = asset
        .animations
        .iter()
        .map(|a| a.frames.len())
        .max()
        .unwrap_or(0);
    let pixels = u64::from(asset.frame_width.max(8))
        .saturating_mul(u64::from(asset.frame_height.max(8)))
        .saturating_mul(longest as u64)
        .saturating_mul(asset.animations.len() as u64);
    if asset.animations.len() < 2
        || asset.animations.len() > 255
        || longest > 255
        || pixels <= SGDK_SPRITE_CANVAS_MAX_PIXELS
    {
        return vec![asset.clone()];
    }
    asset
        .animations
        .iter()
        .enumerate()
        .map(|(i, animation)| {
            let mut page = asset.clone();
            page.resource_name = format!("{}__rds_page_{i}", asset.resource_name);
            page.asset_path = format!(
                "rds_generated/sprites/{}/animation_{i}.bmp",
                asset.resource_name
            );
            page.animations = vec![animation.clone()];
            page.default_animation = Some(animation.clone());
            page.animation_count = 1;
            page
        })
        .collect()
}

fn render_sprite_page_definitions(out: &mut String, ast: &AstOutput) -> bool {
    let mut init = String::new();
    for asset in &ast.sprite_assets {
        let pages = sprite_resource_pages(asset);
        if pages.len() <= 1 {
            continue;
        }
        let name = &asset.resource_name;
        out.push_str(&format!(
            "static SpriteDefinition {name};\nstatic Animation* rds_{name}_animation_refs[{}];\n",
            pages.len()
        ));
        init.push_str(&format!("    {name} = {};\n    {name}.numAnimation = {};\n    {name}.animations = rds_{name}_animation_refs;\n", pages[0].resource_name, pages.len()));
        for (i, page) in pages.iter().enumerate() {
            let resource = &page.resource_name;
            init.push_str(&format!("    rds_{name}_animation_refs[{i}] = {resource}.animations[0];\n    if ({resource}.maxNumTile > {name}.maxNumTile) {name}.maxNumTile = {resource}.maxNumTile;\n    if ({resource}.maxNumSprite > {name}.maxNumSprite) {name}.maxNumSprite = {resource}.maxNumSprite;\n"));
        }
    }
    if init.is_empty() {
        return false;
    }
    // Static bounded tables; no allocator or additional work in the frame loop.
    out.push_str(&format!(
        "static void rds_init_sprite_pages(void) {{\n{init}}}\n\n"
    ));
    true
}

#[derive(Debug, Clone)]
struct InputCommandSpec {
    id: String,
    notation: String,
    pad: String,
    unsupported_tokens: Vec<String>,
}

#[cfg(test)]
pub fn emit_sgdk(ast: &AstOutput, project_name: &str) -> EmitOutput {
    emit_sgdk_with_collision(ast, project_name, None)
}

#[cfg(test)]
pub fn emit_sgdk_with_collision(
    ast: &AstOutput,
    project_name: &str,
    collision_map_data: Option<&[u8]>,
) -> EmitOutput {
    emit_sgdk_profile(
        ast,
        project_name,
        collision_map_data,
        MdVideoProfile::default(),
    )
}

pub fn emit_sgdk_with_video(
    ast: &AstOutput,
    project_name: &str,
    collision_map_data: Option<&[u8]>,
    project: &crate::ugdm::entities::Project,
    palette: Option<EmitPalette>,
) -> EmitOutput {
    PALETTE.with(|p| *p.borrow_mut() = palette);
    let output = emit_sgdk_profile(
        ast,
        project_name,
        collision_map_data,
        MdVideoProfile::for_project(project),
    );
    PALETTE.with(|p| *p.borrow_mut() = None);
    output
}

fn emit_sgdk_profile(
    ast: &AstOutput,
    project_name: &str,
    collision_map_data: Option<&[u8]>,
    video: MdVideoProfile,
) -> EmitOutput {
    let mut main_c = build_main_c_with_collision(ast, project_name, collision_map_data, video);
    if ast
        .sprite_assets
        .iter()
        .flat_map(|asset| &asset.animations)
        .any(|animation| {
            animation.frame_times.as_ref().is_some_and(|times| {
                times.len() != animation.frames.len()
                    || times.iter().any(|time| !(1..=255).contains(time))
            })
        })
    {
        main_c.insert_str(0, "#error Duracoes por quadro invalidas: use uma duracao de 1 a 255 ticks por ocorrencia.\n");
    }
    EmitOutput {
        main_c,
        resources_res: build_resources_res(ast, video.interlace == 2),
    }
}

fn build_main_c_with_collision(
    ast: &AstOutput,
    project_name: &str,
    collision_map_data: Option<&[u8]>,
    video: MdVideoProfile,
) -> String {
    // Tile ground/walls need rds_solid_at, which exists only with collision map data.
    let tile_helpers = collision_map_data.is_some_and(|data| !data.is_empty());
    let bodies: std::collections::HashMap<String, (u32, u32)> = if tile_helpers {
        collect_physics_applications(ast)
            .into_iter()
            .filter(|physics| physics.gravity)
            .filter_map(|physics| {
                physics
                    .ground
                    .map(|g| (physics.var_name, (g.body_width, g.body_height)))
            })
            .collect()
    } else {
        Default::default()
    };
    WALL_BODIES.with(|cell| *cell.borrow_mut() = bodies);
    PATH_PLATFORMS.with(|cell| *cell.borrow_mut() = super::path_runtime::collect_platforms(ast));
    TILEMAP_PLANES.with(|cell| *cell.borrow_mut() = resolved_tilemap_planes(ast));
    let main_c = build_main_c_inner(ast, project_name, collision_map_data, video);
    WALL_BODIES.with(|cell| cell.borrow_mut().clear());
    PATH_PLATFORMS.with(|cell| cell.borrow_mut().clear());
    TILEMAP_PLANES.with(|cell| cell.borrow_mut().clear());
    main_c
}

fn build_main_c_inner(
    ast: &AstOutput,
    project_name: &str,
    collision_map_data: Option<&[u8]>,
    video: MdVideoProfile,
) -> String {
    let screen_width = video.width;
    let screen_height = video.height;
    let mode2 = video.interlace == 2;
    let mut out = String::new();
    let collision_checks = collect_collision_checks(ast);
    let physics_applications = collect_physics_applications(ast);
    let tilemap_assets = collect_tilemap_assets(ast);
    let (columns, parallax_layers): (Vec<_>, Vec<_>) = collect_parallax_layers(ast)
        .into_iter()
        .partition(|layer| layer.vertical_strip);
    let column_count = screen_width / 16;
    let scroll_mode = if columns.is_empty() {
        "    VDP_setScrollingMode(HSCROLL_LINE, VSCROLL_PLANE);\n"
    } else {
        "    VDP_setScrollingMode(HSCROLL_LINE, VSCROLL_COLUMN);\n"
    };
    let raster_lines = collect_raster_lines(ast);
    let linked_plane = ast.nodes.iter().find_map(|node| match node {
        AstNode::BindRetroFxPlane { plane } => Some(*plane),
        _ => None,
    });
    let wave_band = ast.nodes.iter().find_map(|node| match node {
        AstNode::SetupWaveBand { wave, plane } => Some((wave, *plane)),
        _ => None,
    });
    let surface = ast.nodes.iter().find_map(|node| match node {
        AstNode::SurfaceMaterials { cells, materials } => Some((cells, materials)),
        _ => None,
    });
    let scroll_tilemap_layers = collect_scroll_tilemap_layers(ast);
    let logic_vars = collect_logic_var_names(ast);
    let has_rom_addq_word = ast
        .logic_scripts
        .iter()
        .any(|script| ops_contain_rom_addq_word(&script.ops));
    let has_rom_branch_compare_word = ast
        .logic_scripts
        .iter()
        .any(|script| ops_contain_rom_branch_compare_word(&script.ops));
    let has_logic_overlap = ast.logic_scripts.iter().any(script_uses_overlap);
    let input_commands = collect_input_commands(ast);
    let unsupported_semantics = crate::compiler::ast_generator::collect_unsupported_semantics(ast);
    let hardware_event_scripts = collect_hardware_event_scripts(ast);
    let has_event = |kind| {
        hardware_event_scripts
            .iter()
            .any(|(event, _)| *event == kind)
    };
    let scoped_events =
        has_event(HardwareEventKind::HBlank) || has_event(HardwareEventKind::DmaDone);
    let finish_frame = if scoped_events {
        "rds_finish_frame();"
    } else {
        "SYS_doVBlankProcess();"
    };
    let logic_velocity_targets = collect_logic_velocity_targets(ast);
    let sfx_resources = collect_sfx_resources(ast);
    let bgm_tracks = collect_bgm_tracks(ast);
    let runtime_probe_enabled = runtime_evidence_probe_enabled();
    let mode2_sprites = mode2 && !ast.sprite_assets.is_empty();
    let managed_sprites = mode2_sprites
        || ast
            .nodes
            .iter()
            .filter_map(|node| {
                if let AstNode::SpawnSprite { resource_name, .. } = node {
                    ast.sprite_assets
                        .iter()
                        .find(|a| a.resource_name == *resource_name)
                        .map(|a| {
                            u64::from(a.frame_width.div_ceil(8))
                                * u64::from(a.frame_height.div_ceil(8))
                        })
                } else {
                    None
                }
            })
            .sum::<u64>()
            > 420;
    let runtime_probe_scene_id = stable_runtime_probe_id(project_name);
    let runtime_probe_framebuffer_useful = (!ast.sprite_assets.is_empty()
        || !tilemap_assets.is_empty()
        || ast
            .nodes
            .iter()
            .any(|node| matches!(node, AstNode::DrawText { .. })))
        as u8;
    let include_resources = !ast.sprite_assets.is_empty()
        || (!mode2 && !tilemap_assets.is_empty())
        || !sfx_resources.is_empty()
        || !bgm_tracks.is_empty();

    out.push_str(&format!(
        "// Generated by RetroDev Studio - DO NOT EDIT\n\
         // Project: {}\n\n\
         #include <genesis.h>\n",
        project_name
    ));
    if include_resources {
        out.push_str("#include \"resources.h\"\n");
    }
    if mode2 {
        render_interlace_mode2(&mut out);
    }
    if mode2_sprites {
        render_mode2_sprite_adapter(&mut out);
    }
    out.push('\n');
    if super::pose_runtime::needs_screen_position(ast) {
        out.push_str("static void rds_pose_screen_position(Sprite *sprite, s16 x, s16 y) { SPR_setPosition(sprite, x, y); }\n");
    }
    let pose_callbacks: std::collections::HashSet<_> = super::pose_runtime::distinct_actors(ast)
        .map(|(_, sprite, _)| sprite)
        .collect();
    let has_sprite_pages = render_sprite_page_definitions(&mut out, ast);
    render_sound_id_macros(&mut out, ast);
    let visual_camera = super::camera_runtime::find(ast).filter(|c| c.errors.is_empty());
    if visual_camera.is_some() {
        out.push_str("static s16 rds_camera_ratio_x[2] = {100,100}, rds_camera_ratio_y[2] = {100,100};\nstatic void rds_visual_camera_control(s16 index,s16 action,u16 frames,s16 x,s16 y);\n");
    }
    if let Some((wave, plane)) = wave_band {
        render_wave_band_definitions(&mut out, wave, plane, screen_height);
    }
    let camera_follow = visual_camera.is_some() || ast_has_camera_follow(ast);
    if camera_follow {
        // Camera do mundo (Experimental): sprites e planos usam coordenadas de mundo; a tela mostra
        // mundo - camera. Limites = maior tilemap da cena (sem tilemap: so o limite inferior 0).
        let (max_x, max_y) = camera_world_limits(ast, &tilemap_assets, screen_width, screen_height);
        out.push_str(&format!(
            "static volatile s16 rds_camera_x = 0;\nstatic volatile s16 rds_camera_y = 0;\n#define RDS_CAMERA_MAX_X {max_x}\n#define RDS_CAMERA_MAX_Y {max_y}\n"
        ));
        let planes = collect_camera_scroll_planes(ast);
        let planes = if planes.is_empty() {
            vec!["BG_A"]
        } else {
            planes
        };
        out.push_str("static void rds_camera_apply_scroll(void) {");
        for (layer, plane) in planes.iter().enumerate() {
            if visual_camera.is_none() {
                // Both planes receive the camera via the queued tables. A direct
                // plane write here would overwrite column zero during scanout.
                if linked_plane.is_some() && !columns.is_empty() {
                    continue;
                }
                out.push_str(&format!(" VDP_setHorizontalScroll({plane}, -rds_camera_x); VDP_setVerticalScroll({plane}, rds_camera_y);"));
                continue;
            }
            let origin = if visual_camera.is_some() {
                ast.nodes
                    .iter()
                    .filter_map(|n| match n {
                        AstNode::DrawTilemap { x, y, .. } => Some((*x, *y)),
                        _ => None,
                    })
                    .enumerate()
                    .find(|(i, _)| resolved_tilemap_planes(ast).get(*i).copied() == Some(*plane))
                    .map(|(_, p)| p)
                    .unwrap_or((0, 0))
            } else {
                (0, 0)
            };
            let horizontal = if wave_band.is_some() {
                "rds_wave_scroll"
            } else {
                "VDP_setHorizontalScrollVSync"
            };
            // The wave tables reach VRAM in VBlank. Commit ordinary camera
            // scroll there as well so both modes present the same camera step.
            out.push_str(&format!(
                " {horizontal}({plane}, {x} - ((s32)rds_camera_x * rds_camera_ratio_x[{layer}]) / 100); VDP_setVerticalScrollVSync({plane}, ((s32)rds_camera_y * rds_camera_ratio_y[{layer}]) / 100 - {y});", x=origin.0,y=origin.1
            ));
        }
        out.push_str(" }\n#define RDS_CAMERA_SCREEN_X rds_camera_x\n#define RDS_CAMERA_SCREEN_Y rds_camera_y\n");
        if !managed_sprites {
            out.push_str(
                "static inline void rds_camera_sprite_position(Sprite *s, s16 x, s16 y) { SPR_setPosition(s, x - rds_camera_x, y - rds_camera_y); }\n#define SPR_setPosition(s, x, y) rds_camera_sprite_position((s), (x), (y))\n",
            );
        }
        out.push('\n');
    } else {
        out.push_str("#define RDS_CAMERA_SCREEN_X 0\n#define RDS_CAMERA_SCREEN_Y 0\n");
    }
    if managed_sprites {
        let count = ast
            .nodes
            .iter()
            .filter(|n| matches!(n, AstNode::SpawnSprite { .. }))
            .count();
        render_sprite_residency_runtime(&mut out, count, mode2_sprites);
    }

    let mut sprite_handles: Vec<String> = ast
        .sprite_assets
        .iter()
        .map(|asset| format!("spr_{}", asset.resource_name))
        .collect();
    for node in &ast.nodes {
        if let AstNode::SpawnSprite { var_name, .. } = node {
            if !sprite_handles.contains(var_name) {
                sprite_handles.push(var_name.clone());
            }
        }
    }
    for handle in &sprite_handles {
        out.push_str(&format!("static Sprite* {handle};\n"));
    }
    if !ast.sprite_assets.is_empty() {
        out.push('\n');
    }
    for physics in &physics_applications {
        out.push_str(&format!("static s32 {}_vel_x = 0;\n", physics.var_name));
        out.push_str(&format!("static s32 {}_vel_y = 0;\n", physics.var_name));
        // 1 quando o corpo pousou (chao do mapa, fundo do mapa ou piso) neste quadro.
        out.push_str(&format!("static u8 {}_on_ground = 0;\n", physics.var_name));
    }
    for var_name in collect_grounded_vars(ast) {
        if physics_applications
            .iter()
            .any(|physics| physics.var_name == var_name)
        {
            continue;
        }
        // Sem fisica nunca ha apoio: a condicao compila e fica sempre falsa.
        out.push_str(&format!("static u8 {}_on_ground = 0;\n", var_name));
    }
    for runtime_var in logic_velocity_targets {
        if physics_applications
            .iter()
            .any(|physics| physics.var_name == runtime_var)
        {
            continue;
        }
        out.push_str(&format!("static s32 {}_vel_x = 0;\n", runtime_var));
        out.push_str(&format!("static s32 {}_vel_y = 0;\n", runtime_var));
    }
    if !physics_applications.is_empty() {
        out.push('\n');
    }
    for layer in &scroll_tilemap_layers {
        let layer_id = scroll_layer_id(layer);
        out.push_str(&format!("static s16 tm_scroll_x_{} = 0;\n", layer_id));
        out.push_str(&format!("static s16 tm_scroll_y_{} = 0;\n", layer_id));
    }
    if !scroll_tilemap_layers.is_empty() {
        out.push('\n');
    }
    for var_name in &logic_vars {
        let initial_value = if has_rom_addq_word && var_name == "rom_d0" {
            "0x12340058"
        } else if has_rom_branch_compare_word && var_name == "branch_input" {
            "3"
        } else {
            "0"
        };
        out.push_str(&format!(
            // volatile: o estado logico fica sempre na RAM (observavel e depuravel); sem isso
            // o GCC pode manter variaveis so de `main` em registradores e eliminar o simbolo.
            "static volatile s32 logic_var_{} = {};\n",
            var_name, initial_value
        ));
    }
    for name in triggered_timelines(&ast.logic_scripts).keys() {
        out.push_str(&format!(
            "static u8 rds_{name}_request, rds_{name}_previous, rds_{name}_running;\n"
        ));
    }
    if !logic_vars.is_empty() {
        out.push('\n');
    }
    // Sprite positions live at file scope so the runtime state is addressable by ELF symbol
    // (observable in System RAM) instead of being register/stack-only locals of main().
    let sprite_positions = collect_sprite_position_vars(ast);
    for (var_name, x, y) in &sprite_positions {
        out.push_str(&format!("static s16 {var_name}_x = {x};\n"));
        out.push_str(&format!("static s16 {var_name}_y = {y};\n"));
    }
    if !sprite_positions.is_empty() {
        out.push('\n');
    }
    // Resolved after the body is rendered: only declared when edge input / music guards are used.
    out.push_str(RUNTIME_STATE_DECL_MARKER);
    super::pose_runtime::emit_declarations(&mut out, ast);
    // Perfil MUGEN (Experimental): tabelas e tick de animacao gerados a partir do modelo.
    out.push_str(&super::mugen_runtime::render_decls(ast));
    out.push_str(&render_palette_decls());
    out.push_str(&super::hud_runtime::render_decls(
        ast,
        &collect_logic_var_names(ast),
        screen_width / 8,
        screen_height / 8,
    ));
    out.push_str(&super::path_runtime::render_decls(ast));
    if has_rom_addq_word {
        out.push_str(
            "static volatile u32 *const rds_logic_recovery_oracle_value = (volatile u32 *)0xE0FFFF00;\n",
        );
        out.push_str(
            "static volatile u16 *const rds_logic_recovery_oracle_flags = (volatile u16 *)0xE0FFFF04;\n\n",
        );
    }
    if has_rom_branch_compare_word {
        out.push_str(
            "static volatile u16 *const rds_branch_recovery_result = (volatile u16 *)0xE0FFFF00;\n",
        );
        out.push_str(
            "static volatile u16 *const rds_branch_recovery_input = (volatile u16 *)0xE0FFFF02;\n",
        );
        out.push_str(
            "static const u16 rds_branch_recovery_inputs[6] = {3, 4, 5, 0, 0xFFFF, 0x1234};\n",
        );
        out.push_str("static u16 rds_branch_recovery_index = 0;\n\n");
    }
    if !columns.is_empty() {
        if columns.len() > column_count as usize {
            out.push_str(&format!(
                "#error O modo de {screen_width}px permite ate {column_count} faixas verticais.\n"
            ));
        }
        out.push_str(&format!(
            "static s16 retro_vscroll_table[{column_count}];\n"
        ));
        for index in 0..columns.len() {
            out.push_str(&format!("static s16 retro_column_{index} = 0;\n"));
        }
    }
    if !parallax_layers.is_empty() || !raster_lines.is_empty() || !columns.is_empty() {
        out.push_str(&format!(
            "static s16 retro_hscroll_table[{screen_height}];\n"
        ));
        for (index, _) in parallax_layers.iter().enumerate() {
            out.push_str(&format!(
                "static s16 retro_parallax_offset_{}_x = 0;\n",
                index
            ));
            out.push_str(&format!(
                "static s16 retro_parallax_offset_{}_y = 0;\n",
                index
            ));
        }
        out.push('\n');
    }
    if !collision_checks.is_empty() || has_logic_overlap {
        out.push_str(render_aabb_helper());
        out.push('\n');
    }
    if !unsupported_semantics.is_empty() {
        render_unsupported_semantics(&mut out, &unsupported_semantics);
        out.push('\n');
    }
    if !input_commands.is_empty() {
        render_input_command_runtime(&mut out, &input_commands);
        out.push('\n');
    }
    if !hardware_event_scripts.is_empty() {
        render_sgdk_hardware_event_handlers(&mut out, &hardware_event_scripts);
        if has_event(HardwareEventKind::HBlank) {
            out.push_str("#define RDS_EVENT_HBLANK\n");
        }
        if has_event(HardwareEventKind::DmaDone) {
            out.push_str("#define RDS_EVENT_DMA\n");
        }
        if scoped_events {
            out.push_str(include_str!("sgdk_hardware_events.h"));
        }
        out.push('\n');
    }
    if runtime_probe_enabled {
        render_runtime_evidence_probe_declarations(
            &mut out,
            runtime_probe_scene_id,
            ast.sprite_assets.len(),
            runtime_probe_framebuffer_useful,
        );
        out.push('\n');
    }

    // ── Collision map array (schema 1.4.0+) ────────────────────────────────────
    if let Some(data) = collision_map_data {
        if !data.is_empty() {
            out.push_str("// Collision map generated by RetroDev Studio (0=free, 1=solid)\n");
            out.push_str(&format!(
                "static const u8 rds_collision_map[{}] __attribute__((unused)) = {{\n    ",
                data.len()
            ));
            let entries: Vec<String> = data.iter().map(|b| b.to_string()).collect();
            out.push_str(&entries.join(", "));
            out.push_str("\n};\n\n");
            if let Some(ground) = collect_physics_applications(ast)
                .into_iter()
                .find_map(|physics| physics.ground)
            {
                if let Some((cells, materials)) = surface {
                    render_surface_materials(&mut out, &ground, cells, materials);
                }
                out.push_str(&format!(
                    "static u8 rds_solid_at(s16 x, s16 y)\n{{\n    if (x < 0 || y < 0) return 0;\n    u16 tx = (u16)x / {tw};\n    u16 ty = (u16)y / {th};\n    if (tx >= {mw} || ty >= {mh}) return 0;\n    return rds_collision_map[ty * {mw} + tx] != 0;\n}}\n\n\
// Side walls: moving by dx, the body's leading edge (right if dx>0, left if dx<0) must not\n\
// enter a solid tile, sampled just below its top and just above its feet (the floor under\n\
// the feet and the trailing edge never block).\n\
static u8 rds_hits_wall(s16 x, s16 y, u16 w, u16 h, s16 dx)\n{{\n    s16 edge = dx > 0 ? x + (s16)w - 1 : x;\n    return rds_solid_at(edge, y + 1) || rds_solid_at(edge, y + (s16)h - 2);\n}}\n\n",
                    tw = ground.tile_width,
                    th = ground.tile_height,
                    mw = ground.map_width,
                    mh = ground.map_height,
                ));
            }
        }
    }

    if let Some(camera) = visual_camera {
        out.push_str(&super::camera_runtime::render_definitions(camera));
    }
    let wind = wind_runtime::enabled(ast);
    if wind {
        out.push_str(wind_runtime::CODE);
    }
    out.push_str("int main() {\n");
    if screen_width == 256 {
        out.push_str("    VDP_setScreenWidth256();\n    DMA_setMaxTransferSize(IS_PAL_SYSTEM ? 6500 : 6000);\n");
    }
    if screen_height == 240 {
        out.push_str("    VDP_setScreenHeight240();\n");
    }
    if video.interlace == 1 {
        out.push_str("    VDP_setReg(12, (VDP_getReg(12) & ~0x06) | 0x02);\n");
    }
    if has_sprite_pages {
        out.push_str("    rds_init_sprite_pages();\n");
    }
    if runtime_probe_enabled {
        out.push_str("    rds_probe_last_tick = getTick();\n");
        out.push_str("    rds_probe_emulation_status = 1;\n");
    }
    if let Some(error) = plane_size_error(&tilemap_assets, video) {
        out.push_str(&error);
    }
    if let Some((plane_width, plane_height)) = plane_size_for_tilemaps(&tilemap_assets, video) {
        out.push_str(&format!(
            "    VDP_setPlaneSize({}, {}, TRUE);\n",
            plane_width, plane_height
        ));
    }
    if mode2 {
        out.push_str(
            "    VDP_setReg(12, (VDP_getReg(12) & ~0x06) | 0x06);\n    rds_mode2_prepare_vram();\n",
        );
        for asset in &tilemap_assets {
            let resource = &asset.resource_name;
            out.push_str(&format!("    if (rds_{resource}_count) VDP_loadTileData(rds_{resource}_patterns, 2 * rds_{resource}_base, 2 * rds_{resource}_count, CPU);\n"));
        }
    }

    if camera_follow {
        out.push_str(&super::hud_runtime::render_window_setup(
            ast,
            &collect_logic_var_names(ast),
            screen_width / 8,
            screen_height / 8,
        ));
    }
    out.push_str(&render_palette_init());
    let mut tilemap_draw_index = 0usize;
    let mut sprite_spawn_index = 0usize;
    let mut retrofx_initialized = false;
    if has_event(HardwareEventKind::VBlank) {
        out.push_str("    SYS_setVBlankCallback(retro_on_vblank);\n");
    }
    if scoped_events {
        out.push_str("    rds_hardware_events_init();\n");
    }
    for node in &ast.nodes {
        match node {
            AstNode::ConfigureCamera(_) | AstNode::BindRetroFxPlane { .. } => {},
            AstNode::SpriteSystemInit => {
                if mode2_sprites {
                    out.push_str("    rds_mode2_init_sprites();\n    rds_residency_ready = TRUE;\n");
                } else if managed_sprites {
                    let background_tiles = tilemap_assets
                        .iter()
                        .flat_map(tilemap_resident_terms)
                        .collect::<Vec<_>>()
                        .join(" + ");
                    let background_tiles = if background_tiles.is_empty() {
                        "0"
                    } else {
                        &background_tiles
                    };
                    out.push_str(&format!(
                        "    rds_init_sprite_residency({background_tiles});\n"
                    ));
                } else {
                    out.push_str("    SPR_init();\n");
                }
            }
            AstNode::LoadTilemap {
                resource_name,
                map_width,
                map_height,
                ..
            } => {
                out.push_str(&format!(
                    "    // Load tilemap: {} ({}x{} tiles)\n",
                    resource_name, map_width, map_height
                ));
            }
            AstNode::LoadSpritesheet {
                resource_name,
                frame_width,
                frame_height,
                palette_slot,
                ..
            } => {
                out.push_str(&format!(
                    "    // Load spritesheet: {} ({}x{} px, palette {})\n",
                    resource_name, frame_width, frame_height, palette_slot
                ));
                let palette_conflicts_with_tilemap =
                    *palette_slot == 0 && !tilemap_assets.is_empty();
                // Com plano de paletas o banco ja foi carregado com as cores planejadas.
                if !palette_conflicts_with_tilemap && !palette_plan_active() {
                    out.push_str(&format!(
                        "    PAL_setPalette({}, {}.palette->data, CPU);\n",
                        palette_const(*palette_slot),
                        resource_name
                    ));
                }
            }
            AstNode::SpawnSprite {
                var_name,
                resource_name,
                x,
                y,
                priority_high,
            } => {
                let palette = match planned_bank_for("sprite", sprite_spawn_index) {
                    Some(bank) => palette_const(bank as u8),
                    None => ast
                        .sprite_assets
                        .iter()
                        .find(|asset| asset.resource_name == *resource_name)
                        .map(|asset| palette_const(asset.palette_slot))
                        .unwrap_or_else(|| "PAL0".to_string()),
                };
                sprite_spawn_index += 1;
                let priority = if *priority_high { "TRUE" } else { "FALSE" };
                let callback = if pose_callbacks.contains(var_name.as_str()) {
                    format!("rds_pose_{var_name}_change")
                } else {
                    "NULL".to_string()
                };

                out.push_str(&format!(
                    "    {var_name}_x = {x}; {var_name}_y = {y};\n",
                    var_name = var_name,
                    x = x,
                    y = y
                ));
                if managed_sprites {
                    out.push_str(&format!("    rds_register_sprite(&{var_name}, &{resource_name}, &{var_name}_x, &{var_name}_y, TILE_ATTR({palette}, {priority}, FALSE, FALSE), {callback});\n"));
                } else {
                    out.push_str(&format!(
                        "    {} = SPR_addSprite(&{}, {}_x, {}_y, TILE_ATTR({}, {}, FALSE, FALSE));\n",
                        var_name, resource_name, var_name, var_name, palette, priority
                    ));
                    if callback != "NULL" {
                        out.push_str(&format!("    if ({var_name}) SPR_setFrameChangeCallback({var_name}, {callback});\n"));
                    }
                }
                out.push_str(&format!("    SPR_setVisibility({}, VISIBLE);\n", var_name));
            }
            AstNode::DrawTilemap {
                resource_name,
                x,
                y,
                scroll_x,
                scroll_y,
                priority_high,
                priority_regions,
                ..
            } => {
                let tile_priority = if *priority_high { "TRUE" } else { "FALSE" };
                let plane = resolved_tilemap_planes(ast)
                    .get(tilemap_draw_index)
                    .copied()
                    .unwrap_or("WINDOW");
                let base_tile = tilemap_base_expression(resource_name, &tilemap_assets);
                let origin_x = if visual_camera.is_some() { 0 } else { (*x).max(0) / 8 };
                let origin_y = if visual_camera.is_some() { 0 } else { (*y).max(0) / 8 };
                // Com plano: banco planejado e sem carregar a paleta da imagem (loadpal FALSE),
                // que sobrescreveria o banco 0 de outros usos.
                let (tile_palette, load_palette) = match planned_bank_for("tilemap", tilemap_draw_index) {
                    Some(bank) => (palette_const(bank as u8), "FALSE"),
                    None => ("PAL0".to_string(), "TRUE"),
                };
                let asset = tilemap_assets.iter().find(|asset| asset.resource_name == *resource_name);
                if mode2 {
                    if let Some(asset) = asset {
                        let width = asset.map_width;
                        let height = asset.map_height;
                        if load_palette == "TRUE" {
                            out.push_str(&format!("    PAL_setPalette({tile_palette}, rds_{resource_name}_palette, CPU);\n"));
                        }
                        out.push_str(&format!(
                            "    rds_mode2_draw_map({plane}, rds_{resource_name}_map, {width}, {origin_x}, {origin_y}, 0, 0, {width}, {height}, TILE_ATTR({tile_palette}, {tile_priority}, FALSE, FALSE));\n"
                        ));
                        for region in priority_regions {
                            let priority = if region.high { "TRUE" } else { "FALSE" };
                            let dest_x = origin_x as u32 + region.x;
                            let dest_y = origin_y as u32 + region.y;
                            out.push_str(&format!(
                                "    rds_mode2_draw_map({plane}, rds_{resource_name}_map, {width}, {dest_x}, {dest_y}, {x}, {y}, {w}, {h}, TILE_ATTR({tile_palette}, {priority}, FALSE, FALSE));\n",
                                x = region.x, y = region.y, w = region.width, h = region.height,
                            ));
                        }
                    }
                    if *scroll_x != 0 {
                        out.push_str(&format!("    VDP_setHorizontalScroll({plane}, {scroll_x});\n"));
                    }
                    if *scroll_y != 0 {
                        out.push_str(&format!("    VDP_setVerticalScroll({plane}, {scroll_y});\n"));
                    }
                    tilemap_draw_index += 1;
                    continue;
                }
                let explicit = asset.is_some_and(explicit_tilemap_layout);
                if explicit {
                    if load_palette == "TRUE" {
                        out.push_str(&format!("    PAL_setPalette({tile_palette}, {resource_name}.palette->data, CPU);\n"));
                    }
                } else {
                    out.push_str(&format!(
                        "    VDP_drawImageEx({plane}, &{resource_name}, TILE_ATTR_FULL({tile_palette}, {tile_priority}, FALSE, FALSE, {base_tile}), {origin_x}, {origin_y}, {load_palette}, TRUE);\n"
                    ));
                }
                // Reuse the loaded image tiles. Only the VDP name-table attributes change.
                for region in priority_regions.iter().filter(|_| !explicit) {
                    let x = region.x;
                    let y = region.y;
                    let width = region.width;
                    let height = region.height;
                    let dest_x = origin_x as u32 + x;
                    let dest_y = origin_y as u32 + y;
                    let priority = if region.high { "TRUE" } else { "FALSE" };
                    out.push_str(&format!(
                        "    if ({x} < {resource_name}.tilemap->w && {y} < {resource_name}.tilemap->h) {{
        const u16 remaining_w = {resource_name}.tilemap->w - {x};
        const u16 region_w = remaining_w < {width} ? remaining_w : {width};
        const u16 remaining_h = {resource_name}.tilemap->h - {y};
        const u16 region_h = remaining_h < {height} ? remaining_h : {height};
        VDP_setTileMapEx({plane}, {resource_name}.tilemap, TILE_ATTR_FULL({tile_palette}, {priority}, FALSE, FALSE, {base_tile}), {dest_x}, {dest_y}, {x}, {y}, region_w, region_h, CPU);
    }}\n"
                    ));
                }
                if let Some(asset) = asset.filter(|asset| !asset.cells.is_empty()) {
                    // Painted cells override the base picture. Tile N>0 is tile N-1 of the
                    // tileset image in row-major order (TILESET ... NONE NONE, no dedup), so
                    // the ROM shows exactly what the editor palette shows; only the tiles used
                    // are uploaded after the image tiles. TILEMAP_CELL_EMPTY is a blank tile.
                    let used = tilemap_overlay_tiles(asset);
                    let slot_base = if explicit {
                        base_tile
                    } else {
                        format!("{base_tile} + {resource_name}.tileset->numTile")
                    };
                    for (slot, value) in used.iter().enumerate() {
                        out.push_str(&format!(
                            "    if ({index} < {res}_cells.numTile) VDP_loadTileData({res}_cells.tiles + {offset}, {slot_base} + {slot}, 1, DMA);\n",
                            index = value - 1,
                            res = resource_name,
                            offset = (value - 1) * 8,
                        ));
                    }
                    let total =
                        (asset.map_width as usize).saturating_mul(asset.map_height as usize);
                    for (index, value) in asset.cells.iter().copied().enumerate().take(total) {
                        if value == TILEMAP_CELL_BASE {
                            continue;
                        }
                        let col = index as u32 % asset.map_width;
                        let row = index as u32 / asset.map_width;
                        let cell_x = origin_x as u32 + col;
                        let cell_y = origin_y as u32 + row;
                        let cell_priority = priority_regions.iter().rev().find(|region| region.contains(col, row))
                            .map_or(tile_priority, |region| if region.high { "TRUE" } else { "FALSE" });
                        let tile = if value == TILEMAP_CELL_EMPTY {
                            "0".to_string()
                        } else {
                            let slot = used.iter().position(|used| *used == value).unwrap_or(0);
                            format!("{slot_base} + {slot}")
                        };
                        out.push_str(&format!(
                            "    VDP_setTileMapXY({}, TILE_ATTR_FULL({}, {}, FALSE, FALSE, {}), {}, {});\n",
                            plane, tile_palette, cell_priority, tile, cell_x, cell_y
                        ));
                    }
                }
                if linked_plane == Some(plane) && origin_x == 0 && origin_y == 0 {
                    if let (Some(asset), Some(size)) = (asset, plane_size_for_tilemaps(&tilemap_assets, video)) {
                        render_scroll_padding(&mut out, plane, asset, size);
                    }
                }
                if *scroll_x != 0 {
                    out.push_str(&format!(
                        "    VDP_setHorizontalScroll({}, {});\n",
                        plane, scroll_x
                    ));
                }
                if *scroll_y != 0 {
                    out.push_str(&format!(
                        "    VDP_setVerticalScroll({}, {});\n",
                        plane, scroll_y
                    ));
                }
                tilemap_draw_index += 1;
            }
            AstNode::SetupParallax { layers } => {
                if !retrofx_initialized {
                    out.push_str(scroll_mode);
                    retrofx_initialized = true;
                }
                out.push_str(&format!(
                    "    // RetroFX parallax configured for {} layer(s)\n",
                    layers.len()
                ));
            }
            AstNode::SetupWaveBand { .. } => {
                out.push_str("    VDP_setScrollingMode(HSCROLL_LINE, VSCROLL_PLANE);\n");
            }
            AstNode::SetupRasterEffect { lines } => {
                if !retrofx_initialized {
                    out.push_str(scroll_mode);
                    retrofx_initialized = true;
                }
                out.push_str(&format!(
                    "    // RetroFX raster configured for {} line(s)\n",
                    lines.len()
                ));
            }
            AstNode::InitAudio { sfx_resources } => {
                for (resource_name, _) in sfx_resources {
                    out.push_str(&format!(
                        "    XGM_setPCM(SFX_{sound_id}, {resource_name}, sizeof({resource_name}));\n",
                        sound_id = resource_name.to_uppercase(),
                        resource_name = resource_name
                    ));
                }
            }
            AstNode::PlayBgm { resource_name, .. } => {
                out.push_str(&format!("    {finish_frame}\n"));
                out.push_str("#ifndef RDS_CORPUS_VISIBLE_SMOKE\n");
                out.push_str(&format!("    XGM_startPlay({});\n", resource_name));
                out.push_str("#endif\n");
            }
            AstNode::ReadInputDevice { device, state_var } => {
                out.push_str(&format!(
                    "        u16 {} = JOY_readJoypad({});\n",
                    state_var,
                    sgdk_joypad_port(device)
                ));
            }
            AstNode::MapInputAction {
                result_name,
                entity_id,
                action_name,
                state_var,
                button,
            } => {
                render_input_binding(
                    &mut out,
                    result_name,
                    entity_id,
                    action_name,
                    state_var,
                    button,
                );
            }
            AstNode::CheckCollisionAabb {
                result_name,
                left,
                right,
            } => {
                render_collision_check(
                    &mut out,
                    &AabbCollisionCheck {
                        result_name: result_name.clone(),
                        left: left.clone(),
                        right: right.clone(),
                    },
                );
            }
            AstNode::ApplyPhysics {
                var_name,
                gravity,
                gravity_strength,
                max_velocity_x,
                max_velocity_y,
                friction,
                bounce,
                floor_y,
                ground,
            } => render_apply_physics(
                &mut out,
                &PhysicsApplication {
                    var_name: var_name.clone(),
                    gravity: *gravity,
                    gravity_strength: *gravity_strength,
                    max_velocity_x: *max_velocity_x,
                    max_velocity_y: *max_velocity_y,
                    friction: *friction,
                    bounce: *bounce,
                    floor_y: *floor_y,
                    ground: ground.clone(),
                },
                surface.is_some(),
            ),
            AstNode::SetAnimation {
                var_name,
                anim_index,
                looping,
                ..
            } => {
                out.push_str(&format!("    SPR_setAnim({}, {});\n", var_name, anim_index));
                if !looping {
                    out.push_str(&format!("    SPR_setAnimationLoop({}, FALSE);\n", var_name));
                }
            }
            AstNode::ScrollTilemap { layer, dx, dy } => {
                render_scroll_tilemap(&mut out, layer, *dx, *dy);
            }
            AstNode::MoveCamera { target, x, y } => {
                let camera_planes = collect_camera_scroll_planes(ast);
                render_move_camera(&mut out, target, *x, *y, &camera_planes);
            }
            // Trajeto: declaracoes e atualizacao por quadro vem de `path_runtime`.
            AstNode::ObjectPath { .. } => {}
            AstNode::HudText { .. } => {
                if let Some(hud) = super::hud_runtime::collect_huds(ast)
                    .into_iter()
                    .find(|h| matches!(node, AstNode::HudText { entity_id, .. } if *entity_id == h.entity_id))
                {
                    if super::hud_runtime::validate(&hud, &collect_logic_var_names(ast), ast, screen_width / 8, screen_height / 8).is_ok() {
                        out.push_str(&super::hud_runtime::render_init(&hud));
                    }
                }
            }
            AstNode::DrawText {
                x,
                y,
                text,
                palette_slot,
            } => {
                let escaped = text.replace('"', "\\\"");
                out.push_str(&format!(
                    "    VDP_drawText(\"{}\", {}, {});\n",
                    escaped, x, y
                ));
                if *palette_slot > 0 && planned_text_bank().is_none() {
                    out.push_str(&format!("    VDP_setTextPalette({});\n", palette_slot));
                }
            }
            AstNode::GameLoopBegin => {
                if managed_sprites {
                    out.push_str("    rds_sync_sprite_residency();\n");
                }
                if has_rom_addq_word {
                    out.push_str("    *rds_logic_recovery_oracle_value = (u32)logic_var_rom_d0;\n");
                    out.push_str("    *rds_logic_recovery_oracle_flags = 0;\n");
                }
                out.push_str("    {\n");
                out.push_str("        u16 rds_boot_frame;\n");
                out.push_str(
                    "        for (rds_boot_frame = 0; rds_boot_frame < 8; rds_boot_frame++) {\n",
                );
                out.push_str("            SPR_update();\n");
                super::pose_runtime::emit_events(&mut out, ast, 12);
                out.push_str(&format!("            {finish_frame}\n"));
                out.push_str("        }\n");
                out.push_str("    }\n");
                if has_rom_addq_word {
                    out.push_str("    {\n");
                    out.push_str("        u16 rds_logic_recovery_prelude_frame;\n");
                    out.push_str(
                        "        for (rds_logic_recovery_prelude_frame = 0; rds_logic_recovery_prelude_frame < 83; rds_logic_recovery_prelude_frame++) {\n",
                    );
                    out.push_str(&format!("            {finish_frame}\n"));
                    out.push_str("        }\n");
                    out.push_str("    }\n");
                }
                out.push_str("#ifdef RDS_CORPUS_VISIBLE_SMOKE\n");
                out.push_str("    {\n");
                out.push_str("        u16 rds_smoke_palette = 0x0EEE;\n");
                out.push_str("        PAL_setColors(15, &rds_smoke_palette, 1, CPU);\n");
                out.push_str("        VDP_setTextPalette(PAL0);\n");
                out.push_str("        VDP_drawText(\"RDS SGDK corpus smoke\", 8, 12);\n");
                out.push_str("    }\n");
                out.push_str(&format!("    {finish_frame}\n"));
                out.push_str("#endif\n");
                if visual_camera.is_some() { out.push_str("    rds_visual_camera_init();\n"); }
                if wind {
                    for (var,_) in wind_runtime::TRACKS {
                        out.push_str(&format!("    if ({var}) SPR_setAutoAnimation({var}, FALSE);\n"));
                    }
                }
                out.push_str("\n    while (TRUE) {\n");
                if wind { out.push_str(wind_runtime::SNAPSHOT); }
                out.push_str(&super::path_runtime::render_platform_snapshots(ast, 8));
            }
            AstNode::SpriteUpdate => {
                if runtime_probe_enabled {
                    render_runtime_evidence_probe_tick(&mut out);
                }
                if !input_commands.is_empty() {
                    let pad = input_commands
                        .values()
                        .next()
                        .map(|spec| sgdk_joypad_port(&spec.pad))
                        .unwrap_or("JOY_1");
                    out.push_str(&format!(
                        "        rds_input_push_frame(JOY_readJoypad({}));\n",
                        pad
                    ));
                }
                render_logic_scripts(&mut out, &ast.logic_scripts, 8);
                render_triggered_timelines(&mut out, &ast.logic_scripts);
                if has_rom_branch_compare_word {
                    out.push_str(
                        "        *rds_branch_recovery_input = (u16)logic_var_branch_input;\n",
                    );
                    out.push_str("        rds_branch_recovery_index++;\n");
                    out.push_str("        logic_var_branch_input = rds_branch_recovery_inputs[rds_branch_recovery_index % 6];\n");
                }
                if has_rom_addq_word {
                    out.push_str(
                        "        *rds_logic_recovery_oracle_value = (u32)logic_var_rom_d0;\n",
                    );
                    out.push_str(
                        "        *rds_logic_recovery_oracle_flags = (logic_var_rom_d0_n ? 1 : 0) | (logic_var_rom_d0_z ? 2 : 0) | (logic_var_rom_d0_v ? 4 : 0) | (logic_var_rom_d0_c ? 8 : 0) | (logic_var_rom_d0_x ? 16 : 0);\n",
                    );
                }
                render_retrofx_frame(&mut out, &parallax_layers, &columns, &raster_lines, video, linked_plane, camera_follow);
                if let Some(linked) = linked_plane {
                    // HSCROLL_LINE is global. Preserve the other plane's base scroll on every line.
                    let transfer = if columns.is_empty() { "DMA" } else { "DMA_QUEUE_COPY" };
                    let planes = resolved_tilemap_planes(ast);
                    for (index, node) in ast.nodes.iter().filter(|node| matches!(node, AstNode::DrawTilemap { .. })).enumerate() {
                        if let AstNode::DrawTilemap { scroll_x, scroll_y, .. } = node {
                            let plane = planes[index];
                            if plane == linked || plane == "WINDOW" { continue; }
                            if !columns.is_empty() {
                                let y = if camera_follow { "rds_camera_y".to_string() } else { scroll_y.to_string() };
                                let scale = if mode2 { 2 } else { 1 };
                                out.push_str(&format!("        for (u16 i = 0; i < {column_count}; ++i) retro_vscroll_table[i] = ({y}) * {scale};\n        VDP_setVerticalScrollTile({plane}, 0, retro_vscroll_table, {column_count}, DMA_QUEUE_COPY);\n"));
                            }
                            let base = if camera_follow { "-rds_camera_x".to_string() } else { scroll_x.to_string() };
                            out.push_str(&format!("        for (u16 y = 0; y < {screen_height}; ++y) retro_hscroll_table[y] = {base};
        VDP_setHorizontalScrollLine({plane}, 0, retro_hscroll_table, {screen_height}, {transfer});
"));
                        }
                    }
                }
                out.push_str(&super::mugen_runtime::render_ticks(ast, 8));
                out.push_str(&render_palette_updates(8));
                out.push_str(&super::hud_runtime::render_updates(
                    ast,
                    &collect_logic_var_names(ast),
                    8,
                    screen_width / 8,
                    screen_height / 8,
                ));
                out.push_str(&super::path_runtime::render_updates(ast, 8));
                out.push_str(&super::path_runtime::render_platform_transport(ast, 8));
                if visual_camera.is_some() {
                    out.push_str("        rds_visual_camera_tick();\n        rds_camera_apply_scroll();\n");
                }
                if let Some((wave, _)) = wave_band {
                    if visual_camera.is_none() {
                        let planes = resolved_tilemap_planes(ast);
                        for (index, node) in ast.nodes.iter().filter(|node| matches!(node, AstNode::DrawTilemap { .. })).enumerate() {
                            if let AstNode::DrawTilemap { scroll_x, .. } = node {
                                let plane = planes[index];
                                if plane != "WINDOW" {
                                    out.push_str(&format!("        rds_wave_scroll({plane}, {scroll_x});\n"));
                                }
                            }
                        }
                    }
                    out.push_str(&format!("        rds_wave_phase += ({});\n", wave.speed));
                }
                super::pose_runtime::emit_attachment_residency_positions(&mut out, ast);
                if managed_sprites {
                    out.push_str("        rds_sync_sprite_residency();\n");
                }
                if visual_camera.is_some() {
                    for (var, _, _) in collect_sprite_position_vars(ast) {
                        out.push_str(&format!("        SPR_setPosition({var}, {var}_x, {var}_y);\n"));
                    }
                }
                if wind {
                    out.push_str(&wind_runtime::tick("JOY_readJoypad(JOY_1) & (BUTTON_DOWN | BUTTON_C)"));
                    for (var,pose) in wind_runtime::TRACKS {
                        out.push_str(&format!("        if ({var}) SPR_setFrame({var}, {pose});\n"));
                    }
                    for var in ["spr_saci","spr_peneira"].iter().chain(wind_runtime::CLOUDS) {
                        out.push_str(&format!("        if ({var}) SPR_setPosition({var}, {var}_x, {var}_y);\n"));
                    }
                }
                super::pose_runtime::emit_positions(&mut out, ast);
                out.push_str("        SPR_update();\n");
                super::pose_runtime::emit_events(&mut out, ast, 8);
                out.push_str(&super::mugen_runtime::render_native_strike_ticks(ast, 8));
            }
            AstNode::VSync => {
                out.push_str(JOY_PREV_UPDATE_MARKER);
                out.push_str(&format!("        {finish_frame}\n"));
            }
            AstNode::GameLoopEnd => {
                out.push_str("    }\n");
            }
            AstNode::AuthoredPosePlayback { .. } | AstNode::PoseAttachment(_) | AstNode::SurfaceMaterials { .. } => {
                // Declarations and sprite callbacks consume this metadata.
            }
        }
    }

    out.push_str("\n    return 0;\n}\n");
    resolve_runtime_state_markers(out)
}

/// Plano de paletas aplicado a uma emissao (`compiler/palette_plan.rs`): entidades com sprite e
/// com tilemap na mesma ordem dos nos `SpawnSprite` / `DrawTilemap` (ordem da cena resolvida).
#[derive(Debug, Clone)]
pub struct EmitPalette {
    pub plan: super::palette_plan::PalettePlan,
    pub sprite_entities: Vec<String>,
    pub tilemap_entities: Vec<String>,
}

thread_local! {
    static PALETTE: std::cell::RefCell<Option<EmitPalette>> = const { std::cell::RefCell::new(None) };
}

fn palette_plan_active() -> bool {
    PALETTE.with(|p| p.borrow().is_some())
}

fn planned_bank_for(kind: &str, index: usize) -> Option<usize> {
    PALETTE.with(|p| {
        let p = p.borrow();
        let p = p.as_ref()?;
        let list = if kind == "sprite" {
            &p.sprite_entities
        } else {
            &p.tilemap_entities
        };
        list.get(index)
            .and_then(|e| p.plan.entity_banks.get(e).copied())
    })
}

fn planned_text_bank() -> Option<usize> {
    PALETTE.with(|p| p.borrow().as_ref().and_then(|p| p.plan.text_bank))
}

/// Bancos e trocas do plano: arrays com os valores do destino, carregados no inicio do `main`.
fn render_palette_decls() -> String {
    PALETTE.with(|p| {
        let p = p.borrow();
        let Some(p) = p.as_ref() else { return String::new() };
        let mut out = String::from("// Plano de paletas (retrodev.palette_plan/v1): um array por banco ocupado.\n");
        let values = |v: &[u16]| v.iter().map(|x| format!("0x{x:03X}")).collect::<Vec<_>>().join(",");
        for bank in p.plan.banks.iter().filter(|b| !b.resources.is_empty()) {
            out.push_str(&format!(
                "static const u16 rds_pal_bank_{}[16] = {{{}}}; /* {} */\n",
                bank.bank,
                values(&bank.target_values),
                bank.resources.join(" + ").replace("*/", "")
            ));
        }
        for swap in p.plan.swaps.iter().filter(|s| s.ok) {
            let Some(bank) = swap.bank else { continue };
            let id = &swap.id;
            let (state, condition, consume) = if let Some(strike) = swap.trigger.strip_prefix("golpe:") {
                (
                    format!("static u16 rds_palswap_{id}_seen = 0;"),
                    format!("rds_strike_{strike}_hits != rds_palswap_{id}_seen"),
                    format!("rds_palswap_{id}_seen = rds_strike_{strike}_hits;"),
                )
            } else if swap.trigger == "fluxo" {
                (
                    format!("static bool rds_palswap_{id}_requested;"),
                    format!("rds_palswap_{id}_requested"),
                    format!("rds_palswap_{id}_requested = FALSE;"),
                )
            } else { continue };
            out.push_str(&format!(
                "static const u16 rds_palswap_{id}_on[16] = {{{on}}};\n\
                 static const u16 rds_palswap_{id}_off[16] = {{{off}}};\n\
                 static volatile u16 rds_palswap_{id}_count = 0;\n\
                 static volatile u16 rds_palswap_{id}_restores = 0;\n\
                 static volatile u16 rds_palswap_{id}_left = 0;\n\
                 {state}\n\
                 /* Troca '{id}': banco {bank}, indices {idx:?}, {frames} quadros; fila DMA aplicada no proximo VBlank. */\n\
                 static void rds_palswap_{id}_update(void) {{\n\
                 \x20   if ({condition}) {{\n\
                 \x20       {consume}\n\
                 \x20       rds_palswap_{id}_count++;\n\
                 \x20       rds_palswap_{id}_left = {frames};\n\
                 \x20       PAL_setColors({base}, rds_palswap_{id}_on, 16, DMA);\n\
                 \x20   }} else if (rds_palswap_{id}_left) {{\n\
                 \x20       rds_palswap_{id}_left--;\n\
                 \x20       if (!rds_palswap_{id}_left) {{ PAL_setColors({base}, rds_palswap_{id}_off, 16, DMA); rds_palswap_{id}_restores++; }}\n\
                 \x20   }}\n\
                 }}\n",
                on = values(&swap.on_values),
                off = values(&swap.off_values),
                idx = swap.written_indices,
                frames = swap.frames,
                base = bank * 16,
            ));
        }
        out
    })
}

fn render_palette_init() -> String {
    PALETTE.with(|p| {
        let p = p.borrow();
        let Some(p) = p.as_ref() else {
            return String::new();
        };
        let mut out = String::new();
        for bank in p.plan.banks.iter().filter(|b| !b.resources.is_empty()) {
            out.push_str(&format!(
                "    PAL_setPalette(PAL{0}, rds_pal_bank_{0}, CPU);\n",
                bank.bank
            ));
        }
        if let Some(text) = p.plan.text_bank {
            out.push_str(&format!("    VDP_setTextPalette(PAL{text});\n"));
        }
        out
    })
}

fn render_palette_updates(indent: usize) -> String {
    PALETTE.with(|p| {
        let p = p.borrow();
        let Some(p) = p.as_ref() else {
            return String::new();
        };
        let pad = " ".repeat(indent);
        p.plan
            .swaps
            .iter()
            .filter(|s| s.ok && s.bank.is_some())
            .map(|s| format!("{pad}rds_palswap_{}_update();\n", s.id))
            .collect()
    })
}

thread_local! {
    /// Sprite vars whose moves are blocked by solid collision-map tiles (body w/h), set
    /// for the duration of one emission.
    static WALL_BODIES: std::cell::RefCell<std::collections::HashMap<String, (u32, u32)>> =
        std::cell::RefCell::new(std::collections::HashMap::new());
    /// R5 moving platforms for the current emission (path id, sprite var, offset x/y, width).
    /// Resolved plane of each tilemap (draw order) for the current emission.
    static TILEMAP_PLANES: std::cell::RefCell<Vec<&'static str>> = const { std::cell::RefCell::new(Vec::new()) };
    static PATH_PLATFORMS: std::cell::RefCell<Vec<super::path_runtime::PlatformSpec>> =
        const { std::cell::RefCell::new(Vec::new()) };
}

const RUNTIME_STATE_DECL_MARKER: &str = "/*RDS_RUNTIME_STATE_DECL*/\n";
const JOY_PREV_UPDATE_MARKER: &str = "/*RDS_JOY_PREV_UPDATE*/\n";
const SGDK_JOY_PORTS: [&str; 4] = ["JOY_1", "JOY_2", "JOY_3", "JOY_4"];

fn pad_suffix(port: &str) -> &str {
    port.strip_prefix("JOY_").unwrap_or("1")
}

/// Declares `rds_joy_prev_N` (edge detection for `input_pressed`) and `rds_music_current`
/// (idempotent `play_music`) only when the rendered body references them.
fn resolve_runtime_state_markers(out: String) -> String {
    let used_ports: Vec<&str> = SGDK_JOY_PORTS
        .iter()
        .copied()
        .filter(|port| out.contains(&format!("!(rds_joy_prev_{} &", pad_suffix(port))))
        .collect();
    let mut decls = String::new();
    let mut updates = String::new();
    for port in &used_ports {
        let suffix = pad_suffix(port);
        decls.push_str(&format!("static u16 rds_joy_prev_{suffix} = 0;\n"));
        updates.push_str(&format!(
            "        rds_joy_prev_{suffix} = JOY_readJoypad({port});\n"
        ));
    }
    if out.contains("rds_music_current != ") {
        decls.push_str("static const u8* rds_music_current = NULL;\n");
    }
    if !decls.is_empty() {
        decls.push('\n');
    }
    out.replacen(RUNTIME_STATE_DECL_MARKER, &decls, 1)
        .replace(JOY_PREV_UPDATE_MARKER, &updates)
}

fn render_interlace_mode2(out: &mut String) {
    out.push_str(r#"
#include <libres.h>
#include "rds_interlace_maps.h"

static u16 rds_mode2_font_base;

static void rds_mode2_prepare_vram(void)
{
    u32 source[FONT_LEN * 8];
    TileSet font = { .tiles = source };
    const u16 font_length = font_default.numTile;
    // SGDK addresses 32-byte tiles; mode 2 name tables address 64-byte patterns.
    rds_mode2_font_base = (TILE_FONT_INDEX / 2) - FONT_LEN;
    VDP_fillTileData(0, 0, 2, TRUE);
    unpackTileSet(&font_default, &font);
    for (u16 glyph = 0; glyph < font_length; glyph++) {
        u32 pattern[16];
        for (u16 line = 0; line < 16; line++)
            pattern[line] = source[glyph * 8 + line / 2];
        VDP_loadTileData(pattern, 2 * (rds_mode2_font_base + glyph), 2, CPU);
    }
}

static inline void rds_mode2_draw_map(VDPPlane plane, const u16 *cells, u16 stride,
    u16 x, u16 y, u16 source_x, u16 source_y, u16 width, u16 height, u16 attrs)
{
    const u16 plane_width = plane == WINDOW ? (VDP_getScreenWidth() == 320 ? 64 : 32) : VDP_getPlaneWidth();
    const u16 plane_height = plane == WINDOW ? 32 : VDP_getPlaneHeight();
    for (u16 row = 0; row < height && y + row < plane_height; row++) {
        const u16 *line = &cells[(source_y + row) * stride + source_x];
        for (u16 column = 0; column < width && x + column < plane_width; column++)
            VDP_setTileMapXY(plane, attrs | line[column], x + column, y + row);
    }
}

static inline void rds_mode2_draw_text(const char *text, u16 x, u16 y)
{
    const VDPPlane plane = VDP_getTextPlane();
    const u16 width = plane == WINDOW ? (VDP_getScreenWidth() == 320 ? 64 : 32) : VDP_getPlaneWidth();
    const u16 attrs = TILE_ATTR(VDP_getTextPalette(), VDP_getTextPriority(), FALSE, FALSE);
    while (*text && x < width) {
        const u8 ch = (u8) *text++;
        const u16 glyph = ch >= 32 && ch < 128 ? ch - 32 : 0;
        VDP_setTileMapXY(plane, attrs | (rds_mode2_font_base + glyph), x++, y);
    }
}

#define VDP_drawText(text, x, y) rds_mode2_draw_text((text), (x), (y))
#define VDP_setVerticalScroll(plane, y) VDP_setVerticalScroll((plane), (s32) (y) * 2)
#define VDP_setVerticalScrollVSync(plane, y) VDP_setVerticalScrollVSync((plane), (s32) (y) * 2)
"#);
}

fn build_resources_res(ast: &AstOutput, mode2: bool) -> String {
    let mut out = String::new();
    out.push_str("// Generated by RetroDev Studio - DO NOT EDIT\n\n");

    for asset in collect_tilemap_assets(ast).into_iter().filter(|_| !mode2) {
        out.push_str(&format!(
            "IMAGE {} \"{}\" NONE\n",
            asset.resource_name,
            tilemap_resource_path(&asset.asset_path),
        ));
        if !tilemap_overlay_tiles(&asset).is_empty() {
            // Unoptimized, image-ordered tiles for painted cells (see DrawTilemap).
            out.push_str(&format!(
                "TILESET {}_cells \"{}\" NONE NONE\n",
                asset.resource_name,
                tilemap_resource_path(&asset.asset_path),
            ));
        }
    }

    for asset in ast.sprite_assets.iter().flat_map(sprite_resource_pages) {
        out.push_str(&format!(
            "SPRITE {} \"{}\" {} {} NONE {}\n",
            asset.resource_name,
            sprite_resource_path(&asset.asset_path),
            asset.frame_width / 8,
            asset.frame_height / 8,
            resource_animation_time(&asset),
        ));
    }
    for (resource_name, asset_path) in collect_sfx_resources(ast) {
        out.push_str(&format!(
            "WAV {} \"{}\" XGM\n",
            resource_name,
            normalize_path(&asset_path)
        ));
    }
    for (resource_name, asset_path) in collect_bgm_tracks(ast) {
        out.push_str(&format!(
            "XGM {} \"{}\"\n",
            resource_name,
            normalize_path(&asset_path)
        ));
    }

    out
}

fn render_mode2_sprite_adapter(out: &mut String) {
    out.push_str(r#"
#include "rds_interlace_sprite_fields.h"

// SGDK controls animations, callbacks, priority and metasprite grouping.
// Reserve native pattern indices separately from its 32-byte VRAM allocator.
static VRAMRegion rds_mode2_sprite_vram;
static const TileSet *rds_mode2_uploaded[RDS_MODE2_SPRITE_LIMIT - RDS_MODE2_SPRITE_BASE + 1];

static void rds_mode2_init_sprites(void)
{
    SPR_initEx(1);
    if (RDS_MODE2_SPRITE_BASE < RDS_MODE2_SPRITE_LIMIT)
        VRAM_createRegion(&rds_mode2_sprite_vram, RDS_MODE2_SPRITE_BASE,
            RDS_MODE2_SPRITE_LIMIT - RDS_MODE2_SPRITE_BASE);
}

static Sprite *rds_mode2_add_sprite(const SpriteDefinition *definition, s16 x, s16 y, u16 attributes)
{
    s16 base = 0;
    if (definition->maxNumTile) {
        if (!rds_mode2_sprite_vram.vram) return NULL;
        base = VRAM_alloc(&rds_mode2_sprite_vram, definition->maxNumTile);
        if (base < 0) return NULL;
        rds_mode2_uploaded[base - RDS_MODE2_SPRITE_BASE] = NULL;
    }
    Sprite *sprite = SPR_addSpriteEx(definition, x, y, (attributes & TILE_ATTR_MASK) | base, 0);
    if (!sprite && base) VRAM_free(&rds_mode2_sprite_vram, base);
    return sprite;
}

static void rds_mode2_release_sprite(Sprite *sprite)
{
    const u16 base = sprite->attribut & TILE_INDEX_MASK;
    if (base >= RDS_MODE2_SPRITE_BASE && base < RDS_MODE2_SPRITE_LIMIT)
        VRAM_free(&rds_mode2_sprite_vram, base);
    SPR_releaseSprite(sprite);
}

static void rds_mode2_expand_sprite_tiles(u32 *destination, const u32 *source, u16 count)
{
    for (u16 row = 0; row < count * 8; row++) {
        *destination++ = *source;
        *destination++ = *source++;
    }
}

static void rds_mode2_upload_sprite(u16 base, const TileSet *tiles)
{
    // Generated SPRITE resources use NONE compression and column-major VDP tile order.
    const u16 count = tiles->numTile;
    const u16 size = count * 64;
    const bool native = rds_mode2_native_tiles(tiles);
    const u32 *source = FAR_SAFE(tiles->tiles, native ? size : count * 32);
    const u16 budget = DMA_getMaxTransferSize();
    if (!budget || (u32) DMA_getQueueTransferSize() + size <= budget) {
        if (native) {
            if (DMA_queueDma(DMA_VRAM, (void*) source, base * 64, size / 2, 2)) return;
        } else {
            u32 *staging = DMA_allocateAndQueueDma(DMA_VRAM, base * 64, size / 2, 2);
            if (staging) {
                rds_mode2_expand_sprite_tiles(staging, source, count);
                return;
            }
        }
    }

    // A full queue must never publish new SAT entries with stale graphics.
    if (native) {
        VDP_loadTileData(source, base * 2, count * 2, CPU);
        return;
    }
    u32 patterns[4 * 16];
    for (u16 offset = 0; offset < count;) {
        const u16 remaining = count - offset;
        const u16 batch = remaining < 4 ? remaining : 4;
        rds_mode2_expand_sprite_tiles(patterns, source + offset * 8, batch);
        VDP_loadTileData(patterns, (base + offset) * 2, batch * 2, CPU);
        offset += batch;
    }
}

static void rds_mode2_update_sprites(void)
{
    SPR_update();
    for (Sprite *sprite = firstSprite; sprite; sprite = sprite->next) {
        if (!sprite->visibility || !sprite->frame) continue;
        const u16 base = sprite->attribut & TILE_INDEX_MASK;
        if (base < RDS_MODE2_SPRITE_BASE || base >= RDS_MODE2_SPRITE_LIMIT) continue;
        const TileSet *tiles = sprite->frame->tileset;
        const u16 slot = base - RDS_MODE2_SPRITE_BASE;
        if (tiles != rds_mode2_uploaded[slot] && tiles->numTile) {
            rds_mode2_upload_sprite(base, tiles);
            rds_mode2_uploaded[slot] = tiles;
        }
    }

    // SPR_update queues DMA from this cache. Double Y (including its bias)
    // before VBlank reads the cache, leaving X, SIZE, attributes and links intact.
    u8 link = 0;
    do {
        VDPSprite *entry = &vdpSpriteCache[link];
        entry->y = ((u16)entry->y * 2) & 0x03FF;
        link = entry->link;
    } while (link && link < SAT_MAX_SIZE);
}

#define SPR_addSprite(definition, x, y, attributes) rds_mode2_add_sprite((definition), (x), (y), (attributes))
#define SPR_releaseSprite(sprite) rds_mode2_release_sprite((sprite))
#define SPR_update() rds_mode2_update_sprites()
"#);
}

fn render_sprite_residency_runtime(out: &mut String, count: usize, mode2: bool) {
    out.push_str(&format!("#define RDS_SPRITE_SLOTS {count}\n"));
    out.push_str(
        r#"
/* Keep logical state offscreen; only viewport residents consume sprite VRAM.
 * Macros below adapt the generated operations, not SGDK library internals. */
typedef struct {
    Sprite **instance;
    const SpriteDefinition *definition;
    s16 *x, *y;
    u16 attributes;
    s16 animation, visibility;
    bool looping;
    FrameChangeCallback *on_frame_change;
} RdsSpriteSlot;
static RdsSpriteSlot rds_sprite_slots[RDS_SPRITE_SLOTS];
static u16 rds_sprite_slot_count;
static volatile u16 rds_residency_error;
static volatile u16 rds_residency_ticks;
static bool rds_residency_ready;

static RdsSpriteSlot *rds_sprite_slot(Sprite **instance) {
    u16 i;
    for (i = 0; i < rds_sprite_slot_count; i++)
        if (rds_sprite_slots[i].instance == instance) return &rds_sprite_slots[i];
    return NULL;
}
"#,
    );
    if !mode2 {
        out.push_str(
            r#"static void rds_init_sprite_residency(u32 backgroundTiles) {
    u32 available = TILE_FONT_INDEX - TILE_USER_INDEX;
    if (backgroundTiles >= available) { rds_residency_error = 1; return; }
    SPR_initEx((u16)(available - backgroundTiles));
    rds_residency_ready = TRUE;
}
"#,
        );
    }
    out.push_str(r#"
static void rds_register_sprite(Sprite **instance, const SpriteDefinition *definition,
                               s16 *x, s16 *y, u16 attributes, FrameChangeCallback *on_frame_change) {
    RdsSpriteSlot *slot = &rds_sprite_slots[rds_sprite_slot_count++];
    slot->instance = instance; slot->definition = definition;
    slot->x = x; slot->y = y; slot->attributes = attributes;
    slot->on_frame_change = on_frame_change;
    slot->animation = 0; slot->visibility = VISIBLE; slot->looping = TRUE;
    *instance = NULL;
}
static bool rds_sprite_in_view(const RdsSpriteSlot *slot) {
    const s32 sx = (s32)*slot->x - RDS_CAMERA_SCREEN_X, sy = (s32)*slot->y - RDS_CAMERA_SCREEN_Y;
    return slot->visibility != HIDDEN && sx < VDP_getScreenWidth()
        && sy < VDP_getScreenHeight()
        && sx + slot->definition->w > 0
        && sy + slot->definition->h > 0;
}
static void rds_sync_sprite_residency(void) {
    u16 i;
    if (!rds_residency_ready) return;
    /* Release first, so entrants can use VRAM freed by departures. */
    for (i = 0; i < rds_sprite_slot_count; i++) {
        RdsSpriteSlot *slot = &rds_sprite_slots[i];
        if (*slot->instance && !rds_sprite_in_view(slot)) {
            SPR_releaseSprite(*slot->instance); *slot->instance = NULL;
        }
    }
    rds_residency_ticks++;
    for (i = 0; i < rds_sprite_slot_count; i++) {
        RdsSpriteSlot *slot = &rds_sprite_slots[i];
        if (!*slot->instance && rds_sprite_in_view(slot)) {
            Sprite *sprite = SPR_addSprite(slot->definition, *slot->x, *slot->y, slot->attributes);
            *slot->instance = sprite;
            if (!sprite) { rds_residency_error = 1; continue; }
            if (slot->on_frame_change) SPR_setFrameChangeCallback(sprite, slot->on_frame_change);
            SPR_setAnim(sprite, slot->animation);
            SPR_setAnimationLoop(sprite, slot->looping);
            SPR_setVisibility(sprite, slot->visibility);
        }
    }
    if (rds_residency_error) VDP_drawText("Sprite capacity or animation error", 1, 1);
}
static void rds_sprite_position(Sprite **instance, s16 x, s16 y) {
    RdsSpriteSlot *slot = rds_sprite_slot(instance);
    if (slot) { *slot->x = x; *slot->y = y; }
    if (*instance) SPR_setPosition(*instance, x - RDS_CAMERA_SCREEN_X, y - RDS_CAMERA_SCREEN_Y);
}
static void rds_sprite_animation(Sprite **instance, s16 animation) {
    RdsSpriteSlot *slot = rds_sprite_slot(instance);
    if (slot) {
        if (animation < 0 || animation >= slot->definition->numAnimation) { rds_residency_error = 2; return; }
        slot->animation = animation;
    }
    if (*instance) SPR_setAnim(*instance, animation);
}
static void rds_sprite_loop(Sprite **instance, bool looping) {
    RdsSpriteSlot *slot = rds_sprite_slot(instance);
    if (slot) slot->looping = looping;
    if (*instance) SPR_setAnimationLoop(*instance, looping);
}
static void rds_sprite_visibility(Sprite **instance, s16 visibility) {
    RdsSpriteSlot *slot = rds_sprite_slot(instance);
    if (slot) slot->visibility = visibility;
    if (*instance) SPR_setVisibility(*instance, visibility);
}
#define SPR_setPosition(sprite, x, y) rds_sprite_position(&(sprite), (x), (y))
#define SPR_setAnim(sprite, animation) rds_sprite_animation(&(sprite), (animation))
#define SPR_setAnimationLoop(sprite, looping) rds_sprite_loop(&(sprite), (looping))
#define SPR_setVisibility(sprite, visibility) rds_sprite_visibility(&(sprite), (visibility))

"#);
}

fn runtime_evidence_probe_enabled() -> bool {
    std::env::var("RDS_RUNTIME_EVIDENCE_PROBE")
        .map(|value| {
            let normalized = value.trim().to_ascii_lowercase();
            matches!(normalized.as_str(), "1" | "true" | "yes" | "on")
        })
        .unwrap_or(false)
}

fn stable_runtime_probe_id(value: &str) -> u16 {
    let mut hash = 0x811c9dc5u32;
    for byte in value.as_bytes() {
        hash ^= *byte as u32;
        hash = hash.wrapping_mul(0x01000193);
    }
    (hash & 0xffff) as u16
}

fn render_runtime_evidence_probe_declarations(
    out: &mut String,
    scene_id: u16,
    sprite_pressure: usize,
    framebuffer_useful: u8,
) {
    out.push_str("// Optional Runtime Evidence Probe (Experimental, disabled unless RDS_RUNTIME_EVIDENCE_PROBE=1 during codegen)\n");
    out.push_str(&format!(
        "static volatile u16 rds_probe_scene_id = {};\n",
        scene_id
    ));
    out.push_str("static volatile u16 rds_probe_heartbeat = 0;\n");
    out.push_str("static volatile u16 rds_probe_frame_delta = 0;\n");
    out.push_str("static volatile u32 rds_probe_last_tick = 0;\n");
    out.push_str(&format!(
        "static volatile u16 rds_probe_sprite_pressure = {};\n",
        sprite_pressure.min(u16::MAX as usize)
    ));
    out.push_str(&format!(
        "static volatile u16 rds_probe_framebuffer_useful = {};\n",
        framebuffer_useful
    ));
    out.push_str("static volatile u16 rds_probe_emulation_status = 0;\n");
}

fn render_runtime_evidence_probe_tick(out: &mut String) {
    out.push_str("        {\n");
    out.push_str("            u32 rds_probe_now = getTick();\n");
    out.push_str(
        "            rds_probe_frame_delta = (u16)(rds_probe_now - rds_probe_last_tick);\n",
    );
    out.push_str("            rds_probe_last_tick = rds_probe_now;\n");
    out.push_str("            rds_probe_heartbeat++;\n");
    out.push_str("            rds_probe_emulation_status = 1;\n");
    out.push_str("        }\n");
}

fn resource_animation_time(asset: &SpriteAsset) -> String {
    if asset.animations.len() > 1 || asset.animations.iter().any(|a| a.frame_times.is_some()) {
        let rows = asset
            .animations
            .iter()
            .map(|animation| {
                format!(
                    "[{}]",
                    animation
                        .frame_times
                        .clone()
                        .unwrap_or_else(|| vec![animation.frame_time; animation.frames.len()])
                        .iter()
                        .map(u32::to_string)
                        .collect::<Vec<_>>()
                        .join(",")
                )
            })
            .collect::<String>();
        return format!("[{rows}]");
    }
    asset
        .default_animation
        .as_ref()
        .map(|animation| animation.frame_time)
        .unwrap_or(4)
        .to_string()
}

fn render_aabb_helper() -> &'static str {
    "static u8 retro_aabb_intersects(s16 left_x, s16 left_y, u16 left_w, u16 left_h, s16 right_x, s16 right_y, u16 right_w, u16 right_h)\n\
{\n\
    return left_x < (right_x + (s16)right_w)\n\
        && (left_x + (s16)left_w) > right_x\n\
        && left_y < (right_y + (s16)right_h)\n\
        && (left_y + (s16)left_h) > right_y;\n\
}\n"
}

fn render_surface_materials(
    out: &mut String,
    ground: &GroundProbe,
    cells: &[u8],
    materials: &[crate::ugdm::entities::SurfaceMaterial],
) {
    use std::fmt::Write as _;
    out.push_str("static const u8 rds_material_map[] = {\n");
    for row in cells.chunks(32) {
        for cell in row {
            write!(out, "{cell}, ").unwrap();
        }
        out.push('\n');
    }
    out.push_str("};\nstatic const u8 rds_material_friction[] __attribute__((unused)) = {0");
    for material in materials {
        write!(out, ", {}", material.friction).unwrap();
    }
    out.push_str("};\nstatic const u8 rds_material_sound[] __attribute__((unused)) = {0");
    for material in materials {
        if let Some(sound) = &material.step_sound {
            write!(out, ", SFX_{}", sound.to_uppercase()).unwrap();
        } else {
            out.push_str(", 0");
        }
    }
    writeln!(
        out,
        "}};\nstatic u8 __attribute__((unused)) rds_material_at(s16 x, s16 y) {{\n\
         \x20   if (x < 0 || y < 0) return 0;\n\
         \x20   const u16 col = (u16)x / {}, row = (u16)y / {};\n\
         \x20   return col < {} && row < {} ? rds_material_map[row * {} + col] : 0;\n}}",
        ground.tile_width,
        ground.tile_height,
        ground.map_width,
        ground.map_height,
        ground.map_width,
    )
    .unwrap();
}

fn render_apply_physics(out: &mut String, physics: &PhysicsApplication, surface: bool) {
    let next_x_var = format!("{}_next_x", physics.var_name);
    let next_y_var = format!("{}_next_y", physics.var_name);
    out.push_str(&format!("        {}_on_ground = 0;\n", physics.var_name));

    if physics.gravity {
        out.push_str(&format!(
            "        {var_name}_vel_y += {gravity_strength};\n",
            var_name = physics.var_name,
            gravity_strength = physics.gravity_strength
        ));
    }
    out.push_str(&format!(
        "        if ({var_name}_vel_x > {max_velocity_x}) {var_name}_vel_x = {max_velocity_x};\n",
        var_name = physics.var_name,
        max_velocity_x = physics.max_velocity_x
    ));
    out.push_str(&format!(
        "        if ({var_name}_vel_x < -{max_velocity_x}) {var_name}_vel_x = -{max_velocity_x};\n",
        var_name = physics.var_name,
        max_velocity_x = physics.max_velocity_x
    ));
    out.push_str(&format!(
        "        if ({var_name}_vel_y > {max_velocity_y}) {var_name}_vel_y = {max_velocity_y};\n",
        var_name = physics.var_name,
        max_velocity_y = physics.max_velocity_y
    ));
    out.push_str(&format!(
        "        if ({var_name}_vel_y < -{max_velocity_y}) {var_name}_vel_y = -{max_velocity_y};\n",
        var_name = physics.var_name,
        max_velocity_y = physics.max_velocity_y
    ));

    let surface_ground = physics
        .ground
        .as_ref()
        .filter(|_| surface && physics.gravity);
    if let Some(ground) = surface_ground {
        let name = &physics.var_name;
        let half_width = ground.body_width / 2;
        let height = ground.body_height;
        out.push_str(&format!(
            "        const u8 rds_material_{name} = rds_material_at({name}_x + {half_width}, {name}_y + {height});\n\
             \x20       const s32 rds_friction_{name} = rds_material_{name} ? rds_material_friction[rds_material_{name}] : {};\n\
             \x20       if ({name}_vel_x > 0) {{ {name}_vel_x -= rds_friction_{name}; if ({name}_vel_x < 0) {name}_vel_x = 0; }}\n\
             \x20       if ({name}_vel_x < 0) {{ {name}_vel_x += rds_friction_{name}; if ({name}_vel_x > 0) {name}_vel_x = 0; }}\n",
            physics.friction.max(0),
        ));
    } else if physics.friction > 0 {
        out.push_str(&format!(
            "        if ({var_name}_vel_x > 0) {{ {var_name}_vel_x -= {friction}; if ({var_name}_vel_x < 0) {var_name}_vel_x = 0; }}\n",
            var_name = physics.var_name,
            friction = physics.friction
        ));
        out.push_str(&format!(
            "        if ({var_name}_vel_x < 0) {{ {var_name}_vel_x += {friction}; if ({var_name}_vel_x > 0) {var_name}_vel_x = 0; }}\n",
            var_name = physics.var_name,
            friction = physics.friction
        ));
    }

    out.push_str(&format!(
        "        s16 {next_x_var} = {var_name}_x + ({var_name}_vel_x / 16);\n",
        next_x_var = next_x_var,
        var_name = physics.var_name
    ));
    out.push_str(&format!(
        "        s16 {next_y_var} = {var_name}_y + ({var_name}_vel_y / 16);\n",
        next_y_var = next_y_var,
        var_name = physics.var_name
    ));

    let tile_helpers = WALL_BODIES.with(|bodies| bodies.borrow().contains_key(&physics.var_name));
    if let Some(ground) = physics
        .ground
        .as_ref()
        .filter(|_| physics.gravity && tile_helpers)
    {
        // Land on the top of the solid collision cell under the body's centre, only while
        // falling (one-way). Erased cells are pits; the map bottom is the last safety floor.
        let var_name = &physics.var_name;
        let body_w = ground.body_width;
        let body_h = ground.body_height;
        let tile_h = ground.tile_height;
        let bottom = (ground.map_height * tile_h) as i64 - i64::from(body_h);
        out.push_str(&format!(
            "        if ({var_name}_vel_y >= 0) {{ s16 rds_foot = {next_y_var} + {body_h} - 1; if (rds_solid_at({next_x_var} + {half_w}, rds_foot)) {{ {next_y_var} = (rds_foot / {tile_h}) * {tile_h} - {body_h}; {var_name}_vel_y = 0; {var_name}_on_ground = 1; }} }}\n",
            half_w = body_w / 2,
        ));
        out.push_str(&format!(
            "        if ({next_y_var} > {bottom}) {{ {next_y_var} = {bottom}; {var_name}_vel_y = 0; {var_name}_on_ground = 1; }}\n"
        ));
        // Apoio real: parado sobre um solido (ou no fundo do mapa) conta como apoiado em todo
        // quadro, nao so nos quadros em que a gravidade acumulada provoca o encaixe.
        out.push_str(&format!(
            "        if ({var_name}_vel_y >= 0 && ({next_y_var} >= {bottom} || rds_solid_at({next_x_var} + {half_w}, {next_y_var} + {body_h}))) {var_name}_on_ground = 1;\n",
            half_w = body_w / 2,
        ));
        out.push_str(&format!(
            "        if ({next_x_var} != {var_name}_x && rds_hits_wall({next_x_var}, {var_name}_y, {body_w}, {body_h}, {next_x_var} - {var_name}_x)) {{ {next_x_var} = {var_name}_x; {var_name}_vel_x = 0; }}\n"
        ));
    } else if let Some(floor_y) = physics.floor_y {
        out.push_str(&format!(
            "        if ({next_y_var} > {floor_y}) {{ {next_y_var} = {floor_y}; {var_name}_vel_y = 0; {var_name}_on_ground = 1; }}\n",
            next_y_var = next_y_var,
            floor_y = floor_y,
            var_name = physics.var_name
        ));
        out.push_str(&format!(
            "        if ({var_name}_vel_y >= 0 && {next_y_var} >= {floor_y}) {var_name}_on_ground = 1;\n",
            next_y_var = next_y_var,
            floor_y = floor_y,
            var_name = physics.var_name
        ));
    }

    // Preserve support for jump conditions before logic. Transport/relative swept landing is
    // resolved after this frame's path update, using the current dx AND dy (never last frame's).
    if let Some(ground) = physics.ground.as_ref().filter(|_| physics.gravity) {
        let var_name = &physics.var_name;
        let half_w = ground.body_width / 2;
        let body_h = ground.body_height;
        PATH_PLATFORMS.with(|platforms| {
            for (_, pvar, ox, oy, w) in platforms.borrow().iter() {
                if pvar == var_name {
                    continue;
                }
                out.push_str(&format!(
                    "        if ({var_name}_vel_y >= 0) {{ s32 rds_pl = (s32){pvar}_x + ({ox}); s32 rds_pt = (s32){pvar}_y + ({oy}); s32 rds_cx = (s32){next_x_var} + {half_w}; if (rds_cx >= rds_pl && rds_cx < rds_pl + {w} && (s32){var_name}_y + {body_h} == rds_pt) {{ {next_y_var} = rds_pt - {body_h}; {var_name}_vel_y = 0; {var_name}_on_ground = 1; }} }}\n"
                ));
            }
        });
    }

    if physics.bounce > 0 {
        out.push_str(&format!(
            "        if ({next_x_var} < 0) {{ {next_x_var} = 0; {var_name}_vel_x = -(({var_name}_vel_x * {bounce}) / 100); }}\n",
            next_x_var = next_x_var,
            var_name = physics.var_name,
            bounce = physics.bounce
        ));
        out.push_str(&format!(
            "        if ({next_y_var} < 0) {{ {next_y_var} = 0; {var_name}_vel_y = -(({var_name}_vel_y * {bounce}) / 100); }}\n",
            next_y_var = next_y_var,
            var_name = physics.var_name,
            bounce = physics.bounce
        ));
    }

    if let Some(ground) = surface_ground {
        let name = &physics.var_name;
        let half_width = ground.body_width / 2;
        let height = ground.body_height;
        out.push_str(&format!(
            "        {{ static u8 step_wait, last_surface;\n\
             \x20           const u8 surface = {name}_on_ground && {next_x_var} != {name}_x ? rds_material_at({next_x_var} + {half_width}, {next_y_var} + {height}) : 0;\n\
             \x20           if (surface != last_surface) step_wait = 0;\n\
             \x20           if (surface && rds_material_sound[surface] && !step_wait) {{ XGM_startPlayPCM(rds_material_sound[surface], 1, SOUND_PCM_CH3); step_wait = 12; }}\n\
             \x20           if (step_wait) --step_wait;\n\
             \x20           last_surface = surface;\n\
             \x20       }}\n"
        ));
    }
    out.push_str(&format!(
        "        {var_name}_x = {next_x_var}; {var_name}_y = {next_y_var};\n",
        var_name = physics.var_name,
        next_x_var = next_x_var,
        next_y_var = next_y_var
    ));
    out.push_str(&format!(
        "        SPR_setPosition({var_name}, {var_name}_x, {var_name}_y);\n",
        var_name = physics.var_name
    ));
}

fn render_scroll_tilemap(out: &mut String, layer: &str, dx: i32, dy: i32) {
    let layer_id = scroll_layer_id(layer);
    let plane = sgdk_scroll_plane(layer);
    out.push_str(&format!(
        "        tm_scroll_x_{layer_id} += {dx};\n",
        layer_id = layer_id,
        dx = dx
    ));
    out.push_str(&format!(
        "        tm_scroll_y_{layer_id} += {dy};\n",
        layer_id = layer_id,
        dy = dy
    ));
    out.push_str(&format!(
        "        VDP_setHorizontalScroll({plane}, tm_scroll_x_{layer_id});\n",
        plane = plane,
        layer_id = layer_id
    ));
    out.push_str(&format!(
        "        VDP_setVerticalScroll({plane}, tm_scroll_y_{layer_id});\n",
        plane = plane,
        layer_id = layer_id
    ));
}

fn render_move_camera(out: &mut String, target: &str, x: i32, y: i32, planes: &[&str]) {
    let (x_expr, y_expr) = if target.starts_with("spr_") {
        (
            format!("{}_x + {}", target, x),
            format!("{}_y + {}", target, y),
        )
    } else {
        (x.to_string(), y.to_string())
    };

    for plane in planes {
        out.push_str(&format!(
            "        VDP_setHorizontalScroll({}, {});\n",
            plane, x_expr
        ));
        out.push_str(&format!(
            "        VDP_setVerticalScroll({}, {});\n",
            plane, y_expr
        ));
    }
}

fn camera_axis_expr(target: &str, axis: &str, offset: i32) -> String {
    match offset.cmp(&0) {
        std::cmp::Ordering::Less => format!("{}_{} - {}", target, axis, -offset),
        std::cmp::Ordering::Greater => format!("{}_{} + {}", target, axis, offset),
        std::cmp::Ordering::Equal => format!("{}_{}", target, axis),
    }
}

fn sanitize_command_identifier(value: &str) -> String {
    let mut out = String::new();
    let mut previous_separator = false;
    for ch in value.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
            previous_separator = false;
        } else if !previous_separator {
            out.push('_');
            previous_separator = true;
        }
    }
    let sanitized = out.trim_matches('_').to_string();
    if sanitized.is_empty() {
        "command".to_string()
    } else {
        sanitized
    }
}

fn collect_input_commands(ast: &AstOutput) -> BTreeMap<String, InputCommandSpec> {
    let mut commands = BTreeMap::new();
    for script in &ast.logic_scripts {
        collect_input_commands_from_ops(&script.ops, &mut commands);
    }
    commands
}

fn collect_input_commands_from_ops(
    ops: &[LogicOp],
    commands: &mut BTreeMap<String, InputCommandSpec>,
) {
    for op in ops {
        match op {
            LogicOp::SourceMapped { op, .. } => {
                collect_input_commands_from_ops(std::slice::from_ref(op.as_ref()), commands);
            }
            LogicOp::ConditionBool {
                condition,
                if_true,
                if_false,
            } => {
                collect_input_command_from_bool(condition, commands);
                collect_input_commands_from_ops(if_true, commands);
                collect_input_commands_from_ops(if_false, commands);
            }
            LogicOp::WhileLoop {
                condition,
                body,
                done,
            } => {
                collect_input_command_from_bool(condition, commands);
                collect_input_commands_from_ops(body, commands);
                collect_input_commands_from_ops(done, commands);
            }
            LogicOp::ConditionOverlap {
                if_true, if_false, ..
            } => {
                collect_input_commands_from_ops(if_true, commands);
                collect_input_commands_from_ops(if_false, commands);
            }
            LogicOp::ForLoop { body, done, .. } => {
                collect_input_commands_from_ops(body, commands);
                collect_input_commands_from_ops(done, commands);
            }
            LogicOp::TimelineSequence { slots, .. } => {
                for slot in slots {
                    collect_input_commands_from_ops(&slot.actions, commands);
                }
            }
            LogicOp::HardwareBudgetCheck { if_ok, if_warn, .. } => {
                collect_input_commands_from_ops(if_ok, commands);
                collect_input_commands_from_ops(if_warn, commands);
            }
            LogicOp::StateMachine { states, .. } => {
                for state in states {
                    collect_input_commands_from_ops(&state.body, commands);
                    for transition in &state.transitions {
                        collect_input_command_from_bool(&transition.condition, commands);
                        collect_input_commands_from_ops(&transition.if_matched, commands);
                        collect_input_commands_from_ops(&transition.if_unmatched, commands);
                    }
                }
            }
            LogicOp::HardwareEvent { ops, .. } => {
                collect_input_commands_from_ops(ops, commands);
            }
            _ => {}
        }
    }
}

fn collect_input_command_from_bool(
    expr: &LogicBoolExpr,
    commands: &mut BTreeMap<String, InputCommandSpec>,
) {
    match expr {
        LogicBoolExpr::InputCommand {
            command_id,
            notation,
            pad,
            unsupported_tokens,
            ..
        } => {
            commands
                .entry(command_id.clone())
                .or_insert_with(|| InputCommandSpec {
                    id: command_id.clone(),
                    notation: notation.clone(),
                    pad: pad.clone(),
                    unsupported_tokens: unsupported_tokens.clone(),
                });
        }
        LogicBoolExpr::Not(value) => collect_input_command_from_bool(value, commands),
        LogicBoolExpr::And { left, right, .. } => {
            collect_input_command_from_bool(left, commands);
            collect_input_command_from_bool(right, commands);
        }
        _ => {}
    }
}

/// Bloqueia o build para semantica que o compilador nao sabe traduzir, em vez
/// de emitir C aproximado. Mesmo contrato dos tokens de `input_command`.
fn render_unsupported_semantics(
    out: &mut String,
    unsupported: &[crate::compiler::ast_generator::UnsupportedSemantic],
) {
    for item in unsupported {
        out.push_str(&format!(
            "#error \"logic_math/condition_compare node '{}': {}\"\n",
            item.node_id, item.reason
        ));
    }
}

fn render_input_command_runtime(out: &mut String, commands: &BTreeMap<String, InputCommandSpec>) {
    out.push_str(
        "typedef struct { u8 direction; u16 buttons; } RdsInputCommandStep;\n\
         #define RDS_INPUT_HISTORY 32\n\
         static u8 rds_input_directions[RDS_INPUT_HISTORY];\n\
         static u16 rds_input_buttons[RDS_INPUT_HISTORY];\n\
         static u8 rds_input_cursor = 0;\n\
         static u8 rds_input_direction_from_buttons(u16 buttons) {\n\
             u8 left = (buttons & BUTTON_LEFT) != 0;\n\
             u8 right = (buttons & BUTTON_RIGHT) != 0;\n\
             u8 up = (buttons & BUTTON_UP) != 0;\n\
             u8 down = (buttons & BUTTON_DOWN) != 0;\n\
             if (down && left) return 1;\n\
             if (down && right) return 3;\n\
             if (up && left) return 7;\n\
             if (up && right) return 9;\n\
             if (down) return 2;\n\
             if (left) return 4;\n\
             if (right) return 6;\n\
             if (up) return 8;\n\
             return 5;\n\
         }\n\
         static void rds_input_push_frame(u16 buttons) {\n\
             rds_input_directions[rds_input_cursor] = rds_input_direction_from_buttons(buttons);\n\
             rds_input_buttons[rds_input_cursor] = buttons;\n\
             rds_input_cursor = (rds_input_cursor + 1) % RDS_INPUT_HISTORY;\n\
         }\n\
         static u8 rds_input_step_matches(const RdsInputCommandStep* step, u8 index) {\n\
             u8 direction_ok = (step->direction == 0) || (step->direction == rds_input_directions[index]);\n\
             u8 buttons_ok = (step->buttons == 0) || ((rds_input_buttons[index] & step->buttons) == step->buttons);\n\
             return direction_ok && buttons_ok;\n\
         }\n\
         static u8 rds_input_match_command(const RdsInputCommandStep* steps, u8 step_count, u8 max_frames) {\n\
             u8 matched = step_count;\n\
             u8 scanned = 0;\n\
             u8 cursor = rds_input_cursor;\n\
             if (step_count == 0) return FALSE;\n\
             while ((scanned < max_frames) && (scanned < RDS_INPUT_HISTORY) && (matched > 0)) {\n\
                 cursor = (cursor + RDS_INPUT_HISTORY - 1) % RDS_INPUT_HISTORY;\n\
                 if (rds_input_step_matches(&steps[matched - 1], cursor)) matched--;\n\
                 scanned++;\n\
             }\n\
             return matched == 0;\n\
         }\n"
    );

    for spec in commands.values() {
        let parsed = parse_command_notation(&spec.notation);
        let unsupported = if spec.unsupported_tokens.is_empty() {
            parsed.unsupported_tokens
        } else {
            spec.unsupported_tokens.clone()
        };
        if !unsupported.is_empty() {
            out.push_str(&format!(
                "#error \"Unsupported input_command tokens for {}: {}\"\n",
                spec.id,
                unsupported.join(", ")
            ));
            continue;
        }
        out.push_str(&format!(
            "static const RdsInputCommandStep rds_cmd_{}_steps[] = {{\n",
            sanitize_command_identifier(&spec.id)
        ));
        for step in parsed.steps {
            let button_mask = if step.buttons.is_empty() {
                "0".to_string()
            } else {
                step.buttons
                    .iter()
                    .map(|button| sgdk_button_mask(button).unwrap_or("BUTTON_A").to_string())
                    .collect::<Vec<_>>()
                    .join(" | ")
            };
            out.push_str(&format!(
                "    {{ {}, {} }},\n",
                step.direction.unwrap_or(0),
                button_mask
            ));
        }
        out.push_str("};\n");
    }
}

fn render_logic_scripts(out: &mut String, scripts: &[LogicScript], indent: usize) {
    for script in scripts {
        if matches!(script.ops.first(), Some(LogicOp::HardwareEvent { .. })) {
            continue;
        }
        render_logic_ops(out, &script.ops, indent);
    }
}

fn collect_hardware_event_scripts(ast: &AstOutput) -> Vec<(HardwareEventKind, Vec<LogicOp>)> {
    ast.logic_scripts
        .iter()
        .filter_map(|script| match script.ops.first() {
            Some(LogicOp::HardwareEvent { event, ops }) => Some((*event, ops.clone())),
            _ => None,
        })
        .collect()
}

fn sgdk_event_handler_name(event: HardwareEventKind) -> &'static str {
    match event {
        HardwareEventKind::VBlank => "retro_on_vblank",
        HardwareEventKind::HBlank => "retro_on_hblank",
        HardwareEventKind::DmaDone => "retro_on_dma_done",
    }
}

fn render_sgdk_hardware_event_handlers(
    out: &mut String,
    scripts: &[(HardwareEventKind, Vec<LogicOp>)],
) {
    for kind in [
        HardwareEventKind::VBlank,
        HardwareEventKind::HBlank,
        HardwareEventKind::DmaDone,
    ] {
        let mut handlers = scripts
            .iter()
            .filter(|(event, _)| *event == kind)
            .peekable();
        if handlers.peek().is_none() {
            continue;
        }
        out.push_str(&format!(
            "static void {}(void) {{\n",
            sgdk_event_handler_name(kind)
        ));
        for (_, ops) in handlers {
            // Each graph can declare the same local names.
            out.push_str("    {\n");
            render_logic_ops(out, ops, 8);
            out.push_str("    }\n");
        }
        out.push_str("}\n");
    }
}

fn render_logic_ops(out: &mut String, ops: &[LogicOp], indent: usize) {
    let indent_str = " ".repeat(indent);
    let nested_indent = indent + 4;

    for op in ops {
        match op {
            LogicOp::SourceMapped {
                graph_sha256,
                instance_id,
                node_id,
                semantic_stage,
                op,
            } => {
                out.push_str(&format!(
                    "{indent}{}\n",
                    begin_marker(graph_sha256, instance_id, node_id, semantic_stage),
                    indent = indent_str
                ));
                render_logic_ops(out, std::slice::from_ref(op.as_ref()), indent);
                out.push_str(&format!(
                    "{indent}{}\n",
                    end_marker(graph_sha256, instance_id, node_id),
                    indent = indent_str
                ));
            }
            LogicOp::RawC { code } => {
                out.push_str(&crate::compiler::code_binding::indent_code_block(
                    code,
                    &indent_str,
                ));
            }
            LogicOp::MoveSprite {
                target_var,
                dx,
                dy,
                face,
            } => {
                if *face && *dx != 0 {
                    // JV10: orientacao pelo flip H de hardware; caixas/colisao nao mudam.
                    out.push_str(&format!(
                        "{indent_str}if ({target_var}) SPR_setHFlip({target_var}, {});\n",
                        if *dx < 0 { "TRUE" } else { "FALSE" }
                    ));
                }
                let wall_body = WALL_BODIES.with(|bodies| bodies.borrow().get(target_var).copied());
                match wall_body {
                    Some((width, height)) if *dx != 0 => out.push_str(&format!(
                        "{indent}if (!rds_hits_wall({target}_x + {dx}, {target}_y, {width}, {height}, {dx})) {{ {target}_x += {dx}; }}\n{indent}{target}_y += {dy};\n",
                        indent = indent_str,
                        target = target_var,
                    )),
                    _ => out.push_str(&format!(
                        "{indent}{target}_x += {dx}; {target}_y += {dy};\n",
                        indent = indent_str,
                        target = target_var,
                        dx = dx,
                        dy = dy
                    )),
                }
                out.push_str(&format!(
                    "{indent}SPR_setPosition({target}, {target}_x, {target}_y);\n",
                    indent = indent_str,
                    target = target_var
                ));
            }
            LogicOp::SetSpritePosition { target_var, x, y } => {
                let x_expr = render_math_expr(x);
                let y_expr = render_math_expr(y);
                out.push_str(&format!(
                    "{indent}{target}_x = {x_expr};\n",
                    indent = indent_str,
                    target = target_var,
                    x_expr = x_expr
                ));
                out.push_str(&format!(
                    "{indent}{target}_y = {y_expr};\n",
                    indent = indent_str,
                    target = target_var,
                    y_expr = y_expr
                ));
                out.push_str(&format!(
                    "{indent}SPR_setPosition({target}, {target}_x, {target}_y);\n",
                    indent = indent_str,
                    target = target_var
                ));
            }
            LogicOp::MugenProgramStep { target_var, .. } => {
                out.push_str(&format!(
                    "{indent}rds_mc_{target_var}_step();\n",
                    indent = indent_str
                ));
            }
            LogicOp::MugenSetVelocityX { target_var, vx_q8 } => {
                out.push_str(&format!(
                    "{indent}rds_mugen_{target_var}_vx = {vx_q8};\n",
                    indent = indent_str
                ));
            }
            LogicOp::AuthoredStrike { strike_id, .. } => {
                // Arma a verificacao deste quadro; o teste de caixas roda depois dos ticks MUGEN.
                out.push_str(&format!(
                    "{indent}rds_strike_{strike_id}_enabled = 1;\n",
                    indent = indent_str
                ));
            }
            LogicOp::PalettePulse {
                swap_id,
                strike_id: None,
                ..
            } => {
                out.push_str(&format!(
                    "{indent_str}rds_palswap_{swap_id}_requested = TRUE;\n"
                ));
            }
            LogicOp::PalettePulse { .. } => {
                // O plano de paletas emite a observação dos acertos do golpe.
            }
            LogicOp::SetVelocity {
                target_name,
                vx,
                vy,
                runtime_var,
            } => {
                let runtime_var = runtime_var
                    .clone()
                    .unwrap_or_else(|| sprite_runtime_var(target_name));
                out.push_str(&format!(
                    "{indent}{runtime_var}_vel_x = {vx};\n",
                    indent = indent_str,
                    runtime_var = runtime_var,
                    vx = render_math_expr(vx)
                ));
                out.push_str(&format!(
                    "{indent}{runtime_var}_vel_y = {vy};\n",
                    indent = indent_str,
                    runtime_var = runtime_var,
                    vy = render_math_expr(vy)
                ));
                out.push_str(&format!(
                    "{indent}logic_var_{target}_vx = {vx};\n",
                    indent = indent_str,
                    target = target_name,
                    vx = render_math_expr(vx)
                ));
                out.push_str(&format!(
                    "{indent}logic_var_{target}_vy = {vy};\n",
                    indent = indent_str,
                    target = target_name,
                    vy = render_math_expr(vy)
                ));
            }
            LogicOp::SetAnimationState {
                target_var,
                anim_index,
            } => {
                out.push_str(&format!(
                    "{indent}SPR_setAnim({target}, {anim_index});\n",
                    indent = indent_str,
                    target = target_var,
                    anim_index = anim_index
                ));
            }
            LogicOp::SetTile { layer, tile, x, y } => {
                let plane = sgdk_scroll_plane(layer);
                // Banco do tilemap desenhado nesse plano (plano de paletas); sem plano, PAL0.
                let bank = PALETTE.with(|p| {
                    let p = p.borrow();
                    let p = p.as_ref()?;
                    p.tilemap_entities
                        .iter()
                        .enumerate()
                        .find(|(i, _)| {
                            TILEMAP_PLANES
                                .with(|planes| planes.borrow().get(*i).copied() == Some(plane))
                        })
                        .and_then(|(_, e)| p.plan.entity_banks.get(e).copied())
                });
                out.push_str(&format!(
                    "{indent}VDP_setTileMapXY({layer}, TILE_ATTR_FULL({pal}, FALSE, FALSE, FALSE, {tile}), {x}, {y});\n",
                    indent = indent_str,
                    pal = bank.map(|b| palette_const(b as u8)).unwrap_or_else(|| "PAL0".to_string()),
                    layer = plane,
                    tile = render_math_expr(tile),
                    x = render_math_expr(x),
                    y = render_math_expr(y)
                ));
            }
            LogicOp::CameraControl {
                target_index,
                action,
                frames,
                x,
                y,
                error,
                ..
            } => {
                if error.is_none() {
                    out.push_str(&format!("{indent_str}rds_visual_camera_control({target_index}, {action}, {frames}, {x}, {y});\n"));
                }
            }
            LogicOp::CameraFollow {
                target_var,
                offset_x,
                offset_y,
            } => {
                // Canto superior esquerdo da camera = alvo + deslocamento autoral (mesma intencao dos
                // grafos existentes, ex. -160 para centralizar), limitado ao mundo; os planos rolam
                // -camera e os sprites sao desenhados em mundo - camera.
                out.push_str(&format!(
                    "{indent}{{ s32 cx = (s32)({}); s32 cy = (s32)({}); if (cx > RDS_CAMERA_MAX_X) cx = RDS_CAMERA_MAX_X; if (cy > RDS_CAMERA_MAX_Y) cy = RDS_CAMERA_MAX_Y; if (cx < 0) cx = 0; if (cy < 0) cy = 0; rds_camera_x = (s16)cx; rds_camera_y = (s16)cy; }}\n",
                    camera_axis_expr(target_var, "x", *offset_x),
                    camera_axis_expr(target_var, "y", *offset_y),
                    indent = indent_str
                ));
                out.push_str(&format!(
                    "{indent}rds_camera_apply_scroll();\n",
                    indent = indent_str
                ));
            }
            LogicOp::ShowSprite { target_var, x, y } => {
                out.push_str(&format!(
                    "{indent}SPR_setPosition({target}, {x}, {y});\n",
                    indent = indent_str,
                    target = target_var,
                    x = render_math_expr(x),
                    y = render_math_expr(y)
                ));
                out.push_str(&format!(
                    "{indent}SPR_setVisibility({target}, VISIBLE);\n",
                    indent = indent_str,
                    target = target_var
                ));
            }
            LogicOp::PathControl { path_id, on } => {
                out.push_str(&format!(
                    "{indent_str}rds_path_{path_id}_on = {};\n",
                    u8::from(*on)
                ));
            }
            LogicOp::HideSprite { target_var } => {
                out.push_str(&format!(
                    "{indent}SPR_setVisibility({target}, HIDDEN);\n",
                    indent = indent_str,
                    target = target_var
                ));
            }
            LogicOp::ConditionOverlap {
                left,
                right,
                if_true,
                if_false,
            } => {
                out.push_str(&format!(
                    "{indent}if (retro_aabb_intersects({left_x}, {left_y}, {left_w}, {left_h}, {right_x}, {right_y}, {right_w}, {right_h})) {{\n",
                    indent = indent_str,
                    left_x = logic_x_expr(left),
                    left_y = logic_y_expr(left),
                    left_w = left.width,
                    left_h = left.height,
                    right_x = logic_x_expr(right),
                    right_y = logic_y_expr(right),
                    right_w = right.width,
                    right_h = right.height
                ));
                render_logic_ops(out, if_true, nested_indent);
                if if_false.is_empty() {
                    out.push_str(&format!("{}}}\n", indent_str));
                } else {
                    out.push_str(&format!("{}}} else {{\n", indent_str));
                    render_logic_ops(out, if_false, nested_indent);
                    out.push_str(&format!("{}}}\n", indent_str));
                }
            }
            LogicOp::ConditionBool {
                condition,
                if_true,
                if_false,
            } => {
                let condition_expr = render_bool_expr(out, condition, indent);
                out.push_str(&format!(
                    "{indent}if ({condition}) {{\n",
                    indent = indent_str,
                    condition = condition_expr
                ));
                render_logic_ops(out, if_true, nested_indent);
                if if_false.is_empty() {
                    out.push_str(&format!("{}}}\n", indent_str));
                } else {
                    out.push_str(&format!("{}}} else {{\n", indent_str));
                    render_logic_ops(out, if_false, nested_indent);
                    out.push_str(&format!("{}}}\n", indent_str));
                }
            }
            LogicOp::PlaySound { sfx } => {
                out.push_str(&format!(
                    // XGM (v1) only accepts SOUND_PCM_CH1..CH4; CH_AUTO is an XGM2/DPCM2 value and
                    // makes the call a silent no-op. CH1 is left to the music.
                    "{indent}XGM_startPlayPCM(SFX_{sfx}, 1, SOUND_PCM_CH2);\n",
                    indent = indent_str,
                    sfx = sfx.to_uppercase()
                ));
            }
            LogicOp::PlayMusic {
                action,
                track,
                fade_ms,
            } => match action.as_str() {
                "stop" => {
                    out.push_str(&format!(
                        "{indent}XGM_stopPlay(); /* fade_ms: {fade_ms} - suporte futuro */\n",
                        indent = indent_str,
                        fade_ms = fade_ms,
                    ));
                }
                _ => {
                    // Idempotent: a play node reached every frame must not restart the track.
                    out.push_str(&format!(
                        "{indent}if (rds_music_current != {track} || !XGM_isPlaying()) {{ XGM_startPlay({track}); rds_music_current = {track}; }} /* fade_ms: {fade_ms} - suporte futuro */\n",
                        indent = indent_str,
                        track = track,
                        fade_ms = fade_ms,
                    ));
                }
            },
            LogicOp::SetVar { var_name, value } => {
                let value_expr = render_math_expr(value);
                out.push_str(&format!(
                    "{indent}logic_var_{var_name} = {value_expr};\n",
                    indent = indent_str,
                    var_name = var_name,
                    value_expr = value_expr
                ));
            }
            LogicOp::RomAddQWord {
                var_name,
                immediate,
            } => {
                out.push_str(&format!(
                    "{indent}{{ u16 rds_rom_word_before = (u16)logic_var_{var_name}; u16 rds_rom_word_result = (u16)(rds_rom_word_before + {immediate}); logic_var_{var_name} = (logic_var_{var_name} & ~0xFFFF) | rds_rom_word_result; logic_var_{var_name}_n = (rds_rom_word_result & 0x8000) != 0; logic_var_{var_name}_z = rds_rom_word_result == 0; logic_var_{var_name}_v = (rds_rom_word_before == 0x7FFF); logic_var_{var_name}_c = (rds_rom_word_before > (u16)(0xFFFF - {immediate})); logic_var_{var_name}_x = logic_var_{var_name}_c; }}\n",
                    indent = indent_str,
                    var_name = var_name,
                    immediate = immediate
                ));
            }
            LogicOp::RomBranchCompareWord {
                input_var,
                bias,
                threshold,
                result_var,
            } => {
                out.push_str(&format!(
                    "{indent}{{ u16 rds_branch_arithmetic = (u16)((u16)logic_var_{input_var} + {bias}); logic_var_{result_var} = ((s16)rds_branch_arithmetic >= (s16){threshold}) ? 1 : 0; *rds_branch_recovery_result = (u16)logic_var_{result_var}; }}\n",
                    indent = indent_str,
                    input_var = input_var,
                    bias = bias,
                    threshold = threshold,
                    result_var = result_var,
                ));
            }
            LogicOp::WhileLoop {
                condition,
                body,
                done,
            } => {
                let condition_expr = render_bool_expr(out, condition, indent);
                out.push_str(&format!(
                    "{indent}while ({condition}) {{\n",
                    indent = indent_str,
                    condition = condition_expr
                ));
                render_logic_ops(out, body, indent + 4);
                out.push_str(&format!("{indent}}}\n", indent = indent_str));
                render_logic_ops(out, done, indent);
            }
            LogicOp::ForLoop {
                loop_var,
                count,
                body,
                done,
            } => {
                let count_expr = render_math_expr(count);
                out.push_str(&format!(
                    "{indent}for (s16 {loop_var} = 0; {loop_var} < {count}; {loop_var}++) {{\n",
                    indent = indent_str,
                    loop_var = loop_var,
                    count = count_expr
                ));
                render_logic_ops(out, body, indent + 4);
                out.push_str(&format!("{indent}}}\n", indent = indent_str));
                render_logic_ops(out, done, indent);
            }
            LogicOp::TimelineSequence {
                counter_var,
                slots,
                triggered,
            } => {
                if *triggered {
                    out.push_str(&format!("{indent_str}rds_{counter_var}_request = 1;\n"));
                } else {
                    render_timeline_sequence(out, counter_var, slots, indent);
                }
            }
            LogicOp::HardwareBudgetCheck {
                vram_kb,
                sprites,
                scanline_sprites,
                if_ok,
                if_warn,
            } => {
                out.push_str(&format!(
                    "{indent}// Hardware budget check: VRAM {vram_kb}KB, sprites {sprites}, sprites/scanline {scanline_sprites}\n",
                    indent = indent_str,
                    vram_kb = vram_kb,
                    sprites = sprites,
                    scanline_sprites = scanline_sprites
                ));
                render_logic_ops(out, if_ok, indent);
                if !if_warn.is_empty() {
                    out.push_str(&format!(
                        "{indent}// Hardware budget warning branch\n",
                        indent = indent_str
                    ));
                    render_logic_ops(out, if_warn, indent);
                }
            }
            LogicOp::HardwareEvent { ops, .. } => {
                render_logic_ops(out, ops, indent);
            }
            LogicOp::StateMachine {
                machine_var,
                states,
            } => {
                render_fsm_states(out, machine_var, states, indent);
            }
            LogicOp::SourceBridgeError {
                gap,
                source_file,
                source_line,
            } => {
                out.push_str(&format!(
                    "#error \"Source Bridge blocks codegen: {gap} at {source_file}:{source_line}. Enable bridge compatibility mode or replace with native nodes.\"\n",
                ));
            }
        }
    }
}

fn sprite_runtime_var(target_name: &str) -> String {
    let target = target_name
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() || character == '_' {
                character.to_ascii_lowercase()
            } else {
                '_'
            }
        })
        .collect::<String>();
    if target.starts_with("spr_") {
        target
    } else {
        format!("spr_{target}")
    }
}

fn collect_logic_velocity_targets(ast: &AstOutput) -> std::collections::BTreeSet<String> {
    let mut targets = std::collections::BTreeSet::new();
    for script in &ast.logic_scripts {
        collect_logic_velocity_targets_from_ops(&script.ops, &mut targets);
    }
    targets
}

fn collect_logic_velocity_targets_from_ops(
    ops: &[LogicOp],
    targets: &mut std::collections::BTreeSet<String>,
) {
    for op in ops {
        match op {
            LogicOp::SourceMapped { op, .. } => {
                collect_logic_velocity_targets_from_ops(std::slice::from_ref(op.as_ref()), targets);
            }
            LogicOp::MugenSetVelocityX { .. }
            | LogicOp::MugenProgramStep { .. }
            | LogicOp::AuthoredStrike { .. }
            | LogicOp::PalettePulse { .. } => {}
            LogicOp::SetVelocity {
                target_name,
                runtime_var,
                ..
            } => {
                targets.insert(
                    runtime_var
                        .clone()
                        .unwrap_or_else(|| sprite_runtime_var(target_name)),
                );
            }
            LogicOp::ConditionOverlap {
                if_true, if_false, ..
            }
            | LogicOp::ConditionBool {
                if_true, if_false, ..
            } => {
                collect_logic_velocity_targets_from_ops(if_true, targets);
                collect_logic_velocity_targets_from_ops(if_false, targets);
            }
            LogicOp::WhileLoop { body, done, .. } | LogicOp::ForLoop { body, done, .. } => {
                collect_logic_velocity_targets_from_ops(body, targets);
                collect_logic_velocity_targets_from_ops(done, targets);
            }
            LogicOp::TimelineSequence { slots, .. } => {
                for slot in slots {
                    collect_logic_velocity_targets_from_ops(&slot.actions, targets);
                }
            }
            LogicOp::HardwareBudgetCheck { if_ok, if_warn, .. } => {
                collect_logic_velocity_targets_from_ops(if_ok, targets);
                collect_logic_velocity_targets_from_ops(if_warn, targets);
            }
            LogicOp::HardwareEvent { ops, .. } => {
                collect_logic_velocity_targets_from_ops(ops, targets);
            }
            LogicOp::StateMachine { states, .. } => {
                for state in states {
                    collect_logic_velocity_targets_from_ops(&state.body, targets);
                    for transition in &state.transitions {
                        collect_logic_velocity_targets_from_ops(&transition.if_matched, targets);
                        collect_logic_velocity_targets_from_ops(&transition.if_unmatched, targets);
                    }
                }
            }
            LogicOp::SetSpritePosition { .. }
            | LogicOp::MoveSprite { .. }
            | LogicOp::SetAnimationState { .. }
            | LogicOp::SetTile { .. }
            | LogicOp::CameraFollow { .. }
            | LogicOp::CameraControl { .. }
            | LogicOp::ShowSprite { .. }
            | LogicOp::HideSprite { .. }
            | LogicOp::PathControl { .. }
            | LogicOp::SetVar { .. }
            | LogicOp::RomAddQWord { .. }
            | LogicOp::RomBranchCompareWord { .. }
            | LogicOp::PlaySound { .. }
            | LogicOp::PlayMusic { .. }
            | LogicOp::RawC { .. }
            | LogicOp::SourceBridgeError { .. } => {}
        }
    }
}

fn triggered_timelines(
    scripts: &[LogicScript],
) -> std::collections::BTreeMap<&str, &[LogicTimelineSlot]> {
    fn walk<'a>(
        ops: &'a [LogicOp],
        found: &mut std::collections::BTreeMap<&'a str, &'a [LogicTimelineSlot]>,
    ) {
        for op in ops {
            match op {
                LogicOp::SourceMapped { op, .. } => walk(std::slice::from_ref(op.as_ref()), found),
                LogicOp::TimelineSequence {
                    counter_var,
                    slots,
                    triggered,
                } => {
                    if *triggered {
                        found.entry(counter_var).or_insert(slots);
                    }
                    for slot in slots {
                        walk(&slot.actions, found);
                    }
                }
                LogicOp::ConditionOverlap {
                    if_true, if_false, ..
                }
                | LogicOp::ConditionBool {
                    if_true, if_false, ..
                } => {
                    walk(if_true, found);
                    walk(if_false, found);
                }
                LogicOp::WhileLoop { body, done, .. } | LogicOp::ForLoop { body, done, .. } => {
                    walk(body, found);
                    walk(done, found);
                }
                LogicOp::HardwareBudgetCheck { if_ok, if_warn, .. } => {
                    walk(if_ok, found);
                    walk(if_warn, found);
                }
                LogicOp::HardwareEvent { ops, .. } => walk(ops, found),
                LogicOp::StateMachine { states, .. } => {
                    for state in states {
                        walk(&state.body, found);
                        for t in &state.transitions {
                            walk(&t.if_matched, found);
                            walk(&t.if_unmatched, found);
                        }
                    }
                }
                _ => {}
            }
        }
    }
    let mut found = std::collections::BTreeMap::new();
    for script in scripts {
        walk(&script.ops, &mut found);
    }
    found
}

fn render_triggered_timelines(out: &mut String, scripts: &[LogicScript]) {
    for (name, slots) in triggered_timelines(scripts) {
        let last = slots.last().map_or(0, |slot| slot.delay_frames);
        out.push_str(&format!(
            "        if (rds_{name}_request && !rds_{name}_previous) {{ rds_{name}_running = 1; logic_var_{name} = 0; }}\n\
             \x20       rds_{name}_previous = rds_{name}_request; rds_{name}_request = 0;\n\
             \x20       if (rds_{name}_running) {{\n"
        ));
        render_timeline_slots(out, name, slots, 12);
        out.push_str(&format!(
            "            if (logic_var_{name}++ >= {last}) rds_{name}_running = 0;\n        }}\n"
        ));
    }
}

fn render_timeline_sequence(
    out: &mut String,
    counter_var: &str,
    slots: &[LogicTimelineSlot],
    indent: usize,
) {
    let indent_str = " ".repeat(indent);
    out.push_str(&format!(
        "{indent}logic_var_{counter}++;\n",
        indent = indent_str,
        counter = counter_var
    ));
    render_timeline_slots(out, counter_var, slots, indent);
}

fn render_timeline_slots(
    out: &mut String,
    counter_var: &str,
    slots: &[LogicTimelineSlot],
    indent: usize,
) {
    let indent_str = " ".repeat(indent);
    out.push_str(&format!(
        "{indent}switch (logic_var_{counter}) {{\n",
        indent = indent_str,
        counter = counter_var
    ));
    for group in slots.chunk_by(|left, right| left.delay_frames == right.delay_frames) {
        out.push_str(&format!(
            "{indent}case {delay}:\n",
            indent = " ".repeat(indent + 4),
            delay = group[0].delay_frames
        ));
        for slot in group {
            render_logic_ops(out, &slot.actions, indent + 8);
        }
        out.push_str(&format!(
            "{indent}break;\n",
            indent = " ".repeat(indent + 8)
        ));
    }
    out.push_str(&format!(
        "{indent}default:\n",
        indent = " ".repeat(indent + 4)
    ));
    out.push_str(&format!(
        "{indent}break;\n",
        indent = " ".repeat(indent + 8)
    ));
    out.push_str(&format!("{indent}}}\n", indent = indent_str));
}

fn render_fsm_states(out: &mut String, machine_var: &str, states: &[LogicFsmState], indent: usize) {
    let indent_str = " ".repeat(indent);

    for (index, state) in states.iter().enumerate() {
        let keyword = if index == 0 { "if" } else { "else if" };
        out.push_str(&format!(
            "{indent}{keyword} (logic_var_{machine_var} == {state_index}) {{\n",
            indent = indent_str,
            keyword = keyword,
            machine_var = machine_var,
            state_index = state.state_index
        ));
        render_logic_ops(out, &state.body, indent + 4);
        render_fsm_transitions(out, machine_var, &state.transitions, indent + 4);
        out.push_str(&format!("{indent}}}\n", indent = indent_str));
    }
}

fn render_fsm_transitions(
    out: &mut String,
    machine_var: &str,
    transitions: &[LogicFsmTransition],
    indent: usize,
) {
    let indent_str = " ".repeat(indent);

    for (index, transition) in transitions.iter().enumerate() {
        let keyword = if index == 0 { "if" } else { "else if" };
        let condition_expr = render_bool_expr(out, &transition.condition, indent);
        out.push_str(&format!(
            "{indent}{keyword} ({condition}) {{\n",
            indent = indent_str,
            keyword = keyword,
            condition = condition_expr
        ));
        out.push_str(&format!(
            "{inner}logic_var_{machine_var} = {target};\n",
            inner = " ".repeat(indent + 4),
            machine_var = machine_var,
            target = transition.target_index
        ));
        render_logic_ops(out, &transition.if_matched, indent + 4);
        if !transition.if_unmatched.is_empty() {
            out.push_str(&format!("{indent}}} else {{\n", indent = indent_str));
            render_logic_ops(out, &transition.if_unmatched, indent + 4);
        }
        out.push_str(&format!("{indent}}}\n", indent = indent_str));
    }
}

fn render_bool_expr(out: &mut String, expr: &LogicBoolExpr, indent: usize) -> String {
    match expr {
        LogicBoolExpr::Literal(value) => {
            if *value { "TRUE".to_string() } else { "FALSE".to_string() }
        }
        LogicBoolExpr::Input {
            pad,
            button,
            pressed,
        } => {
            let button_mask = sgdk_button_mask(button).unwrap_or("BUTTON_A");
            let port = sgdk_joypad_port(pad);
            if *pressed {
                // Rising edge: held now, released on the previous frame.
                format!(
                    "((JOY_readJoypad({port}) & {button_mask}) && !(rds_joy_prev_{suffix} & {button_mask}))",
                    suffix = pad_suffix(port)
                )
            } else {
                format!("(JOY_readJoypad({}) & {})", port, button_mask)
            }
        }
        LogicBoolExpr::InputCommand {
            command_id,
            notation,
            max_frames,
            unsupported_tokens,
            ..
        } => {
            let parsed = parse_command_notation(notation);
            let unsupported = if unsupported_tokens.is_empty() {
                parsed.unsupported_tokens
            } else {
                unsupported_tokens.clone()
            };
            if !unsupported.is_empty() {
                out.push_str(&format!(
                    "{}#error \"Unsupported input_command tokens for {}: {}\"\n",
                    " ".repeat(indent),
                    command_id,
                    unsupported.join(", ")
                ));
                "FALSE".to_string()
            } else {
                format!(
                    "rds_input_match_command(rds_cmd_{}_steps, {}, {})",
                    sanitize_command_identifier(command_id),
                    parsed.steps.len(),
                    max_frames
                )
            }
        }
        LogicBoolExpr::Grounded { var_name } => format!("({var_name}_on_ground)"),
        LogicBoolExpr::Crushed { var_name } => format!("(rds_path_crushed_{var_name})"),
        LogicBoolExpr::SpriteAnimDone { var_name } => format!("rds_anim_done_{var_name}()"),
        LogicBoolExpr::Overlap { left, right } => format!(
            "retro_aabb_intersects({left_x}, {left_y}, {left_w}, {left_h}, {right_x}, {right_y}, {right_w}, {right_h})",
            left_x = logic_x_expr(left),
            left_y = logic_y_expr(left),
            left_w = left.width,
            left_h = left.height,
            right_x = logic_x_expr(right),
            right_y = logic_y_expr(right),
            right_w = right.width,
            right_h = right.height
        ),
        LogicBoolExpr::Not(value) => format!("!({})", render_bool_expr(out, value, indent)),
        LogicBoolExpr::And {
            result_name,
            left,
            right,
        } => {
            let left_expr = render_bool_expr(out, left, indent);
            let right_expr = render_bool_expr(out, right, indent);
            let indent_str = " ".repeat(indent);
            out.push_str(&format!(
                "{indent}u8 {result_name} = ({left} && {right});\n",
                indent = indent_str,
                result_name = result_name,
                left = left_expr,
                right = right_expr
            ));
            result_name.clone()
        }
        LogicBoolExpr::Compare { op, left, right } => {
            let left_expr = render_math_expr(left);
            let right_expr = render_math_expr(right);
            let op_str = match op {
                CompareOp::Eq => "==",
                CompareOp::Neq => "!=",
                CompareOp::Gt => ">",
                CompareOp::Gte => ">=",
                CompareOp::Lt => "<",
                CompareOp::Lte => "<=",
            };
            format!("({left_expr} {op_str} {right_expr})")
        }
        // Placeholder: o `#error` correspondente ja bloqueou o build.
        LogicBoolExpr::Unsupported { .. } => "FALSE".to_string(),
    }
}

fn render_math_expr(expr: &LogicMathExpr) -> String {
    match expr {
        LogicMathExpr::Literal(val) => val.to_string(),
        LogicMathExpr::Var(name) => format!("logic_var_{}", name),
        LogicMathExpr::Add(left, right) => {
            format!("({} + {})", render_math_expr(left), render_math_expr(right))
        }
        LogicMathExpr::Sub(left, right) => {
            format!("({} - {})", render_math_expr(left), render_math_expr(right))
        }
        LogicMathExpr::Mul(left, right) => {
            format!("({} * {})", render_math_expr(left), render_math_expr(right))
        }
        LogicMathExpr::Div(left, right) => {
            format!("({} / {})", render_math_expr(left), render_math_expr(right))
        }
        // Placeholder: o build ja foi bloqueado pelo `#error` correspondente,
        // entao este valor nunca chega a uma ROM.
        LogicMathExpr::Unsupported { .. } => "0".to_string(),
    }
}

fn render_wave_band_definitions(
    out: &mut String,
    wave: &crate::ugdm::entities::RetroFXWaveBand,
    plane: &str,
    screen_height: u32,
) {
    let dma_bytes = screen_height * 4;
    let first = wave.first_line;
    let end = wave.last_line + 1;
    let phase = wave.phase;
    let offsets = (first..end)
        .map(|line| {
            let phase = u32::from(line - first) * 256 / u32::from(wave.wavelength);
            (phase % 256).to_string()
        })
        .collect::<Vec<_>>()
        .join(",");
    let samples = (0..32)
        .map(|index| {
            let angle = f64::from(index) * std::f64::consts::TAU / 32.0;
            (angle.sin() * f64::from(wave.amplitude))
                .round()
                .to_string()
        })
        .collect::<Vec<_>>()
        .join(",");
    out.push_str(&format!(
        r#"// RetroFX wave: {dma_bytes} B per frame for both line tables.
static u8 rds_wave_phase = {phase};
static const u8 rds_wave_offsets[] = {{{offsets}}};
static const s8 rds_wave_samples[32] = {{{samples}}};
static s16 rds_wave_a[{screen_height}], rds_wave_b[{screen_height}];
static void rds_wave_scroll(VDPPlane plane, s16 base) {{
    s16 *table = plane == BG_A ? rds_wave_a : rds_wave_b;
    for (u16 y = 0; y < {screen_height}; y++) table[y] = base;
    if (plane == {plane}) {{
        for (u16 y = {first}; y < {end}; y++) {{
            const u8 index = (u8)(rds_wave_phase + rds_wave_offsets[y - {first}]) >> 3;
            table[y] += rds_wave_samples[index];
        }}
    }}
    VDP_setHorizontalScrollLine(plane, 0, table, {screen_height}, DMA_QUEUE);
}}
"#
    ));
}

// Extend the final name table once (after painting and priority overrides). A
// 40x28 scene otherwise exposes 24 empty columns as its 64x32 plane scrolls.
fn render_scroll_padding(out: &mut String, plane: &str, asset: &TilemapAsset, size: (u16, u16)) {
    let (width, height) = (u32::from(size.0), u32::from(size.1));
    let (mut x, mut y) = (asset.map_width, asset.map_height);
    if x == 0 || y == 0 || x > width || y > height {
        return;
    }
    while x < width {
        let bytes = x.min(width - x) * 2;
        out.push_str(&format!(
            "    for (u16 row = 0; row < {y}; ++row) {{
        VDP_waitDMACompletion();
        DMA_doVRamCopy(VDP_getPlaneAddress({plane}, 0, row), VDP_getPlaneAddress({plane}, {x}, row), {bytes}, 1);
    }}
"
        ));
        x *= 2;
    }
    while y < height {
        let bytes = y.min(height - y) * width * 2;
        out.push_str(&format!(
            "    VDP_waitDMACompletion();
    DMA_doVRamCopy(VDP_getPlaneAddress({plane}, 0, 0), VDP_getPlaneAddress({plane}, 0, {y}), {bytes}, 1);
"
        ));
        y *= 2;
    }
    out.push_str(
        "    VDP_waitDMACompletion();
    VDP_setAutoInc(2);
",
    );
}

fn render_retrofx_frame(
    out: &mut String,
    parallax_layers: &[ParallaxLayerConfig],
    columns: &[ParallaxLayerConfig],
    raster_lines: &[RasterLineConfig],
    video: MdVideoProfile,
    linked_plane: Option<&str>,
    camera_follow: bool,
) {
    let screen_height = video.height as usize;
    if parallax_layers.is_empty() && raster_lines.is_empty() && columns.is_empty() {
        return;
    }

    let indent_str = "        ";
    let plane = linked_plane.unwrap_or("BG_A");
    let follow = linked_plane.is_some() && camera_follow;
    let base_x = if follow { " - rds_camera_x" } else { "" };
    let base_y = if follow { " + rds_camera_y" } else { "" };
    for (index, layer) in parallax_layers.iter().enumerate() {
        out.push_str(&format!(
            "{indent}retro_parallax_offset_{index}_x += {speed_x};\n",
            indent = indent_str,
            index = index,
            speed_x = layer.speed_x
        ));
        out.push_str(&format!(
            "{indent}retro_parallax_offset_{index}_y += {speed_y};\n",
            indent = indent_str,
            index = index,
            speed_y = layer.speed_y
        ));
    }

    out.push_str(&format!(
        "{indent}for (u16 retro_line = 0; retro_line < {screen_height}; retro_line++) {{\n",
        indent = indent_str
    ));
    out.push_str(&format!(
        "{indent}    retro_hscroll_table[retro_line] = 0{base_x};\n",
        indent = indent_str
    ));
    for (index, _) in parallax_layers.iter().enumerate() {
        let start = (index * screen_height) / parallax_layers.len();
        let end = ((index + 1) * screen_height) / parallax_layers.len();
        out.push_str(&format!(
            "{indent}    if (retro_line >= {start} && retro_line < {end}) retro_hscroll_table[retro_line] = -retro_parallax_offset_{index}_x{base_x};\n",
            indent = indent_str,
            start = start,
            end = end,
            index = index
        ));
    }
    out.push_str(&format!("{indent}}}\n", indent = indent_str));

    for line in raster_lines {
        out.push_str(&format!(
            "{indent}retro_hscroll_table[{scanline}] += {offset_x};\n",
            indent = indent_str,
            scanline = line.scanline,
            offset_x = line.offset_x
        ));
    }

    // Queue both axes for the same VBlank. SGDK must copy the buffers now
    // because the other plane may reuse them before SYS_doVBlankProcess.
    let transfer = if columns.is_empty() {
        "DMA"
    } else {
        "DMA_QUEUE_COPY"
    };
    out.push_str(&format!(
        "{indent}VDP_setHorizontalScrollLine({plane}, 0, retro_hscroll_table, {screen_height}, {transfer});\n",
        indent = indent_str
    ));
    // VSRAM addresses pairs of tiles. Keep the existing plane Y as an additive offset.
    if !columns.is_empty() {
        let cells = video.width as usize / 16;
        let shared = if parallax_layers.is_empty() {
            ""
        } else {
            " + retro_parallax_offset_0_y"
        };
        let scale = if video.interlace == 2 { 2 } else { 1 };
        for (i, column) in columns.iter().enumerate() {
            let start = i * cells / columns.len();
            let end = (i + 1) * cells / columns.len();
            let speed = column.speed_y;
            out.push_str(&format!("        retro_column_{i} += {speed};\n        for (u16 c = {start}; c < {end}; ++c) retro_vscroll_table[c] = (retro_column_{i}{shared}{base_y}) * {scale};\n"));
        }
        out.push_str(&format!(
            "        VDP_setVerticalScrollTile({plane}, 0, retro_vscroll_table, {cells}, DMA_QUEUE_COPY);\n"
        ));
    } else if parallax_layers
        .first()
        .is_some_and(|layer| layer.speed_y != 0)
    {
        out.push_str(&format!(
            "{indent}VDP_setVerticalScroll({plane}, retro_parallax_offset_0_y{base_y});\n",
            indent = indent_str
        ));
    }
}

fn render_sound_id_macros(out: &mut String, ast: &AstOutput) {
    let sound_names = collect_sound_names(ast);
    if sound_names.is_empty() {
        return;
    }

    for (index, sound_name) in sound_names.iter().enumerate() {
        out.push_str(&format!(
            "#define SFX_{} {}\n",
            sound_name.to_uppercase(),
            64 + index
        ));
    }
    out.push('\n');
}

fn collect_sound_names(ast: &AstOutput) -> Vec<String> {
    let mut sound_names = std::collections::BTreeSet::new();
    for (resource_name, _) in collect_sfx_resources(ast) {
        sound_names.insert(resource_name);
    }
    for sound_name in collect_logic_sound_names(ast) {
        sound_names.insert(sound_name);
    }
    sound_names.into_iter().collect()
}

fn collect_logic_var_names(ast: &AstOutput) -> std::collections::BTreeSet<String> {
    let mut vars = std::collections::BTreeSet::new();
    for script in &ast.logic_scripts {
        for op in &script.ops {
            extract_vars_from_op(op, &mut vars);
        }
    }
    vars
}

fn ops_contain_rom_addq_word(ops: &[LogicOp]) -> bool {
    ops.iter().any(op_contains_rom_addq_word)
}

fn ops_contain_rom_branch_compare_word(ops: &[LogicOp]) -> bool {
    ops.iter().any(op_contains_rom_branch_compare_word)
}

fn op_contains_rom_branch_compare_word(op: &LogicOp) -> bool {
    match op {
        LogicOp::RomBranchCompareWord { .. } => true,
        LogicOp::SourceMapped { op, .. } => op_contains_rom_branch_compare_word(op),
        LogicOp::ConditionOverlap {
            if_true, if_false, ..
        }
        | LogicOp::ConditionBool {
            if_true, if_false, ..
        } => {
            ops_contain_rom_branch_compare_word(if_true)
                || ops_contain_rom_branch_compare_word(if_false)
        }
        LogicOp::WhileLoop { body, done, .. } | LogicOp::ForLoop { body, done, .. } => {
            ops_contain_rom_branch_compare_word(body) || ops_contain_rom_branch_compare_word(done)
        }
        LogicOp::TimelineSequence { slots, .. } => slots
            .iter()
            .any(|slot| ops_contain_rom_branch_compare_word(&slot.actions)),
        LogicOp::HardwareBudgetCheck { if_ok, if_warn, .. } => {
            ops_contain_rom_branch_compare_word(if_ok)
                || ops_contain_rom_branch_compare_word(if_warn)
        }
        LogicOp::HardwareEvent { ops, .. } => ops_contain_rom_branch_compare_word(ops),
        LogicOp::StateMachine { states, .. } => states.iter().any(|state| {
            ops_contain_rom_branch_compare_word(&state.body)
                || state.transitions.iter().any(|transition| {
                    ops_contain_rom_branch_compare_word(&transition.if_matched)
                        || ops_contain_rom_branch_compare_word(&transition.if_unmatched)
                })
        }),
        _ => false,
    }
}

fn op_contains_rom_addq_word(op: &LogicOp) -> bool {
    match op {
        LogicOp::RomAddQWord { .. } => true,
        LogicOp::SourceMapped { op, .. } => op_contains_rom_addq_word(op),
        LogicOp::ConditionOverlap {
            if_true, if_false, ..
        }
        | LogicOp::ConditionBool {
            if_true, if_false, ..
        } => ops_contain_rom_addq_word(if_true) || ops_contain_rom_addq_word(if_false),
        LogicOp::WhileLoop { body, done, .. } | LogicOp::ForLoop { body, done, .. } => {
            ops_contain_rom_addq_word(body) || ops_contain_rom_addq_word(done)
        }
        LogicOp::TimelineSequence { slots, .. } => slots
            .iter()
            .any(|slot| ops_contain_rom_addq_word(&slot.actions)),
        LogicOp::HardwareBudgetCheck { if_ok, if_warn, .. } => {
            ops_contain_rom_addq_word(if_ok) || ops_contain_rom_addq_word(if_warn)
        }
        LogicOp::HardwareEvent { ops, .. } => ops_contain_rom_addq_word(ops),
        LogicOp::StateMachine { states, .. } => states.iter().any(|state| {
            ops_contain_rom_addq_word(&state.body)
                || state.transitions.iter().any(|transition| {
                    ops_contain_rom_addq_word(&transition.if_matched)
                        || ops_contain_rom_addq_word(&transition.if_unmatched)
                })
        }),
        _ => false,
    }
}

fn extract_vars_from_op(op: &LogicOp, vars: &mut std::collections::BTreeSet<String>) {
    match op {
        LogicOp::SourceMapped { op, .. } => extract_vars_from_op(op, vars),
        LogicOp::SetSpritePosition { x, y, .. } | LogicOp::ShowSprite { x, y, .. } => {
            extract_vars_from_math(x, vars);
            extract_vars_from_math(y, vars);
        }
        LogicOp::SetVelocity {
            target_name,
            vx,
            vy,
            ..
        } => {
            vars.insert(format!("{}_vx", target_name));
            vars.insert(format!("{}_vy", target_name));
            extract_vars_from_math(vx, vars);
            extract_vars_from_math(vy, vars);
        }
        LogicOp::SetTile { tile, x, y, .. } => {
            extract_vars_from_math(tile, vars);
            extract_vars_from_math(x, vars);
            extract_vars_from_math(y, vars);
        }
        LogicOp::SetAnimationState { .. }
        | LogicOp::CameraFollow { .. }
        | LogicOp::CameraControl { .. }
        | LogicOp::HideSprite { .. }
        | LogicOp::PathControl { .. } => {}
        LogicOp::SetVar { var_name, value } => {
            vars.insert(var_name.clone());
            extract_vars_from_math(value, vars);
        }
        LogicOp::RomAddQWord { var_name, .. } => {
            vars.insert(var_name.clone());
            vars.insert(format!("{var_name}_n"));
            vars.insert(format!("{var_name}_z"));
            vars.insert(format!("{var_name}_v"));
            vars.insert(format!("{var_name}_c"));
            vars.insert(format!("{var_name}_x"));
        }
        LogicOp::RomBranchCompareWord {
            input_var,
            result_var,
            ..
        } => {
            vars.insert(input_var.clone());
            vars.insert(result_var.clone());
        }
        LogicOp::ConditionOverlap {
            if_true, if_false, ..
        } => {
            for sub_op in if_true {
                extract_vars_from_op(sub_op, vars);
            }
            for sub_op in if_false {
                extract_vars_from_op(sub_op, vars);
            }
        }
        LogicOp::ConditionBool {
            condition,
            if_true,
            if_false,
        } => {
            extract_vars_from_bool(condition, vars);
            for sub_op in if_true {
                extract_vars_from_op(sub_op, vars);
            }
            for sub_op in if_false {
                extract_vars_from_op(sub_op, vars);
            }
        }
        LogicOp::WhileLoop {
            condition,
            body,
            done,
        } => {
            extract_vars_from_bool(condition, vars);
            for sub_op in body {
                extract_vars_from_op(sub_op, vars);
            }
            for sub_op in done {
                extract_vars_from_op(sub_op, vars);
            }
        }
        LogicOp::ForLoop {
            loop_var,
            count,
            body,
            done,
        } => {
            vars.insert(loop_var.clone());
            extract_vars_from_math(count, vars);
            for sub_op in body {
                extract_vars_from_op(sub_op, vars);
            }
            for sub_op in done {
                extract_vars_from_op(sub_op, vars);
            }
        }
        LogicOp::TimelineSequence {
            counter_var, slots, ..
        } => {
            vars.insert(counter_var.clone());
            for slot in slots {
                for sub_op in &slot.actions {
                    extract_vars_from_op(sub_op, vars);
                }
            }
        }
        LogicOp::HardwareBudgetCheck { if_ok, if_warn, .. } => {
            for sub_op in if_ok {
                extract_vars_from_op(sub_op, vars);
            }
            for sub_op in if_warn {
                extract_vars_from_op(sub_op, vars);
            }
        }
        LogicOp::HardwareEvent { ops, .. } => {
            for sub_op in ops {
                extract_vars_from_op(sub_op, vars);
            }
        }
        LogicOp::StateMachine {
            machine_var,
            states,
        } => {
            vars.insert(machine_var.clone());
            for state in states {
                for sub_op in &state.body {
                    extract_vars_from_op(sub_op, vars);
                }
                for transition in &state.transitions {
                    extract_vars_from_bool(&transition.condition, vars);
                    for sub_op in &transition.if_matched {
                        extract_vars_from_op(sub_op, vars);
                    }
                    for sub_op in &transition.if_unmatched {
                        extract_vars_from_op(sub_op, vars);
                    }
                }
            }
        }
        _ => {}
    }
}

fn extract_vars_from_bool(expr: &LogicBoolExpr, vars: &mut std::collections::BTreeSet<String>) {
    match expr {
        LogicBoolExpr::Compare { left, right, .. } => {
            extract_vars_from_math(left, vars);
            extract_vars_from_math(right, vars);
        }
        LogicBoolExpr::Not(inner) => extract_vars_from_bool(inner, vars),
        LogicBoolExpr::And { left, right, .. } => {
            extract_vars_from_bool(left, vars);
            extract_vars_from_bool(right, vars);
        }
        LogicBoolExpr::Input { .. } | LogicBoolExpr::InputCommand { .. } => {}
        _ => {}
    }
}

fn extract_vars_from_math(expr: &LogicMathExpr, vars: &mut std::collections::BTreeSet<String>) {
    match expr {
        LogicMathExpr::Var(name) => {
            vars.insert(name.clone());
        }
        LogicMathExpr::Add(left, right)
        | LogicMathExpr::Sub(left, right)
        | LogicMathExpr::Mul(left, right)
        | LogicMathExpr::Div(left, right) => {
            extract_vars_from_math(left, vars);
            extract_vars_from_math(right, vars);
        }
        _ => {}
    }
}

fn logic_x_expr(target: &LogicCollisionTarget) -> String {
    match &target.position {
        LogicPositionSource::SpriteVar { var_name } => {
            format!("{}_x + {}", var_name, target.offset_x)
        }
        LogicPositionSource::Static { x, .. } => (x + target.offset_x).to_string(),
    }
}

fn logic_y_expr(target: &LogicCollisionTarget) -> String {
    match &target.position {
        LogicPositionSource::SpriteVar { var_name } => {
            format!("{}_y + {}", var_name, target.offset_y)
        }
        LogicPositionSource::Static { y, .. } => (y + target.offset_y).to_string(),
    }
}

pub(super) fn script_uses_overlap(script: &LogicScript) -> bool {
    script.ops.iter().any(op_uses_overlap)
}

fn op_uses_overlap(op: &LogicOp) -> bool {
    match op {
        LogicOp::ConditionOverlap { .. } => true,
        LogicOp::ConditionBool {
            condition,
            if_true,
            if_false,
        } => {
            bool_expr_uses_overlap(condition)
                || if_true.iter().any(op_uses_overlap)
                || if_false.iter().any(op_uses_overlap)
        }
        LogicOp::HardwareBudgetCheck { if_ok, if_warn, .. } => {
            if_ok.iter().any(op_uses_overlap) || if_warn.iter().any(op_uses_overlap)
        }
        LogicOp::HardwareEvent { ops, .. } => ops.iter().any(op_uses_overlap),
        // Rastreabilidade e laços também contêm condições: sem descer neles o C
        // chama `retro_aabb_intersects` sem o helper (falha de link).
        LogicOp::SourceMapped { op, .. } => op_uses_overlap(op),
        LogicOp::WhileLoop {
            condition,
            body,
            done,
        } => {
            bool_expr_uses_overlap(condition)
                || body.iter().any(op_uses_overlap)
                || done.iter().any(op_uses_overlap)
        }
        LogicOp::ForLoop { body, done, .. } => {
            body.iter().any(op_uses_overlap) || done.iter().any(op_uses_overlap)
        }
        _ => false,
    }
}

pub(crate) fn collect_grounded_vars(ast: &AstOutput) -> std::collections::BTreeSet<String> {
    fn from_bool(expr: &LogicBoolExpr, out: &mut std::collections::BTreeSet<String>) {
        match expr {
            LogicBoolExpr::Grounded { var_name } => {
                out.insert(var_name.clone());
            }
            LogicBoolExpr::Not(inner) => from_bool(inner, out),
            LogicBoolExpr::And { left, right, .. } => {
                from_bool(left, out);
                from_bool(right, out);
            }
            _ => {}
        }
    }
    fn from_ops(ops: &[LogicOp], out: &mut std::collections::BTreeSet<String>) {
        for op in ops {
            match op {
                LogicOp::SourceMapped { op, .. } => {
                    from_ops(std::slice::from_ref(op.as_ref()), out)
                }
                LogicOp::ConditionBool {
                    condition,
                    if_true,
                    if_false,
                } => {
                    from_bool(condition, out);
                    from_ops(if_true, out);
                    from_ops(if_false, out);
                }
                LogicOp::ConditionOverlap {
                    if_true, if_false, ..
                } => {
                    from_ops(if_true, out);
                    from_ops(if_false, out);
                }
                _ => {}
            }
        }
    }
    let mut out = std::collections::BTreeSet::new();
    for script in &ast.logic_scripts {
        from_ops(&script.ops, &mut out);
    }
    out
}

fn bool_expr_uses_overlap(expr: &LogicBoolExpr) -> bool {
    match expr {
        LogicBoolExpr::Literal(_)
        | LogicBoolExpr::Grounded { .. }
        | LogicBoolExpr::Crushed { .. }
        | LogicBoolExpr::SpriteAnimDone { .. } => false,
        LogicBoolExpr::Input { .. } | LogicBoolExpr::InputCommand { .. } => false,
        LogicBoolExpr::Overlap { .. } => true,
        LogicBoolExpr::Compare { .. } => false,
        // Bloqueio nao usa overlap; nao deve forcar o helper AABB no C.
        LogicBoolExpr::Unsupported { .. } => false,
        LogicBoolExpr::Not(value) => bool_expr_uses_overlap(value),
        LogicBoolExpr::And { left, right, .. } => {
            bool_expr_uses_overlap(left) || bool_expr_uses_overlap(right)
        }
    }
}

fn render_collision_check(out: &mut String, check: &AabbCollisionCheck) {
    out.push_str(&format!(
        "        u8 {result_name} = retro_aabb_intersects({left_x}, {left_y}, {left_width}, {left_height}, {right_x}, {right_y}, {right_width}, {right_height});\n",
        result_name = check.result_name,
        left_x = check.left.x,
        left_y = check.left.y,
        left_width = check.left.width,
        left_height = check.left.height,
        right_x = check.right.x,
        right_y = check.right.y,
        right_width = check.right.width,
        right_height = check.right.height
    ));
    out.push_str(&format!(
        "        if ({}) {{\n            // Collision: {} <-> {}\n        }}\n",
        check.result_name, check.left.entity_id, check.right.entity_id
    ));
}

fn render_input_binding(
    out: &mut String,
    result_name: &str,
    entity_id: &str,
    action_name: &str,
    state_var: &str,
    button: &str,
) {
    let Some(button_mask) = sgdk_button_mask(button) else {
        out.push_str(&format!(
            "        // Unsupported input mapping on SGDK: {}.{} -> {}\n",
            entity_id, action_name, button
        ));
        return;
    };

    out.push_str(&format!(
        "        u16 {result_name} = {state_var} & {button_mask};\n",
        result_name = result_name,
        state_var = state_var,
        button_mask = button_mask
    ));
    out.push_str(&format!(
        "        if ({}) {{\n            // Input: {}.{}\n        }}\n",
        result_name, entity_id, action_name
    ));
}

fn sgdk_joypad_port(device: &str) -> &'static str {
    match device {
        "joypad_2" | "JOY_2" => "JOY_2",
        "joypad_3" | "JOY_3" => "JOY_3",
        "joypad_4" | "JOY_4" => "JOY_4",
        _ => "JOY_1",
    }
}

fn sgdk_button_mask(button: &str) -> Option<&'static str> {
    match button {
        "DPAD_UP" | "BUTTON_UP" => Some("BUTTON_UP"),
        "DPAD_DOWN" | "BUTTON_DOWN" => Some("BUTTON_DOWN"),
        "DPAD_LEFT" | "BUTTON_LEFT" => Some("BUTTON_LEFT"),
        "DPAD_RIGHT" | "BUTTON_RIGHT" => Some("BUTTON_RIGHT"),
        "_P" | "P" | "_A" | "A" | "BUTTON_A" => Some("BUTTON_A"),
        "_K" | "K" | "_B" | "B" | "BUTTON_B" => Some("BUTTON_B"),
        "_C" | "C" | "BUTTON_C" => Some("BUTTON_C"),
        "_X" | "X" | "BUTTON_X" => Some("BUTTON_X"),
        "_Y" | "Y" | "BUTTON_Y" => Some("BUTTON_Y"),
        "_Z" | "Z" | "BUTTON_Z" => Some("BUTTON_Z"),
        "START" | "BUTTON_START" => Some("BUTTON_START"),
        _ => None,
    }
}

pub(crate) fn plane_size_for_tilemaps(
    tilemap_assets: &[TilemapAsset],
    video: MdVideoProfile,
) -> Option<(u16, u16)> {
    if tilemap_assets.is_empty() {
        return None;
    }
    // Planos do VDP: 32, 64 ou 128 celulas por eixo, com no maximo 4096 celulas (64x64,
    // 128x32, 32x128). Mapa mais largo que o plano dava a volta e sobrescrevia as primeiras
    // colunas (80 tiles num plano de 64).
    let size = |cells: u32| -> u16 {
        if cells > 64 {
            128
        } else if cells > 32 {
            64
        } else {
            32
        }
    };
    // A 32-cell plane wraps at pixel 256 and repeats content inside an H40 frame.
    let minimum_width = if video.interlace == 2 && video.width > 256 {
        64
    } else {
        32
    };
    let max_width = tilemap_assets
        .iter()
        .map(|a| size(a.map_width))
        .max()
        .unwrap_or(32)
        .max(minimum_width);
    let max_height = tilemap_assets
        .iter()
        .map(|a| size(a.map_height))
        .max()
        .unwrap_or(32);
    Some((max_width, max_height))
}

/// Mapa que nao cabe num plano do VDP: erro explicito em vez de dar a volta.
fn plane_size_error(tilemap_assets: &[TilemapAsset], video: MdVideoProfile) -> Option<String> {
    let (w, h) = plane_size_for_tilemaps(tilemap_assets, video)?;
    let too_big = tilemap_assets
        .iter()
        .any(|a| a.map_width > 128 || a.map_height > 128);
    (too_big || u32::from(w) * u32::from(h) > 4096).then(|| {
        format!(
            "#error \"RetroDev: mapa de {}x{} tiles nao cabe num plano do Mega Drive (64x64, 128x32 ou 32x128)\"\n",
            tilemap_assets.iter().map(|a| a.map_width).max().unwrap_or(0),
            tilemap_assets.iter().map(|a| a.map_height).max().unwrap_or(0)
        )
    })
}

/// Sprites that need position tracking (SGDK 2.x: no SPR_getX/SPR_getY).
/// Returns (var_name, initial_x, initial_y). Initial values from SpawnSprite; defaults (0,0) for logic-only refs.
fn collect_sprite_position_vars(ast: &AstOutput) -> Vec<(String, i32, i32)> {
    let mut spawns: std::collections::HashMap<String, (i32, i32)> =
        std::collections::HashMap::new();
    for node in &ast.nodes {
        if let AstNode::SpawnSprite { var_name, x, y, .. } = node {
            spawns.insert(var_name.clone(), (*x, *y));
        }
    }
    let mut needed = std::collections::BTreeSet::new();
    // Qualquer SpawnSprite precisa de variáveis s16 *_x / *_y antes do corpo de main, mesmo que o
    // NodeGraph ainda não referencie o sprite em MoveSprite (ex.: fixture megadrive_dummy + build SGDK real).
    for var_name in spawns.keys() {
        needed.insert(var_name.clone());
    }
    for node in &ast.nodes {
        if let AstNode::MoveCamera { target, .. } = node {
            if target.starts_with("spr_") {
                needed.insert(target.clone());
            }
        }
    }
    for script in &ast.logic_scripts {
        collect_sprite_vars_from_ops(&script.ops, &mut needed);
    }
    for physics in collect_physics_applications(ast) {
        needed.insert(physics.var_name);
    }
    let mut result: Vec<_> = needed
        .into_iter()
        .map(|var_name| {
            let (x, y) = spawns.get(&var_name).copied().unwrap_or((0, 0));
            (var_name, x, y)
        })
        .collect();
    result.sort_by(|a, b| a.0.cmp(&b.0));
    result
}

fn collect_sprite_vars_from_ops(ops: &[LogicOp], out: &mut std::collections::BTreeSet<String>) {
    for op in ops {
        match op {
            LogicOp::MoveSprite { target_var, .. }
            | LogicOp::SetSpritePosition { target_var, .. }
            | LogicOp::SetAnimationState { target_var, .. }
            | LogicOp::CameraFollow { target_var, .. }
            | LogicOp::ShowSprite { target_var, .. }
            | LogicOp::HideSprite { target_var } => {
                out.insert(target_var.clone());
            }
            LogicOp::ConditionOverlap { left, right, .. } => {
                if let LogicPositionSource::SpriteVar { var_name } = &left.position {
                    out.insert(var_name.clone());
                }
                if let LogicPositionSource::SpriteVar { var_name } = &right.position {
                    out.insert(var_name.clone());
                }
            }
            LogicOp::ConditionBool {
                if_true, if_false, ..
            } => {
                collect_sprite_vars_from_ops(if_true, out);
                collect_sprite_vars_from_ops(if_false, out);
            }
            LogicOp::HardwareEvent { ops: inner, .. } => collect_sprite_vars_from_ops(inner, out),
            LogicOp::StateMachine { states, .. } => {
                for state in states {
                    collect_sprite_vars_from_ops(&state.body, out);
                    for t in &state.transitions {
                        collect_sprite_vars_from_ops(&t.if_matched, out);
                        collect_sprite_vars_from_ops(&t.if_unmatched, out);
                    }
                }
            }
            LogicOp::WhileLoop { body, done, .. } => {
                collect_sprite_vars_from_ops(body, out);
                collect_sprite_vars_from_ops(done, out);
            }
            LogicOp::ForLoop { body, done, .. } => {
                collect_sprite_vars_from_ops(body, out);
                collect_sprite_vars_from_ops(done, out);
            }
            LogicOp::TimelineSequence { slots, .. } => {
                for slot in slots {
                    collect_sprite_vars_from_ops(&slot.actions, out);
                }
            }
            LogicOp::HardwareBudgetCheck { if_ok, if_warn, .. } => {
                collect_sprite_vars_from_ops(if_ok, out);
                collect_sprite_vars_from_ops(if_warn, out);
            }
            _ => {}
        }
    }
}

fn collect_scroll_tilemap_layers(ast: &AstOutput) -> Vec<String> {
    let mut layers = Vec::new();
    for node in &ast.nodes {
        if let AstNode::ScrollTilemap { layer, .. } = node {
            if !layers.iter().any(|existing| existing == layer) {
                layers.push(layer.clone());
            }
        }
    }
    layers
}

fn ast_has_camera_follow(ast: &AstOutput) -> bool {
    fn walk(ops: &[LogicOp]) -> bool {
        ops.iter().any(|op| match op {
            LogicOp::CameraFollow { .. } => true,
            LogicOp::SourceMapped { op, .. } => walk(std::slice::from_ref(op.as_ref())),
            LogicOp::ConditionOverlap {
                if_true, if_false, ..
            }
            | LogicOp::ConditionBool {
                if_true, if_false, ..
            } => walk(if_true) || walk(if_false),
            LogicOp::WhileLoop { body, done, .. } | LogicOp::ForLoop { body, done, .. } => {
                walk(body) || walk(done)
            }
            LogicOp::HardwareBudgetCheck { if_ok, if_warn, .. } => walk(if_ok) || walk(if_warn),
            LogicOp::HardwareEvent { ops, .. } => walk(ops),
            LogicOp::StateMachine { states, .. } => states.iter().any(|state| {
                walk(&state.body)
                    || state
                        .transitions
                        .iter()
                        .any(|t| walk(&t.if_matched) || walk(&t.if_unmatched))
            }),
            _ => false,
        })
    }
    ast.logic_scripts.iter().any(|script| walk(&script.ops))
}

/// Maior deslocamento de camera: mundo (maior tilemap) menos a área ativa do perfil do Mega Drive.
fn camera_world_limits(
    ast: &AstOutput,
    tilemaps: &[TilemapAsset],
    screen_width: u32,
    screen_height: u32,
) -> (i32, i32) {
    let mut width = 0i32;
    let mut height = 0i32;
    for node in &ast.nodes {
        if let AstNode::DrawTilemap {
            resource_name,
            x,
            y,
            ..
        } = node
        {
            if let Some(asset) = tilemaps.iter().find(|a| &a.resource_name == resource_name) {
                width = width.max(x.max(&0) / 8 * 8 + asset.map_width as i32 * 8);
                height = height.max(y.max(&0) / 8 * 8 + asset.map_height as i32 * 8);
            }
        }
    }
    (
        (width - screen_width as i32).max(0),
        (height - screen_height as i32).max(0),
    )
}

fn collect_camera_scroll_planes(ast: &AstOutput) -> Vec<&'static str> {
    let mut planes = Vec::new();
    let mut tilemap_index = 0usize;

    for node in &ast.nodes {
        if matches!(node, AstNode::DrawTilemap { .. }) {
            let plane = resolved_tilemap_planes(ast)
                .get(tilemap_index)
                .copied()
                .unwrap_or("WINDOW");
            tilemap_index += 1;
            if plane != "WINDOW" && !planes.contains(&plane) {
                planes.push(plane);
            }
        }
    }

    if !planes.is_empty() {
        return if planes.len() >= 2 {
            vec!["BG_B", "BG_A"]
        } else {
            planes
        };
    }

    for layer in collect_scroll_tilemap_layers(ast) {
        let plane = sgdk_scroll_plane(&layer);
        if plane != "WINDOW" && !planes.contains(&plane) {
            planes.push(plane);
        }
    }

    if planes.is_empty() {
        vec!["BG_A"]
    } else if planes.len() >= 2 {
        vec!["BG_B", "BG_A"]
    } else {
        planes
    }
}

/// Plane of each tilemap in draw order: the author's explicit choice, otherwise the previous
/// implicit order (so scenes without a choice emit exactly what they did before).
fn resolved_tilemap_planes(ast: &AstOutput) -> Vec<&'static str> {
    ast.nodes
        .iter()
        .filter_map(|node| match node {
            AstNode::DrawTilemap { plane, .. } => Some(plane.as_deref()),
            _ => None,
        })
        .enumerate()
        .map(|(index, plane)| {
            match super::platform_support::effective_tilemap_plane(index, plane) {
                "BG_A" => "BG_A",
                "BG_B" => "BG_B",
                _ => "WINDOW",
            }
        })
        .collect()
}

fn sgdk_scroll_plane(layer: &str) -> &'static str {
    match layer {
        "BG_B" => "BG_B",
        "WINDOW" => "WINDOW",
        _ => "BG_A",
    }
}

fn scroll_layer_id(layer: &str) -> String {
    layer
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() || character == '_' {
                character.to_ascii_lowercase()
            } else {
                '_'
            }
        })
        .collect()
}

fn tilemap_base_expression(resource_name: &str, tilemap_assets: &[TilemapAsset]) -> String {
    let mut terms = vec!["TILE_USER_INDEX".to_string()];
    for asset in tilemap_assets {
        if asset.resource_name == resource_name {
            break;
        }
        terms.extend(tilemap_resident_terms(asset));
    }
    terms.join(" + ")
}

fn explicit_tilemap_layout(asset: &TilemapAsset) -> bool {
    uses_explicit_atlas_layout(
        &asset.asset_path,
        asset.map_width,
        asset.map_height,
        &asset.cells,
    )
}

fn tilemap_resident_terms(asset: &TilemapAsset) -> Vec<String> {
    let mut terms = Vec::new();
    if !explicit_tilemap_layout(asset) {
        terms.push(format!("{}.tileset->numTile", asset.resource_name));
    }
    let overlay = tilemap_overlay_tiles(asset).len();
    if overlay > 0 {
        terms.push(overlay.to_string());
    }
    terms
}

/// Cell value meaning "no change over the base map".
pub(crate) const TILEMAP_CELL_BASE: u32 = 0;
/// Cell value meaning "explicitly empty" (blank tile), distinct from the base map.
pub(crate) const TILEMAP_CELL_EMPTY: u32 = u32::MAX;

/// Distinct painted tileset tiles (value N = image tile N-1), in first-use order.
fn tilemap_overlay_tiles(asset: &TilemapAsset) -> Vec<u32> {
    let total = (asset.map_width as usize).saturating_mul(asset.map_height as usize);
    let mut used = Vec::new();
    for value in asset.cells.iter().copied().take(total) {
        if value != TILEMAP_CELL_BASE && value != TILEMAP_CELL_EMPTY && !used.contains(&value) {
            used.push(value);
        }
    }
    used
}

fn tilemap_resource_path(asset_path: &str) -> String {
    let path = std::path::Path::new(asset_path);
    normalize_path(&path.with_extension("bmp").to_string_lossy())
}

fn sprite_resource_path(asset_path: &str) -> String {
    let path = std::path::Path::new(asset_path);
    normalize_path(&path.with_extension("bmp").to_string_lossy())
}

fn normalize_path(path: &str) -> String {
    path.replace('\\', "/")
}

fn palette_const(slot: u8) -> String {
    match slot {
        0 => "PAL0".to_string(),
        1 => "PAL1".to_string(),
        2 => "PAL2".to_string(),
        3 => "PAL3".to_string(),
        _ => "PAL0".to_string(),
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn wave_band_queues_complete_planes_and_offsets_only_the_selected_rows_and_plane() {
        let config = crate::ugdm::entities::RetroFXWaveBand {
            entity_id: "agua".to_string(),
            first_line: 130,
            last_line: 133,
            amplitude: 4,
            wavelength: 8,
            speed: 3,
            phase: 64,
        };
        let mut c = String::new();
        render_wave_band_definitions(&mut c, &config, "BG_B", 224);
        assert!(c.contains("896 B per frame"));
        assert!(c.contains("rds_wave_offsets[] = {0,32,64,96}"));
        assert!(c.contains("if (plane == BG_B)"));
        assert!(c.contains("for (u16 y = 130; y < 134; y++)"));
        assert!(c.contains("table[y] = base"));
        assert!(c.contains("VDP_setHorizontalScrollLine(plane, 0, table, 224, DMA_QUEUE)"));
    }

    #[test]
    fn move_sprite_faces_its_direction_only_when_requested() {
        // JV10: o comportamento Movimento e salto pede orientacao; outros sprite_move nao.
        let mut out = String::new();
        render_logic_ops(
            &mut out,
            &[
                LogicOp::MoveSprite {
                    target_var: "spr_player".into(),
                    dx: -2,
                    dy: 0,
                    face: true,
                },
                LogicOp::MoveSprite {
                    target_var: "spr_player".into(),
                    dx: 2,
                    dy: 0,
                    face: true,
                },
                LogicOp::MoveSprite {
                    target_var: "spr_enemy".into(),
                    dx: -1,
                    dy: 0,
                    face: false,
                },
                LogicOp::MoveSprite {
                    target_var: "spr_player".into(),
                    dx: 0,
                    dy: 1,
                    face: true,
                },
            ],
            4,
        );
        assert!(
            out.contains("if (spr_player) SPR_setHFlip(spr_player, TRUE);"),
            "{out}"
        );
        assert!(
            out.contains("if (spr_player) SPR_setHFlip(spr_player, FALSE);"),
            "{out}"
        );
        assert!(!out.contains("SPR_setHFlip(spr_enemy"), "{out}");
        assert_eq!(
            out.matches("SPR_setHFlip").count(),
            2,
            "dx 0 nao muda a orientacao: {out}"
        );
    }

    #[test]
    fn overlap_inside_source_mapped_or_loops_requires_the_aabb_helper() {
        let target = |id: &str| LogicCollisionTarget {
            entity_id: id.to_string(),
            position: LogicPositionSource::SpriteVar {
                var_name: format!("spr_{id}"),
            },
            offset_x: 0,
            offset_y: 0,
            width: 16,
            height: 16,
        };
        let overlap = LogicOp::ConditionOverlap {
            left: target("player"),
            right: target("goal"),
            if_true: Vec::new(),
            if_false: Vec::new(),
        };
        let mapped = LogicOp::SourceMapped {
            graph_sha256: "g".to_string(),
            instance_id: "e".to_string(),
            node_id: "n".to_string(),
            semantic_stage: "s".to_string(),
            op: Box::new(overlap.clone()),
        };
        assert!(op_uses_overlap(&mapped));
        let looped = LogicOp::ForLoop {
            loop_var: "i".to_string(),
            count: LogicMathExpr::Literal(1),
            body: vec![mapped],
            done: Vec::new(),
        };
        assert!(op_uses_overlap(&looped));
    }
    use super::*;
    use crate::compiler::ast_generator::{
        LogicBoolExpr, LogicCollisionTarget, LogicMathExpr, LogicOp, LogicPositionSource,
        LogicScript, SpriteAnimation,
    };

    #[test]
    fn button_mask_accepts_every_button_offered_by_the_node_editor() {
        // O NodeGraph grava `BUTTON_*`; nenhum deles pode cair no fallback BUTTON_A.
        for (stored, mask) in [
            ("BUTTON_A", "BUTTON_A"),
            ("BUTTON_B", "BUTTON_B"),
            ("BUTTON_C", "BUTTON_C"),
            ("BUTTON_START", "BUTTON_START"),
            ("BUTTON_UP", "BUTTON_UP"),
            ("BUTTON_DOWN", "BUTTON_DOWN"),
            ("BUTTON_LEFT", "BUTTON_LEFT"),
            ("BUTTON_RIGHT", "BUTTON_RIGHT"),
        ] {
            assert_eq!(sgdk_button_mask(stored), Some(mask), "{stored}");
        }
        assert_eq!(sgdk_button_mask("BUTTON_NOPE"), None);
    }

    fn sprite_asset_with_animation(frame_time: u32, looping: bool) -> SpriteAsset {
        let animation = SpriteAnimation {
            name: "walk".to_string(),
            frames: vec![0, 1, 2, 3],
            frame_time,
            looping,
            frame_times: None,
            mugen: None,
        };
        SpriteAsset {
            resource_name: "hero".to_string(),
            asset_path: "assets/sprites/hero.png".to_string(),
            frame_width: 16,
            frame_height: 16,
            palette_slot: 1,
            animation_count: 4,
            animations: vec![animation.clone()],
            default_animation: Some(animation),
        }
    }

    fn logic_script() -> LogicScript {
        LogicScript {
            ops: vec![
                LogicOp::MoveSprite {
                    target_var: "spr_player".to_string(),
                    dx: 2,
                    dy: -1,
                    face: false,
                },
                LogicOp::ConditionOverlap {
                    left: LogicCollisionTarget {
                        entity_id: "player".to_string(),
                        position: LogicPositionSource::SpriteVar {
                            var_name: "spr_player".to_string(),
                        },
                        offset_x: 0,
                        offset_y: 0,
                        width: 16,
                        height: 16,
                    },
                    right: LogicCollisionTarget {
                        entity_id: "enemy".to_string(),
                        position: LogicPositionSource::SpriteVar {
                            var_name: "spr_enemy".to_string(),
                        },
                        offset_x: 1,
                        offset_y: 2,
                        width: 16,
                        height: 16,
                    },
                    if_true: vec![LogicOp::PlaySound {
                        sfx: "jump".to_string(),
                    }],
                    if_false: Vec::new(),
                },
            ],
        }
    }

    #[test]
    fn sprite_priority_controls_priority_bit_without_horizontal_flip() {
        // SGDK TILE_ATTR(palette, priority, flipV, flipH): foreground and
        // background selection must not mirror artwork in either allocator.
        for managed in [false, true] {
            for high in [false, true] {
                let mut asset = sprite_asset_with_animation(6, true);
                if managed {
                    asset.frame_width = 192;
                    asset.frame_height = 160;
                }
                let ast = AstOutput {
                    nodes: vec![
                        AstNode::SpriteSystemInit,
                        AstNode::LoadSpritesheet {
                            resource_name: "hero".into(),
                            asset_path: "assets/sprites/hero.png".into(),
                            frame_width: 16,
                            frame_height: 16,
                            palette_slot: 1,
                        },
                        AstNode::SpawnSprite {
                            var_name: "spr_hero".into(),
                            resource_name: "hero".into(),
                            x: 0,
                            y: 0,
                            priority_high: high,
                        },
                    ],
                    sprite_assets: vec![asset],
                    logic_scripts: Vec::new(),
                };
                let output = emit_sgdk(&ast, "Priority").main_c;
                let priority = if high { "TRUE" } else { "FALSE" };
                assert!(
                    output.contains(&format!("TILE_ATTR(PAL1, {priority}, FALSE, FALSE)")),
                    "priority mapping failed: managed={managed}, high={high}"
                );
                assert!(output.contains("PAL_setPalette(PAL1, hero.palette->data, CPU);"));
                assert!(output.contains("SPR_setVisibility(spr_hero, VISIBLE);"));
            }
        }
    }

    #[test]
    fn large_scene_uses_viewport_residency_before_sprite_update() {
        let mut asset = sprite_asset_with_animation(6, true);
        asset.frame_width = 192;
        asset.frame_height = 160; // 480 tiles, beyond SGDK's default 420.
        let ast = AstOutput {
            nodes: vec![
                AstNode::SpriteSystemInit,
                AstNode::SpawnSprite {
                    var_name: "spr_hero".into(),
                    resource_name: "hero".into(),
                    x: 400,
                    y: 0,
                    priority_high: true,
                },
                AstNode::SpriteUpdate,
            ],
            sprite_assets: vec![asset],
            logic_scripts: Vec::new(),
        };
        let output = emit_sgdk(&ast, "Large scene").main_c;
        assert!(output.contains("rds_register_sprite(&spr_hero"));
        assert!(!output.contains("spr_hero = SPR_addSprite"));
        assert!(output.contains("rds_init_sprite_residency(0)"));
        let sync = output.rfind("rds_sync_sprite_residency();").unwrap();
        let update = output.rfind("SPR_update();").unwrap();
        assert!(sync < update);
    }

    #[test]
    fn resources_res_preserves_distinct_animation_row_timings() {
        let mut asset = sprite_asset_with_animation(10, true);
        asset.animations[0].frames = vec![0];
        asset.animations.push(SpriteAnimation {
            name: "run".into(),
            frames: vec![1, 2, 3],
            frame_time: 5,
            looping: true,
            frame_times: None,
            mugen: None,
        });
        assert_eq!(resource_animation_time(&asset), "[[10][5,5,5]]");
    }

    #[test]
    fn resources_res_preserves_authoring_frame_delays_and_rejects_wrapping() {
        let mut asset = sprite_asset_with_animation(10, true);
        asset.animations[0].frame_times = Some(vec![2, 6, 9, 255]);
        assert_eq!(resource_animation_time(&asset), "[[2,6,9,255]]");
        let mut ast = AstOutput {
            nodes: vec![],
            sprite_assets: vec![asset],
            logic_scripts: vec![],
        };
        assert!(!emit_sgdk(&ast, "Animation").main_c.starts_with("#error"));
        ast.sprite_assets[0].animations[0].frame_times = Some(vec![2, 6, 9, 256]);
        assert!(emit_sgdk(&ast, "Animation")
            .main_c
            .starts_with("#error Duracoes"));
    }

    #[test]
    fn resources_res_uses_animation_timing_from_ast() {
        let ast = AstOutput {
            nodes: Vec::new(),
            sprite_assets: vec![sprite_asset_with_animation(6, true)],
            logic_scripts: Vec::new(),
        };

        let output = emit_sgdk(&ast, "Timing Demo");

        assert!(output
            .resources_res
            .contains("SPRITE hero \"assets/sprites/hero.bmp\" 2 2 NONE 6"));
    }

    #[test]
    fn main_c_disables_loop_for_non_looping_animation() {
        let ast = AstOutput {
            nodes: vec![
                AstNode::SpriteSystemInit,
                AstNode::SpawnSprite {
                    var_name: "spr_hero".to_string(),
                    resource_name: "hero".to_string(),
                    x: 16,
                    y: 24,
                    priority_high: true,
                },
                AstNode::SetAnimation {
                    var_name: "spr_hero".to_string(),
                    resource_name: "hero".to_string(),
                    anim_index: 0,
                    frame_time: 6,
                    frames: vec![0, 1, 2, 3],
                    looping: false,
                },
                AstNode::GameLoopBegin,
                AstNode::SpriteUpdate,
                AstNode::VSync,
                AstNode::GameLoopEnd,
            ],
            sprite_assets: vec![sprite_asset_with_animation(6, false)],
            logic_scripts: Vec::new(),
        };

        let output = emit_sgdk(&ast, "Timing Demo");

        assert!(output.main_c.contains("SPR_setAnim(spr_hero, 0);"));
        assert!(output
            .main_c
            .contains("SPR_setAnimationLoop(spr_hero, FALSE);"));
    }

    #[test]
    fn resources_res_emits_image_resource_for_tilemap_assets() {
        let ast = AstOutput {
            nodes: vec![AstNode::LoadTilemap {
                pattern_height: 8,
                resource_name: "background_tilemap".to_string(),
                asset_path: "assets/tilesets/level.ppm".to_string(),
                map_width: 32,
                map_height: 32,
                cells: vec![],
            }],
            sprite_assets: Vec::new(),
            logic_scripts: Vec::new(),
        };

        let output = emit_sgdk(&ast, "Tilemap Demo");

        assert!(output
            .resources_res
            .contains("IMAGE background_tilemap \"assets/tilesets/level.bmp\" NONE"));
    }

    #[test]
    fn resources_res_and_main_c_emit_audio_resources() {
        let ast = AstOutput {
            nodes: vec![
                AstNode::InitAudio {
                    sfx_resources: vec![("jump".to_string(), "assets/audio/jump.wav".to_string())],
                },
                AstNode::PlayBgm {
                    resource_name: "stage_theme".to_string(),
                    asset_path: "assets/audio/stage_theme.xgm".to_string(),
                },
                AstNode::GameLoopBegin,
                AstNode::SpriteUpdate,
                AstNode::VSync,
                AstNode::GameLoopEnd,
            ],
            sprite_assets: Vec::new(),
            logic_scripts: vec![logic_script()],
        };

        let output = emit_sgdk(&ast, "Audio Demo");

        assert!(output.main_c.contains("#include \"resources.h\""));
        assert!(output.main_c.contains("#define SFX_JUMP 64"));
        assert!(output
            .main_c
            .contains("XGM_setPCM(SFX_JUMP, jump, sizeof(jump));"));
        assert!(output.main_c.contains("XGM_startPlay(stage_theme);"));
        assert!(output
            .resources_res
            .contains("WAV jump \"assets/audio/jump.wav\" XGM"));
        assert!(output
            .resources_res
            .contains("XGM stage_theme \"assets/audio/stage_theme.xgm\""));
    }

    #[test]
    fn main_c_emits_xgm_play_and_stop_for_play_music_node() {
        let ast = AstOutput {
            nodes: vec![
                AstNode::GameLoopBegin,
                AstNode::SpriteUpdate,
                AstNode::VSync,
                AstNode::GameLoopEnd,
            ],
            sprite_assets: Vec::new(),
            logic_scripts: vec![LogicScript {
                ops: vec![
                    LogicOp::PlayMusic {
                        action: "play".to_string(),
                        track: "stage_theme".to_string(),
                        fade_ms: 500,
                    },
                    LogicOp::PlayMusic {
                        action: "stop".to_string(),
                        track: "stage_theme".to_string(),
                        fade_ms: 0,
                    },
                ],
            }],
        };

        let output = emit_sgdk(&ast, "Music Demo");

        assert!(output
            .main_c
            .contains("if (rds_music_current != stage_theme || !XGM_isPlaying()) { XGM_startPlay(stage_theme); rds_music_current = stage_theme; } /* fade_ms: 500 - suporte futuro */"));
        assert!(output
            .main_c
            .contains("static const u8* rds_music_current = NULL;"));
        assert!(output
            .main_c
            .contains("XGM_stopPlay(); /* fade_ms: 0 - suporte futuro */"));
    }

    #[test]
    fn main_c_emits_ring_buffer_matcher_for_input_command() {
        let ast = AstOutput {
            nodes: vec![
                AstNode::GameLoopBegin,
                AstNode::SpriteUpdate,
                AstNode::VSync,
                AstNode::GameLoopEnd,
            ],
            sprite_assets: Vec::new(),
            logic_scripts: vec![LogicScript {
                ops: vec![LogicOp::ConditionBool {
                    condition: LogicBoolExpr::InputCommand {
                        command_id: "hadouken".to_string(),
                        notation: "_2,_3,_6,_P".to_string(),
                        max_frames: 15,
                        pad: "JOY_1".to_string(),
                        button_profile: "megadrive".to_string(),
                        unsupported_tokens: Vec::new(),
                    },
                    if_true: vec![LogicOp::SetVar {
                        var_name: "fireball".to_string(),
                        value: LogicMathExpr::Literal(1),
                    }],
                    if_false: Vec::new(),
                }],
            }],
        };

        let output = emit_sgdk(&ast, "Command Demo");

        assert!(output
            .main_c
            .contains("rds_input_push_frame(JOY_readJoypad(JOY_1));"));
        assert!(output
            .main_c
            .contains("static const RdsInputCommandStep rds_cmd_hadouken_steps[]"));
        assert!(output.main_c.contains("{ 2, 0 }"));
        assert!(output.main_c.contains("{ 3, 0 }"));
        assert!(output.main_c.contains("{ 6, 0 }"));
        assert!(output.main_c.contains("{ 0, BUTTON_A }"));
        assert!(output
            .main_c
            .contains("if (rds_input_match_command(rds_cmd_hadouken_steps, 4, 15))"));
        assert!(output.main_c.contains("logic_var_fireball = 1;"));
    }

    #[test]
    fn main_c_blocks_unsupported_input_command_tokens() {
        let ast = AstOutput {
            nodes: vec![
                AstNode::GameLoopBegin,
                AstNode::SpriteUpdate,
                AstNode::VSync,
                AstNode::GameLoopEnd,
            ],
            sprite_assets: Vec::new(),
            logic_scripts: vec![LogicScript {
                ops: vec![LogicOp::ConditionBool {
                    condition: LogicBoolExpr::InputCommand {
                        command_id: "broken".to_string(),
                        notation: "~30,_6,_P".to_string(),
                        max_frames: 18,
                        pad: "JOY_1".to_string(),
                        button_profile: "megadrive".to_string(),
                        unsupported_tokens: vec!["~30".to_string()],
                    },
                    if_true: Vec::new(),
                    if_false: Vec::new(),
                }],
            }],
        };

        let output = emit_sgdk(&ast, "Command Demo");

        assert!(output
            .main_c
            .contains("#error \"Unsupported input_command tokens for broken: ~30\""));
    }

    #[test]
    fn main_c_emits_retrofx_scroll_setup_and_frame_updates() {
        let ast = AstOutput {
            nodes: vec![
                AstNode::SetupParallax {
                    layers: vec![ParallaxLayerConfig {
                        layer_name: "BG_A".to_string(),
                        speed_x: 2,
                        speed_y: 1,
                        vertical_strip: false,
                    }],
                },
                AstNode::SetupRasterEffect {
                    lines: vec![RasterLineConfig {
                        scanline: 128,
                        offset_x: 6,
                    }],
                },
                AstNode::GameLoopBegin,
                AstNode::SpriteUpdate,
                AstNode::VSync,
                AstNode::GameLoopEnd,
            ],
            sprite_assets: Vec::new(),
            logic_scripts: Vec::new(),
        };

        let output = emit_sgdk(&ast, "RetroFX Demo");

        assert!(output
            .main_c
            .contains("static s16 retro_hscroll_table[224];"));
        assert!(output
            .main_c
            .contains("VDP_setScrollingMode(HSCROLL_LINE, VSCROLL_PLANE);"));
        assert!(output.main_c.contains("retro_parallax_offset_0_x += 2;"));
        assert!(output.main_c.contains("retro_parallax_offset_0_y += 1;"));
        assert!(output.main_c.contains("retro_hscroll_table[128] += 6;"));
        assert!(output
            .main_c
            .contains("VDP_setHorizontalScrollLine(BG_A, 0, retro_hscroll_table, 224, DMA);"));
        assert!(output
            .main_c
            .contains("VDP_setVerticalScroll(BG_A, retro_parallax_offset_0_y);"));
    }

    #[test]
    fn retrofx_columns_use_vsram_without_splitting_the_horizontal_band() {
        let make_layer = |vertical_strip, speed_y| ParallaxLayerConfig {
            layer_name: String::new(),
            vertical_strip,
            speed_x: if vertical_strip { 0 } else { -2 },
            speed_y,
        };
        let ast = AstOutput {
            nodes: vec![
                AstNode::BindRetroFxPlane { plane: "BG_B" },
                AstNode::SetupParallax {
                    layers: vec![
                        make_layer(true, 1),
                        make_layer(false, 2),
                        make_layer(true, -3),
                    ],
                },
                AstNode::GameLoopBegin,
                AstNode::SpriteUpdate,
                AstNode::VSync,
                AstNode::GameLoopEnd,
            ],
            sprite_assets: Vec::new(),
            logic_scripts: Vec::new(),
        };
        let code = emit_sgdk(&ast, "Columns").main_c;
        assert!(code.contains("VDP_setScrollingMode(HSCROLL_LINE, VSCROLL_COLUMN)"));
        assert!(code.contains("retro_line < 224) retro_hscroll_table"));
        assert!(code.contains("retro_parallax_offset_0_x += -2;"));
        assert!(code.contains("retro_column_1 += -3;"));
        assert!(code.contains("c = 10; c < 20; ++c) retro_vscroll_table[c] = (retro_column_1 + retro_parallax_offset_0_y)"));
        assert!(code.contains(
            "VDP_setHorizontalScrollLine(BG_B, 0, retro_hscroll_table, 224, DMA_QUEUE_COPY)"
        ));
        assert!(code.contains(
            "VDP_setVerticalScrollTile(BG_B, 0, retro_vscroll_table, 20, DMA_QUEUE_COPY)"
        ));
        let narrow = MdVideoProfile {
            width: 256,
            ..Default::default()
        };
        let narrow_code = emit_sgdk_profile(&ast, "Columns", None, narrow).main_c;
        assert!(narrow_code.contains("c = 8; c < 16;"));
    }

    #[test]
    fn main_c_draws_tilemap_with_scroll() {
        let ast = AstOutput {
            nodes: vec![
                AstNode::LoadTilemap {
                    pattern_height: 8,
                    resource_name: "background_tilemap".to_string(),
                    asset_path: "assets/tilesets/level.ppm".to_string(),
                    map_width: 64,
                    map_height: 32,
                    cells: vec![],
                },
                AstNode::DrawTilemap {
                    resource_name: "background_tilemap".to_string(),
                    x: 16,
                    y: 24,
                    scroll_x: 8,
                    scroll_y: 4,
                    plane: None,
                    priority_high: false,
                    priority_regions: Vec::new(),
                },
                AstNode::GameLoopBegin,
                AstNode::SpriteUpdate,
                AstNode::VSync,
                AstNode::GameLoopEnd,
            ],
            sprite_assets: Vec::new(),
            logic_scripts: Vec::new(),
        };

        let output = emit_sgdk(&ast, "Tilemap Demo");

        assert!(output.main_c.contains("VDP_setPlaneSize(64, 32, TRUE);"));
        assert!(output.main_c.contains(
            "VDP_drawImageEx(BG_B, &background_tilemap, TILE_ATTR_FULL(PAL0, FALSE, FALSE, FALSE, TILE_USER_INDEX), 2, 3, TRUE, TRUE);"
        ));
        assert!(output.main_c.contains("VDP_setHorizontalScroll(BG_B, 8);"));
        assert!(output.main_c.contains("VDP_setVerticalScroll(BG_B, 4);"));
    }

    #[test]
    fn tilemap_priority_regions_share_the_loaded_tiles_and_override_painted_cells() {
        use crate::ugdm::components::TilePriorityRegion;

        let ast = AstOutput {
            nodes: vec![
                AstNode::LoadTilemap {
                    pattern_height: 8,
                    resource_name: "pillar".into(),
                    asset_path: "assets/pillar.png".into(),
                    map_width: 2,
                    map_height: 2,
                    cells: vec![2, 2, 0, u32::MAX],
                },
                AstNode::DrawTilemap {
                    resource_name: "pillar".into(),
                    x: 16,
                    y: 24,
                    scroll_x: 0,
                    scroll_y: 0,
                    plane: Some("BG_A".into()),
                    priority_high: false,
                    priority_regions: vec![
                        TilePriorityRegion {
                            x: 0,
                            y: 0,
                            width: 2,
                            height: 1,
                            high: true,
                        },
                        TilePriorityRegion {
                            x: 1,
                            y: 0,
                            width: 1,
                            height: 1,
                            high: false,
                        },
                    ],
                },
                AstNode::GameLoopBegin,
                AstNode::VSync,
                AstNode::GameLoopEnd,
            ],
            sprite_assets: Vec::new(),
            logic_scripts: Vec::new(),
        };
        let main = emit_sgdk(&ast, "Pilastra").main_c;
        let draw = main.find("VDP_drawImageEx(BG_A, &pillar").unwrap();
        let high = main
            .find("VDP_setTileMapEx(BG_A, pillar.tilemap, TILE_ATTR_FULL(PAL0, TRUE")
            .unwrap();
        let low = main
            .find("VDP_setTileMapEx(BG_A, pillar.tilemap, TILE_ATTR_FULL(PAL0, FALSE")
            .unwrap();
        let painted = main
            .find("VDP_setTileMapXY(BG_A, TILE_ATTR_FULL(PAL0, TRUE")
            .unwrap();
        assert!(draw < high && high < low && low < painted);
        assert!(main.contains("TILE_USER_INDEX), 2, 3, 0, 0, region_w, region_h, CPU);"));
        assert!(main.contains("TILE_USER_INDEX), 3, 3, 1, 0, region_w, region_h, CPU);"));
        assert!(main.contains("TILE_ATTR_FULL(PAL0, FALSE, FALSE, FALSE, TILE_USER_INDEX + pillar.tileset->numTile + 0), 3, 3);"));
    }

    #[test]
    fn main_c_applies_painted_tilemap_cells_as_sparse_overlay() {
        let ast = AstOutput {
            nodes: vec![
                AstNode::LoadTilemap {
                    pattern_height: 8,
                    resource_name: "background_tilemap".to_string(),
                    asset_path: "assets/tilesets/level.ppm".to_string(),
                    map_width: 2,
                    map_height: 2,
                    cells: vec![0, 2, u32::MAX, 1],
                },
                AstNode::DrawTilemap {
                    resource_name: "background_tilemap".to_string(),
                    x: 0,
                    y: 0,
                    scroll_x: 0,
                    scroll_y: 0,
                    plane: None,
                    priority_high: false,
                    priority_regions: Vec::new(),
                },
            ],
            sprite_assets: Vec::new(),
            logic_scripts: Vec::new(),
        };

        let output = emit_sgdk(&ast, "Tilemap Overlay Demo");

        // Value N is image tile N-1 from the unoptimized TILESET, uploaded after the image
        // tiles in first-use order (2 -> slot 0, 1 -> slot 1); 0 keeps the base map and
        // u32::MAX writes the blank tile.
        let base = "TILE_USER_INDEX + background_tilemap.tileset->numTile";
        assert!(output.main_c.contains(&format!(
            "if (1 < background_tilemap_cells.numTile) VDP_loadTileData(background_tilemap_cells.tiles + 8, {base} + 0, 1, DMA);"
        )));
        assert!(output.main_c.contains(&format!(
            "if (0 < background_tilemap_cells.numTile) VDP_loadTileData(background_tilemap_cells.tiles + 0, {base} + 1, 1, DMA);"
        )));
        assert!(output.main_c.contains(&format!(
            "VDP_setTileMapXY(BG_B, TILE_ATTR_FULL(PAL0, FALSE, FALSE, FALSE, {base} + 0), 1, 0);"
        )));
        assert!(output.main_c.contains(
            "VDP_setTileMapXY(BG_B, TILE_ATTR_FULL(PAL0, FALSE, FALSE, FALSE, 0), 0, 1);"
        ));
        assert!(output.main_c.contains(&format!(
            "VDP_setTileMapXY(BG_B, TILE_ATTR_FULL(PAL0, FALSE, FALSE, FALSE, {base} + 1), 1, 1);"
        )));
        assert!(
            !output.main_c.contains(", 0, 0);\n"),
            "value 0 keeps the base map"
        );
        assert!(output
            .resources_res
            .contains("TILESET background_tilemap_cells \"assets/tilesets/level.bmp\" NONE NONE"));
        assert!(!output.main_c.contains("VDP_setTileMapDataRectEx"));
    }

    #[test]
    fn main_c_emits_manual_aabb_collision_checks() {
        let ast = AstOutput {
            nodes: vec![
                AstNode::GameLoopBegin,
                AstNode::CheckCollisionAabb {
                    result_name: "collision_player_badnik".to_string(),
                    left: crate::compiler::ast_generator::CollisionBox {
                        entity_id: "player".to_string(),
                        x: 18,
                        y: 28,
                        width: 16,
                        height: 24,
                    },
                    right: crate::compiler::ast_generator::CollisionBox {
                        entity_id: "badnik".to_string(),
                        x: 40,
                        y: 28,
                        width: 24,
                        height: 24,
                    },
                },
                AstNode::SpriteUpdate,
                AstNode::VSync,
                AstNode::GameLoopEnd,
            ],
            sprite_assets: Vec::new(),
            logic_scripts: Vec::new(),
        };

        let output = emit_sgdk(&ast, "Collision Demo");

        assert!(output.main_c.contains("static u8 retro_aabb_intersects("));
        assert!(output.main_c.contains(
            "u8 collision_player_badnik = retro_aabb_intersects(18, 28, 16, 24, 40, 28, 24, 24);"
        ));
        assert!(output.main_c.contains("// Collision: player <-> badnik"));
    }

    #[test]
    fn main_c_reads_sgdk_input_mappings() {
        let ast = AstOutput {
            nodes: vec![
                AstNode::GameLoopBegin,
                AstNode::ReadInputDevice {
                    device: "joypad_1".to_string(),
                    state_var: "joypad_1_state".to_string(),
                },
                AstNode::MapInputAction {
                    result_name: "input_player_move_left".to_string(),
                    entity_id: "player".to_string(),
                    action_name: "move_left".to_string(),
                    state_var: "joypad_1_state".to_string(),
                    button: "DPAD_LEFT".to_string(),
                },
                AstNode::MapInputAction {
                    result_name: "input_player_jump".to_string(),
                    entity_id: "player".to_string(),
                    action_name: "jump".to_string(),
                    state_var: "joypad_1_state".to_string(),
                    button: "BUTTON_A".to_string(),
                },
                AstNode::SpriteUpdate,
                AstNode::VSync,
                AstNode::GameLoopEnd,
            ],
            sprite_assets: Vec::new(),
            logic_scripts: Vec::new(),
        };

        let output = emit_sgdk(&ast, "Input Demo");

        assert!(output
            .main_c
            .contains("u16 joypad_1_state = JOY_readJoypad(JOY_1);"));
        assert!(output
            .main_c
            .contains("u16 input_player_move_left = joypad_1_state & BUTTON_LEFT;"));
        assert!(output
            .main_c
            .contains("u16 input_player_jump = joypad_1_state & BUTTON_A;"));
        assert!(output.main_c.contains("// Input: player.move_left"));
        assert!(output.main_c.contains("// Input: player.jump"));
    }

    #[test]
    fn main_c_emits_apply_physics_with_velocity_state() {
        let ast = AstOutput {
            nodes: vec![
                AstNode::SpawnSprite {
                    var_name: "spr_hero".to_string(),
                    resource_name: "hero".to_string(),
                    x: 16,
                    y: 24,
                    priority_high: true,
                },
                AstNode::GameLoopBegin,
                AstNode::ApplyPhysics {
                    var_name: "spr_hero".to_string(),
                    gravity: true,
                    gravity_strength: 6,
                    max_velocity_x: 48,
                    max_velocity_y: 96,
                    friction: 2,
                    bounce: 35,
                    floor_y: None,
                    ground: None,
                },
                AstNode::SpriteUpdate,
                AstNode::VSync,
                AstNode::GameLoopEnd,
            ],
            sprite_assets: vec![sprite_asset_with_animation(6, true)],
            logic_scripts: Vec::new(),
        };

        let output = emit_sgdk(&ast, "Physics Demo");

        assert!(output.main_c.contains("static s32 spr_hero_vel_x = 0;"));
        assert!(output.main_c.contains("static s32 spr_hero_vel_y = 0;"));
        assert!(output.main_c.contains("spr_hero_vel_y += 6;"));
        assert!(output
            .main_c
            .contains("if (spr_hero_vel_x > 48) spr_hero_vel_x = 48;"));
        assert!(output
            .main_c
            .contains("if (spr_hero_vel_y > 96) spr_hero_vel_y = 96;"));
        assert!(output
            .main_c
            .contains("s16 spr_hero_next_x = spr_hero_x + (spr_hero_vel_x / 16);"));
        assert!(output
            .main_c
            .contains("SPR_setPosition(spr_hero, spr_hero_x, spr_hero_y);"));
    }

    #[test]
    fn main_c_emits_runtime_tilemap_scroll_and_camera_commands() {
        let ast = AstOutput {
            nodes: vec![
                AstNode::LoadTilemap {
                    pattern_height: 8,
                    resource_name: "level_bg".to_string(),
                    asset_path: "assets/tilesets/level.png".to_string(),
                    map_width: 32,
                    map_height: 32,
                    cells: vec![],
                },
                AstNode::DrawTilemap {
                    resource_name: "level_bg".to_string(),
                    x: 0,
                    y: 0,
                    scroll_x: 0,
                    scroll_y: 0,
                    plane: None,
                    priority_high: false,
                    priority_regions: Vec::new(),
                },
                AstNode::GameLoopBegin,
                AstNode::ScrollTilemap {
                    layer: "BG_B".to_string(),
                    dx: 3,
                    dy: -2,
                },
                AstNode::MoveCamera {
                    target: "spr_hero".to_string(),
                    x: 12,
                    y: -4,
                },
                AstNode::SpriteUpdate,
                AstNode::VSync,
                AstNode::GameLoopEnd,
            ],
            sprite_assets: Vec::new(),
            logic_scripts: Vec::new(),
        };

        let output = emit_sgdk(&ast, "Scroll Demo");

        assert!(output.main_c.contains("static s16 tm_scroll_x_bg_b = 0;"));
        assert!(output.main_c.contains("static s16 tm_scroll_y_bg_b = 0;"));
        assert!(output.main_c.contains("tm_scroll_x_bg_b += 3;"));
        assert!(output.main_c.contains("tm_scroll_y_bg_b += -2;"));
        assert!(output
            .main_c
            .contains("VDP_setHorizontalScroll(BG_B, tm_scroll_x_bg_b);"));
        assert!(output
            .main_c
            .contains("VDP_setVerticalScroll(BG_B, tm_scroll_y_bg_b);"));
        assert!(output
            .main_c
            .contains("VDP_setHorizontalScroll(BG_B, spr_hero_x + 12);"));
        assert!(output
            .main_c
            .contains("VDP_setVerticalScroll(BG_B, spr_hero_y + -4);"));
    }

    #[test]
    fn main_c_move_camera_falls_back_to_bg_a_without_tilemaps() {
        let ast = AstOutput {
            nodes: vec![
                AstNode::GameLoopBegin,
                AstNode::MoveCamera {
                    target: "spr_hero".to_string(),
                    x: 12,
                    y: -4,
                },
                AstNode::SpriteUpdate,
                AstNode::VSync,
                AstNode::GameLoopEnd,
            ],
            sprite_assets: Vec::new(),
            logic_scripts: Vec::new(),
        };

        let output = emit_sgdk(&ast, "Fallback Camera");

        assert!(output
            .main_c
            .contains("VDP_setHorizontalScroll(BG_A, spr_hero_x + 12);"));
        assert!(output
            .main_c
            .contains("VDP_setVerticalScroll(BG_A, spr_hero_y + -4);"));
    }

    #[test]
    fn main_c_move_camera_scrolls_both_background_planes_when_two_tilemaps_are_active() {
        let ast = AstOutput {
            nodes: vec![
                AstNode::LoadTilemap {
                    pattern_height: 8,
                    resource_name: "level_bg".to_string(),
                    asset_path: "assets/tilesets/level.png".to_string(),
                    map_width: 32,
                    map_height: 32,
                    cells: vec![],
                },
                AstNode::DrawTilemap {
                    resource_name: "level_bg".to_string(),
                    x: 0,
                    y: 0,
                    scroll_x: 0,
                    scroll_y: 0,
                    plane: None,
                    priority_high: false,
                    priority_regions: Vec::new(),
                },
                AstNode::LoadTilemap {
                    pattern_height: 8,
                    resource_name: "foreground".to_string(),
                    asset_path: "assets/tilesets/foreground.png".to_string(),
                    map_width: 32,
                    map_height: 32,
                    cells: vec![],
                },
                AstNode::DrawTilemap {
                    resource_name: "foreground".to_string(),
                    x: 0,
                    y: 0,
                    scroll_x: 0,
                    scroll_y: 0,
                    plane: None,
                    priority_high: false,
                    priority_regions: Vec::new(),
                },
                AstNode::GameLoopBegin,
                AstNode::MoveCamera {
                    target: "spr_hero".to_string(),
                    x: 12,
                    y: -4,
                },
                AstNode::SpriteUpdate,
                AstNode::VSync,
                AstNode::GameLoopEnd,
            ],
            sprite_assets: Vec::new(),
            logic_scripts: Vec::new(),
        };

        let output = emit_sgdk(&ast, "Dual Plane Camera");

        assert!(output
            .main_c
            .contains("VDP_setHorizontalScroll(BG_B, spr_hero_x + 12);"));
        assert!(output
            .main_c
            .contains("VDP_setVerticalScroll(BG_B, spr_hero_y + -4);"));
        assert!(output
            .main_c
            .contains("VDP_setHorizontalScroll(BG_A, spr_hero_x + 12);"));
        assert!(output
            .main_c
            .contains("VDP_setVerticalScroll(BG_A, spr_hero_y + -4);"));
    }

    #[test]
    fn main_c_emits_nodegraph_logic_inside_game_loop() {
        let ast = AstOutput {
            nodes: vec![
                AstNode::GameLoopBegin,
                AstNode::SpriteUpdate,
                AstNode::VSync,
                AstNode::GameLoopEnd,
            ],
            sprite_assets: Vec::new(),
            logic_scripts: vec![logic_script()],
        };

        let output = emit_sgdk(&ast, "Logic Demo");

        assert!(output.main_c.contains("static u8 retro_aabb_intersects("));
        assert!(output
            .main_c
            .contains("spr_player_x += 2; spr_player_y += -1;"));
        assert!(output.main_c.contains(
            "if (retro_aabb_intersects(spr_player_x + 0, spr_player_y + 0, 16, 16, spr_enemy_x + 1, spr_enemy_y + 2, 16, 16)) {"
        ));
        assert!(output
            .main_c
            .contains("XGM_startPlayPCM(SFX_JUMP, 1, SOUND_PCM_CH2);"));
    }

    #[test]
    fn main_c_emits_logic_var_math_and_compare_branching() {
        let ast = AstOutput {
            nodes: vec![
                AstNode::GameLoopBegin,
                AstNode::SpriteUpdate,
                AstNode::VSync,
                AstNode::GameLoopEnd,
            ],
            sprite_assets: Vec::new(),
            logic_scripts: vec![LogicScript {
                ops: vec![
                    LogicOp::SetVar {
                        var_name: "score".to_string(),
                        value: LogicMathExpr::Div(
                            Box::new(LogicMathExpr::Mul(
                                Box::new(LogicMathExpr::Add(
                                    Box::new(LogicMathExpr::Var("score".to_string())),
                                    Box::new(LogicMathExpr::Literal(2)),
                                )),
                                Box::new(LogicMathExpr::Sub(
                                    Box::new(LogicMathExpr::Literal(6)),
                                    Box::new(LogicMathExpr::Literal(1)),
                                )),
                            )),
                            Box::new(LogicMathExpr::Literal(5)),
                        ),
                    },
                    LogicOp::ConditionBool {
                        condition: LogicBoolExpr::Compare {
                            op: CompareOp::Gte,
                            left: Box::new(LogicMathExpr::Var("score".to_string())),
                            right: Box::new(LogicMathExpr::Literal(10)),
                        },
                        if_true: vec![LogicOp::PlaySound {
                            sfx: "win".to_string(),
                        }],
                        if_false: vec![LogicOp::PlaySound {
                            sfx: "lose".to_string(),
                        }],
                    },
                ],
            }],
        };

        let output = emit_sgdk(&ast, "Logic Vars Demo");

        assert!(output
            .main_c
            .contains("static volatile s32 logic_var_score = 0;"));
        assert!(output
            .main_c
            .contains("logic_var_score = (((logic_var_score + 2) * (6 - 1)) / 5);"));
        assert!(output.main_c.contains("if ((logic_var_score >= 10)) {"));
        assert!(output
            .main_c
            .contains("XGM_startPlayPCM(SFX_WIN, 1, SOUND_PCM_CH2);"));
        assert!(output.main_c.contains("} else {"));
        assert!(output
            .main_c
            .contains("XGM_startPlayPCM(SFX_LOSE, 1, SOUND_PCM_CH2);"));
    }

    #[test]
    fn main_c_declares_logic_vars_inside_source_mapped_ops() {
        let ast = AstOutput {
            nodes: vec![
                AstNode::GameLoopBegin,
                AstNode::SpriteUpdate,
                AstNode::VSync,
                AstNode::GameLoopEnd,
            ],
            sprite_assets: Vec::new(),
            logic_scripts: vec![LogicScript {
                ops: vec![LogicOp::SourceMapped {
                    graph_sha256: "fixture-graph".to_string(),
                    instance_id: "player".to_string(),
                    node_id: "velocity".to_string(),
                    semantic_stage: "set_velocity".to_string(),
                    op: Box::new(LogicOp::SetVelocity {
                        target_name: "player".to_string(),
                        vx: LogicMathExpr::Literal(2),
                        vy: LogicMathExpr::Literal(0),
                        runtime_var: None,
                    }),
                }],
            }],
        };

        let output = emit_sgdk(&ast, "Source Mapped Vars");

        assert!(output
            .main_c
            .contains("static volatile s32 logic_var_player_vx = 0;"));
        assert!(output
            .main_c
            .contains("static volatile s32 logic_var_player_vy = 0;"));
        assert!(output.main_c.contains("static s32 spr_player_vel_y = 0;"));
        assert!(output.main_c.contains("logic_var_player_vx = 2;"));
        assert!(output.main_c.contains("spr_player_vel_y = 0;"));
    }

    #[test]
    fn main_c_emits_exact_recovered_addq_word_semantics() {
        let ast = AstOutput {
            nodes: vec![
                AstNode::GameLoopBegin,
                AstNode::SpriteUpdate,
                AstNode::VSync,
                AstNode::GameLoopEnd,
            ],
            sprite_assets: Vec::new(),
            logic_scripts: vec![LogicScript {
                ops: vec![LogicOp::RomAddQWord {
                    var_name: "rom_d0".to_string(),
                    immediate: 1,
                }],
            }],
        };

        let output = emit_sgdk(&ast, "Recovered ROM Logic");

        assert!(output
            .main_c
            .contains("static volatile s32 logic_var_rom_d0 = 0x12340058;"));
        assert!(output.main_c.contains("rds_logic_recovery_oracle_value"));
        assert!(output
            .main_c
            .contains("rds_logic_recovery_prelude_frame < 83"));
        assert!(output
            .main_c
            .contains("rds_rom_word_result = (u16)(rds_rom_word_before + 1)"));
        assert!(output
            .main_c
            .contains("logic_var_rom_d0_n = (rds_rom_word_result & 0x8000) != 0"));
        assert!(output
            .main_c
            .contains("logic_var_rom_d0_c = (rds_rom_word_before > (u16)(0xFFFF - 1))"));
    }

    #[test]
    fn main_c_emits_fsm_builder_if_chain() {
        let ast = AstOutput {
            nodes: vec![
                AstNode::GameLoopBegin,
                AstNode::SpriteUpdate,
                AstNode::VSync,
                AstNode::GameLoopEnd,
            ],
            sprite_assets: Vec::new(),
            logic_scripts: vec![LogicScript {
                ops: vec![LogicOp::StateMachine {
                    machine_var: "fsm_state".to_string(),
                    states: vec![
                        crate::compiler::ast_generator::LogicFsmState {
                            state_name: "idle".to_string(),
                            state_index: 0,
                            body: Vec::new(),
                            transitions: vec![crate::compiler::ast_generator::LogicFsmTransition {
                                condition: LogicBoolExpr::Compare {
                                    op: CompareOp::Gt,
                                    left: Box::new(LogicMathExpr::Var("speed".to_string())),
                                    right: Box::new(LogicMathExpr::Literal(0)),
                                },
                                target_state: "run".to_string(),
                                target_index: 1,
                                if_matched: Vec::new(),
                                if_unmatched: Vec::new(),
                            }],
                        },
                        crate::compiler::ast_generator::LogicFsmState {
                            state_name: "run".to_string(),
                            state_index: 1,
                            body: vec![LogicOp::MoveSprite {
                                target_var: "spr_player".to_string(),
                                dx: 2,
                                dy: 0,
                                face: false,
                            }],
                            transitions: Vec::new(),
                        },
                    ],
                }],
            }],
        };

        let output = emit_sgdk(&ast, "FSM Demo");

        assert!(output
            .main_c
            .contains("static volatile s32 logic_var_fsm_state = 0;"));
        assert!(output.main_c.contains("if (logic_var_fsm_state == 0) {"));
        assert!(output.main_c.contains("logic_var_fsm_state = 1;"));
        assert!(output
            .main_c
            .contains("else if (logic_var_fsm_state == 1) {"));
        assert!(output.main_c.contains("SPR_setPosition(spr_player"));
    }

    #[test]
    fn main_c_emits_flow_while_and_for_loops() {
        let ast = AstOutput {
            nodes: vec![
                AstNode::GameLoopBegin,
                AstNode::SpriteUpdate,
                AstNode::VSync,
                AstNode::GameLoopEnd,
            ],
            sprite_assets: Vec::new(),
            logic_scripts: vec![LogicScript {
                ops: vec![LogicOp::WhileLoop {
                    condition: LogicBoolExpr::Compare {
                        op: CompareOp::Gt,
                        left: Box::new(LogicMathExpr::Var("speed".to_string())),
                        right: Box::new(LogicMathExpr::Literal(0)),
                    },
                    body: vec![LogicOp::MoveSprite {
                        target_var: "spr_player".to_string(),
                        dx: 1,
                        dy: 0,
                        face: false,
                    }],
                    done: vec![LogicOp::ForLoop {
                        loop_var: "idx".to_string(),
                        count: LogicMathExpr::Literal(3),
                        body: vec![LogicOp::PlaySound {
                            sfx: "jump".to_string(),
                        }],
                        done: Vec::new(),
                    }],
                }],
            }],
        };

        let output = emit_sgdk(&ast, "Flow Demo");

        assert!(output.main_c.contains("while ((logic_var_speed > 0)) {"));
        assert!(output
            .main_c
            .contains("for (s16 idx = 0; idx < 3; idx++) {"));
        assert!(output
            .main_c
            .contains("XGM_startPlayPCM(SFX_JUMP, 1, SOUND_PCM_CH2);"));
    }

    #[test]
    fn main_c_emits_timeline_sequence_switch() {
        let ast = AstOutput {
            nodes: vec![
                AstNode::GameLoopBegin,
                AstNode::SpriteUpdate,
                AstNode::VSync,
                AstNode::GameLoopEnd,
            ],
            sprite_assets: Vec::new(),
            logic_scripts: vec![LogicScript {
                ops: vec![LogicOp::TimelineSequence {
                    triggered: false,
                    counter_var: "timeline_intro".to_string(),
                    slots: vec![
                        crate::compiler::ast_generator::LogicTimelineSlot {
                            delay_frames: 15,
                            actions: vec![LogicOp::MoveSprite {
                                target_var: "spr_player".to_string(),
                                dx: 2,
                                dy: 0,
                                face: false,
                            }],
                        },
                        crate::compiler::ast_generator::LogicTimelineSlot {
                            delay_frames: 30,
                            actions: vec![LogicOp::PlaySound {
                                sfx: "jump".to_string(),
                            }],
                        },
                    ],
                }],
            }],
        };

        let output = emit_sgdk(&ast, "Timeline Demo");

        assert!(output
            .main_c
            .contains("static volatile s32 logic_var_timeline_intro = 0;"));
        assert!(output.main_c.contains("logic_var_timeline_intro++;"));
        assert!(output
            .main_c
            .contains("switch (logic_var_timeline_intro) {"));
        assert!(output.main_c.contains("case 15:"));
        assert!(output.main_c.contains("case 30:"));
        assert!(output
            .main_c
            .contains("XGM_startPlayPCM(SFX_JUMP, 1, SOUND_PCM_CH2);"));
    }

    #[test]
    fn main_c_emits_hardware_event_handlers_and_registration() {
        let ast = AstOutput {
            nodes: vec![
                AstNode::GameLoopBegin,
                AstNode::SpriteUpdate,
                AstNode::VSync,
                AstNode::GameLoopEnd,
            ],
            sprite_assets: Vec::new(),
            logic_scripts: vec![
                LogicScript {
                    ops: vec![LogicOp::HardwareEvent {
                        event: HardwareEventKind::VBlank,
                        ops: vec![LogicOp::MoveSprite {
                            target_var: "spr_player".to_string(),
                            dx: 1,
                            dy: 0,
                            face: false,
                        }],
                    }],
                },
                LogicScript {
                    ops: vec![LogicOp::HardwareEvent {
                        event: HardwareEventKind::HBlank,
                        ops: vec![LogicOp::PlaySound {
                            sfx: "jump".to_string(),
                        }],
                    }],
                },
            ],
        };

        let output = emit_sgdk(&ast, "Event Demo");

        assert!(output
            .main_c
            .contains("static void retro_on_vblank(void) {"));
        assert!(output
            .main_c
            .contains("static void retro_on_hblank(void) {"));
        assert!(output
            .main_c
            .contains("SYS_setVBlankCallback(retro_on_vblank);"));
        assert!(output
            .main_c
            .contains("SYS_setHIntCallback(rds_latch_hblank);"));
        assert!(output
            .main_c
            .contains("XGM_startPlayPCM(SFX_JUMP, 1, SOUND_PCM_CH2);"));
    }
}

#[cfg(test)]
mod tilemap_plane_tests {
    use super::*;

    fn tm(plane: Option<&str>) -> AstNode {
        AstNode::DrawTilemap {
            resource_name: "t".to_string(),
            x: 0,
            y: 0,
            scroll_x: 0,
            scroll_y: 0,
            plane: plane.map(str::to_string),
            priority_high: false,
            priority_regions: Vec::new(),
        }
    }

    fn ast(nodes: Vec<AstNode>) -> AstOutput {
        AstOutput {
            nodes,
            sprite_assets: Vec::new(),
            logic_scripts: Vec::new(),
        }
    }

    #[test]
    fn implicit_order_is_unchanged_and_explicit_choice_wins() {
        assert_eq!(
            resolved_tilemap_planes(&ast(vec![tm(None), tm(None), tm(None)])),
            vec!["BG_B", "BG_A", "WINDOW"]
        );
        assert_eq!(
            resolved_tilemap_planes(&ast(vec![tm(Some("BG_A")), tm(Some("BG_B"))])),
            vec!["BG_A", "BG_B"]
        );
    }
}
