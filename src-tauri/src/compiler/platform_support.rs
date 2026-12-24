//! Contrato de suporte de nos logicos por plataforma (Experimental).
//!
//! Antes de gerar qualquer codigo, o build recusa grafos com nos que o emissor da
//! plataforma nao sabe traduzir, com diagnostico estruturado (plataforma, entidade, no).
//! Vale para grafos editados no app, importados ou alterados fora dele.

use crate::core::diagnostics::{target_build_area, ActionableDiagnostic};
use crate::ugdm::entities::Scene;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

// The editor and the compiler consume the same translation restrictions. This
// table never grants support: each emitter still validates the lowered program.
#[derive(serde::Deserialize)]
struct PlatformSupport {
    ports: PortContract,
    conditional: BTreeMap<String, BTreeSet<String>>,
    nodes: BTreeMap<String, BTreeMap<String, String>>,
    path: PathReasons,
}

type PortMap = BTreeMap<String, BTreeSet<String>>;

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct PortContract {
    exec_input: BTreeSet<String>,
    exec_output: PortMap,
    int_input: PortMap,
    int_output: PortMap,
    bool_input: PortMap,
    bool_output: PortMap,
    preview_input: PortMap,
    input_branches: BTreeSet<String>,
    ordered_outputs: BTreeSet<String>,
}

fn contains_port(map: &PortMap, kind: &str, port: &str) -> bool {
    map.get(kind).is_some_and(|ports| ports.contains(port))
}

// Check the compiler's ports, not arbitrary declarations in an imported document.
fn connection_issues(graph: &GraphNodes) -> Vec<(&str, String)> {
    let ports = &SUPPORT.ports;
    let kinds: HashMap<_, _> = graph
        .nodes
        .iter()
        .map(|n| (n.id.as_str(), n.node_type.as_str()))
        .collect();
    let mut errors = Vec::new();
    let mut outputs = HashSet::new();
    let mut inputs = HashSet::new();
    let mut successors: HashMap<&str, Vec<&str>> = HashMap::new();
    let mut incoming: HashMap<&str, usize> = kinds.keys().map(|&id| (id, 0)).collect();
    for edge in &graph.edges {
        let from = edge.from_node.as_str();
        let to = edge.to_node.as_str();
        let output = edge.from_port.as_str();
        let input = edge.to_port.as_str();
        let report = |id, reason| (id, format!("{reason} em {from}.{output} → {to}.{input}"));
        let (Some(&src), Some(&dst)) = (kinds.get(from), kinds.get(to)) else {
            errors.push(report(
                if kinds.contains_key(from) { from } else { to },
                "ligação incompleta",
            ));
            continue;
        };
        if input == "exec" {
            if !ports.exec_input.contains(dst) || !contains_port(&ports.exec_output, output, src) {
                errors.push(report(from, "porta de execução inválida"));
                continue;
            }
            // Legacy input branches use 'true' for the same action as 'exec'.
            let key = if ports.input_branches.contains(src) && output == "true" {
                "exec"
            } else {
                output
            };
            if !ports.ordered_outputs.contains(src) && !outputs.insert((from, key)) {
                errors.push(report(from, "saída com mais de um destino de execução"));
            }
        } else {
            let number = contains_port(&ports.int_output, src, output);
            let predicate = contains_port(&ports.bool_input, dst, input);
            if contains_port(&ports.preview_input, dst, input) {
                errors.push(report(to, "a ROM usa o valor do cartão e não lê a ligação"));
                continue;
            }
            if !(number && contains_port(&ports.int_input, dst, input)
                || predicate && (number || contains_port(&ports.bool_output, src, output)))
            {
                errors.push(report(to, "portas de dados incompatíveis ou ausentes"));
                continue;
            }
            let key = if predicate && input == "guard" {
                "condition"
            } else {
                input
            };
            if !inputs.insert((to, key)) {
                errors.push(report(to, "entrada com mais de uma fonte"));
            }
        }
        successors.entry(from).or_default().push(to);
        *incoming.entry(to).or_default() += 1;
    }
    // Topological traversal prevents truncating execution cycles or descending
    // forever into a self-referential arithmetic expression in the lowerer.
    let mut ready: Vec<_> = incoming
        .iter()
        .filter_map(|(&id, &n)| (n == 0).then_some(id))
        .collect();
    while let Some(id) = ready.pop() {
        for &next in successors.get(id).into_iter().flatten() {
            if let Some(count) = incoming.get_mut(next) {
                *count -= 1;
                if *count == 0 {
                    ready.push(next);
                }
            }
        }
    }
    if let Some(node) = graph
        .nodes
        .iter()
        .find(|n| incoming.get(n.id.as_str()).is_some_and(|&count| count > 0))
    {
        errors.push((
            node.id.as_str(),
            "a regra depende de um ciclo de ligações. Use um evento ou laço com limite".into(),
        ));
    }
    errors
}

#[derive(serde::Deserialize)]
struct PathReasons {
    unsupported: String,
    sprite: String,
    conflict: String,
}

static SUPPORT: std::sync::LazyLock<PlatformSupport> = std::sync::LazyLock::new(|| {
    serde_json::from_str(include_str!(
        "../../../data/nodegraph_authoring/platform_support.json"
    ))
    .expect("invalid embedded platform support contract")
});

pub(super) fn translation_refusal(target: &str, kind: &str) -> Option<&'static str> {
    SUPPORT.nodes.get(target)?.get(kind).map(String::as_str)
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct LogicSupportIssue {
    pub platform: String,
    pub entity_id: String,
    pub node_id: String,
    pub node_type: String,
    pub reason: String,
}

/// Same ordering and diagnostics for the resolved draft and the build.
pub fn scene_support_issues(target: &str, scene: &Scene) -> Vec<LogicSupportIssue> {
    let mut issues = logic_support_issues(target, scene);
    issues.extend(behavior_reference_issues(scene));
    issues.extend(path_support_issues(target, scene));
    issues.extend(pose_attachment_issues(target, scene));
    issues.extend(surface_material_issue(target, scene));
    issues.extend(path_trigger_issues(target, scene));
    issues.extend(tilemap_plane_issues(target, scene));
    issues.extend(crushed_condition_issues(target, scene));
    issues.extend(sprite_priority_issues(target, scene));
    if let Err(issue) = retrofx_scroll_plane(target, scene) {
        issues.push(issue);
    }
    if let Err(issue) = compile_wave_band(target, scene) {
        issues.push(issue);
    }
    issues
}

pub fn pose_attachment_issues(target: &str, scene: &Scene) -> Vec<LogicSupportIssue> {
    let find = |id: &str| scene.entities.iter().find(|entity| entity.entity_id == id);
    let mut issues = Vec::new();
    for entity in &scene.entities {
        let components = &entity.components;
        let Some(link) = &components.pose_attachment else {
            continue;
        };
        let check = || -> Result<(), &str> {
            if target != "megadrive" {
                return Err("encaixes de pose exigem Mega Drive");
            }
            let actor = find(&link.actor).ok_or("ator do encaixe ausente")?;
            let mut visited = std::collections::HashSet::from([entity.entity_id.as_str()]);
            let mut next = Some(actor);
            while let Some(current) = next {
                if !visited.insert(current.entity_id.as_str()) {
                    return Err("vínculo circular de encaixe");
                }
                next = current
                    .components
                    .pose_attachment
                    .as_ref()
                    .and_then(|edge| find(&edge.actor));
            }
            if actor.components.pose_attachment.is_some() {
                return Err("o ator de um encaixe precisa ter posição própria");
            }
            if entity.prefab.is_some()
                || components.sprite.is_none()
                || components.physics.is_some()
                || components.input.is_some()
                || components.collision.is_some()
                || components.path.is_some()
                || components.tilemap.is_some()
                || components.hud.is_some()
                || components.camera.is_some()
                || components.logic.is_some()
            {
                return Err(
                    "o acessório precisa ser um sprite visual com posição controlada pelo encaixe",
                );
            }
            if !(-511..=511).contains(&link.offset.x) || !(-511..=511).contains(&link.offset.y) {
                return Err("o deslocamento do encaixe deve ficar entre −511 e 511 px");
            }
            let sprite = actor
                .components
                .sprite
                .as_ref()
                .ok_or("ator do encaixe sem sprite")?;
            if sprite
                .animations
                .values()
                .any(|clip| clip.mugen_frames.is_some())
            {
                return Err("o ator do encaixe precisa usar animações autorais");
            }
            if components.sprite.as_ref().is_some_and(|child| {
                child
                    .animations
                    .values()
                    .any(|clip| clip.mugen_frames.is_some() || !clip.pose_alignment.is_empty())
            }) {
                return Err("o acessório precisa usar a posição do encaixe em todas as poses");
            }
            if !sprite.animations.values().any(|clip| {
                clip.pose_sockets
                    .values()
                    .any(|points| points.iter().any(|point| point.name == link.socket))
            }) {
                return Err("ponto nomeado ausente nas poses do ator");
            }
            Ok(())
        };
        if let Err(reason) = check() {
            issues.push(LogicSupportIssue {
                platform: target.into(),
                entity_id: entity.entity_id.clone(),
                node_id: "pose_attachment".into(),
                node_type: "pose_attachment".into(),
                reason: reason.into(),
            });
        }
    }
    issues
}

pub fn surface_material_issue(target: &str, scene: &Scene) -> Option<LogicSupportIssue> {
    let map = scene
        .collision_map
        .as_ref()
        .filter(|map| !map.materials.is_empty())?;
    let validate = || -> Result<(), &str> {
        if target != "megadrive" {
            return Err("materiais da colisão exigem Mega Drive");
        }
        let mut names = std::collections::HashSet::new();
        let mut cells = std::collections::HashSet::new();
        if map.materials.len() > 15 {
            return Err("use até 15 materiais na cena");
        }
        for material in &map.materials {
            if material.name.trim().is_empty()
                || material.name.len() > 32
                || !names.insert(&material.name)
                || material.friction > 16
            {
                return Err("cada material precisa ter nome único e atrito entre 0 e 16");
            }
            if let Some(sound) = &material.step_sound {
                if !scene.entities.iter().any(|entity| {
                    entity
                        .components
                        .audio
                        .as_ref()
                        .is_some_and(|audio| audio.sfx.contains_key(sound))
                }) {
                    return Err("som de passo não está registrado na cena");
                }
            }
            if material
                .cells
                .iter()
                .any(|&idx| !cells.insert(idx) || map.data.get(idx as usize) != Some(&1))
            {
                return Err(
                    "cada célula de material precisa ser sólida e pertencer a um só material",
                );
            }
        }
        Ok(())
    };
    validate().err().map(|reason| LogicSupportIssue {
        platform: target.into(),
        entity_id: scene.scene_id.clone(),
        node_id: "surface_materials".into(),
        node_type: "surface_materials".into(),
        reason: reason.into(),
    })
}

/// R5: object paths are refused before codegen when invalid, unsupported on the target, or
/// competing with physics/input for the same object's position.
pub fn path_support_issues(target: &str, resolved_scene: &Scene) -> Vec<LogicSupportIssue> {
    let mut issues = Vec::new();
    for entity in &resolved_scene.entities {
        let Some(path) = entity.components.path.as_ref() else {
            continue;
        };
        let reason = if let Some(why) = crate::ugdm::components::path_issue(path) {
            Some(why)
        } else if target != "megadrive" {
            Some(SUPPORT.path.unsupported.clone())
        } else if entity.components.sprite.is_none() {
            Some(SUPPORT.path.sprite.clone())
        } else if entity.components.physics.is_some() || entity.components.input.is_some() {
            Some(SUPPORT.path.conflict.clone())
        } else {
            None
        };
        if let Some(reason) = reason {
            issues.push(LogicSupportIssue {
                platform: target.to_string(),
                entity_id: entity.entity_id.clone(),
                node_id: "path".to_string(),
                node_type: "path".to_string(),
                reason,
            });
        }
    }
    issues
}

/// Effective plane in draw order. Shared with the emitter; no automatic reassignment of legacy
/// scenes. Mixed explicit/automatic collisions are errors, never silent overwrites.
pub fn effective_tilemap_plane(index: usize, plane: Option<&str>) -> &str {
    plane.unwrap_or(match index {
        0 => "BG_B",
        1 => "BG_A",
        _ => "WINDOW",
    })
}

fn scroll_plane(scene: &Scene, entity_id: &str) -> Option<&'static str> {
    let (index, tilemap) = scene
        .entities
        .iter()
        .filter_map(|entity| entity.components.tilemap.as_ref().map(|map| (entity, map)))
        .enumerate()
        .find_map(|(index, (entity, map))| {
            (entity.entity_id == entity_id).then_some((index, map))
        })?;
    match effective_tilemap_plane(index, tilemap.plane.as_deref()) {
        "BG_A" => Some("BG_A"),
        "BG_B" => Some("BG_B"),
        _ => None,
    }
}

pub(super) fn retrofx_scroll_plane(
    target: &str,
    scene: &Scene,
) -> Result<Option<&'static str>, LogicSupportIssue> {
    let Some(fx) = &scene.retrofx else {
        return Ok(None);
    };
    let columns = fx
        .parallax_layers
        .iter()
        .filter(|l| l.enabled && l.vertical_strip)
        .count();
    if columns > 0 && (target != "megadrive" || fx.scroll_entity_id.is_none()) {
        return Err(LogicSupportIssue {
            platform: target.to_string(),
            entity_id: fx.scroll_entity_id.clone().unwrap_or_default(),
            node_id: "retrofx-columns".into(),
            node_type: "retrofx_scroll".into(),
            reason: "As faixas verticais exigem um fundo do Mega Drive no Plano A ou B.".into(),
        });
    }
    let Some(id) = &fx.scroll_entity_id else {
        return Ok(None);
    };
    if target != "megadrive"
        || !(fx.parallax_layers.iter().any(|l| l.enabled)
            || fx.raster_lines.iter().any(|l| l.enabled))
    {
        return Ok(None);
    }
    scroll_plane(scene, id)
        .map(Some)
        .ok_or_else(|| LogicSupportIssue {
            platform: target.to_string(),
            entity_id: id.clone(),
            node_id: "retrofx-scroll".into(),
            node_type: "retrofx_scroll".into(),
            reason: "Fundo indisponível. Escolha um mapa do Plano A ou B em Efeitos.".into(),
        })
}

pub struct CompiledWaveBand<'scene> {
    pub settings: &'scene crate::ugdm::entities::RetroFXWaveBand,
    pub plane: &'static str,
}

pub fn compile_wave_band<'scene>(
    target: &str,
    scene: &'scene Scene,
) -> Result<Option<CompiledWaveBand<'scene>>, LogicSupportIssue> {
    let Some(fx) = &scene.retrofx else {
        return Ok(None);
    };
    let Some(wave) = &fx.wave else {
        return Ok(None);
    };
    let refuse = |reason: &str| LogicSupportIssue {
        platform: target.to_string(),
        entity_id: wave.entity_id.clone(),
        node_id: "retrofx-wave".to_string(),
        node_type: "retrofx_wave".to_string(),
        reason: reason.to_string(),
    };
    if target != "megadrive" {
        return Err(refuse("Ondular só usa o scroll por linha do Mega Drive"));
    }
    let plane = scroll_plane(scene, &wave.entity_id)
        .ok_or_else(|| refuse("escolha um tilemap residente no Plano A ou B"))?;
    if wave.first_line > wave.last_line
        || wave.last_line >= crate::ugdm::entities::RETROFX_WAVE_LINES
        || !(1..=24).contains(&wave.amplitude)
        || !(8..=224).contains(&wave.wavelength)
        || !(-32..=32).contains(&wave.speed)
    {
        return Err(refuse(
            "use linhas 0–223, amplitude 1–24 px, comprimento 8–224 linhas e velocidade -32–32",
        ));
    }
    let legacy_camera = scene.entities.iter().any(|entity| {
        entity
            .components
            .camera
            .as_ref()
            .is_some_and(|camera| camera.visual.is_none() && camera.follow_entity.is_some())
    });
    if fx.parallax_layers.iter().any(|layer| layer.enabled)
        || fx.raster_lines.iter().any(|line| line.enabled)
        || legacy_camera
    {
        return Err(refuse(
            "use a câmera visual para paralaxe e desligue as linhas raster e a paralaxe legadas",
        ));
    }
    Ok(Some(CompiledWaveBand {
        settings: wave,
        plane,
    }))
}

/// R5: validate all effective planes, including mixed explicit/automatic allocation.
pub fn tilemap_plane_issues(target: &str, resolved_scene: &Scene) -> Vec<LogicSupportIssue> {
    let mut issues = Vec::new();
    let mut seen: std::collections::HashMap<&str, &str> = std::collections::HashMap::new();
    for (index, (entity, tilemap)) in resolved_scene
        .entities
        .iter()
        .filter_map(|entity| {
            entity
                .components
                .tilemap
                .as_ref()
                .map(|tilemap| (entity, tilemap))
        })
        .enumerate()
    {
        let plane = effective_tilemap_plane(index, tilemap.plane.as_deref());
        let reason = if tilemap.plane.is_some() && plane != "BG_A" && plane != "BG_B" {
            Some(format!("plano '{plane}' invalido (use BG_A ou BG_B)"))
        } else if target != "megadrive"
            && (tilemap.plane.is_some() || tilemap.priority || !tilemap.priority_regions.is_empty())
        {
            Some("plano/prioridade explicitos ainda sem runtime nesta plataforma".to_string())
        } else if target != "megadrive" {
            None
        } else if !tilemap.priority_regions.is_empty() && plane == "WINDOW" {
            Some("regioes de prioridade precisam do plano A ou B".to_string())
        } else if tilemap.priority_regions.iter().any(|region| {
            region
                .clipped(tilemap.map_width, tilemap.map_height)
                .as_ref()
                != Some(region)
        }) {
            Some("regiao de prioridade fora do tilemap ou sem area".to_string())
        } else {
            seen.insert(plane, entity.entity_id.as_str())
                .map(|other| format!("o plano {plane} ja e usado por '{other}'"))
        };
        if let Some(reason) = reason {
            issues.push(LogicSupportIssue {
                platform: target.to_string(),
                entity_id: entity.entity_id.clone(),
                node_id: "plane".to_string(),
                node_type: "plane".to_string(),
                reason,
            });
        }
    }
    issues
}

/// Do not silently turn an unknown priority string into a low-priority sprite.
pub fn sprite_priority_issues(target: &str, scene: &Scene) -> Vec<LogicSupportIssue> {
    scene
        .entities
        .iter()
        .filter_map(|entity| {
            let sprite = entity.components.sprite.as_ref()?;
            if matches!(sprite.priority.as_str(), "foreground" | "background") {
                return None;
            }
            Some(LogicSupportIssue {
                platform: target.to_string(),
                entity_id: entity.entity_id.clone(),
                node_id: "priority".to_string(),
                node_type: "priority".to_string(),
                reason: format!(
                    "prioridade '{}' invalida (use foreground ou background)",
                    sprite.priority
                ),
            })
        })
        .collect()
}

/// RC09: «Esmagado?» only exists for a gravity body with a collision map in a scene that has a
/// solid path platform; anywhere else the signal is never produced, so refuse instead of guessing.
pub fn crushed_condition_issues(target: &str, resolved_scene: &Scene) -> Vec<LogicSupportIssue> {
    let has_platform = resolved_scene.entities.iter().any(|entity| {
        entity.components.path.is_some()
            && entity
                .components
                .collision
                .as_ref()
                .is_some_and(|c| c.solid)
    });
    let has_map = resolved_scene.collision_map.is_some();
    let mut issues = Vec::new();
    for entity in &resolved_scene.entities {
        let Some(graph) = entity
            .components
            .logic
            .as_ref()
            .and_then(|l| l.graph.as_deref())
        else {
            continue;
        };
        let Ok(parsed) = serde_json::from_str::<GraphNodes>(graph) else {
            continue;
        };
        for node in parsed
            .nodes
            .into_iter()
            .filter(|n| n.node_type == "condition_crushed")
        {
            let goal = node
                .params
                .get("target")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let goal = if goal == "self" {
                entity.entity_id.as_str()
            } else {
                goal
            };
            let body = resolved_scene.entities.iter().find(|e| e.entity_id == goal);
            let gravity = body
                .and_then(|e| e.components.physics.as_ref())
                .is_some_and(|p| p.gravity);
            let reason = if !has_platform {
                Some("a cena nao tem plataforma com trajeto e colisao solida".to_string())
            } else if !has_map {
                Some("o esmagamento usa o mapa de colisao da cena, que nao existe".to_string())
            } else if !gravity {
                Some(format!("'{goal}' nao tem fisica com gravidade"))
            } else {
                None
            };
            if let Some(reason) = reason {
                issues.push(LogicSupportIssue {
                    platform: target.to_string(),
                    entity_id: entity.entity_id.clone(),
                    node_id: node.id,
                    node_type: node.node_type,
                    reason,
                });
            }
        }
    }
    issues
}

/// R5: «Iniciar/Parar trajeto» must target an object that has a path in this scene.
pub fn path_trigger_issues(target: &str, resolved_scene: &Scene) -> Vec<LogicSupportIssue> {
    let with_path: std::collections::HashSet<&str> = resolved_scene
        .entities
        .iter()
        .filter(|entity| entity.components.path.is_some())
        .map(|entity| entity.entity_id.as_str())
        .collect();
    let mut issues = Vec::new();
    for entity in &resolved_scene.entities {
        let Some(graph) = entity
            .components
            .logic
            .as_ref()
            .and_then(|logic| logic.graph.as_deref())
        else {
            continue;
        };
        let Ok(parsed) = serde_json::from_str::<GraphNodes>(graph) else {
            continue;
        };
        for node in parsed.nodes {
            if node.node_type != "path_start" && node.node_type != "path_stop" {
                continue;
            }
            let goal = node
                .params
                .get("target")
                .and_then(|v| v.as_str())
                .filter(|value| !value.is_empty() && *value != "self")
                .unwrap_or(&entity.entity_id);
            if !with_path.contains(goal) {
                issues.push(LogicSupportIssue {
                    platform: target.to_string(),
                    entity_id: entity.entity_id.clone(),
                    node_id: node.id,
                    node_type: node.node_type,
                    reason: format!("o objeto '{goal}' nao tem trajeto nesta cena"),
                });
            }
        }
    }
    issues
}

#[derive(serde::Deserialize)]
struct GraphNodes {
    nodes: Vec<GraphNode>,
    #[serde(default)]
    edges: Vec<super::ast_generator::StoredNodeGraphEdge>,
}

#[derive(serde::Deserialize)]
struct GraphNode {
    id: String,
    #[serde(rename = "type")]
    node_type: String,
    #[serde(default)]
    params: serde_json::Map<String, serde_json::Value>,
}

/// Varre os grafos de logica ja resolvidos (prefab e graph_ref aplicados).
pub fn logic_support_issues(target: &str, resolved_scene: &Scene) -> Vec<LogicSupportIssue> {
    let mut issues = Vec::new();
    let mut event_sequences = std::collections::HashSet::new();
    for entity in &resolved_scene.entities {
        let Some(graph) = entity
            .components
            .logic
            .as_ref()
            .and_then(|logic| logic.graph.as_deref())
        else {
            continue;
        };
        let Ok(parsed) = serde_json::from_str::<GraphNodes>(graph) else {
            if !graph.trim().is_empty() {
                issues.push(LogicSupportIssue {
                    platform: target.into(),
                    entity_id: entity.entity_id.clone(),
                    node_id: String::new(),
                    node_type: "graph".into(),
                    reason: "grafo ilegível. Verifique os nós e restaure uma revisão válida".into(),
                });
            }
            continue;
        };
        let mut ids = std::collections::HashSet::new();
        let issue = |id: &str, kind: &str, reason: String| LogicSupportIssue {
            platform: target.into(),
            entity_id: entity.entity_id.clone(),
            node_id: id.into(),
            node_type: kind.into(),
            reason,
        };
        for node in &parsed.nodes {
            if node.id.trim().is_empty() || !ids.insert(node.id.as_str()) {
                issues.push(issue(
                    &node.id,
                    &node.node_type,
                    "identificador de nó vazio ou repetido".into(),
                ));
            }
        }
        for (node, reason) in connection_issues(&parsed) {
            issues.push(issue(node, "edge", reason));
        }
        for node in parsed.nodes {
            let refusal = translation_refusal(target, &node.node_type).or_else(|| {
                let conditional = SUPPORT
                    .conditional
                    .get(target)
                    .is_some_and(|kinds| kinds.contains(&node.node_type));
                // Legacy predicate translated by resolve_bool_expr_from_ports.
                let legacy =
                    node.node_type == "sprite_anim_done" && matches!(target, "megadrive" | "snes");
                (!conditional && !legacy)
                    .then_some("não há tradução registrada para este nó nesta plataforma")
            });
            if let Some(reason) = refusal {
                issues.push(LogicSupportIssue {
                    platform: target.to_string(),
                    entity_id: entity.entity_id.clone(),
                    node_id: node.id,
                    node_type: node.node_type,
                    reason: reason.to_string(),
                });
                continue;
            }
            // Match the integer fields in the editor. Otherwise AST lowering
            // can replace malformed input from an imported graph with zero.
            let fields: &[&str] = match node.node_type.as_str() {
                "condition_compare" | "logic_math" => &["a", "b"],
                "var_set" => &["value"],
                _ => &[],
            };
            for &field in fields {
                if let Some(value) = node.params.get(field) {
                    let valid = value.as_i64().is_some_and(|n| i16::try_from(n).is_ok())
                        || value.as_str().is_some_and(|s| s.parse::<i16>().is_ok());
                    if !valid {
                        issues.push(issue(
                            &node.id,
                            &node.node_type,
                            format!("{field} · informe um inteiro entre -32768 e 32767"),
                        ));
                    }
                }
            }
            if node.node_type == "logic_math" {
                let op = node
                    .params
                    .get("operator")
                    .map_or(Some("+"), |v| v.as_str());
                let wired = parsed
                    .edges
                    .iter()
                    .any(|edge| edge.to_node == node.id && edge.to_port == "b");
                let divisor = node.params.get("b").and_then(|value| {
                    value
                        .as_i64()
                        .and_then(|v| i32::try_from(v).ok())
                        .or_else(|| value.as_str()?.parse::<i32>().ok())
                });
                let reason = match op {
                    Some("/") if !wired && divisor.unwrap_or(0) == 0 => {
                        Some("b · use um divisor inteiro válido e diferente de zero")
                    }
                    Some("+" | "-" | "*" | "/") => None,
                    _ => Some(
                        "operator · escolha soma, subtração, multiplicação ou divisão para a ROM",
                    ),
                };
                if let Some(reason) = reason {
                    issues.push(issue(&node.id, &node.node_type, reason.into()));
                }
            }
            if node.node_type == "timeline_sequence"
                && node
                    .params
                    .get("run_mode")
                    .and_then(serde_json::Value::as_str)
                    == Some("event")
            {
                let id: String = node
                    .id
                    .chars()
                    .map(|c| {
                        if c.is_ascii_alphanumeric() {
                            c.to_ascii_lowercase()
                        } else {
                            '_'
                        }
                    })
                    .collect();
                let reason = if target != "megadrive" {
                    Some("o compositor de eventos exige Mega Drive")
                } else if !event_sequences.insert(id) {
                    Some("dois compositores usam o mesmo identificador de nó")
                } else if (0..=3).any(|index| {
                    node.params
                        .get(&format!("slot_{index}_delay"))
                        .is_some_and(|value| {
                            !value
                                .as_i64()
                                .is_some_and(|ticks| (-1..=3600).contains(&ticks))
                        })
                }) {
                    Some("use de 0 a 3600 ticks por etapa, ou −1 para desativá-la")
                } else {
                    None
                };
                if let Some(reason) = reason {
                    issues.push(LogicSupportIssue {
                        platform: target.into(),
                        entity_id: entity.entity_id.clone(),
                        node_id: node.id,
                        node_type: node.node_type,
                        reason: reason.into(),
                    });
                }
                continue;
            }
            if resolved_scene
                .retrofx
                .as_ref()
                .is_some_and(|fx| fx.wave.is_some())
                && matches!(
                    node.node_type.as_str(),
                    "effect_parallax"
                        | "effect_raster"
                        | "camera_follow"
                        | "move_camera"
                        | "scroll_tilemap"
                )
            {
                issues.push(LogicSupportIssue {
                    platform: target.to_string(),
                    entity_id: entity.entity_id.clone(),
                    node_id: node.id,
                    node_type: node.node_type,
                    reason: "com Ondular, a câmera visual controla o scroll".to_string(),
                });
                continue;
            }
        }
    }
    issues
}

#[derive(serde::Deserialize)]
struct GraphBehaviors {
    #[serde(default)]
    nodes: Vec<BehaviorNode>,
    #[serde(default)]
    behaviors: Vec<BehaviorRecord>,
}

#[derive(serde::Deserialize)]
struct BehaviorNode {
    id: String,
    #[serde(default)]
    params: std::collections::HashMap<String, serde_json::Value>,
}

#[derive(serde::Deserialize)]
struct BehaviorRecord {
    id: String,
    #[serde(rename = "behaviorId")]
    behavior_id: String,
    #[serde(default)]
    params: std::collections::HashMap<String, serde_json::Value>,
}

/// Referencias quebradas de comportamentos (grafo importado/editado fora do app):
/// nos gerados apontando para entidade inexistente, ou item/objetivo/passagem
/// apontando para contador/movimento que nao existe mais. Recusam o build.
pub fn behavior_reference_issues(resolved_scene: &Scene) -> Vec<LogicSupportIssue> {
    let entity_ids: std::collections::HashSet<&str> = resolved_scene
        .entities
        .iter()
        .map(|entity| entity.entity_id.as_str())
        .collect();
    let parsed: Vec<(String, GraphBehaviors)> = resolved_scene
        .entities
        .iter()
        .filter_map(|entity| {
            let graph = entity.components.logic.as_ref()?.graph.as_deref()?;
            serde_json::from_str::<GraphBehaviors>(graph)
                .ok()
                .map(|parsed| (entity.entity_id.clone(), parsed))
        })
        .collect();
    let counters: std::collections::HashSet<&str> = parsed
        .iter()
        .flat_map(|(_, graph)| graph.behaviors.iter())
        .filter(|record| record.behavior_id == "counter")
        .map(|record| record.id.as_str())
        .collect();
    let mut issues = Vec::new();
    let param = |params: &std::collections::HashMap<String, serde_json::Value>, key: &str| {
        params
            .get(key)
            .and_then(|value| value.as_str())
            .unwrap_or("")
            .to_string()
    };
    for (entity_id, graph) in &parsed {
        for node in &graph.nodes {
            if param(&node.params, "behavior_instance").is_empty() {
                continue;
            }
            for key in ["target", "a", "b"] {
                let value = param(&node.params, key);
                if !value.is_empty() && value != "self" && !entity_ids.contains(value.as_str()) {
                    issues.push(LogicSupportIssue {
                        platform: "any".to_string(),
                        entity_id: entity_id.clone(),
                        node_id: node.id.clone(),
                        node_type: "behavior_reference".to_string(),
                        reason: format!(
                            "o comportamento aponta para a entidade '{value}', que nao existe"
                        ),
                    });
                }
            }
        }
        let local: std::collections::HashSet<&str> = graph
            .behaviors
            .iter()
            .map(|record| record.id.as_str())
            .collect();
        for record in &graph.behaviors {
            let counter = param(&record.params, "counter");
            if matches!(record.behavior_id.as_str(), "collectible" | "objective")
                && !counter.is_empty()
                && !counters.contains(counter.as_str())
            {
                issues.push(LogicSupportIssue {
                    platform: "any".to_string(),
                    entity_id: entity_id.clone(),
                    node_id: record.id.clone(),
                    node_type: record.behavior_id.clone(),
                    reason: format!("o contador '{counter}' nao existe mais"),
                });
            }
            let movement = param(&record.params, "movement");
            if record.behavior_id == "gated_passage" && !local.contains(movement.as_str()) {
                issues.push(LogicSupportIssue {
                    platform: "any".to_string(),
                    entity_id: entity_id.clone(),
                    node_id: record.id.clone(),
                    node_type: record.behavior_id.clone(),
                    reason: format!(
                        "o movimento '{movement}' bloqueado pela passagem nao existe mais"
                    ),
                });
            }
        }
    }
    issues
}

pub(super) fn scene_diagnostic(scene: &Scene, issue: &LogicSupportIssue) -> ActionableDiagnostic {
    let mut message = issue_diagnostic(issue);
    let graph = scene
        .entities
        .iter()
        .find(|entity| entity.entity_id == issue.entity_id)
        .and_then(|entity| entity.components.logic.as_ref())
        .and_then(|logic| logic.graph_ref.as_deref())
        .unwrap_or("inline");
    message.technical_detail.push_str(&format!(
        " scene={} graph={graph} reason={}",
        scene.scene_id, issue.reason
    ));
    message
}

pub fn issue_diagnostic(issue: &LogicSupportIssue) -> ActionableDiagnostic {
    let area = target_build_area(&issue.platform);
    if issue.node_type == "sprite" && issue.node_id == "sprite.asset" {
        return ActionableDiagnostic::blocking_error(
            area,
            format!("Sprite de '{}' · {}.", issue.entity_id, issue.reason),
            format!(
                "platform={} entity={} field=sprite.asset",
                issue.platform, issue.entity_id
            ),
            "Selecione a entidade em Cena e confira a folha de imagem no Inspetor.",
        );
    }
    ActionableDiagnostic::blocking_error(
        area,
        if issue.node_type == "path" {
            format!(
                "O trajeto da entidade '{}' foi recusado em {}: {}.",
                issue.entity_id, issue.platform, issue.reason
            )
        } else if issue.node_type == "plane" {
            format!(
                "O plano do cenario '{}' foi recusado em {}: {}.",
                issue.entity_id, issue.platform, issue.reason
            )
        } else if issue.node_type == "priority" {
            format!(
                "A prioridade do sprite '{}' foi recusada: {}.",
                issue.entity_id, issue.reason
            )
        } else if issue.platform == "any" {
            format!(
                "A logica da entidade '{}' tem uma referencia quebrada em '{}': {}.",
                issue.entity_id, issue.node_id, issue.reason
            )
        } else {
            format!(
                "A entidade '{}' usa o no '{}' ({}), que nao e suportado em {}: {}.",
                issue.entity_id, issue.node_id, issue.node_type, issue.platform, issue.reason
            )
        },
        format!(
            "platform={} entity={} node={} type={}",
            issue.platform, issue.entity_id, issue.node_id, issue.node_type
        ),
        if issue.node_type == "path" {
            "Ajuste os pontos/tempos do trajeto no Inspector, remova fisica/entrada do objeto ou compile para Mega Drive."
        } else if issue.node_type == "plane" {
            "Escolha planos efetivos diferentes (BG_A e BG_B) em Composicao no Canvas ou no Inspector; automaticos tambem ocupam planos."
        } else if issue.node_type == "priority" {
            "Escolha prioridade alta ou baixa em Composicao no Canvas ou no Inspector."
        } else {
            "Abra a entidade em Lógica e revise a regra indicada para o destino selecionado."
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ugdm::components::{Components, LogicComponent};
    use crate::ugdm::entities::{Entity, Transform};
    use std::collections::HashMap;

    #[test]
    fn graph_ports_reject_lost_branches_and_recursive_data_but_keep_ordered_actions() {
        let check = |src: &str, port: &str, dst: &str, input: &str, twice: bool| {
            let mut edges = vec![
                serde_json::json!({"fromNode":"a","fromPort":port,"toNode":"b","toPort":input}),
            ];
            if twice {
                edges.push(
                    serde_json::json!({"fromNode":"a","fromPort":port,"toNode":"c","toPort":input}),
                );
            }
            let graph = serde_json::json!({"nodes":[{"id":"a","type":src},{"id":"b","type":dst},{"id":"c","type":dst}],"edges":edges});
            logic_support_issues("megadrive", &scene_with(&graph.to_string()))
        };
        for (src, port, dst, input, twice) in [
            ("event_update", "exce", "sprite_move", "exec", false),
            ("event_update", "exec", "sprite_move", "exec", true),
            ("var_get", "value", "sprite_move", "dx", false),
            ("var_get", "value", "var_set", "wrong", false),
            ("event_update", "exec", "var_set", "value", false),
        ] {
            let errors = check(src, port, dst, input, twice);
            assert_eq!(errors.len(), 1, "{errors:?}");
            assert!(errors[0].reason.contains(&format!("a.{port} →")));
        }
        for (src, port, dst, input, twice) in [
            ("timeline_sequence", "slot_0", "sprite_move", "exec", true),
            ("input_held", "true", "sprite_move", "exec", false),
            ("condition_compare", "true", "logic_and", "a", true),
            ("var_get", "value", "flow_if", "condition", true),
        ] {
            assert!(check(src, port, dst, input, twice).is_empty());
        }
        let cyclic = scene_with(
            r#"{"nodes":[{"id":"n","type":"logic_math"}],"edges":[{"fromNode":"n","fromPort":"value","toNode":"n","toPort":"a"}]}"#,
        );
        assert!(logic_support_issues("megadrive", &cyclic)[0]
            .reason
            .contains("ciclo"));
    }

    #[test]
    fn invalid_counter_fields_do_not_turn_into_zero_in_the_rom() {
        let scene = scene_with(
            r#"{"nodes":[
                {"id":"read","type":"condition_compare","params":{"a":0.25}},
                {"id":"add","type":"logic_math","params":{"b":"texto"}},
                {"id":"set","type":"var_set","params":{"value":32768}},
                {"id":"valid","type":"logic_math","params":{"a":-32768,"b":"32767"}}
            ]}"#,
        );
        for target in ["megadrive", "snes"] {
            let errors = logic_support_issues(target, &scene);
            assert_eq!(errors.len(), 3, "{errors:?}");
            for (node, field) in [("read", "a "), ("add", "b "), ("set", "value ")] {
                assert!(errors
                    .iter()
                    .any(|error| error.node_id == node && error.reason.starts_with(field)));
            }
        }
    }

    #[test]
    fn math_errors_preserve_the_scene_rule_and_field_before_emission() {
        let graph = |op: &str, b: i32, wired: bool| {
            let mut data = serde_json::json!({"nodes":[
                {"id":"read","type":"var_get"},
                {"id":"scale","type":"logic_math","params":{"operator":op,"b":b}}
            ]});
            if wired {
                data["edges"] = serde_json::json!([
                    {"fromNode":"read","fromPort":"value","toNode":"scale","toPort":"b"}
                ]);
            }
            scene_with(&data.to_string())
        };
        for target in ["megadrive", "snes"] {
            for (op, field) in [("/", "b"), ("%", "operator")] {
                let scene = graph(op, 0, false);
                let errors = logic_support_issues(target, &scene);
                assert_eq!(errors.len(), 1, "{errors:?}");
                let detail = scene_diagnostic(&scene, &errors[0]).technical_detail;
                for origin in [
                    "scene=main",
                    "graph=inline",
                    "entity=fox",
                    "node=scale",
                    &format!("reason={field} "),
                ] {
                    assert!(detail.contains(origin), "{detail}");
                }
            }
            assert!(logic_support_issues(target, &graph("/", -3, false)).is_empty());
            assert!(logic_support_issues(target, &graph("/", 0, true)).is_empty());
        }
    }

    #[test]
    fn rejects_unregistered_actions_and_broken_graphs_before_lowering() {
        for target in ["megadrive", "snes", "sms"] {
            for (graph, node) in [
                (r#"{"nodes":[{"id":"bad","type":"unknown_action"}]}"#, "bad"),
                (
                    r#"{"nodes":[{"id":"tick","type":"event_update"}],"edges":[{"fromNode":"tick","fromPort":"exec","toNode":"absent"}]}"#,
                    "tick",
                ),
                (
                    r#"{"nodes":[{"id":"a","type":"event_update"},{"id":"a","type":"sprite_move"}]}"#,
                    "a",
                ),
                ("invalid", ""),
            ] {
                let issues = logic_support_issues(target, &scene_with(graph));
                assert_eq!(issues.len(), 1, "{target} {issues:?}");
                assert_eq!(issues[0].node_id, node);
                assert!(issue_diagnostic(&issues[0]).blocking);
            }
        }
    }

    #[test]
    fn transition_before_movement_cannot_be_skipped_by_the_compiler() {
        let scene = scene_with(
            r#"{"nodes":[
                {"id":"tick","type":"event_update"},
                {"id":"door","type":"load_scene","params":{"scene":"arena"}},
                {"id":"walk","type":"sprite_move","params":{"target":"fox","dx":1}}
            ],"edges":[
                {"fromNode":"tick","fromPort":"exec","toNode":"door","toPort":"exec"},
                {"fromNode":"door","fromPort":"exec","toNode":"walk","toPort":"exec"}
            ]}"#,
        );
        for target in ["megadrive", "snes", "sms"] {
            let issues = logic_support_issues(target, &scene);
            assert_eq!(issues.len(), 1, "{target}: {issues:?}");
            assert_eq!(issues[0].node_id, "door");
            assert_eq!(issues[0].entity_id, "fox");
            assert!(issue_diagnostic(&issues[0]).blocking);
        }
    }

    #[test]
    fn sms_cannot_skip_a_refused_start_or_action_before_motion() {
        for (kind, output) in [
            ("event_start", "exec"),
            ("var_set", "exec"),
            ("set_position", "exec"),
            ("sprite_anim", "exec"),
            ("timeline_sequence", "slot_0"),
            ("authored_strike", "exec"),
            ("action_music", "exec"),
            ("action_sound", "exec"),
            ("unknown_action", "exec"),
        ] {
            let mut graph = serde_json::json!({
                "nodes":[{"id":"source","type":kind},{"id":"walk","type":"sprite_move","params":{"target":"fox","dx":1}}],
                "edges":[{"fromNode":"source","fromPort":output,"toNode":"walk"}]
            });
            if kind != "event_start" {
                graph["nodes"]
                    .as_array_mut()
                    .unwrap()
                    .push(serde_json::json!({"id":"tick","type":"event_update"}));
                graph["edges"].as_array_mut().unwrap().push(
                    serde_json::json!({"fromNode":"tick","fromPort":"exec","toNode":"source"}),
                );
            }
            let scene = scene_with(&graph.to_string());
            let issues = logic_support_issues("sms", &scene);
            assert!(
                issues.iter().any(|issue| issue.node_id == "source"
                    && issue.node_type == kind
                    && scene_diagnostic(&scene, issue).blocking),
                "{kind}: {issues:?}"
            );
        }
    }

    #[test]
    fn sms_rejects_unsupported_imports_by_node_and_binding() {
        for kind in [
            "event_start",
            "var_set",
            "condition_compare",
            "set_position",
            "sprite_anim",
            "timeline_sequence",
            "event_hblank",
            "effect_raster",
            "effect_parallax",
            "code_block",
            "action_sound",
            "action_music",
        ] {
            let graph = serde_json::json!({
                "nodes": [{"id": "imported", "type": kind, "params": {}}], "edges": []
            });
            let scene = scene_with(&graph.to_string());
            let issues = logic_support_issues("sms", &scene);
            assert_eq!(issues.len(), 1);
            assert_eq!(issues[0].node_id, "imported");
            assert_eq!(
                issue_diagnostic(&issues[0]).area,
                crate::core::diagnostics::DiagnosticArea::Codegen
            );
            assert_eq!(issues[0].reason, translation_refusal("sms", kind).unwrap());
            assert!(issue_diagnostic(&issues[0]).blocking);
            assert!(logic_support_issues("megadrive", &scene).is_empty());
        }
    }

    #[test]
    fn path_trigger_must_target_an_object_with_a_path() {
        let mut scene = scene_with(
            r#"{"nodes":[{"id":"go","type":"path_start","params":{"target":"plat"}},{"id":"halt","type":"path_stop","params":{"target":"ghost"}}],"edges":[]}"#,
        );
        let mut plat = scene.entities[0].clone();
        plat.entity_id = "plat".to_string();
        plat.components = serde_json::from_str(
            r#"{"sprite":{"asset":"a.png","frame_width":16,"frame_height":16,"pivot":null},"path":{"mode":"loop","points":[{"x":0,"y":0,"frames":10},{"x":32,"y":0,"frames":10}]}}"#,
        )
        .expect("plat");
        scene.entities.push(plat);
        let issues = path_trigger_issues("megadrive", &scene);
        assert_eq!(issues.len(), 1);
        assert_eq!(issues[0].node_id, "halt");
        assert!(issues[0].reason.contains("ghost"));
        assert!(issue_diagnostic(&issues[0]).blocking);
    }

    #[test]
    fn crushed_condition_requires_platform_map_and_gravity_body() {
        let graph = r#"{"nodes":[{"id":"crush","type":"condition_crushed","params":{"target":"self"}}],"edges":[]}"#;
        let mut scene = scene_with(graph);
        let issues = crushed_condition_issues("megadrive", &scene);
        assert_eq!(issues.len(), 1);
        assert!(issues[0].reason.contains("plataforma"));
        let mut plat = scene.entities[0].clone();
        plat.entity_id = "lift".to_string();
        plat.components = serde_json::from_str(
            r#"{"sprite":{"asset":"a.png","frame_width":16,"frame_height":16,"pivot":null},"collision":{"shape":"aabb","width":24,"height":8,"offset":null,"solid":true,"layer":null},"path":{"mode":"loop","points":[{"x":0,"y":0,"frames":10},{"x":0,"y":-32,"frames":10}]}}"#,
        )
        .expect("lift");
        scene.entities.push(plat);
        assert!(crushed_condition_issues("megadrive", &scene)[0]
            .reason
            .contains("mapa"));
        scene.collision_map = Some(
            serde_json::from_str(
                r#"{"tile_width":8,"tile_height":8,"width":4,"height":4,"data":[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]}"#,
            )
            .expect("collision map"),
        );
        assert!(crushed_condition_issues("megadrive", &scene)[0]
            .reason
            .contains("gravidade"));
        scene.entities[0].components.physics =
            Some(serde_json::from_str(r#"{"gravity":true}"#).expect("physics"));
        assert!(crushed_condition_issues("megadrive", &scene).is_empty());
        assert!(logic_support_issues("snes", &scene)
            .iter()
            .any(|i| i.node_type == "condition_crushed"));
    }

    #[test]
    fn path_trigger_self_resolves_to_the_graph_owner() {
        let mut scene = scene_with(
            r#"{"nodes":[{"id":"go","type":"path_start","params":{"target":"self"}}],"edges":[]}"#,
        );
        scene.entities[0].components.path = Some(
            serde_json::from_str(
                r#"{"mode":"once","points":[{"x":0,"y":0},{"x":32,"y":0,"frames":10}]}"#,
            )
            .unwrap(),
        );
        assert!(path_trigger_issues("megadrive", &scene).is_empty());
    }

    #[test]
    fn explicit_tilemap_planes_must_be_valid_and_unique() {
        let mut scene = scene_with(r#"{"nodes":[],"edges":[]}"#);
        let tile = |id: &str, plane: &str| {
            let mut e = scene_with(r#"{"nodes":[],"edges":[]}"#).entities[0].clone();
            e.entity_id = id.to_string();
            e.components = serde_json::from_str(&format!(
                r#"{{"tilemap":{{"tileset":"t.png","map_width":4,"map_height":4,"plane":"{plane}"}}}}"#
            ))
            .expect("tilemap");
            e
        };
        scene.entities = vec![tile("sky", "BG_B"), tile("pillars", "BG_A")];
        assert!(tilemap_plane_issues("megadrive", &scene).is_empty());
        scene.entities.push(tile("ground", "BG_A"));
        let dup = tilemap_plane_issues("megadrive", &scene);
        assert_eq!(dup.len(), 1);
        assert!(dup[0].reason.contains("pillars"));
        assert!(issue_diagnostic(&dup[0])
            .user_message
            .contains("plano do cenario"));
        scene.entities = vec![tile("odd", "WINDOW")];
        assert!(tilemap_plane_issues("megadrive", &scene)[0]
            .reason
            .contains("invalido"));
        scene.entities = vec![tile("sky", "BG_B")];
        assert_eq!(tilemap_plane_issues("snes", &scene).len(), 1);
    }

    #[test]
    fn mixed_automatic_explicit_planes_are_checked_in_effective_draw_order() {
        let mut scene = scene_with(r#"{"nodes":[],"edges":[]}"#);
        let mut tile = scene.entities[0].clone();
        tile.components =
            serde_json::from_str(r#"{"tilemap":{"tileset":"t.png","map_width":4,"map_height":4}}"#)
                .unwrap();
        let mut other = tile.clone();
        tile.entity_id = "sky".into();
        other.entity_id = "ground".into();
        scene.entities = vec![tile, other];
        assert!(tilemap_plane_issues("megadrive", &scene).is_empty());
        scene.entities[1].components.tilemap.as_mut().unwrap().plane = Some("BG_B".into());
        let mixed = tilemap_plane_issues("megadrive", &scene);
        assert_eq!(mixed.len(), 1);
        assert!(mixed[0].reason.contains("sky"));
        scene.entities[1].components.tilemap.as_mut().unwrap().plane = None;
        scene.entities[0].components.tilemap.as_mut().unwrap().plane = Some("BG_A".into());
        assert_eq!(tilemap_plane_issues("megadrive", &scene).len(), 1);
        // Explicit priority has no SNES tilemap adapter; legacy defaults remain valid there.
        scene.entities[0].components.tilemap.as_mut().unwrap().plane = None;
        assert!(tilemap_plane_issues("snes", &scene).is_empty());
        scene.entities[0]
            .components
            .tilemap
            .as_mut()
            .unwrap()
            .priority = true;
        assert_eq!(tilemap_plane_issues("snes", &scene).len(), 1);
    }

    #[test]
    fn invalid_sprite_priority_is_not_silently_downgraded() {
        let mut scene = scene_with(r#"{"nodes":[],"edges":[]}"#);
        scene.entities[0].components.sprite = Some(
            serde_json::from_str(r#"{"asset":"hero.png","frame_width":16,"frame_height":16}"#)
                .unwrap(),
        );
        assert!(sprite_priority_issues("megadrive", &scene).is_empty());
        scene.entities[0]
            .components
            .sprite
            .as_mut()
            .unwrap()
            .priority = "banana".into();
        assert_eq!(sprite_priority_issues("megadrive", &scene).len(), 1);
    }

    fn scene_with_path(components_json: &str) -> Scene {
        let mut scene = scene_with(r#"{"nodes":[],"edges":[]}"#);
        scene.entities[0].components =
            serde_json::from_str(components_json).expect("components json");
        scene
    }

    #[test]
    fn path_is_refused_when_invalid_off_target_or_competing_for_position() {
        let sprite =
            r#""sprite":{"asset":"a.png","frame_width":16,"frame_height":16,"pivot":null}"#;
        let good = format!(
            r#"{{{sprite},"path":{{"mode":"pingpong","points":[{{"x":0,"y":0}},{{"x":64,"y":0,"frames":32,"wait":10}}]}}}}"#
        );
        assert!(path_support_issues("megadrive", &scene_with_path(&good)).is_empty());
        let snes = path_support_issues("snes", &scene_with_path(&good));
        assert_eq!(snes.len(), 1);
        assert!(issue_diagnostic(&snes[0]).blocking);

        let jump = format!(
            r#"{{{sprite},"path":{{"mode":"once","points":[{{"x":8,"y":0}},{{"x":64,"y":0,"frames":32}}]}}}}"#
        );
        assert!(path_support_issues("megadrive", &scene_with_path(&jump))[0]
            .reason
            .contains("primeiro ponto"));
        let zero = format!(
            r#"{{{sprite},"path":{{"mode":"once","points":[{{"x":0,"y":0}},{{"x":64,"y":0,"frames":0}}]}}}}"#
        );
        assert_eq!(
            path_support_issues("megadrive", &scene_with_path(&zero)).len(),
            1
        );
        let loop_needs_return = format!(
            r#"{{{sprite},"path":{{"mode":"loop","points":[{{"x":0,"y":0,"frames":0}},{{"x":64,"y":0,"frames":20}}]}}}}"#
        );
        assert_eq!(
            path_support_issues("megadrive", &scene_with_path(&loop_needs_return)).len(),
            1
        );
        let physics = format!(
            r#"{{{sprite},"physics":{{"gravity":true}},"path":{{"mode":"once","points":[{{"x":0,"y":0}},{{"x":64,"y":0,"frames":32}}]}}}}"#
        );
        let competing = path_support_issues("megadrive", &scene_with_path(&physics));
        assert_eq!(competing.len(), 1);
        assert!(competing[0].reason.contains("física/entrada"));
        let no_sprite =
            r#"{"path":{"mode":"once","points":[{"x":0,"y":0},{"x":64,"y":0,"frames":32}]}}"#;
        assert!(
            path_support_issues("megadrive", &scene_with_path(no_sprite))[0]
                .reason
                .contains("sprite")
        );
    }

    fn scene_with(graph: &str) -> Scene {
        Scene {
            scene_id: "main".to_string(),
            schema_version: None,
            display_name: None,
            background_layers: Vec::new(),
            entities: vec![Entity {
                entity_id: "fox".to_string(),
                display_name: None,
                prefab: None,
                transform: Transform { x: 0, y: 0 },
                components: Components {
                    logic: Some(LogicComponent {
                        graph: Some(graph.to_string()),
                        graph_ref: None,
                        graph_origin: None,
                        logic_hints: Vec::new(),
                        external_source_refs: Vec::new(),
                        imported_semantics: None,
                        recovered_rule: None,
                        variables: HashMap::new(),
                    }),
                    ..Components::default()
                },
            }],
            palettes: Vec::new(),
            retrofx: None,
            collision_map: None,
            layers: None,
        }
    }

    #[test]
    fn cyclic_pose_links_are_rejected_on_both_entities() {
        let mut scene = scene_with("{}");
        let link = |actor: &str| crate::ugdm::components::PoseAttachment {
            actor: actor.into(),
            socket: "mao".into(),
            offset: crate::ugdm::components::Pivot { x: 0, y: 0 },
        };
        let mut other = scene.entities[0].clone();
        other.entity_id = "lanterna".into();
        other.components.pose_attachment = Some(link("fox"));
        scene.entities[0].components.pose_attachment = Some(link("lanterna"));
        scene.entities.push(other);

        let issues = pose_attachment_issues("megadrive", &scene);
        assert_eq!(issues.len(), 2);
        assert!(issues.iter().all(|issue| issue.reason.contains("circular")));
    }

    #[test]
    fn snes_accepts_condition_on_ground_and_other_graphs_pass() {
        let with_node = scene_with(
            r#"{"nodes":[{"id":"g","type":"condition_on_ground","params":{"target":"fox"}}],"edges":[]}"#,
        );
        let without = scene_with(
            r#"{"nodes":[{"id":"m","type":"sprite_move","params":{"target":"fox"}}],"edges":[]}"#,
        );
        assert!(logic_support_issues("snes", &with_node).is_empty());
        assert!(logic_support_issues("megadrive", &with_node).is_empty());
        assert!(logic_support_issues("snes", &without).is_empty());
    }

    #[test]
    fn refuses_broken_behavior_references_from_external_edits() {
        let orphan_entity = scene_with(
            r#"{"nodes":[{"id":"bh_item_x_1__hide","type":"destroy_entity","params":{"target":"ghost","behavior_instance":"bh_item_x_1"}}],"edges":[]}"#,
        );
        let issues = behavior_reference_issues(&orphan_entity);
        assert_eq!(issues.len(), 1);
        assert!(issues[0].reason.contains("'ghost'"));
        let orphan_counter = scene_with(
            r#"{"nodes":[],"edges":[],"behaviors":[{"id":"bh_item_x_1","behaviorId":"collectible","label":"x","params":{"counter":"bh_ctr_gone_1","item":"fox"},"nodeIds":[],"edgeIds":[],"generated":{}}]}"#,
        );
        assert!(behavior_reference_issues(&orphan_counter)[0]
            .reason
            .contains("bh_ctr_gone_1"));
        let fine = scene_with(
            r#"{"nodes":[{"id":"n","type":"destroy_entity","params":{"target":"fox","behavior_instance":"bh"}}],"edges":[]}"#,
        );
        assert!(behavior_reference_issues(&fine).is_empty());
    }
}
