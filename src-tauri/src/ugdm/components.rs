use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};

use super::serde_helpers::deserialize_f64_to_i32;

// ── Sprite ────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Pivot {
    #[serde(deserialize_with = "deserialize_f64_to_i32")]
    pub x: i32,
    #[serde(deserialize_with = "deserialize_f64_to_i32")]
    pub y: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct MugenCollisionBox {
    #[serde(deserialize_with = "deserialize_f64_to_i32")]
    pub x1: i32,
    #[serde(deserialize_with = "deserialize_f64_to_i32")]
    pub y1: i32,
    #[serde(deserialize_with = "deserialize_f64_to_i32")]
    pub x2: i32,
    #[serde(deserialize_with = "deserialize_f64_to_i32")]
    pub y2: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct MugenAnimationFrame {
    #[serde(deserialize_with = "deserialize_f64_to_i32")]
    pub group: i32,
    #[serde(deserialize_with = "deserialize_f64_to_i32")]
    pub image: i32,
    pub axis: Option<Pivot>,
    #[serde(deserialize_with = "deserialize_f64_to_i32")]
    pub duration: i32,
    #[serde(default)]
    pub flags: Vec<String>,
    #[serde(default)]
    pub clsn1: Vec<MugenCollisionBox>,
    #[serde(default)]
    pub clsn2: Vec<MugenCollisionBox>,
    /// Caixas desta ocorrencia editadas no Studio (autoral); false = como importadas do AIR.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub clsn_edited: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SpriteAnimationOnionSkin {
    pub enabled: bool,
    pub previous: bool,
    pub next: bool,
    pub opacity: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SpriteAnimationHitbox {
    pub frame: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub occurrence_id: Option<String>,
    pub kind: String,
    #[serde(deserialize_with = "deserialize_f64_to_i32")]
    pub x: i32,
    #[serde(deserialize_with = "deserialize_f64_to_i32")]
    pub y: i32,
    #[serde(deserialize_with = "deserialize_f64_to_i32")]
    pub width: i32,
    #[serde(deserialize_with = "deserialize_f64_to_i32")]
    pub height: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PoseAlignment {
    pub anchor: Pivot,
    pub offset: Pivot,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AnimationDef {
    pub frames: Vec<u32>,
    pub fps: u32,
    #[serde(rename = "loop")]
    pub looping: bool,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub frame_durations: Option<Vec<i32>>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub loop_start: Option<u32>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mugen_frames: Option<Vec<MugenAnimationFrame>>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub onion_skin: Option<SpriteAnimationOnionSkin>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub hitboxes: Vec<SpriteAnimationHitbox>,
    /// Identidade estavel de cada ocorrencia de quadro (paralelo a `frames`). Reordenar
    /// ocorrencias que reutilizam a mesma imagem nao mistura duracoes nem eventos.
    /// Ausente em projetos antigos: o editor atribui `o<n>` deterministicamente ao migrar.
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub occurrence_ids: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub pose_alignment: BTreeMap<String, PoseAlignment>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub pose_sockets: BTreeMap<String, Vec<PoseSocket>>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub pose_code_drafts: BTreeMap<String, Option<String>>,
    /// Eventos autorais ancorados em ocorrencia + tick local (0 = primeiro tick do quadro).
    #[serde(default)]
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub frame_events: Vec<FrameEvent>,
    /// Fase de combate por ocorrencia (`startup`, `active`, `recovery` ou vazio), paralela a `frames`.
    /// Ausente, ou todos os slots vazios: a caixa de ataque continua a ser emitida como hoje.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub occurrence_phases: Option<Vec<String>>,
    /// Movimento aereo. O diagnostico de base acima do chao nao se aplica.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub aerial: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PoseSocket {
    pub name: String,
    pub point: Pivot,
}

/// Evento autoral de quadro (Experimental). `kind = "sound"` toca `sound` (acao do
/// `AudioComponent.sfx` da propria entidade) quando a ocorrencia atinge `tick`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct FrameEvent {
    pub id: String,
    pub occurrence: String,
    pub tick: u32,
    pub kind: String,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sound: Option<String>,
    /// Origem declarada; eventos criados no editor sao `authored` (nao vem do CNS).
    #[serde(default = "default_frame_event_origin")]
    pub origin: String,
}

fn default_frame_event_origin() -> String {
    "authored".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SpriteComponent {
    pub asset: String,
    pub frame_width: u32,
    pub frame_height: u32,
    pub pivot: Option<Pivot>,
    #[serde(default)]
    pub palette_slot: u8,
    #[serde(default)]
    pub animations: BTreeMap<String, AnimationDef>,
    #[serde(default = "default_priority")]
    pub priority: String,
    #[serde(default)]
    pub meta_sprite: bool,
    #[serde(default)]
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub commands: Vec<SpriteCommandBinding>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SpriteCommandStep {
    pub tokens: Vec<String>,
    pub display: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SpriteCommandBinding {
    pub id: String,
    pub display_name: String,
    pub notation: String,
    pub source: String,
    pub target_animation: String,
    pub max_frames: u32,
    pub button_profile: String,
    #[serde(default)]
    pub unsupported_tokens: Vec<String>,
    #[serde(default)]
    pub steps: Vec<SpriteCommandStep>,
}

#[cfg(test)]
mod sprite_command_tests {
    use super::{
        AnimationDef, SpriteAnimationHitbox, SpriteAnimationOnionSkin, SpriteCommandBinding,
        SpriteCommandStep, SpriteComponent,
    };
    use std::collections::BTreeMap;

    #[test]
    fn sprite_component_commands_round_trip_json() {
        let sprite = SpriteComponent {
            asset: "assets/sprites/hero.png".to_string(),
            frame_width: 32,
            frame_height: 32,
            pivot: None,
            palette_slot: 0,
            animations: BTreeMap::new(),
            priority: "foreground".to_string(),
            meta_sprite: false,
            commands: vec![SpriteCommandBinding {
                id: "hadouken".to_string(),
                display_name: "Hadouken".to_string(),
                notation: "_2, _3, _6, _P".to_string(),
                source: "local-command.dat".to_string(),
                target_animation: "fireball".to_string(),
                max_frames: 15,
                button_profile: "megadrive".to_string(),
                unsupported_tokens: vec![],
                steps: vec![
                    SpriteCommandStep {
                        tokens: vec!["_2".to_string()],
                        display: vec!["↓".to_string()],
                    },
                    SpriteCommandStep {
                        tokens: vec!["_P".to_string()],
                        display: vec!["P".to_string()],
                    },
                ],
            }],
        };

        let json = serde_json::to_string(&sprite).expect("sprite serializes");
        let restored: SpriteComponent = serde_json::from_str(&json).expect("sprite deserializes");

        assert_eq!(restored.commands[0].id, "hadouken");
        assert_eq!(restored.commands[0].target_animation, "fireball");
        assert_eq!(restored.commands[0].steps[1].tokens, vec!["_P"]);
    }

    #[test]
    fn animation_def_round_trips_artstudio_frame_authoring_metadata() {
        let animation = AnimationDef {
            occurrence_ids: None,
            pose_alignment: Default::default(),
            pose_sockets: Default::default(),
            pose_code_drafts: Default::default(),
            frame_events: Vec::new(),
            frames: vec![0, 1],
            fps: 12,
            looping: false,
            frame_durations: Some(vec![4, 8]),
            loop_start: Some(1),
            mugen_frames: None,
            onion_skin: Some(SpriteAnimationOnionSkin {
                enabled: true,
                previous: true,
                next: true,
                opacity: 0.35,
            }),
            hitboxes: vec![
                SpriteAnimationHitbox {
                    occurrence_id: None,
                    frame: 1,
                    kind: "attack".to_string(),
                    x: 20,
                    y: 8,
                    width: 18,
                    height: 10,
                },
                SpriteAnimationHitbox {
                    occurrence_id: None,
                    frame: 1,
                    kind: "collision".to_string(),
                    x: 8,
                    y: 18,
                    width: 24,
                    height: 14,
                },
            ],
            occurrence_phases: Some(vec!["startup".to_string(), "active".to_string()]),
            aerial: true,
        };

        let json = serde_json::to_string(&animation).expect("animation serializes");
        let restored: AnimationDef = serde_json::from_str(&json).expect("animation deserializes");

        assert_eq!(restored.frame_durations, Some(vec![4, 8]));
        assert_eq!(restored.loop_start, Some(1));
        assert_eq!(restored.onion_skin.as_ref().unwrap().opacity, 0.35);
        assert_eq!(restored.hitboxes[0].kind, "attack");
        assert_eq!(restored.hitboxes[1].kind, "collision");
        assert_eq!(
            restored.occurrence_phases.as_deref(),
            Some(["startup".to_string(), "active".to_string()].as_slice())
        );
        assert!(restored.aerial);

        let legacy: AnimationDef = serde_json::from_str(r#"{"frames":[0],"fps":12,"loop":false}"#)
            .expect("projeto antigo sem fases");
        assert!(legacy.occurrence_phases.is_none());
        assert!(!legacy.aerial);
    }
}

fn default_priority() -> String {
    "foreground".to_string()
}

// ── Collision ─────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CollisionOffset {
    #[serde(deserialize_with = "deserialize_f64_to_i32")]
    pub x: i32,
    #[serde(deserialize_with = "deserialize_f64_to_i32")]
    pub y: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CollisionComponent {
    pub shape: String,
    pub width: u32,
    pub height: u32,
    pub offset: Option<CollisionOffset>,
    #[serde(default = "default_true")]
    pub solid: bool,
    pub layer: Option<String>,
    #[serde(default)]
    pub collides_with: Vec<String>,
}

fn default_true() -> bool {
    true
}

// ── Input ─────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct InputComponent {
    pub device: String,
    pub mapping: BTreeMap<String, String>,
}

// ── Physics ───────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Velocity {
    #[serde(deserialize_with = "deserialize_f64_to_i32")]
    pub x: i32,
    #[serde(deserialize_with = "deserialize_f64_to_i32")]
    pub y: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PhysicsComponent {
    #[serde(default = "default_true")]
    pub gravity: bool,
    #[serde(
        default = "default_gravity",
        deserialize_with = "deserialize_f64_to_i32"
    )]
    pub gravity_strength: i32,
    pub max_velocity: Option<Velocity>,
    #[serde(default, deserialize_with = "deserialize_f64_to_i32")]
    pub friction: i32,
    #[serde(default, deserialize_with = "deserialize_f64_to_i32")]
    pub bounce: i32,
}

fn default_gravity() -> i32 {
    6
}

// ── Audio ─────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AudioComponent {
    #[serde(default)]
    pub sfx: HashMap<String, String>,
    pub bgm: Option<String>,
}

// ── Logic ─────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct LogicVariable {
    #[serde(rename = "type")]
    pub var_type: String,
    pub default: serde_json::Value,
    pub min: Option<i64>,
    pub max: Option<i64>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct ImportedLogicSemantics {
    #[serde(default)]
    #[serde(skip_serializing_if = "String::is_empty")]
    pub source: String,
    #[serde(default)]
    #[serde(skip_serializing_if = "String::is_empty")]
    pub extraction_kind: String,
    #[serde(default)]
    #[serde(skip_serializing_if = "String::is_empty")]
    pub gameplay_class: String,
    #[serde(default)]
    #[serde(skip_serializing_if = "String::is_empty")]
    pub entity_role: String,
    #[serde(default)]
    #[serde(skip_serializing_if = "String::is_empty")]
    pub confidence: String,
    #[serde(default)]
    #[serde(skip_serializing_if = "String::is_empty")]
    pub role_reason: String,
    #[serde(default)]
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub driver_functions: Vec<String>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub source_paths: Vec<String>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub audit_flags: Vec<String>,
    #[serde(default)]
    #[serde(skip_serializing_if = "is_zero_u32")]
    pub converted_nodes_count: u32,
    #[serde(default)]
    #[serde(skip_serializing_if = "is_zero_u32")]
    pub bridge_count: u32,
    #[serde(default)]
    #[serde(skip_serializing_if = "is_zero_u32")]
    pub gap_count: u32,
    #[serde(default)]
    #[serde(skip_serializing_if = "String::is_empty")]
    pub status: String,
    #[serde(default)]
    #[serde(skip_serializing_if = "is_zero_u32")]
    pub states_detected: u32,
    #[serde(default)]
    #[serde(skip_serializing_if = "is_zero_u32")]
    pub transitions_detected: u32,
    #[serde(default)]
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub blocking_gaps: Vec<String>,
}

fn is_zero_u32(value: &u32) -> bool {
    *value == 0
}

/// Regra de gameplay recuperada do binario (REX, Experimental).
///
/// Guarda-se na escena para que a entidade poida reabrirse sen volver á ROM:
/// a identidade (`rom_sha256`), a rutina (entrada/saidas/bloques), o parámetro
/// soportado (limiar, coa súa faixa) e o `graph_json` **verbatim** do núcleo
/// (`crates/rex-gameplay`), que contén nós, arestas e mapeamentos de orixe cos
/// bytes. O backend non interpreta este bloque: só o conserva; quen o le e o
/// revalida é a capa de interface, que recusa calquera bloque incompleto.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct RecoveredRule {
    #[serde(default)]
    pub version: u32,
    #[serde(default)]
    #[serde(skip_serializing_if = "String::is_empty")]
    pub profile_id: String,
    #[serde(default)]
    #[serde(skip_serializing_if = "String::is_empty")]
    pub rom_path: String,
    #[serde(default)]
    #[serde(skip_serializing_if = "String::is_empty")]
    pub rom_sha256: String,
    #[serde(default)]
    pub entry: u32,
    #[serde(default)]
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub exits: Vec<u32>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub blocks: Vec<(u32, u32)>,
    #[serde(default)]
    #[serde(skip_serializing_if = "String::is_empty")]
    pub operator: String,
    #[serde(default)]
    pub threshold_recovered: i64,
    #[serde(default)]
    pub threshold_current: i64,
    #[serde(default)]
    pub threshold_min: i64,
    #[serde(default)]
    pub threshold_max: i64,
    #[serde(default)]
    #[serde(skip_serializing_if = "String::is_empty")]
    pub graph_json: String,
    #[serde(default)]
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub limitations: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct LogicComponent {
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub graph: Option<String>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub graph_ref: Option<String>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub graph_origin: Option<String>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub logic_hints: Vec<String>,
    /// Caminhos relativos ao doador (ex.: `src/main.c`) rastreados sem embedar AST.
    #[serde(default)]
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub external_source_refs: Vec<String>,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub imported_semantics: Option<ImportedLogicSemantics>,
    /// Regra de gameplay recuperada e gardada verbatim (Experimental).
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recovered_rule: Option<RecoveredRule>,
    #[serde(default)]
    pub variables: HashMap<String, LogicVariable>,
}

// ── Camera ────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CameraComponent {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub patterns: Vec<SavedCameraPattern>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub visual: Option<VisualCameraConfig>,
    pub follow_entity: Option<String>,
    #[serde(default, deserialize_with = "deserialize_f64_to_i32")]
    pub offset_x: i32,
    #[serde(default, deserialize_with = "deserialize_f64_to_i32")]
    pub offset_y: i32,
}

/// Effective values, never a live reference to the editor's preset catalog.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct VisualCameraConfig {
    #[serde(default)]
    pub advanced: CameraAdvancedConfig,
    pub version: u8,
    pub active: bool,
    pub pattern: String,
    pub anchor_x: i32,
    pub anchor_y: i32,
    pub screen_x: i32,
    pub screen_y: i32,
    pub horizontal: bool,
    pub vertical: bool,
    pub response_x: i32,
    pub response_y: i32,
    pub dead_zone_x: i32,
    pub dead_zone_y: i32,
    pub look_ahead: i32,
    pub max_speed: i32,
    pub speed: i32,
    pub paused: bool,
    pub bounds: CameraArea,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CameraArea {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct CameraAdvancedConfig {
    pub rooms: Vec<CameraRoom>,
    pub targets: Vec<String>,
    pub path: Vec<CameraWaypoint>,
    pub return_to_target: bool,
    pub allow_backtracking: bool,
    pub activation: Option<CameraArea>,
    pub priority: i32,
    pub smooth_transition: bool,
    pub parallax: Vec<CameraParallax>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CameraRoom {
    pub id: String,
    pub name: String,
    pub area: CameraArea,
    pub priority: i32,
    pub smooth: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CameraWaypoint {
    pub x: i32,
    pub y: i32,
    pub frames: i32,
    pub wait: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CameraParallax {
    pub entity_id: String,
    pub ratio_x: i32,
    pub ratio_y: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SavedCameraPattern {
    pub id: String,
    pub name: String,
    pub config: VisualCameraConfig,
    pub offset_x: i32,
    pub offset_y: i32,
    pub x: i32,
    pub y: i32,
}

// ── Tilemap ───────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub struct TilePriorityRegion {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
    pub high: bool,
}

impl TilePriorityRegion {
    pub fn contains(&self, x: u32, y: u32) -> bool {
        x >= self.x && x - self.x < self.width && y >= self.y && y - self.y < self.height
    }

    pub fn clipped(&self, width: u32, height: u32) -> Option<Self> {
        let width = self.width.min(width.saturating_sub(self.x));
        let height = self.height.min(height.saturating_sub(self.y));
        (width > 0 && height > 0).then_some(Self {
            width,
            height,
            ..*self
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TilemapComponent {
    pub tileset: String,
    pub map_width: u32,
    pub map_height: u32,
    /// Height in the source atlas. Placement still uses an 8-pixel logical cell.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pattern_height: Option<u8>,
    #[serde(default, deserialize_with = "deserialize_f64_to_i32")]
    pub scroll_x: i32,
    #[serde(default, deserialize_with = "deserialize_f64_to_i32")]
    pub scroll_y: i32,
    /// Pintura por célula (P30+). Vetor linear row-major de tamanho
    /// `map_width * map_height`; valor 0 = célula vazia, >0 = índice do tile.
    /// Omisso/vazio em projetos importados — o renderer honra o fallback
    /// do tileset esticado enquanto não houver malha materializada.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub cells: Vec<u32>,
    /// Plano do hardware escolhido pelo autor (R5): "BG_A" (frente) ou "BG_B" (fundo).
    /// Ausente = ordem de antes (1o tilemap BG_B, 2o BG_A, 3o WINDOW).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plane: Option<String>,
    /// Prioridade alta dos tiles: o plano passa NA FRENTE de sprites de prioridade baixa.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub priority: bool,
    /// Coordenadas locais em tiles. A última região prevalece na sobreposição.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub priority_regions: Vec<TilePriorityRegion>,
}

#[cfg(test)]
mod tilemap_tests {
    use super::*;

    #[test]
    fn tilemap_without_cells_roundtrips_without_field() {
        let tm = TilemapComponent {
            pattern_height: None,
            tileset: "assets/tilesets/bg.png".into(),
            map_width: 4,
            map_height: 2,
            scroll_x: 0,
            scroll_y: 0,
            cells: vec![],
            plane: None,
            priority: false,
            priority_regions: Vec::new(),
        };
        let json = serde_json::to_string(&tm).unwrap();
        assert!(
            !json.contains("cells"),
            "empty cells must not serialize: {json}"
        );
        let parsed: TilemapComponent = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed.cells, Vec::<u32>::new());
    }

    #[test]
    fn tilemap_with_cells_roundtrips() {
        let tm = TilemapComponent {
            pattern_height: None,
            tileset: "assets/tilesets/bg.png".into(),
            map_width: 3,
            map_height: 2,
            scroll_x: 0,
            scroll_y: 0,
            cells: vec![0, 1, 2, 3, 0, 5],
            plane: None,
            priority: false,
            priority_regions: Vec::new(),
        };
        let json = serde_json::to_string(&tm).unwrap();
        assert!(json.contains("\"cells\":[0,1,2,3,0,5]"));
        let parsed: TilemapComponent = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed.cells, vec![0u32, 1, 2, 3, 0, 5]);
    }

    #[test]
    fn legacy_tilemap_without_cells_field_parses_empty() {
        let json = r#"{"tileset":"t.png","map_width":2,"map_height":2}"#;
        let parsed: TilemapComponent = serde_json::from_str(json).unwrap();
        assert!(parsed.cells.is_empty());
    }
}

// ── Components container ──────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct Components {
    pub sprite: Option<SpriteComponent>,
    pub collision: Option<CollisionComponent>,
    pub input: Option<InputComponent>,
    pub physics: Option<PhysicsComponent>,
    pub audio: Option<AudioComponent>,
    pub logic: Option<LogicComponent>,
    pub camera: Option<CameraComponent>,
    pub tilemap: Option<TilemapComponent>,
    /// Texto/indicador de interface (Experimental).
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hud: Option<HudTextComponent>,
    /// Trajeto autoral do objeto (Experimental, R5). Ver `compiler/path_runtime.rs`.
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<PathComponent>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pose_attachment: Option<PoseAttachment>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PoseAttachment {
    pub actor: String,
    pub socket: String,
    pub offset: Pivot,
}

/// Trajeto em retas entre pontos relativos a posicao inicial do objeto (Experimental, R5).
/// `points[0]` deve ser (0,0): o objeto nunca salta no inicio. `frames` e o tempo para CHEGAR
/// ao ponto (no ponto 0, usado so pelo retorno do modo `loop`); `wait` e a pausa ao chegar.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PathComponent {
    /// `once` (para no fim), `loop` (volta ao inicio pelo ponto 0) ou `pingpong` (ida e volta).
    pub mode: String,
    pub points: Vec<PathPoint>,
    /// `true` (padrao): o trajeto anda desde o inicio da cena. `false`: parado ate um no
    /// «Iniciar trajeto» (`path_start`) ligar; «Parar trajeto» (`path_stop`) pausa onde esta.
    #[serde(default = "default_true")]
    pub autostart: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PathPoint {
    pub x: i32,
    pub y: i32,
    #[serde(default)]
    pub frames: u32,
    #[serde(default)]
    pub wait: u32,
    /// Controle (relativo ao inicio do objeto) da curva quadratica do segmento que CHEGA a
    /// este ponto; ausente = reta. Na volta (pingpong) e no retorno (loop) vale a mesma regra.
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub curve: Option<PathCurve>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub struct PathCurve {
    pub x: i32,
    pub y: i32,
}

pub const PATH_MAX_POINTS: usize = 16;
pub const PATH_MAX_FRAMES: u32 = 600;
pub const PATH_MAX_OFFSET: i32 = 2048;

/// Recusa autoral do trajeto (bloqueia o build com diagnostico); `None` = valido.
pub fn path_issue(path: &PathComponent) -> Option<String> {
    if !matches!(path.mode.as_str(), "once" | "loop" | "pingpong") {
        return Some(format!(
            "modo '{}' invalido (use once, loop ou pingpong)",
            path.mode
        ));
    }
    if path.points.len() < 2 || path.points.len() > PATH_MAX_POINTS {
        return Some(format!(
            "use de 2 a {PATH_MAX_POINTS} pontos (ha {})",
            path.points.len()
        ));
    }
    let first = &path.points[0];
    if first.x != 0 || first.y != 0 {
        return Some("o primeiro ponto deve ser (0,0), a posicao inicial do objeto".to_string());
    }
    for (index, point) in path.points.iter().enumerate() {
        if point.x.abs() > PATH_MAX_OFFSET || point.y.abs() > PATH_MAX_OFFSET {
            return Some(format!("ponto {index} fora de +-{PATH_MAX_OFFSET} px"));
        }
        let needs_frames = index > 0 || path.mode == "loop";
        if needs_frames && (point.frames == 0 || point.frames > PATH_MAX_FRAMES) {
            return Some(format!(
                "ponto {index}: duracao de 1 a {PATH_MAX_FRAMES} quadros"
            ));
        }
        if let Some(curve) = point.curve {
            if curve.x.abs() > PATH_MAX_OFFSET || curve.y.abs() > PATH_MAX_OFFSET {
                return Some(format!(
                    "curva do ponto {index} fora de +-{PATH_MAX_OFFSET} px"
                ));
            }
            if index == 0 && path.mode != "loop" {
                return Some("o ponto 0 so tem curva no modo loop (retorno)".to_string());
            }
        }
        if point.wait > PATH_MAX_FRAMES {
            return Some(format!(
                "ponto {index}: espera de 0 a {PATH_MAX_FRAMES} quadros"
            ));
        }
    }
    None
}

/// Texto simples de interface na grade de texto do destino (Experimental, REQ-15).
/// `label` e desenhado em (`column`, `row`) em tiles de 8 px; se `value` existir, o numero ligado
/// e escrito logo depois do rotulo com `digits` casas e redesenhado so quando muda.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct HudTextComponent {
    pub column: u32,
    pub row: u32,
    pub label: String,
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<HudValueBinding>,
    #[serde(default = "default_hud_digits")]
    pub digits: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bar_tiles: Option<u8>,
}

/// Vinculo autoral do valor exibido: `strike_hp` (vida do alvo de um golpe autoral, `source` = id
/// do no) ou `logic_var` (variavel do grafo, `source` = nome).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct HudValueBinding {
    pub kind: String,
    pub source: String,
}

fn default_hud_digits() -> u8 {
    3
}
