use serde::Deserialize;
use serde_json::Value;
use std::collections::HashMap;
use std::path::Path;

use crate::compiler::build_provenance::graph_revision_hash;
use crate::core::project_mgr::{resolve_prefabs, LoadError};
use crate::ugdm::components::{
    AnimationDef, AudioComponent, CollisionComponent, InputComponent, PhysicsComponent,
    SpriteComponent, TilePriorityRegion,
};
use crate::ugdm::entities::{Project, Scene};

#[derive(Debug, Clone)]
#[allow(dead_code)]
pub enum AstNode {
    ConfigureCamera(Box<super::camera_runtime::CompiledCameraProgram>),
    SpriteSystemInit,
    LoadTilemap {
        resource_name: String,
        asset_path: String,
        pattern_height: u8,
        map_width: u32,
        map_height: u32,
        cells: Vec<u32>,
    },
    LoadSpritesheet {
        resource_name: String,
        asset_path: String,
        frame_width: u32,
        frame_height: u32,
        palette_slot: u8,
    },
    SpawnSprite {
        var_name: String,
        resource_name: String,
        x: i32,
        y: i32,
        priority_high: bool,
    },
    AuthoredPosePlayback {
        entity_id: String,
        var_name: String,
        animations: Result<Vec<AuthoredPoseAnimation>, String>,
    },
    PoseAttachment(PoseAttachmentPlan),
    SurfaceMaterials {
        cells: Vec<u8>,
        materials: Vec<crate::ugdm::entities::SurfaceMaterial>,
    },
    DrawTilemap {
        resource_name: String,
        x: i32,
        y: i32,
        scroll_x: i32,
        scroll_y: i32,
        /// Plano explicito ("BG_A"/"BG_B"); `None` = ordem implicita de antes.
        plane: Option<String>,
        /// Prioridade alta dos tiles (na frente de sprites de prioridade baixa).
        priority_high: bool,
        priority_regions: Vec<TilePriorityRegion>,
    },
    SetupParallax {
        layers: Vec<ParallaxLayerConfig>,
    },
    SetupRasterEffect {
        lines: Vec<RasterLineConfig>,
    },
    BindRetroFxPlane {
        plane: &'static str,
    },
    SetupWaveBand {
        wave: crate::ugdm::entities::RetroFXWaveBand,
        plane: &'static str,
    },
    InitAudio {
        sfx_resources: Vec<(String, String)>,
    },
    PlayBgm {
        resource_name: String,
        asset_path: String,
    },
    ReadInputDevice {
        device: String,
        state_var: String,
    },
    MapInputAction {
        result_name: String,
        entity_id: String,
        action_name: String,
        state_var: String,
        button: String,
    },
    CheckCollisionAabb {
        result_name: String,
        left: CollisionBox,
        right: CollisionBox,
    },
    ApplyPhysics {
        var_name: String,
        gravity: bool,
        gravity_strength: i32,
        max_velocity_x: i32,
        max_velocity_y: i32,
        friction: i32,
        bounce: i32,
        floor_y: Option<i32>,
        ground: Option<GroundProbe>,
    },
    SetAnimation {
        var_name: String,
        resource_name: String,
        anim_index: u32,
        frame_time: u32,
        frames: Vec<u32>,
        looping: bool,
    },
    ScrollTilemap {
        layer: String,
        dx: i32,
        dy: i32,
    },
    MoveCamera {
        target: String,
        x: i32,
        y: i32,
    },
    DrawText {
        x: u32,
        y: u32,
        text: String,
        palette_slot: u8,
    },
    /// Trajeto autoral de objeto (Experimental, R5); ver `compiler/path_runtime.rs`.
    /// `points` = (x, y, quadros para chegar, espera) relativos a (`start_x`, `start_y`).
    ObjectPath {
        entity_id: String,
        var_name: String,
        start_x: i32,
        start_y: i32,
        mode: String,
        points: Vec<(i32, i32, u32, u32)>,
        /// Controle opcional da curva que chega a cada ponto (mesmo indice de `points`).
        curves: Vec<Option<(i32, i32)>>,
        autostart: bool,
        /// Plataforma (R5): caixa solida do objeto (offset x, offset y, largura) quando
        /// `collision.solid`; corpos com gravidade pousam e sao carregados.
        platform: Option<(i32, i32, u32)>,
    },
    /// Texto de interface autoral (Experimental); ver `compiler/hud_runtime.rs`.
    HudText {
        entity_id: String,
        column: u32,
        row: u32,
        label: String,
        binding: Option<(String, String)>,
        digits: u8,
        bar_tiles: Option<u8>,
    },
    GameLoopBegin,
    GameLoopEnd,
    SpriteUpdate,
    VSync,
}

#[derive(Debug)]
pub struct AstOutput {
    pub nodes: Vec<AstNode>,
    pub sprite_assets: Vec<SpriteAsset>,
    pub logic_scripts: Vec<LogicScript>,
}

#[derive(Debug, Clone)]
#[allow(dead_code)]
pub struct SpriteAsset {
    pub resource_name: String,
    pub asset_path: String,
    pub frame_width: u32,
    pub frame_height: u32,
    pub palette_slot: u8,
    pub animation_count: u32,
    pub animations: Vec<SpriteAnimation>,
    pub default_animation: Option<SpriteAnimation>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SpriteAnimation {
    pub name: String,
    pub frames: Vec<u32>,
    pub frame_time: u32,
    /// Optional per-occurrence authoring times, in target frame ticks.
    pub frame_times: Option<Vec<u32>>,
    pub looping: bool,
    /// Tabela de runtime MUGEN (perfil `mugen.character.v1`), quando a animacao veio de
    /// um AIR. `Err` = dados do modelo fora do que o runtime representa: bloqueia o build.
    pub mugen: Option<Result<MugenAnimTable, String>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AuthoredPoseAnimation {
    pub name: String,
    pub looping: bool,
    pub cell: (u32, u32),
    pub frames: Vec<AuthoredPoseFrame>,
    pub events: Vec<MugenEventRuntime>,
}

#[derive(Debug, Clone)]
pub struct PoseAttachmentPlan {
    pub parent: String,
    pub child: String,
    pub cell: (u32, u32),
    pub child_cell: (u32, u32),
    pub pivot: (i32, i32),
    pub offset: (i32, i32),
    pub points: Vec<Vec<Option<(i32, i32)>>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AuthoredPoseFrame {
    pub occurrence_id: String,
    pub ticks: u8,
    pub offset: (i16, i16),
    pub attack_boxes: Vec<[i16; 4]>,
    pub body_boxes: Vec<[i16; 4]>,
}

/// Animacao dirigida pelo runtime gerado (`compiler/mugen_runtime.rs`) em vez da
/// auto-animacao da SGDK: tempo por frame, `Loopstart`, flip/offset por frame e caixas.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MugenAnimTable {
    /// Ticks por frame; 0 = parado (tempo `-1` do AIR).
    pub timers: Vec<u8>,
    pub loop_start: u32,
    pub frames: Vec<MugenFrameRuntime>,
    /// Eixo comum dentro da celula e tamanho da celula (px), para o flip em torno do eixo.
    pub anchor: (i32, i32),
    pub cell: (u32, u32),
    /// Eventos autorais por ocorrencia (ordenados por quadro e tick local).
    pub events: Vec<MugenEventRuntime>,
}

/// Evento autoral resolvido para o runtime: indice da ocorrencia na animacao + tick local.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MugenEventRuntime {
    pub id: String,
    pub frame: usize,
    pub tick: u32,
    /// Acao de SFX (identificador sanitizado, `SFX_<ACAO>` no codigo gerado).
    pub sound: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MugenFrameRuntime {
    pub dx: i32,
    pub dy: i32,
    pub hflip: bool,
    pub vflip: bool,
    /// Caixas relativas ao eixo: `[x1, y1, x2, y2]`.
    pub clsn1: Vec<[i32; 4]>,
    pub clsn2: Vec<[i32; 4]>,
}

/// Celulas que mudam algo sobre a imagem base. A imagem montada (`1..=N` em ordem, todas as
/// celulas do mapa) desenha exatamente a imagem base, entao vira "sem sobreposicao".
pub(crate) fn effective_tilemap_cells(map_width: u32, map_height: u32, cells: &[u32]) -> Vec<u32> {
    if is_mounted_image_cells(map_width, map_height, cells) {
        Vec::new()
    } else {
        cells.to_vec()
    }
}

pub(crate) fn is_mounted_image_cells(map_width: u32, map_height: u32, cells: &[u32]) -> bool {
    let total = (map_width as usize).saturating_mul(map_height as usize);
    total > 0 && cells.len() == total && cells.iter().enumerate().all(|(i, c)| *c as usize == i + 1)
}

pub(crate) fn is_authored_tilemap_atlas(path: &str) -> bool {
    path.strip_prefix("assets/tilesets/pixel/")
        .and_then(|name| name.strip_suffix(".png"))
        .and_then(|name| name.rsplit_once("_maptile_"))
        .is_some_and(|(stem, suffix)| {
            !stem.is_empty()
                && stem
                    .bytes()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_')
                && suffix.len() == 32
                && suffix
                    .bytes()
                    .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
        })
}

pub(crate) fn uses_explicit_atlas_layout(
    path: &str,
    width: u32,
    height: u32,
    cells: &[u32],
) -> bool {
    is_authored_tilemap_atlas(path)
        && !cells.is_empty()
        && cells.len() == (width as usize).saturating_mul(height as usize)
        && !cells.contains(&0)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TilemapAsset {
    pub resource_name: String,
    pub asset_path: String,
    pub pattern_height: u8,
    pub map_width: u32,
    pub map_height: u32,
    pub cells: Vec<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CollisionBox {
    pub entity_id: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct CollisionSource {
    box_def: CollisionBox,
    layer: Option<String>,
    collides_with: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AabbCollisionCheck {
    pub result_name: String,
    pub left: CollisionBox,
    pub right: CollisionBox,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InputRead {
    pub device: String,
    pub state_var: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InputActionBinding {
    pub result_name: String,
    pub entity_id: String,
    pub action_name: String,
    pub state_var: String,
    pub button: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PhysicsApplication {
    pub var_name: String,
    pub gravity: bool,
    pub gravity_strength: i32,
    pub max_velocity_x: i32,
    pub max_velocity_y: i32,
    pub friction: i32,
    pub bounce: i32,
    pub floor_y: Option<i32>,
    /// Per-column ground from the scene collision map (landing only while falling).
    pub ground: Option<GroundProbe>,
}

/// Tile ground probe for gravity bodies: the body lands on the top of a solid
/// collision-map cell under its horizontal centre, so painted collision changes the
/// ROM's physics (platforms to land on, erased cells become pits). Horizontal walls are
/// not modelled.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GroundProbe {
    pub body_width: u32,
    pub body_height: u32,
    pub map_width: u32,
    pub map_height: u32,
    pub tile_width: u32,
    pub tile_height: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParallaxLayerConfig {
    pub vertical_strip: bool,
    pub layer_name: String,
    pub speed_x: i32,
    pub speed_y: i32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RasterLineConfig {
    pub scanline: u32,
    pub offset_x: i32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LogicScript {
    pub ops: Vec<LogicOp>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LogicOp {
    SourceMapped {
        graph_sha256: String,
        /// Instancia (entidade) dona do grafo: distingue instancias com grafos identicos.
        instance_id: String,
        node_id: String,
        semantic_stage: String,
        op: Box<LogicOp>,
    },
    MoveSprite {
        target_var: String,
        dx: i32,
        dy: i32,
        /// JV10: vira o sprite (flip H de hardware) para o lado do deslocamento x.
        face: bool,
    },
    SetSpritePosition {
        target_var: String,
        x: LogicMathExpr,
        y: LogicMathExpr,
    },
    SetVelocity {
        target_name: String,
        vx: LogicMathExpr,
        vy: LogicMathExpr,
        /// Variavel real do sprite do alvo (ex. `spr_player__player_2`), a mesma usada
        /// pela fisica. `None` cai no nome derivado do id (compatibilidade).
        runtime_var: Option<String>,
    },
    SetAnimationState {
        target_var: String,
        anim_index: u32,
    },
    /// Perfil `mugen.character.v1`: velocidade horizontal em Q8.8 (1/256 px por tick de 1/60 s)
    /// da entidade; integrada por `compiler/mugen_runtime.rs` a cada tick (estado por entidade).
    MugenSetVelocityX {
        target_var: String,
        vx_q8: i32,
    },
    /// Golpe autoral (Experimental, NAO convertido do CNS): enquanto a ocorrencia atual do
    /// atacante tem caixa de ataque (Clsn1) sobreposta a uma caixa de corpo (Clsn2) do alvo, um
    /// acerto aplica `damage` na vida do alvo uma vez por ativacao da animacao do atacante.
    /// Estado e verificacao emitidos por `compiler/mugen_runtime.rs` depois dos ticks.
    AuthoredStrike {
        strike_id: String,
        attacker_var: String,
        target_var: String,
        damage: u16,
        health: u16,
    },
    /// Troca de paleta temporária quando a execução chega ao nó ou a cada acerto do golpe.
    /// Banco, alcance e valores vêm do plano de paletas
    /// (`compiler/palette_plan.rs`); `scope` = `instancia` (outro uso afetado bloqueia) ou `grupo`.
    PalettePulse {
        swap_id: String,
        strike_id: Option<String>,
        target_entity: String,
        palette_id: String,
        frames: u16,
        scope: String,
    },
    /// Perfil `mugen.original_chain.v1`: um passo (tick) do programa de estados convertido
    /// do CMD/CNS original (`core/mugen_chain.rs`); validado no compilador do grafo.
    MugenProgramStep {
        target_var: String,
        program: Box<crate::core::mugen_chain::Program>,
        /// v2: sprite do alvo de treino do HitDef (parametro `hit_target` do no). `None` =
        /// golpe ativa sem alvo (nenhum contato possivel; o Inspector avisa).
        hit_target_var: Option<String>,
    },
    SetTile {
        layer: String,
        tile: LogicMathExpr,
        x: LogicMathExpr,
        y: LogicMathExpr,
    },
    CameraFollow {
        target_var: String,
        offset_x: i32,
        offset_y: i32,
    },
    CameraControl {
        target_index: i32,
        action: i32,
        frames: i32,
        x: i32,
        y: i32,
        node_id: String,
        error: Option<String>,
    },
    ShowSprite {
        target_var: String,
        x: LogicMathExpr,
        y: LogicMathExpr,
    },
    HideSprite {
        target_var: String,
    },
    /// Liga/desliga o trajeto autoral de um objeto (R5); `path_id` = id saneado do objeto.
    PathControl {
        path_id: String,
        on: bool,
    },
    ConditionOverlap {
        left: LogicCollisionTarget,
        right: LogicCollisionTarget,
        if_true: Vec<LogicOp>,
        if_false: Vec<LogicOp>,
    },
    ConditionBool {
        condition: LogicBoolExpr,
        if_true: Vec<LogicOp>,
        if_false: Vec<LogicOp>,
    },
    PlaySound {
        sfx: String,
    },
    PlayMusic {
        action: String,
        track: String,
        fade_ms: i32,
    },
    SetVar {
        var_name: String,
        value: LogicMathExpr,
    },
    /// Exact 16-bit ADDQ semantics recovered from the bounded M68K profile.
    /// The generated runtime keeps the upper half of the variable intact and
    /// exposes the five affected flags as sibling variables.
    RomAddQWord {
        var_name: String,
        immediate: u8,
    },
    /// Exact fixture-only branch profile: read low D0 word, add bias, signed
    /// compare, choose 0/1, and write the result variable.
    RomBranchCompareWord {
        input_var: String,
        bias: u16,
        threshold: u16,
        result_var: String,
    },
    WhileLoop {
        condition: LogicBoolExpr,
        body: Vec<LogicOp>,
        done: Vec<LogicOp>,
    },
    ForLoop {
        loop_var: String,
        count: LogicMathExpr,
        body: Vec<LogicOp>,
        done: Vec<LogicOp>,
    },
    TimelineSequence {
        counter_var: String,
        slots: Vec<LogicTimelineSlot>,
        triggered: bool,
    },
    HardwareBudgetCheck {
        vram_kb: i32,
        sprites: i32,
        scanline_sprites: i32,
        if_ok: Vec<LogicOp>,
        if_warn: Vec<LogicOp>,
    },
    HardwareEvent {
        event: HardwareEventKind,
        ops: Vec<LogicOp>,
    },
    StateMachine {
        machine_var: String,
        states: Vec<LogicFsmState>,
    },
    SourceBridgeError {
        gap: String,
        source_file: String,
        source_line: i32,
    },
    /// No de codigo vinculado (`code_block`, Experimental): C do autor sem equivalente
    /// visual, emitido uma unica vez no lugar do no. So o alvo SGDK o aceita.
    RawC {
        code: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LogicTimelineSlot {
    pub delay_frames: i32,
    pub actions: Vec<LogicOp>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HardwareEventKind {
    VBlank,
    HBlank,
    DmaDone,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LogicFsmState {
    pub state_name: String,
    pub state_index: usize,
    pub body: Vec<LogicOp>,
    pub transitions: Vec<LogicFsmTransition>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LogicFsmTransition {
    pub condition: LogicBoolExpr,
    pub target_state: String,
    pub target_index: usize,
    pub if_matched: Vec<LogicOp>,
    pub if_unmatched: Vec<LogicOp>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LogicMathExpr {
    Literal(i32),
    Var(String),
    Add(Box<LogicMathExpr>, Box<LogicMathExpr>),
    Sub(Box<LogicMathExpr>, Box<LogicMathExpr>),
    Mul(Box<LogicMathExpr>, Box<LogicMathExpr>),
    Div(Box<LogicMathExpr>, Box<LogicMathExpr>),
    /// Expressao que o compilador canonico nao sabe traduzir. NUNCA vira codigo
    /// aproximado: os emitters a convertem em `#error`, bloqueando o build.
    /// Mesmo contrato ja usado por `input_command` com `unsupported_tokens`.
    Unsupported {
        node_id: String,
        reason: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LogicBoolExpr {
    Literal(bool),
    /// Corpo com fisica apoiado (pousou neste quadro). `var_name` = variavel do sprite.
    Grounded {
        var_name: String,
    },
    /// RC09: o corpo foi esmagado contra o teto por uma plataforma neste quadro.
    Crushed {
        var_name: String,
    },
    /// A animacao atual do sprite terminou a primeira passagem (MUGEN `AnimTime = 0`).
    SpriteAnimDone {
        var_name: String,
    },
    Input {
        pad: String,
        button: String,
        pressed: bool,
    },
    InputCommand {
        command_id: String,
        notation: String,
        max_frames: u32,
        pad: String,
        button_profile: String,
        unsupported_tokens: Vec<String>,
    },
    Overlap {
        left: LogicCollisionTarget,
        right: LogicCollisionTarget,
    },
    Not(Box<LogicBoolExpr>),
    And {
        result_name: String,
        left: Box<LogicBoolExpr>,
        right: Box<LogicBoolExpr>,
    },
    Compare {
        op: CompareOp,
        left: Box<LogicMathExpr>,
        right: Box<LogicMathExpr>,
    },
    /// Condicao que o compilador canonico nao sabe traduzir. Mesmo contrato de
    /// `LogicMathExpr::Unsupported`: bloqueia o build em vez de aproximar.
    Unsupported {
        node_id: String,
        reason: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CompareOp {
    Eq,
    Neq,
    Gt,
    Gte,
    Lt,
    Lte,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LogicCollisionTarget {
    pub entity_id: String,
    pub position: LogicPositionSource,
    pub offset_x: i32,
    pub offset_y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LogicPositionSource {
    SpriteVar { var_name: String },
    Static { x: i32, y: i32 },
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct LogicRuntimeEntity {
    collision_target: LogicCollisionTarget,
    sprite: Option<LogicRuntimeSprite>,
    camera: Option<LogicRuntimeCamera>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct LogicRuntimeSprite {
    var_name: String,
    resource_name: String,
    animations: Vec<SpriteAnimation>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct LogicRuntimeCamera {
    visual_index: Option<usize>,
    follow_sprite_var: Option<String>,
    offset_x: i32,
    offset_y: i32,
}

#[derive(Debug, Default)]
struct CompiledLogicOutput {
    setup_nodes: Vec<AstNode>,
    runtime_nodes: Vec<AstNode>,
    scripts: Vec<LogicScript>,
    parallax_layers: Vec<ParallaxLayerConfig>,
    raster_lines: Vec<RasterLineConfig>,
}

#[derive(Debug, Clone, Deserialize)]
struct StoredNodeGraph {
    #[serde(skip)]
    graph_sha256: String,
    #[serde(skip)]
    instance_id: String,
    #[serde(default)]
    nodes: Vec<StoredNodeGraphNode>,
    #[serde(default)]
    edges: Vec<StoredNodeGraphEdge>,
}

#[derive(Debug, Clone, Deserialize)]
struct StoredNodeGraphNode {
    id: String,
    #[serde(rename = "type")]
    node_type: String,
    #[serde(default)]
    params: HashMap<String, Value>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct StoredNodeGraphEdge {
    pub(super) from_node: String,
    pub(super) from_port: String,
    pub(super) to_node: String,
    #[serde(default = "default_exec_port")]
    pub(super) to_port: String,
}

fn default_exec_port() -> String {
    "exec".to_string()
}

pub fn generate_ast_with_prefabs(
    project_dir: &Path,
    project: &Project,
    scene: &Scene,
) -> Result<AstOutput, LoadError> {
    let resolved_scene = resolve_prefabs(project_dir, scene)?;
    Ok(generate_ast(project, &resolved_scene))
}

pub fn generate_ast(project: &Project, scene: &Scene) -> AstOutput {
    let mut nodes: Vec<AstNode> = Vec::new();
    let mut sprite_assets: Vec<SpriteAsset> = Vec::new();
    let mut tilemap_assets: Vec<TilemapAsset> = Vec::new();
    let mut collision_sources: Vec<CollisionSource> = Vec::new();
    let mut input_reads: Vec<InputRead> = Vec::new();
    let mut input_actions: Vec<InputActionBinding> = Vec::new();
    let mut physics_applications: Vec<PhysicsApplication> = Vec::new();
    let mut audio_sfx_resources: std::collections::BTreeMap<String, String> =
        std::collections::BTreeMap::new();
    let mut bgm_track: Option<(String, String)> = None;
    let mut sprite_var_names: HashMap<String, String> = HashMap::new();
    let mut sprite_resource_names: HashMap<String, String> = HashMap::new();
    let mut asset_resource_names: std::collections::HashMap<String, String> =
        std::collections::HashMap::new();
    let mut input_state_vars: std::collections::HashMap<String, String> =
        std::collections::HashMap::new();
    let authored_pose_assets: std::collections::HashSet<_> = if project.target == "megadrive" {
        scene
            .entities
            .iter()
            .filter_map(|entity| {
                let sprite = entity.components.sprite.as_ref()?;
                sprite
                    .animations
                    .values()
                    .any(|animation| {
                        animation.mugen_frames.is_none()
                            && (animation.frame_durations.is_some()
                                || !animation.pose_alignment.is_empty()
                                || !animation.pose_sockets.is_empty()
                                || !animation.frame_events.is_empty()
                                || !animation.hitboxes.is_empty())
                    })
                    .then_some(sprite.asset.as_str())
            })
            .collect()
    } else {
        Default::default()
    };

    nodes.push(AstNode::SpriteSystemInit);
    // Keep the diagnostic title opt-in on the Saci demo. Authored HUD
    // operations and the startup text of other templates remain unchanged.
    let saci_demo =
        project.template_metadata.as_ref().is_some_and(|meta| {
            meta.source_kind == "builtin" && meta.template_id == "saci_do_vento"
        }) && scene
            .entities
            .iter()
            .filter_map(|e| e.components.sprite.as_ref())
            .any(|sprite| {
                matches!(
                    sprite.asset.as_str(),
                    crate::core::project_mgr::SERRA_HERO | crate::core::project_mgr::WIND_HERO
                )
            });
    if !saci_demo || project.settings.debug_overlay {
        nodes.push(AstNode::DrawText {
            x: 1,
            y: 1,
            text: format!("{} - {}", project.name, scene.scene_id),
            palette_slot: 0,
        });
    }

    for entity in &scene.entities {
        if let Some(collision) = &entity.components.collision {
            if let Some(source) = collision_source(
                entity.entity_id.as_str(),
                entity.transform.x,
                entity.transform.y,
                collision,
            ) {
                collision_sources.push(source);
            }
        }
        if let Some(input) = &entity.components.input {
            register_input_nodes(
                entity.entity_id.as_str(),
                input,
                &mut input_reads,
                &mut input_actions,
                &mut input_state_vars,
            );
        }
        if let Some(audio) = &entity.components.audio {
            register_audio_nodes(audio, &mut audio_sfx_resources, &mut bgm_track);
        }
        if let Some(hud) = &entity.components.hud {
            nodes.push(AstNode::HudText {
                entity_id: entity.entity_id.clone(),
                column: hud.column,
                row: hud.row,
                label: hud.label.clone(),
                binding: hud
                    .value
                    .as_ref()
                    .map(|binding| (binding.kind.clone(), binding.source.clone())),
                digits: hud.digits,
                bar_tiles: hud.bar_tiles,
            });
        }

        if let Some(tilemap) = &entity.components.tilemap {
            let pattern_height = tilemap.pattern_height.unwrap_or(8);
            let cells = if is_authored_tilemap_atlas(&tilemap.tileset) {
                tilemap.cells.clone()
            } else {
                effective_tilemap_cells(tilemap.map_width, tilemap.map_height, &tilemap.cells)
            };
            let reusable = tilemap_assets.iter().find(|asset| {
                asset.asset_path == tilemap.tileset
                    && asset.pattern_height == pattern_height
                    && asset.map_width == tilemap.map_width
                    && asset.map_height == tilemap.map_height
                    && asset.cells == cells
            });
            let resource_name = if let Some(asset) = reusable {
                asset.resource_name.clone()
            } else {
                let resource_name = sanitize_identifier(&format!("{}_tilemap", entity.entity_id));
                tilemap_assets.push(TilemapAsset {
                    resource_name: resource_name.clone(),
                    asset_path: tilemap.tileset.clone(),
                    pattern_height,
                    map_width: tilemap.map_width,
                    map_height: tilemap.map_height,
                    cells: cells.clone(),
                });
                nodes.push(AstNode::LoadTilemap {
                    resource_name: resource_name.clone(),
                    asset_path: tilemap.tileset.clone(),
                    pattern_height,
                    map_width: tilemap.map_width,
                    map_height: tilemap.map_height,
                    cells,
                });
                resource_name
            };

            nodes.push(AstNode::DrawTilemap {
                resource_name,
                x: entity.transform.x,
                y: entity.transform.y,
                scroll_x: tilemap.scroll_x,
                scroll_y: tilemap.scroll_y,
                plane: tilemap.plane.clone(),
                priority_high: tilemap.priority,
                priority_regions: tilemap
                    .priority_regions
                    .iter()
                    .filter_map(|region| region.clipped(tilemap.map_width, tilemap.map_height))
                    .collect(),
            });
        }

        let Some(sprite) = &entity.components.sprite else {
            continue;
        };

        let resource_name = asset_resource_names
            .get(&sprite.asset)
            .cloned()
            .unwrap_or_else(|| sanitize_identifier(&entity.entity_id));
        // One runtime sprite per entity: the first entity using an asset keeps the legacy
        // `spr_<resource>` name; further entities sharing that asset get their own instance.
        let mut var_name = format!("spr_{}", resource_name);
        if sprite_var_names
            .values()
            .any(|existing| existing == &var_name)
        {
            var_name = format!(
                "spr_{}__{}",
                resource_name,
                sanitize_identifier(&entity.entity_id)
            );
        }
        sprite_var_names.insert(entity.entity_id.clone(), var_name.clone());
        sprite_resource_names.insert(entity.entity_id.clone(), resource_name.clone());
        let animations = sprite_animations(project.fps, sprite);
        let default_animation = default_animation(project.fps, sprite);

        if !sprite_assets
            .iter()
            .any(|asset| asset.asset_path == sprite.asset)
        {
            sprite_assets.push(SpriteAsset {
                resource_name: resource_name.clone(),
                asset_path: sprite.asset.clone(),
                frame_width: sprite.frame_width,
                frame_height: sprite.frame_height,
                palette_slot: sprite.palette_slot,
                animation_count: count_unique_frames(sprite),
                animations: animations.clone(),
                default_animation: default_animation.clone(),
            });
            asset_resource_names.insert(sprite.asset.clone(), resource_name.clone());

            nodes.push(AstNode::LoadSpritesheet {
                resource_name: resource_name.clone(),
                asset_path: sprite.asset.clone(),
                frame_width: sprite.frame_width,
                frame_height: sprite.frame_height,
                palette_slot: sprite.palette_slot,
            });
        } else if let Some(shared) = sprite_assets
            .iter_mut()
            .find(|asset| asset.asset_path == sprite.asset)
        {
            // Tabelas MUGEN sao geradas uma vez por asset (modelo compartilhado). Uma instancia
            // com animacao diferente seria ignorada em silencio: bloqueia o build com o motivo.
            let diverges = shared.animations.iter().any(|existing| {
                existing.mugen.is_some()
                    && animations
                        .iter()
                        .find(|candidate| candidate.name == existing.name)
                        .map(|candidate| candidate.mugen != existing.mugen)
                        .unwrap_or(true)
            });
            if diverges {
                for existing in shared.animations.iter_mut() {
                    if existing.mugen.is_some() {
                        existing.mugen = Some(Err(format!(
                            "a entidade '{}' usa o mesmo personagem com animacao diferente; animacao MUGEN e do modelo (todas as instancias): edite o modelo ou use um asset proprio",
                            entity.entity_id
                        )));
                    }
                }
            }
        }

        nodes.push(AstNode::SpawnSprite {
            var_name: var_name.clone(),
            resource_name: resource_name.clone(),
            x: entity.transform.x,
            y: entity.transform.y,
            priority_high: sprite.priority == "foreground",
        });
        if authored_pose_assets.contains(sprite.asset.as_str())
            && !sprite.animations.is_empty()
            && sprite
                .animations
                .values()
                .all(|animation| animation.mugen_frames.is_none())
        {
            let asset = sprite_assets
                .iter()
                .find(|asset| asset.resource_name == resource_name);
            let authored_animations = match asset {
                Some(asset) if asset.frame_width == sprite.frame_width
                    && asset.frame_height == sprite.frame_height
                    && asset.animations.iter().map(|anim| (&anim.name, &anim.frames))
                        .eq(animations.iter().map(|anim| (&anim.name, &anim.frames))) =>
                    authored_pose_animations(project.fps, sprite, &animations),
                _ => Err("os usos desse atlas precisam ter as mesmas células e sequência para editar poses por instância".into()),
            };
            nodes.push(AstNode::AuthoredPosePlayback {
                entity_id: entity.entity_id.clone(),
                var_name: var_name.clone(),
                animations: authored_animations,
            });
        }

        if let Some(path) = &entity.components.path {
            if crate::ugdm::components::path_issue(path).is_none() {
                nodes.push(AstNode::ObjectPath {
                    entity_id: entity.entity_id.clone(),
                    var_name: var_name.clone(),
                    start_x: entity.transform.x,
                    start_y: entity.transform.y,
                    mode: path.mode.clone(),
                    points: path
                        .points
                        .iter()
                        .map(|point| (point.x, point.y, point.frames, point.wait))
                        .collect(),
                    curves: path
                        .points
                        .iter()
                        .map(|point| point.curve.map(|curve| (curve.x, curve.y)))
                        .collect(),
                    autostart: path.autostart,
                    platform: entity
                        .components
                        .collision
                        .as_ref()
                        .filter(|c| c.solid)
                        .map(|c| {
                            let (ox, oy) = c.offset.as_ref().map(|o| (o.x, o.y)).unwrap_or((0, 0));
                            (ox, oy, c.width)
                        }),
                });
            }
        }

        if let Some(animation) = default_animation {
            nodes.push(AstNode::SetAnimation {
                var_name: var_name.clone(),
                resource_name: resource_name.clone(),
                anim_index: 0,
                frame_time: animation.frame_time,
                frames: animation.frames,
                looping: animation.looping,
            });
        }

        if let Some(physics) = &entity.components.physics {
            let body_size = entity
                .components
                .collision
                .as_ref()
                .map(|collision| (collision.width, collision.height))
                .unwrap_or((sprite.frame_width, sprite.frame_height));
            physics_applications.push(physics_application(
                &var_name,
                physics,
                scene.collision_map.as_ref(),
                body_size,
            ));
        }
    }

    let logic_runtime_entities = collect_logic_runtime_entities(
        scene,
        &sprite_var_names,
        &sprite_resource_names,
        project.fps,
    );
    let logic_output = collect_logic_output(scene, &logic_runtime_entities);
    nodes.extend(logic_output.setup_nodes.iter().cloned());
    if let Ok(Some(plane)) = super::platform_support::retrofx_scroll_plane(&project.target, scene) {
        nodes.push(AstNode::BindRetroFxPlane { plane });
    }
    if let Ok(Some(compiled)) = super::platform_support::compile_wave_band(&project.target, scene) {
        nodes.push(AstNode::SetupWaveBand {
            wave: compiled.settings.clone(),
            plane: compiled.plane,
        });
    }
    let mut parallax_layers = enabled_parallax_layers(scene);
    for layer in logic_output.parallax_layers.iter().cloned() {
        push_unique_parallax_layer(&mut parallax_layers, layer);
    }
    let mut raster_lines = enabled_raster_lines(scene);
    for line in logic_output.raster_lines.iter().cloned() {
        push_unique_raster_line(&mut raster_lines, line);
    }
    if !parallax_layers.is_empty() {
        nodes.push(AstNode::SetupParallax {
            layers: parallax_layers,
        });
    }
    if !raster_lines.is_empty() {
        nodes.push(AstNode::SetupRasterEffect {
            lines: raster_lines,
        });
    }
    if !audio_sfx_resources.is_empty() {
        nodes.push(AstNode::InitAudio {
            sfx_resources: audio_sfx_resources.into_iter().collect(),
        });
    }
    if let Some((resource_name, asset_path)) = bgm_track {
        nodes.push(AstNode::PlayBgm {
            resource_name,
            asset_path,
        });
    }
    if project.target == "megadrive" {
        if let Some(map) = scene.collision_map.as_ref().filter(|map| {
            map.materials
                .iter()
                .any(|material| !material.cells.is_empty())
        }) {
            let mut cells = vec![0; map.data.len()];
            for (index, material) in map.materials.iter().enumerate() {
                for &cell in &material.cells {
                    if let Some(value) = cells.get_mut(cell as usize) {
                        *value = (index + 1) as u8;
                    }
                }
            }
            nodes.push(AstNode::SurfaceMaterials {
                cells,
                materials: map.materials.clone(),
            });
        }
        for entity in &scene.entities {
            let Some(link) = &entity.components.pose_attachment else {
                continue;
            };
            let Some(child) = entity.components.sprite.as_ref() else {
                continue;
            };
            let Some(parent) = scene
                .entities
                .iter()
                .find(|candidate| candidate.entity_id == link.actor)
                .and_then(|actor| actor.components.sprite.as_ref())
            else {
                continue;
            };
            let (Some(parent_var), Some(child_var)) = (
                sprite_var_names.get(&link.actor),
                sprite_var_names.get(&entity.entity_id),
            ) else {
                continue;
            };
            let points = sprite_animations(project.fps, parent)
                .iter()
                .map(|animation| {
                    let clip = &parent.animations[&animation.name];
                    animation_occurrence_ids(clip)
                        .unwrap_or_default()
                        .iter()
                        .map(|id| {
                            clip.pose_sockets
                                .get(id)
                                .and_then(|points| {
                                    points.iter().find(|point| point.name == link.socket)
                                })
                                .map(|socket| (socket.point.x, socket.point.y))
                        })
                        .collect()
                })
                .collect();
            nodes.push(AstNode::PoseAttachment(PoseAttachmentPlan {
                parent: parent_var.clone(),
                child: child_var.clone(),
                cell: (parent.frame_width, parent.frame_height),
                child_cell: (child.frame_width, child.frame_height),
                pivot: child
                    .pivot
                    .as_ref()
                    .map_or((0, 0), |point| (point.x, point.y)),
                offset: (link.offset.x, link.offset.y),
                points,
            }));
        }
    }
    nodes.push(AstNode::GameLoopBegin);
    nodes.extend(
        input_reads
            .iter()
            .cloned()
            .map(|read| AstNode::ReadInputDevice {
                device: read.device,
                state_var: read.state_var,
            }),
    );
    nodes.extend(
        input_actions
            .iter()
            .cloned()
            .map(|binding| AstNode::MapInputAction {
                result_name: binding.result_name,
                entity_id: binding.entity_id,
                action_name: binding.action_name,
                state_var: binding.state_var,
                button: binding.button,
            }),
    );
    nodes.extend(collision_nodes(&collision_sources));
    nodes.extend(
        physics_applications
            .iter()
            .cloned()
            .map(|application| AstNode::ApplyPhysics {
                var_name: application.var_name,
                gravity: application.gravity,
                gravity_strength: application.gravity_strength,
                max_velocity_x: application.max_velocity_x,
                max_velocity_y: application.max_velocity_y,
                friction: application.friction,
                bounce: application.bounce,
                floor_y: application.floor_y,
                ground: application.ground.clone(),
            }),
    );
    nodes.extend(logic_output.runtime_nodes.iter().cloned());
    nodes.push(AstNode::SpriteUpdate);
    nodes.push(AstNode::VSync);
    nodes.push(AstNode::GameLoopEnd);

    let mut logic_scripts = logic_output.scripts;
    // Componente Camera com `follow_entity` passa a valer por si (antes era ignorado sem um no
    // `camera_follow` no grafo). Um no explicito continua tendo precedencia: nada e duplicado.
    let visual_camera = super::camera_runtime::compile(
        scene,
        &sprite_var_names,
        project.resolution.width as i32,
        project.resolution.height as i32,
        project.fps,
    );
    let uses_visual = scene.entities.iter().any(|e| {
        e.components
            .camera
            .as_ref()
            .is_some_and(|c| c.visual.is_some())
    });
    if let Some(camera) = visual_camera {
        nodes.insert(0, AstNode::ConfigureCamera(Box::new(camera)));
    }
    if !uses_visual
        && !logic_scripts
            .iter()
            .any(|script| ops_follow_camera(&script.ops))
    {
        if let Some((target_var, offset_x, offset_y)) = scene.entities.iter().find_map(|entity| {
            let camera = entity.components.camera.as_ref()?;
            let target = camera.follow_entity.as_ref()?;
            let var = sprite_var_names.get(target)?;
            Some((var.clone(), camera.offset_x, camera.offset_y))
        }) {
            logic_scripts.push(LogicScript {
                ops: vec![LogicOp::CameraFollow {
                    target_var,
                    offset_x,
                    offset_y,
                }],
            });
        }
    }

    AstOutput {
        nodes,
        sprite_assets,
        logic_scripts,
    }
}

fn ops_follow_camera(ops: &[LogicOp]) -> bool {
    ops.iter().any(|op| match op {
        LogicOp::CameraFollow { .. } => true,
        LogicOp::SourceMapped { op, .. } => ops_follow_camera(std::slice::from_ref(op.as_ref())),
        LogicOp::ConditionOverlap {
            if_true, if_false, ..
        }
        | LogicOp::ConditionBool {
            if_true, if_false, ..
        } => ops_follow_camera(if_true) || ops_follow_camera(if_false),
        _ => false,
    })
}

pub fn ops_control_camera(ops: &[LogicOp]) -> bool {
    ops.iter().any(|op| match op {
        LogicOp::CameraControl { .. } => true,
        LogicOp::SourceMapped { op, .. } => ops_control_camera(std::slice::from_ref(op.as_ref())),
        LogicOp::ConditionOverlap {
            if_true, if_false, ..
        }
        | LogicOp::ConditionBool {
            if_true, if_false, ..
        } => ops_control_camera(if_true) || ops_control_camera(if_false),
        LogicOp::WhileLoop { body, done, .. } | LogicOp::ForLoop { body, done, .. } => {
            ops_control_camera(body) || ops_control_camera(done)
        }
        LogicOp::TimelineSequence { slots, .. } => {
            slots.iter().any(|s| ops_control_camera(&s.actions))
        }
        LogicOp::HardwareBudgetCheck { if_ok, if_warn, .. } => {
            ops_control_camera(if_ok) || ops_control_camera(if_warn)
        }
        LogicOp::HardwareEvent { ops, .. } => ops_control_camera(ops),
        LogicOp::StateMachine { states, .. } => states.iter().any(|s| {
            ops_control_camera(&s.body)
                || s.transitions.iter().any(|t| {
                    ops_control_camera(&t.if_matched) || ops_control_camera(&t.if_unmatched)
                })
        }),
        _ => false,
    })
}

fn sanitize_identifier(id: &str) -> String {
    let sanitized = id
        .chars()
        .map(|character| {
            if character.is_alphanumeric() || character == '_' {
                character
            } else {
                '_'
            }
        })
        .collect::<String>()
        .to_lowercase();
    if sanitized
        .chars()
        .next()
        .is_some_and(|ch| ch.is_ascii_alphabetic() || ch == '_')
    {
        sanitized
    } else if sanitized.is_empty() {
        "_resource".to_string()
    } else {
        format!("r_{sanitized}")
    }
}

fn count_unique_frames(sprite: &SpriteComponent) -> u32 {
    use std::collections::HashSet;

    let unique: HashSet<u32> = sprite
        .animations
        .values()
        .flat_map(|animation| animation.frames.iter().copied())
        .collect();
    unique.len().max(1) as u32
}

fn sprite_animations(project_fps: u32, sprite: &SpriteComponent) -> Vec<SpriteAnimation> {
    let mut animations = sprite
        .animations
        .iter()
        .map(|(name, animation)| SpriteAnimation {
            name: name.clone(),
            frames: normalized_frames(animation),
            frame_time: animation_frame_time(project_fps, animation.fps),
            frame_times: if animation.mugen_frames.is_none() {
                animation.frame_durations.as_ref().map(|times| {
                    times
                        .iter()
                        .map(|time| u32::try_from(*time).unwrap_or(u32::MAX))
                        .collect()
                })
            } else {
                None
            },
            looping: animation.looping,
            mugen: mugen_anim_table(sprite, animation),
        })
        .collect::<Vec<_>>();
    animations.sort_by(|left, right| left.name.cmp(&right.name));
    animations
}

fn authored_pose_animations(
    project_fps: u32,
    sprite: &SpriteComponent,
    ordered: &[SpriteAnimation],
) -> Result<Vec<AuthoredPoseAnimation>, String> {
    ordered.iter().map(|projected| {
        let def = &sprite.animations[&projected.name];
        let ids = animation_occurrence_ids(def)?;
        if ids.len() > 255 || (ids.is_empty() && !def.pose_alignment.is_empty()) {
            return Err(format!("animação '{}': limite de 255 ocorrências", projected.name));
        }
        if def.pose_alignment.keys().any(|id| !ids.contains(id)) {
            return Err(format!("animação '{}': ponto associado a uma ocorrência inexistente", projected.name));
        }
        for (id, points) in &def.pose_sockets {
            let mut names = std::collections::HashSet::new();
            if !ids.contains(id) || points.len() > 16 || points.iter().any(|socket| {
                let crate::ugdm::components::PoseSocket { name, point } = socket;
                !names.insert(name) || name.is_empty() || name.len() > 32 || !name.bytes().next().is_some_and(|b| b.is_ascii_alphabetic())
                    || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
                    || point.x < 0 || point.y < 0 || point.x.cast_unsigned() >= sprite.frame_width
                    || point.y.cast_unsigned() >= sprite.frame_height
            }) {
                return Err(format!("animação '{}': encaixe inválido na ocorrência '{id}'", projected.name));
            }
        }
        if def.hitboxes.iter().any(|hitbox| hitbox.occurrence_id.as_ref().is_some_and(|id| !ids.contains(id))) {
            return Err(format!("animação '{}': caixa associada a uma ocorrência inexistente", projected.name));
        }
        let times = match &def.frame_durations {
            Some(times) => {
                if times.len() != ids.len() || times.iter().any(|ticks| !(1..=255).contains(ticks)) {
                    return Err(format!("animação '{}': use 1 a 255 ticks por ocorrência", projected.name));
                }
                times.iter().map(|&ticks| ticks as u8).collect()
            }
            None => {
                let fallback = u8::try_from(animation_frame_time(project_fps, def.fps))
                    .map_err(|_| format!("animação '{}': duração excede 255 ticks", projected.name))?;
                vec![fallback; ids.len()]
            }
        };
        let events = resolve_frame_events(def, &times.iter().map(|&ticks| i32::from(ticks)).collect::<Vec<_>>())?;
        let phases = match &def.occurrence_phases {
            Some(phases) if phases.len() != ids.len() => {
                return Err(format!(
                    "animação '{}': occurrence_phases ({}) e ocorrências ({}) com tamanhos diferentes",
                    projected.name,
                    phases.len(),
                    ids.len()
                ));
            }
            Some(phases)
                if phases.iter().any(|phase| {
                    !phase.is_empty() && phase != "startup" && phase != "active" && phase != "recovery"
                }) =>
            {
                return Err(format!(
                    "animação '{}': fase desconhecida (use startup, active, recovery ou vazio)",
                    projected.name
                ));
            }
            other => other.clone(),
        };
        // Com alguma fase preenchida, o ataque só existe no Active. Hurt permanece em todas.
        // Campo ausente ou slots todos vazios: projetos antigos continuam a emitir o ataque.
        let phase_gate = phases.as_ref().is_some_and(|list| list.iter().any(|phase| !phase.is_empty()));
        let frames = ids.into_iter().zip(times).enumerate().map(|(index, (occurrence_id, ticks))| {
            let offset = if let Some(pose) = def.pose_alignment.get(&occurrence_id) {
                let in_cell = pose.anchor.x >= 0 && pose.anchor.y >= 0
                    && pose.anchor.x.cast_unsigned() < sprite.frame_width
                    && pose.anchor.y.cast_unsigned() < sprite.frame_height;
                if !in_cell || !(-511..=511).contains(&pose.offset.x) || !(-511..=511).contains(&pose.offset.y) {
                    return Err(format!("animação '{}', ocorrência '{occurrence_id}': ponto ou deslocamento fora dos limites", projected.name));
                }
                (pose.offset.x as i16, pose.offset.y as i16)
            } else { (0, 0) };
            let boxes = |kind| {
                let boxes = def.hitboxes.iter().filter(|b| b.kind == kind && b.occurrence_id.as_ref()
                    .map_or(b.frame == def.frames[index], |id| id == &occurrence_id));
                let boxes = boxes.map(|b| {
                    let corners = [b.x, b.y, b.x.saturating_add(b.width), b.y.saturating_add(b.height)];
                    if b.width < 1 || b.height < 1 || corners.iter().any(|value| !(-511..=511).contains(value)) {
                        return Err(format!("animação '{}', ocorrência '{occurrence_id}': caixa {kind} fora dos limites", projected.name));
                    }
                    Ok(corners.map(|value| value as i16))
                }).collect::<Result<Vec<_>, String>>()?;
                if boxes.len() > 8 {
                    return Err(format!("animação '{}', ocorrência '{occurrence_id}': limite de oito caixas {kind}", projected.name));
                }
                Ok(boxes)
            };
            let mut attack_boxes = boxes("attack")?;
            if phase_gate && phases.as_ref().and_then(|list| list.get(index)).map(String::as_str) != Some("active") {
                attack_boxes.clear();
            }
            let body_boxes = boxes("hurt")?;
            Ok(AuthoredPoseFrame { occurrence_id, ticks, offset, attack_boxes, body_boxes })
        }).collect::<Result<_, String>>()?;
        Ok(AuthoredPoseAnimation { name: projected.name.clone(), looping: def.looping, cell: (sprite.frame_width, sprite.frame_height), frames, events })
    }).collect()
}

/// Tabela MUGEN a partir do modelo do produto (`frame_durations`, `mugen_frames`,
/// `loop_start`). O modelo e a fonte: editar esses campos muda a ROM.
fn mugen_anim_table(
    sprite: &SpriteComponent,
    animation: &AnimationDef,
) -> Option<Result<MugenAnimTable, String>> {
    let mugen_frames = animation.mugen_frames.as_ref()?;
    let build = || -> Result<MugenAnimTable, String> {
        let n = animation.frames.len();
        // Fonte canonica do tempo: `frame_durations` (ticks de 1/60 s). `mugen_frames[].duration`
        // espelha o mesmo dado. Politica (crates/rex-mugen/CONTRACT.md, «Coerencia»):
        // * os dois presentes: comprimentos e valores tem de coincidir; qualquer divergencia
        //   bloqueia o build (o chamador acrescenta o nome da animacao), com quadro e valores; nenhum e escolhido e o
        //   projeto nunca e reescrito;
        // * `frame_durations` ausente (legado): unica fonte e `mugen_frames[].duration`
        //   (interpretacao inequivoca), usada so na geracao, sem gravar no projeto.
        let durations: Vec<i32> = match animation.frame_durations.as_ref() {
            Some(durations) => {
                if durations.len() != n || mugen_frames.len() != n {
                    return Err(format!(
                        "frames ({n}), frame_durations ({}) e mugen_frames ({}) com tamanhos diferentes",
                        durations.len(),
                        mugen_frames.len()
                    ));
                }
                if let Some((i, (a, b))) = durations
                    .iter()
                    .zip(mugen_frames.iter().map(|f| f.duration))
                    .enumerate()
                    .find(|(_, (a, b))| **a != *b)
                {
                    return Err(format!(
                        "quadro {}: frame_durations = {a} mas mugen_frames[{i}].duration = {b}; corrija um dos dois no projeto (nenhum foi escolhido)",
                        i + 1
                    ));
                }
                durations.clone()
            }
            None => {
                if mugen_frames.len() != n {
                    return Err(format!(
                        "frames ({n}) e mugen_frames ({}) com tamanhos diferentes",
                        mugen_frames.len()
                    ));
                }
                mugen_frames.iter().map(|f| f.duration).collect()
            }
        };
        let durations = &durations;
        if n == 0 || n > 255 {
            return Err(format!("{n} frames (1..=255)"));
        }
        let timers = durations
            .iter()
            .map(|d| match *d {
                -1 => Ok(0u8),
                1..=255 => Ok(*d as u8),
                other => Err(format!("duracao {other} fora de -1 ou 1..=255")),
            })
            .collect::<Result<Vec<u8>, String>>()?;
        let loop_start = animation.loop_start.unwrap_or(0);
        if loop_start as usize >= n {
            return Err(format!("loop_start {loop_start} >= {n} frames"));
        }
        let pivot = sprite
            .pivot
            .as_ref()
            .ok_or("sprite MUGEN sem pivot (eixo comum)")?;
        let boxes = |list: &[crate::ugdm::components::MugenCollisionBox]| {
            list.iter()
                .map(|b| [b.x1, b.y1, b.x2, b.y2])
                .collect::<Vec<_>>()
        };
        let frames = mugen_frames
            .iter()
            .map(|f| {
                let flags = f.flags.join("").to_ascii_uppercase();
                let axis = f
                    .axis
                    .clone()
                    .unwrap_or(crate::ugdm::components::Pivot { x: 0, y: 0 });
                MugenFrameRuntime {
                    dx: axis.x,
                    dy: axis.y,
                    hflip: flags.contains('H'),
                    vflip: flags.contains('V'),
                    clsn1: boxes(&f.clsn1),
                    clsn2: boxes(&f.clsn2),
                }
            })
            .collect();
        let events = resolve_frame_events(animation, durations)?;
        Ok(MugenAnimTable {
            timers,
            loop_start,
            frames,
            anchor: (pivot.x, pivot.y),
            cell: (sprite.frame_width, sprite.frame_height),
            events,
        })
    };
    Some(build())
}

/// Identidades das ocorrencias: as gravadas no modelo ou, em projeto antigo, `o<n>`
/// derivadas so para a geracao (o projeto nao e reescrito aqui).
pub(crate) fn animation_occurrence_ids(animation: &AnimationDef) -> Result<Vec<String>, String> {
    let n = animation.frames.len();
    let ids = match &animation.occurrence_ids {
        Some(ids) => ids.clone(),
        None => (1..=n).map(|i| format!("o{i}")).collect(),
    };
    if ids.len() != n {
        return Err(format!(
            "occurrence_ids ({}) e frames ({n}) com tamanhos diferentes",
            ids.len()
        ));
    }
    let mut seen = std::collections::BTreeSet::new();
    for id in &ids {
        if id.trim().is_empty() {
            return Err("ocorrencia com identidade vazia".to_string());
        }
        if !seen.insert(id.as_str()) {
            return Err(format!("ocorrencia '{id}' repetida na mesma animacao"));
        }
    }
    Ok(ids)
}

/// Resolve eventos autorais para (ocorrencia, tick local). Nunca desloca um evento: tick fora
/// da duracao da ocorrencia, ocorrencia inexistente ou tipo desconhecido bloqueiam o build.
fn resolve_frame_events(
    animation: &AnimationDef,
    durations: &[i32],
) -> Result<Vec<MugenEventRuntime>, String> {
    if animation.frame_events.is_empty() {
        return Ok(Vec::new());
    }
    let ids = animation_occurrence_ids(animation)?;
    let mut seen = std::collections::BTreeSet::new();
    let mut out = Vec::new();
    for event in &animation.frame_events {
        if !seen.insert(event.id.as_str()) {
            return Err(format!("evento '{}' repetido", event.id));
        }
        let frame = ids
            .iter()
            .position(|id| *id == event.occurrence)
            .ok_or_else(|| {
                format!(
                    "evento '{}' aponta para a ocorrencia '{}', que nao existe",
                    event.id, event.occurrence
                )
            })?;
        let duration = durations[frame];
        if duration != -1 && event.tick >= duration as u32 {
            return Err(format!(
                "evento '{}' no tick {} fica fora da ocorrencia '{}' (duracao {duration} ticks); reposicione o evento ou aumente a duracao",
                event.id, event.tick, event.occurrence
            ));
        }
        if duration == -1 && event.tick != 0 {
            return Err(format!(
                "evento '{}' no tick {} de ocorrencia parada (-1): so o tick 0 e deterministico",
                event.id, event.tick
            ));
        }
        if event.kind != "sound" {
            return Err(format!(
                "evento '{}' de tipo '{}' nao suportado (suportado: sound)",
                event.id, event.kind
            ));
        }
        let sound = event
            .sound
            .as_deref()
            .map(sanitize_identifier)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| format!("evento de som '{}' sem som escolhido", event.id))?;
        out.push(MugenEventRuntime {
            id: event.id.clone(),
            frame,
            tick: event.tick,
            sound,
        });
    }
    out.sort_by(|a, b| (a.frame, a.tick, &a.id).cmp(&(b.frame, b.tick, &b.id)));
    Ok(out)
}

fn default_animation(project_fps: u32, sprite: &SpriteComponent) -> Option<SpriteAnimation> {
    sprite_animations(project_fps, sprite).into_iter().next()
}

fn normalized_frames(animation: &AnimationDef) -> Vec<u32> {
    if animation.frames.is_empty() {
        vec![0]
    } else {
        animation.frames.clone()
    }
}

fn animation_frame_time(project_fps: u32, animation_fps: u32) -> u32 {
    if animation_fps == 0 {
        return 0;
    }

    ((project_fps + (animation_fps / 2)) / animation_fps).max(1)
}

fn physics_application(
    var_name: &str,
    physics: &PhysicsComponent,
    collision_map: Option<&crate::ugdm::entities::CollisionMap>,
    body_size: (u32, u32),
) -> PhysicsApplication {
    let (max_velocity_x, max_velocity_y) = physics
        .max_velocity
        .as_ref()
        .map(|velocity| (velocity.x, velocity.y))
        .unwrap_or((i16::MAX as i32, i16::MAX as i32));

    let floor_y = collision_map.and_then(|map| {
        let solid_rows = map
            .data
            .chunks(map.width as usize)
            .map(|row| row.iter().any(|cell| *cell != 0))
            .collect::<Vec<_>>();
        let mut floor_row = solid_rows.iter().rposition(|solid| *solid)?;
        while floor_row > 0 && solid_rows[floor_row - 1] {
            floor_row -= 1;
        }
        Some(floor_row as i32 * i32::from(map.tile_height) - 16)
    });

    PhysicsApplication {
        var_name: var_name.to_string(),
        gravity: physics.gravity,
        gravity_strength: physics.gravity_strength,
        max_velocity_x,
        max_velocity_y,
        friction: physics.friction,
        bounce: physics.bounce,
        floor_y,
        ground: collision_map.map(|map| GroundProbe {
            body_width: body_size.0,
            body_height: body_size.1,
            map_width: map.width,
            map_height: map.height,
            tile_width: u32::from(map.tile_width),
            tile_height: u32::from(map.tile_height),
        }),
    }
}

fn register_audio_nodes(
    audio: &AudioComponent,
    sfx_resources: &mut std::collections::BTreeMap<String, String>,
    bgm_track: &mut Option<(String, String)>,
) {
    for (action, asset_path) in &audio.sfx {
        let action = sanitize_identifier(action);
        let asset_path = asset_path.trim();
        if action.is_empty() || asset_path.is_empty() {
            continue;
        }
        sfx_resources
            .entry(action)
            .or_insert_with(|| asset_path.to_string());
    }

    if bgm_track.is_some() {
        return;
    }

    let Some(asset_path) = audio.bgm.as_deref().map(str::trim) else {
        return;
    };
    if asset_path.is_empty() {
        return;
    }

    let file_stem = Path::new(asset_path)
        .file_stem()
        .and_then(|value| value.to_str())
        .filter(|value| !value.is_empty())
        .unwrap_or("bgm");
    let resource_name = sanitize_identifier(file_stem);
    let resource_name = if resource_name.is_empty() {
        "bgm".to_string()
    } else {
        resource_name
    };

    *bgm_track = Some((resource_name, asset_path.to_string()));
}

fn enabled_parallax_layers(scene: &Scene) -> Vec<ParallaxLayerConfig> {
    scene
        .retrofx
        .as_ref()
        .map(|retrofx| {
            retrofx
                .parallax_layers
                .iter()
                .filter(|layer| layer.enabled)
                .map(|layer| ParallaxLayerConfig {
                    layer_name: layer.name.clone(),
                    speed_x: layer.speed_x,
                    speed_y: layer.speed_y,
                    vertical_strip: layer.vertical_strip,
                })
                .collect()
        })
        .unwrap_or_default()
}

fn enabled_raster_lines(scene: &Scene) -> Vec<RasterLineConfig> {
    scene
        .retrofx
        .as_ref()
        .map(|retrofx| {
            retrofx
                .raster_lines
                .iter()
                .filter(|line| line.enabled)
                .map(|line| RasterLineConfig {
                    scanline: line.scanline.min(223),
                    offset_x: line.offset_x,
                })
                .collect()
        })
        .unwrap_or_default()
}

fn register_input_nodes(
    entity_id: &str,
    input: &InputComponent,
    input_reads: &mut Vec<InputRead>,
    input_actions: &mut Vec<InputActionBinding>,
    input_state_vars: &mut std::collections::HashMap<String, String>,
) {
    if input.mapping.is_empty() {
        return;
    }

    let state_var = input_state_vars
        .get(&input.device)
        .cloned()
        .unwrap_or_else(|| {
            let state_var = sanitize_identifier(&format!("{}_state", input.device));
            input_reads.push(InputRead {
                device: input.device.clone(),
                state_var: state_var.clone(),
            });
            input_state_vars.insert(input.device.clone(), state_var.clone());
            state_var
        });

    let mut mappings = input.mapping.iter().collect::<Vec<_>>();
    mappings.sort_by_key(|(action_name, _)| *action_name);

    for (action_name, button) in mappings {
        input_actions.push(InputActionBinding {
            result_name: sanitize_identifier(&format!("input_{}_{}", entity_id, action_name)),
            entity_id: entity_id.to_string(),
            action_name: action_name.clone(),
            state_var: state_var.clone(),
            button: button.clone(),
        });
    }
}

fn collision_source(
    entity_id: &str,
    entity_x: i32,
    entity_y: i32,
    collision: &CollisionComponent,
) -> Option<CollisionSource> {
    if collision.shape != "aabb" {
        return None;
    }

    let offset_x = collision
        .offset
        .as_ref()
        .map(|offset| offset.x)
        .unwrap_or(0);
    let offset_y = collision
        .offset
        .as_ref()
        .map(|offset| offset.y)
        .unwrap_or(0);

    Some(CollisionSource {
        box_def: CollisionBox {
            entity_id: entity_id.to_string(),
            x: entity_x.saturating_add(offset_x),
            y: entity_y.saturating_add(offset_y),
            width: collision.width,
            height: collision.height,
        },
        layer: collision.layer.clone(),
        collides_with: collision.collides_with.clone(),
    })
}

fn collision_nodes(collision_sources: &[CollisionSource]) -> Vec<AstNode> {
    let mut nodes = Vec::new();

    for (index, left) in collision_sources.iter().enumerate() {
        for right in collision_sources.iter().skip(index + 1) {
            if !should_emit_collision_check(left, right) {
                continue;
            }

            nodes.push(AstNode::CheckCollisionAabb {
                result_name: sanitize_identifier(&format!(
                    "collision_{}_{}",
                    left.box_def.entity_id, right.box_def.entity_id
                )),
                left: left.box_def.clone(),
                right: right.box_def.clone(),
            });
        }
    }

    nodes
}

fn should_emit_collision_check(left: &CollisionSource, right: &CollisionSource) -> bool {
    collision_targets_allow(left, right.layer.as_deref())
        && collision_targets_allow(right, left.layer.as_deref())
}

fn collision_targets_allow(source: &CollisionSource, target_layer: Option<&str>) -> bool {
    if source.collides_with.is_empty() {
        return true;
    }

    target_layer.is_some_and(|layer| {
        source
            .collides_with
            .iter()
            .any(|candidate| candidate == layer)
    })
}

fn collect_logic_runtime_entities(
    scene: &Scene,
    sprite_var_names: &HashMap<String, String>,
    sprite_resource_names: &HashMap<String, String>,
    project_fps: u32,
) -> HashMap<String, LogicRuntimeEntity> {
    let camera_ids = super::camera_runtime::camera_ids(scene);
    scene
        .entities
        .iter()
        .filter_map(|entity| {
            logic_runtime_entity(
                entity,
                sprite_var_names,
                sprite_var_names.get(&entity.entity_id),
                sprite_resource_names.get(&entity.entity_id),
                project_fps,
                camera_ids.iter().position(|id| id == &entity.entity_id),
            )
            .map(|runtime| (entity.entity_id.clone(), runtime))
        })
        .collect()
}

fn logic_runtime_entity(
    entity: &crate::ugdm::entities::Entity,
    sprite_var_names: &HashMap<String, String>,
    sprite_var_name: Option<&String>,
    sprite_resource_name: Option<&String>,
    project_fps: u32,
    camera_index: Option<usize>,
) -> Option<LogicRuntimeEntity> {
    let (width, height, offset_x, offset_y) =
        match (&entity.components.collision, &entity.components.sprite) {
            (Some(collision), _) if collision.shape == "aabb" => (
                collision.width,
                collision.height,
                collision
                    .offset
                    .as_ref()
                    .map(|offset| offset.x)
                    .unwrap_or(0),
                collision
                    .offset
                    .as_ref()
                    .map(|offset| offset.y)
                    .unwrap_or(0),
            ),
            (_, Some(sprite)) => (sprite.frame_width, sprite.frame_height, 0, 0),
            _ if entity.components.camera.is_some() => (0, 0, 0, 0),
            _ => return None,
        };

    let position = sprite_var_name
        .cloned()
        .map(|var_name| LogicPositionSource::SpriteVar { var_name })
        .unwrap_or(LogicPositionSource::Static {
            x: entity.transform.x,
            y: entity.transform.y,
        });
    let sprite = match (
        sprite_var_name.cloned(),
        sprite_resource_name.cloned(),
        entity.components.sprite.as_ref(),
    ) {
        (Some(var_name), Some(resource_name), Some(sprite)) => Some(LogicRuntimeSprite {
            var_name,
            resource_name,
            animations: sprite_animations(project_fps, sprite),
        }),
        _ => None,
    };
    let camera = entity
        .components
        .camera
        .as_ref()
        .map(|camera| LogicRuntimeCamera {
            visual_index: camera_index,
            follow_sprite_var: camera
                .follow_entity
                .as_ref()
                .and_then(|entity_id| sprite_var_names.get(entity_id))
                .cloned(),
            offset_x: camera.offset_x,
            offset_y: camera.offset_y,
        });

    Some(LogicRuntimeEntity {
        collision_target: LogicCollisionTarget {
            entity_id: entity.entity_id.clone(),
            position,
            offset_x,
            offset_y,
            width,
            height,
        },
        sprite,
        camera,
    })
}

fn push_unique_parallax_layer(
    parallax_layers: &mut Vec<ParallaxLayerConfig>,
    layer: ParallaxLayerConfig,
) {
    if !parallax_layers.iter().any(|existing| existing == &layer) {
        parallax_layers.push(layer);
    }
}

fn push_unique_raster_line(raster_lines: &mut Vec<RasterLineConfig>, line: RasterLineConfig) {
    if !raster_lines.iter().any(|existing| existing == &line) {
        raster_lines.push(line);
    }
}

fn collect_logic_output(
    scene: &Scene,
    runtime_entities: &HashMap<String, LogicRuntimeEntity>,
) -> CompiledLogicOutput {
    let mut output = CompiledLogicOutput::default();

    for entity in &scene.entities {
        let Some(logic) = &entity.components.logic else {
            continue;
        };
        let Some(serialized_graph) = logic.graph.as_deref() else {
            continue;
        };
        let Ok(mut graph) = serde_json::from_str::<StoredNodeGraph>(serialized_graph) else {
            continue;
        };
        graph.graph_sha256 = graph_revision_hash(serialized_graph);
        graph.instance_id = entity.entity_id.clone();

        let compiled = compile_logic_graph(&graph, &entity.entity_id, runtime_entities);
        output.setup_nodes.extend(compiled.setup_nodes);
        output.runtime_nodes.extend(compiled.runtime_nodes);
        output.scripts.extend(compiled.scripts);
        output.parallax_layers.extend(compiled.parallax_layers);
        output.raster_lines.extend(compiled.raster_lines);
    }

    output
}

fn compile_logic_graph(
    graph: &StoredNodeGraph,
    entity_id: &str,
    runtime_entities: &HashMap<String, LogicRuntimeEntity>,
) -> CompiledLogicOutput {
    let mut output = CompiledLogicOutput::default();
    // `self` is the authoring alias for the entity that owns this graph.
    let resolved = resolve_self_targets(graph, entity_id);
    let graph = &resolved;

    output.scripts.extend(
        graph
            .nodes
            .iter()
            .filter(|node| matches!(node.node_type.as_str(), "event_start" | "event_update"))
            .filter_map(|start_node| {
                let mut visited = std::collections::HashSet::new();
                let ops = compile_logic_chain(
                    graph,
                    &start_node.id,
                    "exec",
                    runtime_entities,
                    &mut visited,
                    &mut output.setup_nodes,
                    &mut output.runtime_nodes,
                    &mut output.parallax_layers,
                    &mut output.raster_lines,
                );
                if ops.is_empty() {
                    return None;
                }
                if start_node.node_type != "event_start" {
                    return Some(LogicScript { ops });
                }
                // "Ao iniciar" roda uma unica vez por partida (carga da ROM zera a guarda),
                // e nao a cada quadro como "A cada quadro".
                // IDs codificados em hexadecimal preservam a identidade de cada instancia
                // sem colisoes introduzidas pela sanitizacao ou por hash truncado.
                let identity_hex = |id: &str| {
                    id.as_bytes()
                        .iter()
                        .map(|byte| format!("{byte:02x}"))
                        .collect::<String>()
                };
                let guard = format!(
                    "rds_started_{}_{}",
                    identity_hex(entity_id),
                    identity_hex(&start_node.id)
                );
                let mut once = vec![LogicOp::SetVar {
                    var_name: guard.clone(),
                    value: LogicMathExpr::Literal(1),
                }];
                once.extend(ops);
                Some(LogicScript {
                    ops: vec![LogicOp::ConditionBool {
                        condition: LogicBoolExpr::Compare {
                            op: CompareOp::Eq,
                            left: Box::new(LogicMathExpr::Var(guard)),
                            right: Box::new(LogicMathExpr::Literal(0)),
                        },
                        if_true: once,
                        if_false: Vec::new(),
                    }],
                })
            }),
    );

    if let Some(fsm_script) = compile_fsm_script(graph, entity_id, runtime_entities, &mut output) {
        output.scripts.push(fsm_script);
    }
    for node in graph
        .nodes
        .iter()
        .filter(|node| node.node_type == "mugen_state_program")
    {
        output.scripts.push(LogicScript {
            ops: vec![compile_mugen_program(node, runtime_entities)],
        });
    }
    let hardware_event_scripts =
        compile_hardware_event_scripts(graph, runtime_entities, &mut output);
    output.scripts.extend(hardware_event_scripts);

    output
}

fn compile_hardware_event_scripts(
    graph: &StoredNodeGraph,
    runtime_entities: &HashMap<String, LogicRuntimeEntity>,
    output: &mut CompiledLogicOutput,
) -> Vec<LogicScript> {
    graph
        .nodes
        .iter()
        .filter_map(|node| {
            let event = match node.node_type.as_str() {
                "event_vblank" => HardwareEventKind::VBlank,
                "event_hblank" => HardwareEventKind::HBlank,
                "event_dma_done" => HardwareEventKind::DmaDone,
                _ => return None,
            };

            let mut visited = std::collections::HashSet::new();
            let ops = compile_logic_chain(
                graph,
                &node.id,
                "exec",
                runtime_entities,
                &mut visited,
                &mut output.setup_nodes,
                &mut output.runtime_nodes,
                &mut output.parallax_layers,
                &mut output.raster_lines,
            );

            Some(LogicScript {
                ops: vec![LogicOp::HardwareEvent { event, ops }],
            })
        })
        .collect()
}

fn compile_fsm_script(
    graph: &StoredNodeGraph,
    entity_id: &str,
    runtime_entities: &HashMap<String, LogicRuntimeEntity>,
    output: &mut CompiledLogicOutput,
) -> Option<LogicScript> {
    // Uma maquina por entidade: o nome carrega o id da entidade (duas entidades com FSM nao
    // compartilham o indice de estado).
    let machine_var = format!("fsm_state_{}", sanitize_identifier(entity_id));
    let mut state_nodes = graph
        .nodes
        .iter()
        .filter(|node| node.node_type == "fsm_state")
        .collect::<Vec<_>>();
    if state_nodes.is_empty() {
        return None;
    }

    state_nodes.sort_by(|left, right| {
        let left_initial = param_bool(left, "initial", false);
        let right_initial = param_bool(right, "initial", false);
        right_initial
            .cmp(&left_initial)
            .then_with(|| left.id.cmp(&right.id))
    });

    let states = state_nodes
        .iter()
        .enumerate()
        .map(|(index, node)| {
            compile_fsm_state(graph, node, index, &state_nodes, runtime_entities, output)
        })
        .collect::<Vec<_>>();

    Some(LogicScript {
        ops: vec![LogicOp::StateMachine {
            machine_var: machine_var.to_string(),
            states,
        }],
    })
}

fn compile_fsm_state(
    graph: &StoredNodeGraph,
    node: &StoredNodeGraphNode,
    state_index: usize,
    ordered_states: &[&StoredNodeGraphNode],
    runtime_entities: &HashMap<String, LogicRuntimeEntity>,
    output: &mut CompiledLogicOutput,
) -> LogicFsmState {
    let mut body_visited = std::collections::HashSet::new();
    let body = compile_logic_chain(
        graph,
        &node.id,
        "exec",
        runtime_entities,
        &mut body_visited,
        &mut output.setup_nodes,
        &mut output.runtime_nodes,
        &mut output.parallax_layers,
        &mut output.raster_lines,
    );

    let transitions =
        compile_fsm_transitions(graph, &node.id, ordered_states, runtime_entities, output);

    LogicFsmState {
        state_name: sanitize_identifier(
            &param_string(node, "state_name").unwrap_or_else(|| node.id.clone()),
        ),
        state_index,
        body,
        transitions,
    }
}

fn compile_fsm_transitions(
    graph: &StoredNodeGraph,
    state_node_id: &str,
    ordered_states: &[&StoredNodeGraphNode],
    runtime_entities: &HashMap<String, LogicRuntimeEntity>,
    output: &mut CompiledLogicOutput,
) -> Vec<LogicFsmTransition> {
    let mut transitions = Vec::new();
    let mut next_transition_id = next_exec_target(graph, state_node_id, "transitions");
    let mut visited = std::collections::HashSet::new();

    while let Some(node_id) = next_transition_id {
        if !visited.insert(node_id.clone()) {
            break;
        }

        let Some(node) = graph.nodes.iter().find(|candidate| candidate.id == node_id) else {
            break;
        };
        if node.node_type != "fsm_transition" {
            break;
        }

        let condition = resolve_bool_expr_from_ports(
            graph,
            node,
            &["condition", "guard"],
            runtime_entities,
            &mut std::collections::HashSet::new(),
        )
        .unwrap_or(LogicBoolExpr::Literal(false));

        let target_state_name = sanitize_identifier(
            &param_string(node, "target_state").unwrap_or_else(|| "state".to_string()),
        );
        let target_index = ordered_states
            .iter()
            .position(|candidate| {
                sanitize_identifier(
                    &param_string(candidate, "state_name").unwrap_or_else(|| candidate.id.clone()),
                ) == target_state_name
            })
            .unwrap_or(0);

        let mut matched_visited = std::collections::HashSet::new();
        let if_matched = compile_logic_chain(
            graph,
            &node.id,
            "matched",
            runtime_entities,
            &mut matched_visited,
            &mut output.setup_nodes,
            &mut output.runtime_nodes,
            &mut output.parallax_layers,
            &mut output.raster_lines,
        );

        // A transition on "next" is the next ordered condition (else if).
        // Only a final action chain belongs to the unmatched branch (else).
        next_transition_id = next_exec_target(graph, &node.id, "next");
        let follows_transition = next_transition_id.as_ref().is_some_and(|id| {
            graph
                .nodes
                .iter()
                .any(|n| &n.id == id && n.node_type == "fsm_transition")
        });
        let if_unmatched = if follows_transition {
            Vec::new()
        } else {
            compile_logic_path(
                graph,
                next_transition_id.take(),
                runtime_entities,
                std::collections::HashSet::new(),
                &mut output.setup_nodes,
                &mut output.runtime_nodes,
                &mut output.parallax_layers,
                &mut output.raster_lines,
            )
        };

        transitions.push(LogicFsmTransition {
            condition,
            target_state: target_state_name,
            target_index,
            if_matched,
            if_unmatched,
        });
    }

    transitions
}

#[allow(clippy::too_many_arguments)]
fn compile_logic_chain(
    graph: &StoredNodeGraph,
    source_node_id: &str,
    source_port: &str,
    runtime_entities: &HashMap<String, LogicRuntimeEntity>,
    visited: &mut std::collections::HashSet<String>,
    setup_nodes: &mut Vec<AstNode>,
    runtime_nodes: &mut Vec<AstNode>,
    parallax_layers: &mut Vec<ParallaxLayerConfig>,
    raster_lines: &mut Vec<RasterLineConfig>,
) -> Vec<LogicOp> {
    compile_logic_path(
        graph,
        next_exec_target(graph, source_node_id, source_port),
        runtime_entities,
        visited.clone(),
        setup_nodes,
        runtime_nodes,
        parallax_layers,
        raster_lines,
    )
}

#[allow(clippy::too_many_arguments)]
fn compile_logic_path(
    graph: &StoredNodeGraph,
    mut next_node_id: Option<String>,
    runtime_entities: &HashMap<String, LogicRuntimeEntity>,
    mut visited: std::collections::HashSet<String>,
    setup_nodes: &mut Vec<AstNode>,
    runtime_nodes: &mut Vec<AstNode>,
    parallax_layers: &mut Vec<ParallaxLayerConfig>,
    raster_lines: &mut Vec<RasterLineConfig>,
) -> Vec<LogicOp> {
    let mut ops = Vec::new();
    while let Some(node_id) = next_node_id {
        if !visited.insert(node_id.clone()) {
            break;
        }

        let Some(node) = graph.nodes.iter().find(|node| node.id == node_id) else {
            break;
        };

        match compile_logic_node(
            node,
            graph,
            runtime_entities,
            &mut visited,
            setup_nodes,
            runtime_nodes,
            parallax_layers,
            raster_lines,
        ) {
            Some(CompiledLogicNode::Linear(op)) => {
                ops.push(source_mapped_logic_op(graph, node, op));
                next_node_id = next_exec_target(graph, &node.id, "exec");
            }
            Some(CompiledLogicNode::Terminal(op)) => {
                ops.push(source_mapped_logic_op(graph, node, op));
                next_node_id = None;
            }
            Some(CompiledLogicNode::NoOp) => {
                next_node_id = next_exec_target(graph, &node.id, "exec");
            }
            Some(CompiledLogicNode::SetupNode(ast_node)) => {
                setup_nodes.push(ast_node);
                next_node_id = next_exec_target(graph, &node.id, "exec");
            }
            Some(CompiledLogicNode::RuntimeNode(ast_node)) => {
                runtime_nodes.push(ast_node);
                next_node_id = next_exec_target(graph, &node.id, "exec");
            }
            None => {
                // NoOp is explicit. An unresolved action must never fall through to its successor.
                ops.push(source_mapped_logic_op(
                    graph,
                    node,
                    LogicOp::SourceBridgeError {
                        gap: format!(
                            "Acao sem traducao ou alvo invalido: {}",
                            sanitize_identifier(&node.node_type)
                        ),
                        source_file: format!(
                            "{} / {}",
                            sanitize_identifier(&graph.instance_id),
                            sanitize_identifier(&node.id)
                        ),
                        source_line: 0,
                    },
                ));
                break;
            }
        }
    }

    ops
}

enum CompiledLogicNode {
    Linear(LogicOp),
    Terminal(LogicOp),
    NoOp,
    SetupNode(AstNode),
    RuntimeNode(AstNode),
}

fn source_mapped_logic_op(
    graph: &StoredNodeGraph,
    node: &StoredNodeGraphNode,
    op: LogicOp,
) -> LogicOp {
    LogicOp::SourceMapped {
        graph_sha256: graph.graph_sha256.clone(),
        instance_id: graph.instance_id.clone(),
        node_id: node.id.clone(),
        semantic_stage: node.node_type.clone(),
        op: Box::new(op),
    }
}

#[allow(clippy::too_many_arguments)]
fn compile_logic_node(
    node: &StoredNodeGraphNode,
    graph: &StoredNodeGraph,
    runtime_entities: &HashMap<String, LogicRuntimeEntity>,
    visited: &mut std::collections::HashSet<String>,
    setup_nodes: &mut Vec<AstNode>,
    runtime_nodes: &mut Vec<AstNode>,
    parallax_layers: &mut Vec<ParallaxLayerConfig>,
    raster_lines: &mut Vec<RasterLineConfig>,
) -> Option<CompiledLogicNode> {
    match node.node_type.as_str() {
        "sprite_move" => {
            let target = param_string(node, "target")?;
            let runtime = runtime_entities.get(&target)?;
            let LogicPositionSource::SpriteVar { var_name } = &runtime.collision_target.position
            else {
                return None;
            };

            Some(CompiledLogicNode::Linear(LogicOp::MoveSprite {
                target_var: var_name.clone(),
                dx: param_i32(node, "dx", 0),
                dy: param_i32(node, "dy", 0),
                face: param_bool(node, "face_direction", false),
            }))
        }
        "rom_addq_word" => {
            let register = param_string(node, "register").unwrap_or_default();
            let width_bits = param_i32(node, "width_bits", 0);
            let immediate = param_i32(node, "immediate", 0);
            if register != "D0" || width_bits != 16 || !(1..=8).contains(&immediate) {
                return Some(CompiledLogicNode::Linear(LogicOp::SourceBridgeError {
                    gap: "rom_addq_word exige register=D0, width_bits=16 e immediate entre 1 e 8"
                        .to_string(),
                    source_file: "ROM recovery profile".to_string(),
                    source_line: 0,
                }));
            }
            Some(CompiledLogicNode::Linear(LogicOp::RomAddQWord {
                var_name: sanitize_identifier(
                    &param_string(node, "var_name").unwrap_or_else(|| "rom_d0".to_string()),
                ),
                immediate: immediate as u8,
            }))
        }
        "rom_branch_compare_word" => {
            let profile_id = param_string(node, "profile_id").unwrap_or_default();
            let input_var =
                sanitize_identifier(&param_string(node, "input_var").unwrap_or_default());
            let result_var =
                sanitize_identifier(&param_string(node, "result_var").unwrap_or_default());
            let bias = param_i32(node, "bias", -1);
            let threshold = param_i32(node, "threshold", -1);
            if profile_id != "m68k.add_compare_branch_word_d0_wram.v1"
                || input_var != "branch_input"
                || result_var != "branch_result"
                || !(0..=8).contains(&bias)
                || !(0..=32767).contains(&threshold)
            {
                return Some(CompiledLogicNode::Linear(LogicOp::SourceBridgeError {
                    gap: "rom_branch_compare_word exige o perfil v1, branch_input/branch_result, bias 0..8 e threshold assinado 0..32767".to_string(),
                    source_file: "ROM recovery profile".to_string(),
                    source_line: 0,
                }));
            }
            Some(CompiledLogicNode::Linear(LogicOp::RomBranchCompareWord {
                input_var,
                bias: bias as u16,
                threshold: threshold as u16,
                result_var,
            }))
        }
        "input_held" | "input_pressed" | "input_command" => {
            let mut true_visited = visited.clone();
            let mut false_visited = visited.clone();
            let mut if_true = compile_logic_chain(
                graph,
                &node.id,
                "true",
                runtime_entities,
                &mut true_visited,
                setup_nodes,
                runtime_nodes,
                parallax_layers,
                raster_lines,
            );
            if if_true.is_empty() {
                let mut exec_visited = visited.clone();
                if_true = compile_logic_chain(
                    graph,
                    &node.id,
                    "exec",
                    runtime_entities,
                    &mut exec_visited,
                    setup_nodes,
                    runtime_nodes,
                    parallax_layers,
                    raster_lines,
                );
            }
            let if_false = compile_logic_chain(
                graph,
                &node.id,
                "false",
                runtime_entities,
                &mut false_visited,
                setup_nodes,
                runtime_nodes,
                parallax_layers,
                raster_lines,
            );
            let condition = if node.node_type == "input_command" {
                let notation = param_string(node, "notation").unwrap_or_default();
                let parsed = crate::core::input_commands::parse_command_notation(&notation);
                LogicBoolExpr::InputCommand {
                    command_id: param_string(node, "command_id")
                        .unwrap_or_else(|| sanitize_identifier(&node.id)),
                    notation,
                    max_frames: param_i32(node, "max_frames", 20).max(1) as u32,
                    pad: param_string(node, "pad")
                        .or_else(|| param_string(node, "device"))
                        .unwrap_or_else(|| "JOY_1".to_string()),
                    button_profile: param_string(node, "button_profile")
                        .unwrap_or_else(|| "megadrive".to_string()),
                    unsupported_tokens: parsed.unsupported_tokens,
                }
            } else {
                LogicBoolExpr::Input {
                    pad: param_string(node, "pad")
                        .or_else(|| param_string(node, "device"))
                        .unwrap_or_else(|| "JOY_1".to_string()),
                    button: param_string(node, "button").unwrap_or_else(|| "BUTTON_A".to_string()),
                    pressed: node.node_type == "input_pressed",
                }
            };
            Some(CompiledLogicNode::Terminal(LogicOp::ConditionBool {
                condition,
                if_true,
                if_false,
            }))
        }
        "code_block" => {
            let code = param_string(node, "code").unwrap_or_default();
            if code.trim().is_empty() {
                Some(CompiledLogicNode::NoOp)
            } else if let Some(call) =
                crate::compiler::code_binding::forbidden_dynamic_memory(&code)
            {
                Some(CompiledLogicNode::Linear(LogicOp::SourceBridgeError {
                    gap: format!("code_block usa {call}() (alocacao dinamica proibida)"),
                    source_file: format!("no de codigo '{}'", node.id),
                    source_line: 0,
                }))
            } else {
                Some(CompiledLogicNode::Linear(LogicOp::RawC { code }))
            }
        }
        "bridge_unconverted_source" => {
            if param_bool(node, "blocking", false) && !param_bool(node, "allow_bridge_mode", false)
            {
                Some(CompiledLogicNode::Linear(LogicOp::SourceBridgeError {
                    gap: param_string(node, "gap")
                        .unwrap_or_else(|| "unconverted_source".to_string()),
                    source_file: param_string(node, "source_file")
                        .or_else(|| param_string(node, "source"))
                        .unwrap_or_else(|| "unknown source".to_string()),
                    source_line: param_i32(node, "source_line", 0),
                }))
            } else {
                Some(CompiledLogicNode::NoOp)
            }
        }
        "set_velocity"
            if param_string(node, "profile").as_deref() == Some(rex_mugen::plan::PROFILE_ID) =>
        {
            Some(CompiledLogicNode::Linear(mugen_set_velocity_op(
                node,
                runtime_entities,
            )))
        }
        "authored_strike" => Some(CompiledLogicNode::Linear(authored_strike_op(
            node,
            runtime_entities,
        ))),
        "palette_swap" => Some(CompiledLogicNode::Linear(palette_swap_op(
            node,
            graph,
            runtime_entities,
        ))),
        "set_velocity" => {
            let raw_target = param_string(node, "target").unwrap_or_else(|| "entity".to_string());
            let runtime_var = runtime_entities
                .get(&raw_target)
                .and_then(|runtime| runtime.sprite.as_ref())
                .map(|sprite| sprite.var_name.clone());
            let target_name = sanitize_identifier(&raw_target);
            Some(CompiledLogicNode::Linear(LogicOp::SetVelocity {
                target_name,
                runtime_var,
                vx: resolve_math_expr_from_input(graph, &node.id, "vx")
                    .unwrap_or_else(|| LogicMathExpr::Literal(param_i32(node, "vx", 0))),
                vy: resolve_math_expr_from_input(graph, &node.id, "vy")
                    .unwrap_or_else(|| LogicMathExpr::Literal(param_i32(node, "vy", 0))),
            }))
        }
        "set_position" => {
            let target = param_string(node, "target")?;
            let runtime = runtime_entities.get(&target)?;
            let sprite = runtime.sprite.as_ref()?;
            Some(CompiledLogicNode::Linear(LogicOp::SetSpritePosition {
                target_var: sprite.var_name.clone(),
                x: resolve_math_expr_from_input(graph, &node.id, "x")
                    .unwrap_or_else(|| LogicMathExpr::Literal(param_i32(node, "x", 0))),
                y: resolve_math_expr_from_input(graph, &node.id, "y")
                    .unwrap_or_else(|| LogicMathExpr::Literal(param_i32(node, "y", 0))),
            }))
        }
        "set_animation_state" => {
            let target = param_string(node, "target")?;
            let state_name = param_string(node, "state").unwrap_or_else(|| "idle".to_string());
            let runtime = runtime_entities.get(&target)?;
            let sprite = runtime.sprite.as_ref()?;
            let anim_index = state_name
                .parse::<u32>()
                .ok()
                .filter(|&index| (index as usize) < sprite.animations.len())
                .or_else(|| {
                    sprite
                        .animations
                        .iter()
                        .enumerate()
                        .find(|(_, animation)| {
                            animation.name == state_name
                                || sanitize_identifier(&animation.name)
                                    == sanitize_identifier(&state_name)
                        })
                        .map(|(index, _)| index as u32)
                })?;
            Some(CompiledLogicNode::Linear(LogicOp::SetAnimationState {
                target_var: sprite.var_name.clone(),
                anim_index,
            }))
        }
        "set_tile" => Some(CompiledLogicNode::Linear(LogicOp::SetTile {
            layer: normalize_scroll_layer(
                &param_string(node, "layer").unwrap_or_else(|| "BG_A".to_string()),
            ),
            tile: resolve_math_expr_from_input(graph, &node.id, "tile")
                .unwrap_or_else(|| LogicMathExpr::Literal(param_i32(node, "tile", 0))),
            x: resolve_math_expr_from_input(graph, &node.id, "x")
                .unwrap_or_else(|| LogicMathExpr::Literal(param_i32(node, "x", 0))),
            y: resolve_math_expr_from_input(graph, &node.id, "y")
                .unwrap_or_else(|| LogicMathExpr::Literal(param_i32(node, "y", 0))),
        })),
        "camera_control" => {
            let target = param_string(node, "target").unwrap_or_default();
            let index = runtime_entities
                .get(&target)
                .and_then(|e| e.camera.as_ref())
                .and_then(|c| c.visual_index);
            let action_name = param_string(node, "action").unwrap_or_else(|| "pause".into());
            let action = [
                "select", "regions", "pause", "resume", "shake", "offset", "restart",
            ]
            .iter()
            .position(|s| *s == action_name);
            let integer = |key: &str, default: i32| match node.params.get(key) {
                None => Some(default),
                Some(Value::Number(n)) => n
                    .as_f64()
                    .filter(|v| v.fract() == 0.0 && *v >= i32::MIN as f64 && *v <= i32::MAX as f64)
                    .map(|v| v as i32),
                Some(Value::String(s)) => s.trim().parse::<i32>().ok(),
                _ => None,
            };
            let values = [integer("frames", 12), integer("x", 4), integer("y", 4)];
            let frames = values[0].unwrap_or(0);
            let x = values[1].unwrap_or(0);
            let y = values[2].unwrap_or(0);
            let error = if index.is_none() {
                Some("Escolha uma camera convertida para o fluxo visual.".into())
            } else if action.is_none() {
                Some("Acao de camera nao reconhecida.".into())
            } else if values.iter().any(Option::is_none)
                || !(0..=36000).contains(&frames)
                || !(-1024..=1024).contains(&x)
                || !(-1024..=1024).contains(&y)
            {
                Some(
                    "Camera: duracao de0 a36000 quadros e deslocamentos de-1024 a1024 pixels."
                        .into(),
                )
            } else {
                None
            };
            Some(CompiledLogicNode::Linear(LogicOp::CameraControl {
                target_index: index.map_or(-1, |i| i as i32),
                action: action.map_or(-1, |i| i as i32),
                frames,
                x,
                y,
                node_id: node.id.clone(),
                error,
            }))
        }
        "camera_follow" => {
            let target = param_string(node, "target").unwrap_or_else(|| "camera".to_string());
            let runtime = runtime_entities.get(&target)?;
            let sprite = runtime.sprite.as_ref()?;
            Some(CompiledLogicNode::Linear(LogicOp::CameraFollow {
                target_var: sprite.var_name.clone(),
                offset_x: param_i32(node, "offset_x", -160),
                offset_y: param_i32(node, "offset_y", -112),
            }))
        }
        "spawn_entity" => {
            let target = param_string(node, "prefab")
                .or_else(|| param_string(node, "target"))
                .unwrap_or_else(|| "entity".to_string());
            let runtime = runtime_entities.get(&target)?;
            let sprite = runtime.sprite.as_ref()?;
            Some(CompiledLogicNode::Linear(LogicOp::ShowSprite {
                target_var: sprite.var_name.clone(),
                x: resolve_math_expr_from_input(graph, &node.id, "x")
                    .unwrap_or_else(|| LogicMathExpr::Literal(param_i32(node, "x", 0))),
                y: resolve_math_expr_from_input(graph, &node.id, "y")
                    .unwrap_or_else(|| LogicMathExpr::Literal(param_i32(node, "y", 0))),
            }))
        }
        "path_start" | "path_stop" => {
            let target = param_string(node, "target")?;
            Some(CompiledLogicNode::Linear(LogicOp::PathControl {
                path_id: crate::compiler::path_runtime::path_id(&target),
                on: node.node_type == "path_start",
            }))
        }
        "destroy_entity" => {
            let target = param_string(node, "target").unwrap_or_else(|| "entity".to_string());
            let runtime = runtime_entities.get(&target)?;
            let sprite = runtime.sprite.as_ref()?;
            Some(CompiledLogicNode::Linear(LogicOp::HideSprite {
                target_var: sprite.var_name.clone(),
            }))
        }
        "condition_overlap" => {
            let left = runtime_entities
                .get(&param_string(node, "a")?)?
                .collision_target
                .clone();
            let right = runtime_entities
                .get(&param_string(node, "b")?)?
                .collision_target
                .clone();
            let mut true_visited = visited.clone();
            let mut false_visited = visited.clone();
            let if_true = compile_logic_chain(
                graph,
                &node.id,
                "true",
                runtime_entities,
                &mut true_visited,
                setup_nodes,
                runtime_nodes,
                parallax_layers,
                raster_lines,
            );
            let if_false = compile_logic_chain(
                graph,
                &node.id,
                "false",
                runtime_entities,
                &mut false_visited,
                setup_nodes,
                runtime_nodes,
                parallax_layers,
                raster_lines,
            );
            let has_probe = overlap_probe(node) != (0, 0);
            let overlap_expr = overlap_expr_for_node(node, left.clone(), right.clone());
            let guard_expr = resolve_bool_expr_from_ports(
                graph,
                node,
                &["guard", "condition"],
                runtime_entities,
                &mut std::collections::HashSet::new(),
            );

            match guard_expr {
                Some(guard) => Some(CompiledLogicNode::Terminal(LogicOp::ConditionBool {
                    condition: LogicBoolExpr::And {
                        result_name: format!("_and_{}", sanitize_identifier(&node.id)),
                        left: Box::new(guard),
                        right: Box::new(overlap_expr),
                    },
                    if_true,
                    if_false,
                })),
                None if has_probe => Some(CompiledLogicNode::Terminal(LogicOp::ConditionBool {
                    condition: overlap_expr,
                    if_true,
                    if_false,
                })),
                None => Some(CompiledLogicNode::Terminal(LogicOp::ConditionOverlap {
                    left,
                    right,
                    if_true,
                    if_false,
                })),
            }
        }
        "action_sound" => Some(CompiledLogicNode::Linear(LogicOp::PlaySound {
            sfx: sanitize_identifier(
                &param_string(node, "sfx").unwrap_or_else(|| "sfx".to_string()),
            ),
        })),
        "action_music" => Some(CompiledLogicNode::Linear(LogicOp::PlayMusic {
            action: param_string(node, "action").unwrap_or_else(|| "play".to_string()),
            track: sanitize_identifier(
                &param_string(node, "track").unwrap_or_else(|| "bgm".to_string()),
            ),
            fade_ms: param_i32(node, "fade_ms", 500),
        })),
        "sprite_anim" => {
            let target = param_string(node, "target")?;
            let anim_name = param_string(node, "anim").unwrap_or_else(|| "idle".to_string());
            let runtime = runtime_entities.get(&target)?;
            let sprite = runtime.sprite.as_ref()?;
            let (anim_index, animation) =
                sprite
                    .animations
                    .iter()
                    .enumerate()
                    .find(|(_, animation)| {
                        animation.name == anim_name
                            || sanitize_identifier(&animation.name)
                                == sanitize_identifier(&anim_name)
                    })?;

            Some(CompiledLogicNode::SetupNode(AstNode::SetAnimation {
                var_name: sprite.var_name.clone(),
                resource_name: sprite.resource_name.clone(),
                anim_index: anim_index as u32,
                frame_time: animation.frame_time,
                frames: animation.frames.clone(),
                looping: animation.looping,
            }))
        }
        "scroll_tilemap" => Some(CompiledLogicNode::RuntimeNode(AstNode::ScrollTilemap {
            layer: normalize_scroll_layer(
                &param_string(node, "layer").unwrap_or_else(|| "BG_A".to_string()),
            ),
            dx: param_i32(node, "dx", 0),
            dy: param_i32(node, "dy", 0),
        })),
        "move_camera" => {
            let target = param_string(node, "target").unwrap_or_else(|| "camera".to_string());
            let offset_x = param_i32(node, "x", 0);
            let offset_y = param_i32(node, "y", 0);

            if let Some(runtime) = runtime_entities.get(&target) {
                if let Some(camera) = &runtime.camera {
                    if let Some(follow_sprite_var) = &camera.follow_sprite_var {
                        return Some(CompiledLogicNode::RuntimeNode(AstNode::MoveCamera {
                            target: follow_sprite_var.clone(),
                            x: camera.offset_x + offset_x,
                            y: camera.offset_y + offset_y,
                        }));
                    }
                }
                if let Some(sprite) = &runtime.sprite {
                    return Some(CompiledLogicNode::RuntimeNode(AstNode::MoveCamera {
                        target: sprite.var_name.clone(),
                        x: offset_x,
                        y: offset_y,
                    }));
                }
            }

            Some(CompiledLogicNode::RuntimeNode(AstNode::MoveCamera {
                target,
                x: offset_x,
                y: offset_y,
            }))
        }
        "effect_parallax" => {
            push_unique_parallax_layer(
                parallax_layers,
                ParallaxLayerConfig {
                    layer_name: param_string(node, "layer").unwrap_or_else(|| "BG_A".to_string()),
                    speed_x: param_i32(node, "speed_x", 0),
                    speed_y: param_i32(node, "speed_y", 0),
                    vertical_strip: false,
                },
            );
            Some(CompiledLogicNode::NoOp)
        }
        "effect_raster" => {
            push_unique_raster_line(
                raster_lines,
                RasterLineConfig {
                    scanline: param_i32(node, "scanline", 0).clamp(0, 223) as u32,
                    offset_x: param_i32(node, "offset_x", 0),
                },
            );
            Some(CompiledLogicNode::NoOp)
        }
        "var_set" => {
            let var_name = sanitize_identifier(
                &param_string(node, "var_name").unwrap_or_else(|| "temp_var".to_string()),
            );
            let value_expr = resolve_math_expr_from_input(graph, &node.id, "value")?;
            Some(CompiledLogicNode::Linear(LogicOp::SetVar {
                var_name,
                value: value_expr,
            }))
        }
        "condition_crushed" => {
            let target = param_string(node, "target")?;
            let condition = match runtime_entities
                .get(&target)
                .and_then(|runtime| runtime.sprite.as_ref())
            {
                Some(sprite) => LogicBoolExpr::Crushed {
                    var_name: sprite.var_name.clone(),
                },
                None => LogicBoolExpr::Unsupported {
                    node_id: node.id.clone(),
                    reason: format!("condition_crushed: '{target}' nao tem sprite com fisica"),
                },
            };
            let mut true_visited = visited.clone();
            let mut false_visited = visited.clone();
            let if_true = compile_logic_chain(
                graph,
                &node.id,
                "true",
                runtime_entities,
                &mut true_visited,
                setup_nodes,
                runtime_nodes,
                parallax_layers,
                raster_lines,
            );
            let if_false = compile_logic_chain(
                graph,
                &node.id,
                "false",
                runtime_entities,
                &mut false_visited,
                setup_nodes,
                runtime_nodes,
                parallax_layers,
                raster_lines,
            );
            Some(CompiledLogicNode::Terminal(LogicOp::ConditionBool {
                condition,
                if_true,
                if_false,
            }))
        }
        "condition_on_ground" => {
            let target = param_string(node, "target")?;
            let condition = match runtime_entities
                .get(&target)
                .and_then(|runtime| runtime.sprite.as_ref())
            {
                Some(sprite) => LogicBoolExpr::Grounded {
                    var_name: sprite.var_name.clone(),
                },
                None => LogicBoolExpr::Unsupported {
                    node_id: node.id.clone(),
                    reason: format!("condition_on_ground: '{target}' nao tem sprite com fisica"),
                },
            };
            let mut true_visited = visited.clone();
            let mut false_visited = visited.clone();
            let if_true = compile_logic_chain(
                graph,
                &node.id,
                "true",
                runtime_entities,
                &mut true_visited,
                setup_nodes,
                runtime_nodes,
                parallax_layers,
                raster_lines,
            );
            let if_false = compile_logic_chain(
                graph,
                &node.id,
                "false",
                runtime_entities,
                &mut false_visited,
                setup_nodes,
                runtime_nodes,
                parallax_layers,
                raster_lines,
            );
            Some(CompiledLogicNode::Terminal(LogicOp::ConditionBool {
                condition,
                if_true,
                if_false,
            }))
        }
        "condition_compare" => {
            let op_str = param_string(node, "operator").unwrap_or_else(|| "==".to_string());
            let op = parse_compare_op(&op_str);
            let left = resolve_math_expr_from_input(graph, &node.id, "a")?;
            let right = resolve_math_expr_from_input(graph, &node.id, "b")?;
            let mut true_visited = visited.clone();
            let mut false_visited = visited.clone();
            let if_true = compile_logic_chain(
                graph,
                &node.id,
                "true",
                runtime_entities,
                &mut true_visited,
                setup_nodes,
                runtime_nodes,
                parallax_layers,
                raster_lines,
            );
            let if_false = compile_logic_chain(
                graph,
                &node.id,
                "false",
                runtime_entities,
                &mut false_visited,
                setup_nodes,
                runtime_nodes,
                parallax_layers,
                raster_lines,
            );

            let compare_expr = match op {
                Some(op) => LogicBoolExpr::Compare {
                    op,
                    left: Box::new(left),
                    right: Box::new(right),
                },
                None => LogicBoolExpr::Unsupported {
                    node_id: node.id.clone(),
                    reason: unsupported_compare_reason(&op_str),
                },
            };

            let guard_expr = resolve_bool_expr_from_ports(
                graph,
                node,
                &["guard", "condition"],
                runtime_entities,
                &mut std::collections::HashSet::new(),
            );

            match guard_expr {
                Some(guard) => Some(CompiledLogicNode::Terminal(LogicOp::ConditionBool {
                    condition: LogicBoolExpr::And {
                        result_name: format!("_and_{}", sanitize_identifier(&node.id)),
                        left: Box::new(guard),
                        right: Box::new(compare_expr),
                    },
                    if_true,
                    if_false,
                })),
                None => Some(CompiledLogicNode::Terminal(LogicOp::ConditionBool {
                    condition: compare_expr,
                    if_true,
                    if_false,
                })),
            }
        }
        "flow_if" => {
            let condition = resolve_bool_expr_from_ports(
                graph,
                node,
                &["condition", "guard"],
                runtime_entities,
                &mut std::collections::HashSet::new(),
            )
            .unwrap_or(LogicBoolExpr::Literal(false));
            let mut true_visited = visited.clone();
            let mut false_visited = visited.clone();
            let if_true = compile_logic_chain(
                graph,
                &node.id,
                "true",
                runtime_entities,
                &mut true_visited,
                setup_nodes,
                runtime_nodes,
                parallax_layers,
                raster_lines,
            );
            let if_false = compile_logic_chain(
                graph,
                &node.id,
                "false",
                runtime_entities,
                &mut false_visited,
                setup_nodes,
                runtime_nodes,
                parallax_layers,
                raster_lines,
            );
            Some(CompiledLogicNode::Terminal(LogicOp::ConditionBool {
                condition,
                if_true,
                if_false,
            }))
        }
        "flow_while" => {
            let condition = resolve_bool_expr_from_ports(
                graph,
                node,
                &["condition", "guard"],
                runtime_entities,
                &mut std::collections::HashSet::new(),
            )
            .unwrap_or(LogicBoolExpr::Literal(false));
            let mut body_visited = visited.clone();
            let mut done_visited = visited.clone();
            let body = compile_logic_chain(
                graph,
                &node.id,
                "body",
                runtime_entities,
                &mut body_visited,
                setup_nodes,
                runtime_nodes,
                parallax_layers,
                raster_lines,
            );
            let done = compile_logic_chain(
                graph,
                &node.id,
                "done",
                runtime_entities,
                &mut done_visited,
                setup_nodes,
                runtime_nodes,
                parallax_layers,
                raster_lines,
            );
            Some(CompiledLogicNode::Terminal(LogicOp::WhileLoop {
                condition,
                body,
                done,
            }))
        }
        "flow_for" => {
            let loop_var = sanitize_identifier(
                &param_string(node, "var_name").unwrap_or_else(|| "i".to_string()),
            );
            let count = resolve_math_expr_from_input(graph, &node.id, "count")
                .unwrap_or_else(|| LogicMathExpr::Literal(param_i32(node, "count", 0)));
            let mut body_visited = visited.clone();
            let mut done_visited = visited.clone();
            let body = compile_logic_chain(
                graph,
                &node.id,
                "body",
                runtime_entities,
                &mut body_visited,
                setup_nodes,
                runtime_nodes,
                parallax_layers,
                raster_lines,
            );
            let done = compile_logic_chain(
                graph,
                &node.id,
                "done",
                runtime_entities,
                &mut done_visited,
                setup_nodes,
                runtime_nodes,
                parallax_layers,
                raster_lines,
            );
            Some(CompiledLogicNode::Terminal(LogicOp::ForLoop {
                loop_var,
                count,
                body,
                done,
            }))
        }
        "hardware_budget_check" => {
            let mut ok_visited = visited.clone();
            let mut warn_visited = visited.clone();
            let if_ok = compile_logic_chain(
                graph,
                &node.id,
                "ok",
                runtime_entities,
                &mut ok_visited,
                setup_nodes,
                runtime_nodes,
                parallax_layers,
                raster_lines,
            );
            let if_warn = compile_logic_chain(
                graph,
                &node.id,
                "warn",
                runtime_entities,
                &mut warn_visited,
                setup_nodes,
                runtime_nodes,
                parallax_layers,
                raster_lines,
            );
            Some(CompiledLogicNode::Terminal(LogicOp::HardwareBudgetCheck {
                vram_kb: param_i32(node, "vram_kb", 64),
                sprites: param_i32(node, "sprites", 80),
                scanline_sprites: param_i32(node, "scanline_sprites", 20),
                if_ok,
                if_warn,
            }))
        }
        "timeline_sequence" => {
            let triggered = param_string(node, "run_mode").as_deref() == Some("event");
            let counter_var = format!(
                "timeline_{}",
                sanitize_identifier(&if triggered {
                    format!("event_{}", node.id)
                } else {
                    param_string(node, "timeline_name").unwrap_or_else(|| node.id.clone())
                })
            );
            let mut slots = Vec::new();

            for index in 0..=3 {
                let delay = param_i32(node, &format!("slot_{}_delay", index), -1);
                if delay < 0 {
                    continue;
                }

                let port = format!("slot_{index}");
                let mut actions = Vec::new();
                for edge in graph
                    .edges
                    .iter()
                    .filter(|edge| edge.from_node == node.id && edge.from_port == port)
                {
                    actions.extend(compile_logic_path(
                        graph,
                        Some(edge.to_node.clone()),
                        runtime_entities,
                        visited.clone(),
                        setup_nodes,
                        runtime_nodes,
                        parallax_layers,
                        raster_lines,
                    ));
                }
                if actions.is_empty() {
                    continue;
                }

                slots.push(LogicTimelineSlot {
                    delay_frames: delay,
                    actions,
                });
            }

            slots.sort_by_key(|slot| slot.delay_frames);
            Some(CompiledLogicNode::Terminal(LogicOp::TimelineSequence {
                counter_var,
                slots,
                triggered,
            }))
        }
        _ => None,
    }
}

fn next_exec_target(
    graph: &StoredNodeGraph,
    source_node_id: &str,
    source_port: &str,
) -> Option<String> {
    graph
        .edges
        .iter()
        .find(|edge| {
            edge.from_node == source_node_id
                && edge.from_port == source_port
                && edge.to_port == "exec"
        })
        .map(|edge| edge.to_node.clone())
}

fn resolve_bool_expr_from_ports(
    graph: &StoredNodeGraph,
    node: &StoredNodeGraphNode,
    ports: &[&str],
    runtime_entities: &HashMap<String, LogicRuntimeEntity>,
    visited: &mut std::collections::HashSet<String>,
) -> Option<LogicBoolExpr> {
    ports.iter().find_map(|port| {
        resolve_bool_expr_from_input(graph, &node.id, port, runtime_entities, visited)
    })
}

fn resolve_bool_expr_from_input(
    graph: &StoredNodeGraph,
    to_node_id: &str,
    to_port: &str,
    runtime_entities: &HashMap<String, LogicRuntimeEntity>,
    visited: &mut std::collections::HashSet<String>,
) -> Option<LogicBoolExpr> {
    let edge = graph
        .edges
        .iter()
        .find(|edge| edge.to_node == to_node_id && edge.to_port == to_port)?;
    let source_node = graph.nodes.iter().find(|node| node.id == edge.from_node)?;
    build_bool_expr_from_node(
        source_node,
        &edge.from_port,
        graph,
        runtime_entities,
        visited,
    )
}

fn build_bool_expr_from_node(
    node: &StoredNodeGraphNode,
    from_port: &str,
    graph: &StoredNodeGraph,
    runtime_entities: &HashMap<String, LogicRuntimeEntity>,
    visited: &mut std::collections::HashSet<String>,
) -> Option<LogicBoolExpr> {
    if !visited.insert(node.id.clone()) {
        return None;
    }

    let expression = match node.node_type.as_str() {
        "input_held" | "input_pressed" => Some(LogicBoolExpr::Input {
            pad: param_string(node, "pad")
                .or_else(|| param_string(node, "device"))
                .unwrap_or_else(|| "JOY_1".to_string()),
            button: param_string(node, "button").unwrap_or_else(|| "BUTTON_A".to_string()),
            pressed: node.node_type == "input_pressed",
        }),
        "input_command" => {
            let notation = param_string(node, "notation").unwrap_or_default();
            let parsed = crate::core::input_commands::parse_command_notation(&notation);
            Some(LogicBoolExpr::InputCommand {
                command_id: param_string(node, "command_id")
                    .unwrap_or_else(|| sanitize_identifier(&node.id)),
                notation,
                max_frames: param_i32(node, "max_frames", 20).max(1) as u32,
                pad: param_string(node, "pad")
                    .or_else(|| param_string(node, "device"))
                    .unwrap_or_else(|| "JOY_1".to_string()),
                button_profile: param_string(node, "button_profile")
                    .unwrap_or_else(|| "megadrive".to_string()),
                unsupported_tokens: parsed.unsupported_tokens,
            })
        }
        "sprite_anim_done" => {
            let target = param_string(node, "target")?;
            Some(
                match runtime_entities
                    .get(&target)
                    .and_then(|runtime| runtime.sprite.as_ref())
                {
                    Some(sprite) => LogicBoolExpr::SpriteAnimDone {
                        var_name: sprite.var_name.clone(),
                    },
                    None => LogicBoolExpr::Unsupported {
                        node_id: node.id.clone(),
                        reason: format!("sprite_anim_done: '{target}' nao tem sprite"),
                    },
                },
            )
        }
        "condition_overlap" => {
            let left = runtime_entities
                .get(&param_string(node, "a")?)?
                .collision_target
                .clone();
            let right = runtime_entities
                .get(&param_string(node, "b")?)?
                .collision_target
                .clone();
            let overlap = overlap_expr_for_node(node, left, right);
            if from_port == "false" {
                Some(LogicBoolExpr::Not(Box::new(overlap)))
            } else {
                Some(overlap)
            }
        }
        "logic_and" => {
            let left =
                resolve_bool_expr_from_input(graph, &node.id, "a", runtime_entities, visited)
                    .unwrap_or(LogicBoolExpr::Literal(false));
            let right =
                resolve_bool_expr_from_input(graph, &node.id, "b", runtime_entities, visited)
                    .unwrap_or(LogicBoolExpr::Literal(false));
            Some(LogicBoolExpr::And {
                result_name: format!("_and_{}", sanitize_identifier(&node.id)),
                left: Box::new(left),
                right: Box::new(right),
            })
        }
        "condition_compare" => {
            let op_str = param_string(node, "operator").unwrap_or_else(|| "==".to_string());
            let left = resolve_math_expr_from_input(graph, &node.id, "a")?;
            let right = resolve_math_expr_from_input(graph, &node.id, "b")?;
            let Some(op) = parse_compare_op(&op_str) else {
                // Nao negar um bloqueio: `Not(Unsupported)` esconderia o motivo.
                return {
                    visited.remove(&node.id);
                    Some(LogicBoolExpr::Unsupported {
                        node_id: node.id.clone(),
                        reason: unsupported_compare_reason(&op_str),
                    })
                };
            };
            let compare = LogicBoolExpr::Compare {
                op,
                left: Box::new(left),
                right: Box::new(right),
            };
            if from_port == "false" {
                Some(LogicBoolExpr::Not(Box::new(compare)))
            } else {
                Some(compare)
            }
        }
        "var_get" | "logic_math" | "var_set" => {
            let math_expr = build_math_expr_from_node(node, graph)?;
            Some(LogicBoolExpr::Compare {
                op: CompareOp::Neq,
                left: Box::new(math_expr),
                right: Box::new(LogicMathExpr::Literal(0)),
            })
        }
        _ => None,
    };

    visited.remove(&node.id);
    expression
}

/// Operador de comparacao fora do subset retorna `None`; o chamador converte
/// isso em `LogicBoolExpr::Unsupported`. Antes, qualquer string desconhecida
/// virava `Eq` silenciosamente.
fn parse_compare_op(op_str: &str) -> Option<CompareOp> {
    match op_str {
        "==" => Some(CompareOp::Eq),
        "!=" => Some(CompareOp::Neq),
        ">" => Some(CompareOp::Gt),
        ">=" => Some(CompareOp::Gte),
        "<" => Some(CompareOp::Lt),
        "<=" => Some(CompareOp::Lte),
        _ => None,
    }
}

fn unsupported_compare_reason(op_str: &str) -> String {
    format!("operador '{op_str}' de condition_compare nao e suportado pelo compilador canonico")
}

/// Semantica que o compilador nao sabe traduzir, coletada do AST para que os
/// emitters bloqueiem o build com `#error` em vez de emitir codigo aproximado.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct UnsupportedSemantic {
    pub node_id: String,
    pub reason: String,
}

/// Varre todo o AST atras de `Unsupported` em expressoes de math/bool.
/// Implementacao unica compartilhada pelos emitters MD e SNES; a saida e
/// ordenada e deduplicada para manter o C gerado deterministico.
pub fn collect_unsupported_semantics(ast: &AstOutput) -> Vec<UnsupportedSemantic> {
    let mut found = std::collections::BTreeSet::new();
    found.extend(super::camera_runtime::errors(ast));
    for script in &ast.logic_scripts {
        collect_unsupported_from_ops(&script.ops, &mut found);
    }
    found.into_iter().collect()
}

fn collect_unsupported_from_math(
    expr: &LogicMathExpr,
    found: &mut std::collections::BTreeSet<UnsupportedSemantic>,
) {
    match expr {
        LogicMathExpr::Unsupported { node_id, reason } => {
            found.insert(UnsupportedSemantic {
                node_id: node_id.clone(),
                reason: reason.clone(),
            });
        }
        LogicMathExpr::Add(left, right)
        | LogicMathExpr::Sub(left, right)
        | LogicMathExpr::Mul(left, right)
        | LogicMathExpr::Div(left, right) => {
            collect_unsupported_from_math(left, found);
            collect_unsupported_from_math(right, found);
        }
        LogicMathExpr::Literal(_) | LogicMathExpr::Var(_) => {}
    }
}

fn collect_unsupported_from_bool(
    expr: &LogicBoolExpr,
    found: &mut std::collections::BTreeSet<UnsupportedSemantic>,
) {
    match expr {
        LogicBoolExpr::Unsupported { node_id, reason } => {
            found.insert(UnsupportedSemantic {
                node_id: node_id.clone(),
                reason: reason.clone(),
            });
        }
        LogicBoolExpr::Compare { left, right, .. } => {
            collect_unsupported_from_math(left, found);
            collect_unsupported_from_math(right, found);
        }
        LogicBoolExpr::Not(inner) => collect_unsupported_from_bool(inner, found),
        LogicBoolExpr::And { left, right, .. } => {
            collect_unsupported_from_bool(left, found);
            collect_unsupported_from_bool(right, found);
        }
        LogicBoolExpr::Literal(_)
        | LogicBoolExpr::Grounded { .. }
        | LogicBoolExpr::Crushed { .. }
        | LogicBoolExpr::SpriteAnimDone { .. }
        | LogicBoolExpr::Input { .. }
        | LogicBoolExpr::InputCommand { .. }
        | LogicBoolExpr::Overlap { .. } => {}
    }
}

fn collect_unsupported_from_ops(
    ops: &[LogicOp],
    found: &mut std::collections::BTreeSet<UnsupportedSemantic>,
) {
    for op in ops {
        match op {
            LogicOp::CameraControl {
                node_id,
                error: Some(reason),
                ..
            } => {
                found.insert(UnsupportedSemantic {
                    node_id: node_id.clone(),
                    reason: reason.clone(),
                });
            }
            LogicOp::CameraControl { error: None, .. } => {}
            LogicOp::SourceMapped { op, .. } => {
                collect_unsupported_from_ops(std::slice::from_ref(op.as_ref()), found);
            }
            LogicOp::SetSpritePosition { x, y, .. } | LogicOp::ShowSprite { x, y, .. } => {
                collect_unsupported_from_math(x, found);
                collect_unsupported_from_math(y, found);
            }
            LogicOp::SetVelocity { vx, vy, .. } => {
                collect_unsupported_from_math(vx, found);
                collect_unsupported_from_math(vy, found);
            }
            LogicOp::MugenSetVelocityX { .. }
            | LogicOp::MugenProgramStep { .. }
            | LogicOp::AuthoredStrike { .. }
            | LogicOp::PalettePulse { .. } => {}
            LogicOp::SetTile { tile, x, y, .. } => {
                collect_unsupported_from_math(tile, found);
                collect_unsupported_from_math(x, found);
                collect_unsupported_from_math(y, found);
            }
            LogicOp::SetVar { value, .. } => collect_unsupported_from_math(value, found),
            LogicOp::ConditionBool {
                condition,
                if_true,
                if_false,
            } => {
                collect_unsupported_from_bool(condition, found);
                collect_unsupported_from_ops(if_true, found);
                collect_unsupported_from_ops(if_false, found);
            }
            LogicOp::WhileLoop {
                condition,
                body,
                done,
            } => {
                collect_unsupported_from_bool(condition, found);
                collect_unsupported_from_ops(body, found);
                collect_unsupported_from_ops(done, found);
            }
            LogicOp::ForLoop {
                count, body, done, ..
            } => {
                collect_unsupported_from_math(count, found);
                collect_unsupported_from_ops(body, found);
                collect_unsupported_from_ops(done, found);
            }
            LogicOp::ConditionOverlap {
                if_true, if_false, ..
            } => {
                collect_unsupported_from_ops(if_true, found);
                collect_unsupported_from_ops(if_false, found);
            }
            LogicOp::TimelineSequence { slots, .. } => {
                for slot in slots {
                    collect_unsupported_from_ops(&slot.actions, found);
                }
            }
            LogicOp::HardwareBudgetCheck { if_ok, if_warn, .. } => {
                collect_unsupported_from_ops(if_ok, found);
                collect_unsupported_from_ops(if_warn, found);
            }
            LogicOp::HardwareEvent { ops, .. } => {
                if ops_control_camera(ops) {
                    found.insert(UnsupportedSemantic { node_id: "camera_control.hardware_event".into(), reason: "Controle visual de camera exige evento de gameplay; interrupcoes de video nao podem alterar seu estado durante a avaliacao do quadro.".into() });
                }
                collect_unsupported_from_ops(ops, found);
            }
            LogicOp::StateMachine { states, .. } => {
                for state in states {
                    collect_unsupported_from_ops(&state.body, found);
                    for transition in &state.transitions {
                        collect_unsupported_from_bool(&transition.condition, found);
                        collect_unsupported_from_ops(&transition.if_matched, found);
                        collect_unsupported_from_ops(&transition.if_unmatched, found);
                    }
                }
            }
            LogicOp::MoveSprite { .. }
            | LogicOp::RomAddQWord { .. }
            | LogicOp::RomBranchCompareWord { .. }
            | LogicOp::SetAnimationState { .. }
            | LogicOp::CameraFollow { .. }
            | LogicOp::HideSprite { .. }
            | LogicOp::PathControl { .. }
            | LogicOp::PlaySound { .. }
            | LogicOp::PlayMusic { .. }
            | LogicOp::RawC { .. }
            | LogicOp::SourceBridgeError { .. } => {}
        }
    }
}

fn resolve_math_expr_from_input(
    graph: &StoredNodeGraph,
    to_node_id: &str,
    to_port: &str,
) -> Option<LogicMathExpr> {
    if let Some(edge) = graph
        .edges
        .iter()
        .find(|edge| edge.to_node == to_node_id && edge.to_port == to_port)
    {
        if let Some(source_node) = graph.nodes.iter().find(|node| node.id == edge.from_node) {
            return build_math_expr_from_node(source_node, graph);
        }
    }

    let to_node = graph.nodes.iter().find(|node| node.id == to_node_id)?;
    if let Some(Value::Number(num)) = to_node.params.get(to_port) {
        if let Some(val) = num.as_i64() {
            return Some(LogicMathExpr::Literal(val as i32));
        }
    }
    if let Some(Value::String(s)) = to_node.params.get(to_port) {
        if let Ok(val) = s.parse::<i32>() {
            return Some(LogicMathExpr::Literal(val));
        }
    }

    Some(LogicMathExpr::Literal(0))
}

fn build_math_expr_from_node(
    node: &StoredNodeGraphNode,
    graph: &StoredNodeGraph,
) -> Option<LogicMathExpr> {
    match node.node_type.as_str() {
        "logic_math" => {
            let op_str = param_string(node, "operator").unwrap_or_else(|| "+".to_string());
            let a = resolve_math_expr_from_input(graph, &node.id, "a")
                .unwrap_or(LogicMathExpr::Literal(0));
            let b = resolve_math_expr_from_input(graph, &node.id, "b")
                .unwrap_or(LogicMathExpr::Literal(0));
            match op_str.as_str() {
                "+" => Some(LogicMathExpr::Add(Box::new(a), Box::new(b))),
                "-" => Some(LogicMathExpr::Sub(Box::new(a), Box::new(b))),
                "*" => Some(LogicMathExpr::Mul(Box::new(a), Box::new(b))),
                // Divisor literal 0 e detectavel estaticamente e sempre um
                // defeito: no 68000 a divisao por zero e trap de CPU.
                "/" if b == LogicMathExpr::Literal(0) => Some(LogicMathExpr::Unsupported {
                    node_id: node.id.clone(),
                    reason: "logic_math '/' com divisor literal 0 (porta 'b' desconectada ou \
                             zero): divisao por zero e trap de CPU no alvo"
                        .to_string(),
                }),
                "/" => Some(LogicMathExpr::Div(Box::new(a), Box::new(b))),
                other => Some(LogicMathExpr::Unsupported {
                    node_id: node.id.clone(),
                    reason: format!(
                        "operador '{other}' de logic_math nao e suportado pelo compilador canonico"
                    ),
                }),
            }
        }
        "var_get" => {
            let var_name = sanitize_identifier(
                &param_string(node, "var_name").unwrap_or_else(|| "temp_var".to_string()),
            );
            Some(LogicMathExpr::Var(var_name))
        }
        _ => Some(LogicMathExpr::Literal(param_i32(node, "value", 0))),
    }
}

fn normalize_scroll_layer(layer: &str) -> String {
    match sanitize_identifier(layer).as_str() {
        "bg1" | "bg_a" | "bga" => "BG_A".to_string(),
        "bg2" | "bg_b" | "bgb" => "BG_B".to_string(),
        "bg3" | "window" => "WINDOW".to_string(),
        other if !other.is_empty() => other.to_uppercase(),
        _ => "BG_A".to_string(),
    }
}

/// Optional "movement probe" of `condition_overlap`: `probe_dx`/`probe_dy` shift the
/// left entity's AABB. With a probe the condition means "this move would ENTER the other
/// AABB": overlap at the probed position and no overlap now. An entity already overlapping
/// is therefore free to move out in any direction instead of getting stuck.
fn overlap_probe(node: &StoredNodeGraphNode) -> (i32, i32) {
    (
        param_i32(node, "probe_dx", 0),
        param_i32(node, "probe_dy", 0),
    )
}

fn overlap_expr_for_node(
    node: &StoredNodeGraphNode,
    left: LogicCollisionTarget,
    right: LogicCollisionTarget,
) -> LogicBoolExpr {
    let (dx, dy) = overlap_probe(node);
    if (dx, dy) == (0, 0) {
        return LogicBoolExpr::Overlap { left, right };
    }
    let mut probed = left.clone();
    probed.offset_x += dx;
    probed.offset_y += dy;
    LogicBoolExpr::And {
        result_name: format!("_enter_{}", sanitize_identifier(&node.id)),
        left: Box::new(LogicBoolExpr::Overlap {
            left: probed,
            right: right.clone(),
        }),
        right: Box::new(LogicBoolExpr::Not(Box::new(LogicBoolExpr::Overlap {
            left,
            right,
        }))),
    }
}

/// `set_velocity` do perfil MUGEN: x literal decimal (px/tick) -> Q8.8; o que nao for
/// representavel bloqueia o build (`#error`), nunca vira 0 nem e aproximado em silencio.
/// Programa de estados do perfil `mugen.original_chain.v1`. Programa ausente, malformado ou
/// adulterado (digest/mapeamento de fonte) vira `SourceBridgeError`: bloqueia o build.
fn compile_mugen_program(
    node: &StoredNodeGraphNode,
    runtime_entities: &HashMap<String, LogicRuntimeEntity>,
) -> LogicOp {
    let bridge = |why: String| LogicOp::SourceBridgeError {
        gap: format!("mugen_program: {why}"),
        source_file: node.id.clone(),
        source_line: 0,
    };
    let raw_target = param_string(node, "target").unwrap_or_default();
    let Some(sprite) = runtime_entities
        .get(&raw_target)
        .and_then(|runtime| runtime.sprite.as_ref())
    else {
        return bridge(format!("entidade '{raw_target}' sem sprite"));
    };
    let Some(text) = param_string(node, "program_json") else {
        return bridge("parametro 'program_json' ausente".into());
    };
    let program: crate::core::mugen_chain::Program = match serde_json::from_str(&text) {
        Ok(p) => p,
        Err(e) => return bridge(format!("programa ilegivel: {e}")),
    };
    if let Err(why) = program.validate() {
        return bridge(why);
    }
    let raw_hit = param_string(node, "hit_target").unwrap_or_default();
    let hit_target_var = if program.hitdefs().is_empty() {
        if !raw_hit.is_empty() {
            return bridge("alvo de HitDef em programa sem HitDef".into());
        }
        None
    } else if raw_hit.is_empty() {
        None
    } else {
        if raw_hit == raw_target {
            return bridge("o alvo do HitDef nao pode ser o proprio atacante".into());
        }
        match runtime_entities
            .get(&raw_hit)
            .and_then(|runtime| runtime.sprite.as_ref())
        {
            Some(t) => Some(t.var_name.clone()),
            None => return bridge(format!("alvo de HitDef '{raw_hit}' sem sprite na cena")),
        }
    };
    LogicOp::MugenProgramStep {
        target_var: sprite.var_name.clone(),
        program: Box::new(program),
        hit_target_var,
    }
}

fn palette_swap_op(
    node: &StoredNodeGraphNode,
    graph: &StoredNodeGraph,
    runtime_entities: &HashMap<String, LogicRuntimeEntity>,
) -> LogicOp {
    let bridge = |why: String| LogicOp::SourceBridgeError {
        gap: format!("palette_swap: {why}"),
        source_file: node.id.clone(),
        source_line: 0,
    };
    let strike = param_string(node, "strike").unwrap_or_default();
    let target = param_string(node, "target").unwrap_or_default();
    let palette = param_string(node, "palette").unwrap_or_default();
    let scope = param_string(node, "scope").unwrap_or_else(|| "instancia".to_string());
    let frames = param_i32(node, "frames", 0);
    let from_flow = param_string(node, "trigger_mode").as_deref() == Some("flow");
    if !from_flow && strike.is_empty() {
        return bridge("sem golpe que dispare a troca".to_string());
    }
    if !runtime_entities.contains_key(&target) {
        return bridge(format!("alvo '{target}' nao existe na cena"));
    }
    if palette.is_empty() {
        return bridge("sem paleta de troca".to_string());
    }
    if !(1..=600).contains(&frames) {
        return bridge(format!("duracao {frames} fora de 1..=600 quadros"));
    }
    if scope != "instancia" && scope != "grupo" {
        return bridge(format!("alcance '{scope}' (use instancia ou grupo)"));
    }
    let swap_id = if from_flow {
        let hex = |value: &str| {
            value
                .as_bytes()
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<String>()
        };
        format!("flow_{}_{}", hex(&graph.instance_id), hex(&node.id))
    } else {
        sanitize_identifier(&node.id)
    };
    LogicOp::PalettePulse {
        swap_id,
        strike_id: (!from_flow).then(|| sanitize_identifier(&strike)),
        target_entity: target,
        palette_id: palette,
        frames: frames as u16,
        scope,
    }
}

fn authored_strike_op(
    node: &StoredNodeGraphNode,
    runtime_entities: &HashMap<String, LogicRuntimeEntity>,
) -> LogicOp {
    let bridge = |why: String| LogicOp::SourceBridgeError {
        gap: format!("authored_strike: {why}"),
        source_file: node.id.clone(),
        source_line: 0,
    };
    let sprite_var = |key: &str| -> Result<String, String> {
        let id = param_string(node, key).unwrap_or_default();
        runtime_entities
            .get(&id)
            .and_then(|runtime| runtime.sprite.as_ref())
            .map(|sprite| sprite.var_name.clone())
            .ok_or_else(|| format!("{key} '{id}' sem sprite na cena"))
    };
    let attacker = match sprite_var("attacker") {
        Ok(v) => v,
        Err(why) => return bridge(why),
    };
    let target = match sprite_var("target") {
        Ok(v) => v,
        Err(why) => return bridge(why),
    };
    if attacker == target {
        return bridge("atacante e alvo sao a mesma entidade".to_string());
    }
    let damage = param_i32(node, "damage", 0);
    let health = param_i32(node, "health", 0);
    if !(1..=999).contains(&damage) {
        return bridge(format!("dano {damage} fora de 1..=999"));
    }
    if !(1..=9999).contains(&health) {
        return bridge(format!("vida inicial {health} fora de 1..=9999"));
    }
    LogicOp::AuthoredStrike {
        strike_id: sanitize_identifier(&node.id),
        attacker_var: attacker,
        target_var: target,
        damage: damage as u16,
        health: health as u16,
    }
}

fn mugen_set_velocity_op(
    node: &StoredNodeGraphNode,
    runtime_entities: &HashMap<String, LogicRuntimeEntity>,
) -> LogicOp {
    let bridge = |why: String| LogicOp::SourceBridgeError {
        gap: format!("mugen_velset: {why}"),
        source_file: param_string(node, "controller").unwrap_or_else(|| node.id.clone()),
        source_line: 0,
    };
    let raw_target = param_string(node, "target").unwrap_or_default();
    let Some(sprite) = runtime_entities
        .get(&raw_target)
        .and_then(|runtime| runtime.sprite.as_ref())
    else {
        return bridge(format!("entidade '{raw_target}' sem sprite"));
    };
    if param_string(node, "mode").as_deref().unwrap_or("set") != "set" {
        return bridge("so mode = set (VelAdd nao faz parte do perfil v1)".to_string());
    }
    if param_i32(node, "vy", 0) != 0 {
        return bridge("vy diferente de 0 (vertical fora do perfil v1)".to_string());
    }
    let Some(text) = param_string(node, "vx") else {
        return bridge("vx ausente ou nao literal".to_string());
    };
    match crate::core::mugen_profile::parse_velocity_q8(&text) {
        Ok(velocity) => LogicOp::MugenSetVelocityX {
            target_var: sprite.var_name.clone(),
            vx_q8: velocity.q8,
        },
        Err(why) => bridge(why),
    }
}

/// Rewrites entity-reference params set to `self` into the owning entity id.
fn resolve_self_targets(graph: &StoredNodeGraph, entity_id: &str) -> StoredNodeGraph {
    let mut graph = graph.clone();
    for node in &mut graph.nodes {
        for key in ["target", "a", "b"] {
            if let Some(value) = node.params.get_mut(key) {
                if value.as_str() == Some("self") {
                    *value = Value::String(entity_id.to_string());
                }
            }
        }
    }
    graph
}

fn param_string(node: &StoredNodeGraphNode, key: &str) -> Option<String> {
    node.params.get(key).and_then(|value| match value {
        Value::String(text) => Some(text.clone()),
        Value::Number(number) => Some(number.to_string()),
        _ => None,
    })
}

fn param_i32(node: &StoredNodeGraphNode, key: &str, default: i32) -> i32 {
    node.params
        .get(key)
        .and_then(|value| match value {
            Value::Number(number) => number.as_i64().and_then(|value| i32::try_from(value).ok()),
            Value::String(text) => text.parse::<i32>().ok(),
            _ => None,
        })
        .unwrap_or(default)
}

fn param_bool(node: &StoredNodeGraphNode, key: &str, default: bool) -> bool {
    node.params
        .get(key)
        .and_then(|value| match value {
            Value::Bool(flag) => Some(*flag),
            Value::Number(number) => number.as_i64().map(|value| value != 0),
            Value::String(text) => match text.as_str() {
                "1" | "true" | "TRUE" => Some(true),
                "0" | "false" | "FALSE" => Some(false),
                _ => None,
            },
            _ => None,
        })
        .unwrap_or(default)
}

pub fn collect_tilemap_assets(ast: &AstOutput) -> Vec<TilemapAsset> {
    ast.nodes
        .iter()
        .filter_map(|node| match node {
            AstNode::LoadTilemap {
                resource_name,
                asset_path,
                pattern_height,
                map_width,
                map_height,
                cells,
            } => Some(TilemapAsset {
                resource_name: resource_name.clone(),
                asset_path: asset_path.clone(),
                pattern_height: *pattern_height,
                map_width: *map_width,
                map_height: *map_height,
                cells: cells.clone(),
            }),
            _ => None,
        })
        .collect()
}

pub fn collect_sfx_resources(ast: &AstOutput) -> Vec<(String, String)> {
    ast.nodes
        .iter()
        .filter_map(|node| match node {
            AstNode::InitAudio { sfx_resources } => Some(sfx_resources.clone()),
            _ => None,
        })
        .flatten()
        .collect()
}

pub fn collect_parallax_layers(ast: &AstOutput) -> Vec<ParallaxLayerConfig> {
    ast.nodes
        .iter()
        .filter_map(|node| match node {
            AstNode::SetupParallax { layers } => Some(layers.clone()),
            _ => None,
        })
        .flatten()
        .collect()
}

pub fn collect_raster_lines(ast: &AstOutput) -> Vec<RasterLineConfig> {
    ast.nodes
        .iter()
        .filter_map(|node| match node {
            AstNode::SetupRasterEffect { lines } => Some(lines.clone()),
            _ => None,
        })
        .flatten()
        .collect()
}

pub fn collect_bgm_tracks(ast: &AstOutput) -> Vec<(String, String)> {
    ast.nodes
        .iter()
        .filter_map(|node| match node {
            AstNode::PlayBgm {
                resource_name,
                asset_path,
            } => Some((resource_name.clone(), asset_path.clone())),
            _ => None,
        })
        .collect()
}

pub fn collect_logic_sound_names(ast: &AstOutput) -> Vec<String> {
    let mut sound_names = std::collections::BTreeSet::new();
    for script in &ast.logic_scripts {
        collect_logic_sound_names_from_ops(&script.ops, &mut sound_names);
    }
    sound_names.into_iter().collect()
}

fn collect_logic_sound_names_from_ops(
    ops: &[LogicOp],
    sound_names: &mut std::collections::BTreeSet<String>,
) {
    for op in ops {
        match op {
            LogicOp::SourceMapped { op, .. } => {
                collect_logic_sound_names_from_ops(std::slice::from_ref(op.as_ref()), sound_names);
            }
            LogicOp::PlaySound { sfx } => {
                sound_names.insert(sfx.clone());
            }
            LogicOp::SetVar { .. }
            | LogicOp::RomAddQWord { .. }
            | LogicOp::RomBranchCompareWord { .. }
            | LogicOp::SetSpritePosition { .. }
            | LogicOp::SetVelocity { .. }
            | LogicOp::MugenSetVelocityX { .. }
            | LogicOp::MugenProgramStep { .. }
            | LogicOp::AuthoredStrike { .. }
            | LogicOp::PalettePulse { .. }
            | LogicOp::SetAnimationState { .. }
            | LogicOp::SetTile { .. }
            | LogicOp::CameraFollow { .. }
            | LogicOp::CameraControl { .. }
            | LogicOp::ShowSprite { .. }
            | LogicOp::HideSprite { .. }
            | LogicOp::PathControl { .. } => {}
            LogicOp::ConditionOverlap {
                if_true, if_false, ..
            } => {
                collect_logic_sound_names_from_ops(if_true, sound_names);
                collect_logic_sound_names_from_ops(if_false, sound_names);
            }
            LogicOp::ConditionBool {
                if_true, if_false, ..
            } => {
                collect_logic_sound_names_from_ops(if_true, sound_names);
                collect_logic_sound_names_from_ops(if_false, sound_names);
            }
            LogicOp::WhileLoop { body, done, .. } | LogicOp::ForLoop { body, done, .. } => {
                collect_logic_sound_names_from_ops(body, sound_names);
                collect_logic_sound_names_from_ops(done, sound_names);
            }
            LogicOp::TimelineSequence { slots, .. } => {
                for slot in slots {
                    collect_logic_sound_names_from_ops(&slot.actions, sound_names);
                }
            }
            LogicOp::HardwareBudgetCheck { if_ok, if_warn, .. } => {
                collect_logic_sound_names_from_ops(if_ok, sound_names);
                collect_logic_sound_names_from_ops(if_warn, sound_names);
            }
            LogicOp::HardwareEvent { ops, .. } => {
                collect_logic_sound_names_from_ops(ops, sound_names);
            }
            LogicOp::StateMachine { states, .. } => {
                for state in states {
                    collect_logic_sound_names_from_ops(&state.body, sound_names);
                    for transition in &state.transitions {
                        collect_logic_sound_names_from_ops(&transition.if_matched, sound_names);
                        collect_logic_sound_names_from_ops(&transition.if_unmatched, sound_names);
                    }
                }
            }
            LogicOp::MoveSprite { .. } => {}
            LogicOp::PlayMusic { .. } => {}
            LogicOp::RawC { .. } => {}
            LogicOp::SourceBridgeError { .. } => {}
        }
    }
}

pub fn collect_collision_checks(ast: &AstOutput) -> Vec<AabbCollisionCheck> {
    ast.nodes
        .iter()
        .filter_map(|node| match node {
            AstNode::CheckCollisionAabb {
                result_name,
                left,
                right,
            } => Some(AabbCollisionCheck {
                result_name: result_name.clone(),
                left: left.clone(),
                right: right.clone(),
            }),
            _ => None,
        })
        .collect()
}

pub fn collect_physics_applications(ast: &AstOutput) -> Vec<PhysicsApplication> {
    ast.nodes
        .iter()
        .filter_map(|node| match node {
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
            } => Some(PhysicsApplication {
                var_name: var_name.clone(),
                gravity: *gravity,
                gravity_strength: *gravity_strength,
                max_velocity_x: *max_velocity_x,
                max_velocity_y: *max_velocity_y,
                friction: *friction,
                bounce: *bounce,
                floor_y: *floor_y,
                ground: ground.clone(),
            }),
            _ => None,
        })
        .collect()
}

#[cfg(test)]
pub fn collect_input_reads(ast: &AstOutput) -> Vec<InputRead> {
    ast.nodes
        .iter()
        .filter_map(|node| match node {
            AstNode::ReadInputDevice { device, state_var } => Some(InputRead {
                device: device.clone(),
                state_var: state_var.clone(),
            }),
            _ => None,
        })
        .collect()
}

#[cfg(test)]
pub fn collect_input_actions(ast: &AstOutput) -> Vec<InputActionBinding> {
    ast.nodes
        .iter()
        .filter_map(|node| match node {
            AstNode::MapInputAction {
                result_name,
                entity_id,
                action_name,
                state_var,
                button,
            } => Some(InputActionBinding {
                result_name: result_name.clone(),
                entity_id: entity_id.clone(),
                action_name: action_name.clone(),
                state_var: state_var.clone(),
                button: button.clone(),
            }),
            _ => None,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn phase_pose(
        phases: Option<Vec<String>>,
    ) -> (
        crate::ugdm::components::SpriteComponent,
        Vec<SpriteAnimation>,
    ) {
        use crate::ugdm::components::{AnimationDef, SpriteAnimationHitbox, SpriteComponent};
        let attack = |occurrence: &str, frame: u32| SpriteAnimationHitbox {
            occurrence_id: Some(occurrence.to_string()),
            frame,
            kind: "attack".to_string(),
            x: 1,
            y: 1,
            width: 4,
            height: 4,
        };
        let def = AnimationDef {
            occurrence_ids: Some(vec!["o1".into(), "o2".into(), "o3".into()]),
            pose_alignment: Default::default(),
            pose_sockets: Default::default(),
            pose_code_drafts: Default::default(),
            frame_events: Vec::new(),
            frames: vec![0, 1, 2],
            fps: 60,
            looping: false,
            frame_durations: Some(vec![2, 2, 2]),
            loop_start: None,
            mugen_frames: None,
            onion_skin: None,
            hitboxes: vec![
                attack("o1", 0),
                attack("o2", 1),
                attack("o3", 2),
                SpriteAnimationHitbox {
                    occurrence_id: Some("o1".into()),
                    frame: 0,
                    kind: "hurt".to_string(),
                    x: 0,
                    y: 0,
                    width: 8,
                    height: 8,
                },
            ],
            occurrence_phases: phases,
            aerial: false,
        };
        let mut animations = std::collections::BTreeMap::new();
        animations.insert("jab".to_string(), def);
        let sprite = SpriteComponent {
            asset: "assets/sprites/jab.png".to_string(),
            frame_width: 16,
            frame_height: 16,
            pivot: None,
            palette_slot: 0,
            animations,
            priority: "low".to_string(),
            meta_sprite: false,
            commands: Vec::new(),
        };
        let ordered = sprite_animations(60, &sprite);
        (sprite, ordered)
    }

    #[test]
    fn occurrence_phases_emit_attack_boxes_only_while_active() {
        let (sprite, ordered) = phase_pose(Some(vec![
            "startup".into(),
            "active".into(),
            "recovery".into(),
        ]));
        let authored = authored_pose_animations(60, &sprite, &ordered).expect("fases válidas");
        let frames = &authored[0].frames;
        assert!(frames[0].attack_boxes.is_empty(), "startup omite o ataque");
        assert_eq!(frames[0].body_boxes.len(), 1, "hurt permanece no startup");
        assert_eq!(frames[1].attack_boxes.len(), 1, "active emite o ataque");
        assert!(frames[2].attack_boxes.is_empty(), "recovery omite o ataque");

        let (legacy, legacy_order) = phase_pose(None);
        let legacy_authored =
            authored_pose_animations(60, &legacy, &legacy_order).expect("sem fases");
        assert_eq!(
            legacy_authored[0].frames[0].attack_boxes.len(),
            1,
            "projeto sem fases continua a emitir o ataque"
        );

        let (empty, empty_order) = phase_pose(Some(vec!["".into(), "".into(), "".into()]));
        let empty_authored =
            authored_pose_animations(60, &empty, &empty_order).expect("slots vazios");
        assert_eq!(
            empty_authored[0].frames[2].attack_boxes.len(),
            1,
            "slots todos vazios não ligam o portão"
        );

        let (mut mismatch, mismatch_order) = phase_pose(Some(vec!["startup".into()]));
        assert!(authored_pose_animations(60, &mismatch, &mismatch_order).is_err());
        mismatch
            .animations
            .get_mut("jab")
            .unwrap()
            .occurrence_phases = Some(vec!["windup".into(), "".into(), "".into()]);
        assert!(authored_pose_animations(60, &mismatch, &mismatch_order).is_err());
    }

    #[test]
    fn self_targets_resolve_to_the_graph_owner() {
        let graph: StoredNodeGraph = serde_json::from_str(
            r#"{"nodes":[{"id":"kill","type":"destroy_entity","params":{"target":"self"}},{"id":"cmp","type":"condition_compare","params":{"b":1}}],"edges":[]}"#,
        )
        .unwrap();
        let resolved = resolve_self_targets(&graph, "player");
        assert_eq!(
            resolved.nodes[0]
                .params
                .get("target")
                .and_then(Value::as_str),
            Some("player")
        );
        assert_eq!(
            resolved.nodes[1].params.get("b").and_then(Value::as_i64),
            Some(1)
        );
    }

    /// Mesmo `generate_ast`, com os scripts de "Ao iniciar" desembrulhados da guarda de
    /// execucao unica (validada em `start_ops`), para os testes inspecionarem as ops.
    fn generate_ast(project: &Project, scene: &Scene) -> AstOutput {
        let mut ast = super::generate_ast(project, scene);
        for script in &mut ast.logic_scripts {
            script.ops = start_ops(&script.ops);
        }
        ast
    }

    /// Scripts de "Ao iniciar" vem dentro de uma guarda de execucao unica; devolve as ops
    /// internas (verificando a guarda) ou as ops como estao para os demais scripts.
    fn start_ops(ops: &[LogicOp]) -> Vec<LogicOp> {
        if let [LogicOp::ConditionBool {
            condition:
                LogicBoolExpr::Compare {
                    op: CompareOp::Eq,
                    left,
                    right,
                },
            if_true,
            if_false,
        }] = ops
        {
            if let (LogicMathExpr::Var(guard), LogicMathExpr::Literal(0)) =
                (left.as_ref(), right.as_ref())
            {
                if guard.starts_with("rds_started_") {
                    assert!(if_false.is_empty());
                    assert_eq!(
                        if_true.first(),
                        Some(&LogicOp::SetVar {
                            var_name: guard.clone(),
                            value: LogicMathExpr::Literal(1)
                        })
                    );
                    return if_true[1..].to_vec();
                }
            }
        }
        ops.to_vec()
    }

    use crate::core::project_mgr::{load_project, load_scene};
    use crate::ugdm::components::Components;
    use crate::ugdm::entities::{Entity, Resolution, Transform};
    use serde_json::json;
    use std::collections::HashMap;
    use std::path::{Path, PathBuf};

    #[test]
    fn unresolved_action_does_not_fall_through_to_another_action() {
        for kind in ["unknown_action", "load_scene", "sprite_move"] {
            let graph: StoredNodeGraph = serde_json::from_value(serde_json::json!({
                "nodes": [
                    {"id":"tick","type":"event_update"},
                    {"id":"bad","type":kind,"params":{"target":"missing"}},
                    {"id":"after","type":"var_set","params":{"var_name":"hp","value":1}}
                ],
                "edges":[
                    {"fromNode":"tick","fromPort":"exec","toNode":"bad"},
                    {"fromNode":"bad","fromPort":"exec","toNode":"after"}
                ]
            }))
            .unwrap();
            let output = compile_logic_graph(&graph, "actor", &HashMap::new());
            assert_eq!(output.scripts.len(), 1);
            let ops = &output.scripts[0].ops;
            assert_eq!(ops.len(), 1);
            assert!(matches!(&ops[0], LogicOp::SourceMapped { node_id, .. } if node_id == "bad"));
            assert!(matches!(
                semantic_op(&ops[0]),
                LogicOp::SourceBridgeError { .. }
            ));
        }
    }

    fn semantic_op(op: &LogicOp) -> &LogicOp {
        match op {
            LogicOp::SourceMapped { op, .. } => semantic_op(op),
            _ => op,
        }
    }

    fn fixture_dir(name: &str) -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests")
            .join("fixtures")
            .join("projects")
            .join(name)
    }

    fn mugen_test_sprite(
        frame_durations: Option<Vec<i32>>,
        mugen_durations: &[i32],
        frames: usize,
    ) -> (SpriteComponent, AnimationDef) {
        let animation = AnimationDef {
            occurrence_ids: None,
            pose_alignment: Default::default(),
            pose_sockets: Default::default(),
            pose_code_drafts: Default::default(),
            frame_events: Vec::new(),
            frames: (0..frames as u32).collect(),
            fps: 4,
            looping: true,
            frame_durations,
            loop_start: Some(0),
            mugen_frames: Some(
                mugen_durations
                    .iter()
                    .map(|d| crate::ugdm::components::MugenAnimationFrame {
                        clsn_edited: false,
                        group: 0,
                        image: 0,
                        axis: None,
                        duration: *d,
                        flags: Vec::new(),
                        clsn1: Vec::new(),
                        clsn2: Vec::new(),
                    })
                    .collect(),
            ),
            onion_skin: None,
            hitboxes: Vec::new(),
            occurrence_phases: None,
            aerial: false,
        };
        let sprite = SpriteComponent {
            asset: "assets/sprites/x.png".to_string(),
            frame_width: 16,
            frame_height: 16,
            pivot: Some(crate::ugdm::components::Pivot { x: 8, y: 16 }),
            palette_slot: 0,
            animations: std::collections::BTreeMap::new(),
            priority: "low".to_string(),
            meta_sprite: false,
            commands: Vec::new(),
        };
        (sprite, animation)
    }

    fn sound_event(id: &str, occurrence: &str, tick: u32) -> crate::ugdm::components::FrameEvent {
        crate::ugdm::components::FrameEvent {
            id: id.to_string(),
            occurrence: occurrence.to_string(),
            tick,
            kind: "sound".to_string(),
            sound: Some("hit".to_string()),
            origin: "authored".to_string(),
        }
    }

    #[test]
    fn frame_event_resolves_by_occurrence_identity_not_image_index() {
        // Duas ocorrencias da mesma imagem (como Ken action 200: 200,1 / 200,2 / 200,1).
        let (sprite, mut anim) = mugen_test_sprite(Some(vec![2, 2, 2]), &[2, 2, 2], 3);
        anim.frames = vec![0, 1, 0];
        anim.occurrence_ids = Some(vec!["a".into(), "b".into(), "c".into()]);
        anim.frame_events = vec![sound_event("ev1", "c", 1)];
        let table = mugen_anim_table(&sprite, &anim).unwrap().unwrap();
        assert_eq!(table.events.len(), 1);
        assert_eq!((table.events[0].frame, table.events[0].tick), (2, 1));

        // Reordenar as ocorrencias (a<->c) leva o evento junto com a identidade.
        anim.occurrence_ids = Some(vec!["c".into(), "b".into(), "a".into()]);
        let table = mugen_anim_table(&sprite, &anim).unwrap().unwrap();
        assert_eq!(table.events[0].frame, 0);
    }

    #[test]
    fn frame_event_outside_shortened_occurrence_blocks_instead_of_shifting() {
        let (sprite, mut anim) = mugen_test_sprite(Some(vec![2, 4]), &[2, 4], 2);
        anim.frame_events = vec![sound_event("ev1", "o2", 3)];
        assert!(mugen_anim_table(&sprite, &anim).unwrap().is_ok());
        anim.frame_durations = Some(vec![2, 3]);
        anim.mugen_frames.as_mut().unwrap()[1].duration = 3;
        let err = mugen_anim_table(&sprite, &anim).unwrap().unwrap_err();
        assert!(err.contains("fica fora da ocorrencia 'o2'"), "{err}");
    }

    #[test]
    fn frame_event_negative_cases_are_refused() {
        let (sprite, mut anim) = mugen_test_sprite(Some(vec![2, -1]), &[2, -1], 2);
        anim.frame_events = vec![sound_event("ev1", "zz", 0)];
        assert!(mugen_anim_table(&sprite, &anim)
            .unwrap()
            .unwrap_err()
            .contains("nao existe"));
        anim.frame_events = vec![sound_event("ev1", "o2", 1)];
        assert!(mugen_anim_table(&sprite, &anim)
            .unwrap()
            .unwrap_err()
            .contains("parada"));
        let mut other = sound_event("ev1", "o1", 0);
        other.kind = "explode".into();
        anim.frame_events = vec![other];
        assert!(mugen_anim_table(&sprite, &anim)
            .unwrap()
            .unwrap_err()
            .contains("nao suportado"));
        anim.frame_events = vec![sound_event("ev1", "o1", 0), sound_event("ev1", "o1", 1)];
        assert!(mugen_anim_table(&sprite, &anim)
            .unwrap()
            .unwrap_err()
            .contains("repetido"));
        anim.frame_events = vec![sound_event("ev1", "o1", 0)];
        anim.occurrence_ids = Some(vec!["x".into(), "x".into()]);
        assert!(mugen_anim_table(&sprite, &anim)
            .unwrap()
            .unwrap_err()
            .contains("repetida"));
        anim.occurrence_ids = Some(vec!["x".into()]);
        assert!(mugen_anim_table(&sprite, &anim)
            .unwrap()
            .unwrap_err()
            .contains("tamanhos diferentes"));
    }

    #[test]
    fn legacy_animation_without_occurrence_ids_derives_them_only_for_generation() {
        let (sprite, mut anim) = mugen_test_sprite(Some(vec![2, 2]), &[2, 2], 2);
        anim.frame_events = vec![sound_event("ev1", "o2", 0)];
        let before = anim.clone();
        let table = mugen_anim_table(&sprite, &anim).unwrap().unwrap();
        assert_eq!(table.events[0].frame, 1);
        assert_eq!(anim, before);
        let json = serde_json::to_value(&before).unwrap();
        assert!(
            json.get("occurrence_ids").is_none(),
            "nao serializa campo ausente"
        );
    }

    #[test]
    fn mugen_durations_consistent_fields_generate_the_expected_timers() {
        let (sprite, anim) = mugen_test_sprite(Some(vec![20, 9, -1]), &[20, 9, -1], 3);
        let table = mugen_anim_table(&sprite, &anim).unwrap().unwrap();
        assert_eq!(table.timers, vec![20, 9, 0]);
    }

    #[test]
    fn mugen_durations_divergence_blocks_with_frame_and_both_values() {
        let (sprite, anim) = mugen_test_sprite(Some(vec![20, 9]), &[5, 9], 2);
        let err = mugen_anim_table(&sprite, &anim).unwrap().unwrap_err();
        assert!(err.contains("quadro 1"), "{err}");
        assert!(err.contains("frame_durations = 20"), "{err}");
        assert!(err.contains("mugen_frames[0].duration = 5"), "{err}");
        assert!(err.contains("nenhum foi escolhido"), "{err}");
    }

    #[test]
    fn mugen_durations_length_mismatch_is_reported_not_truncated() {
        let (sprite, anim) = mugen_test_sprite(Some(vec![5, 9, 4]), &[5, 9], 2);
        let err = mugen_anim_table(&sprite, &anim).unwrap().unwrap_err();
        assert!(err.contains("tamanhos diferentes"), "{err}");
        let (sprite, anim) = mugen_test_sprite(None, &[5], 2);
        let err = mugen_anim_table(&sprite, &anim).unwrap().unwrap_err();
        assert!(err.contains("tamanhos diferentes"), "{err}");
    }

    #[test]
    fn mugen_legacy_without_frame_durations_uses_mugen_frames_without_touching_the_project() {
        let (sprite, anim) = mugen_test_sprite(None, &[5, 9], 2);
        let before = anim.clone();
        let table = mugen_anim_table(&sprite, &anim).unwrap().unwrap();
        assert_eq!(table.timers, vec![5, 9]);
        assert_eq!(anim, before, "a geracao nao reescreve o projeto");
    }

    #[test]
    fn mugen_durations_unrepresentable_value_still_blocks() {
        let (sprite, anim) = mugen_test_sprite(Some(vec![0, 9]), &[0, 9], 2);
        assert!(mugen_anim_table(&sprite, &anim).unwrap().is_err());
    }

    #[test]
    fn generate_ast_uses_default_animation_timing_from_sprite_component() {
        let mut animations = std::collections::BTreeMap::new();
        animations.insert(
            "walk".to_string(),
            AnimationDef {
                occurrence_ids: None,
                pose_alignment: Default::default(),
                pose_sockets: Default::default(),
                pose_code_drafts: Default::default(),
                frame_events: Vec::new(),
                frames: vec![1, 2, 3, 4],
                fps: 10,
                looping: true,
                frame_durations: None,
                loop_start: None,
                mugen_frames: None,
                onion_skin: None,
                hitboxes: Vec::new(),
                occurrence_phases: None,
                aerial: false,
            },
        );

        let project = Project {
            rds_version: "1.0".to_string(),
            schema_version: crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string(),
            name: "Timing Demo".to_string(),
            target: "megadrive".to_string(),
            resolution: Resolution {
                width: 320,
                height: 224,
            },
            fps: 60,
            palette_mode: "4x16".to_string(),
            entry_scene: "main".to_string(),
            build: None,
            settings: Default::default(),
            template_metadata: None,
        };
        let scene = Scene {
            scene_id: "main".to_string(),
            schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string()),
            display_name: Some("Main".to_string()),
            background_layers: Vec::new(),
            entities: vec![Entity {
                entity_id: "hero".to_string(),
                display_name: None,
                prefab: None,
                transform: Transform { x: 32, y: 48 },
                components: Components {
                    sprite: Some(SpriteComponent {
                        asset: "assets/sprites/hero.png".to_string(),
                        frame_width: 16,
                        frame_height: 16,
                        pivot: None,
                        palette_slot: 1,
                        animations,
                        priority: "foreground".to_string(),
                        meta_sprite: false,
                        commands: Vec::new(),
                    }),
                    ..Components::default()
                },
            }],
            palettes: Vec::new(),
            retrofx: None,
            collision_map: None,
            layers: None,
        };

        let ast = generate_ast(&project, &scene);
        let asset = ast
            .sprite_assets
            .first()
            .expect("sprite asset should be registered");
        let default_animation = asset
            .default_animation
            .as_ref()
            .expect("default animation should be captured");

        assert_eq!(default_animation.frame_time, 6);
        assert_eq!(default_animation.frames, vec![1, 2, 3, 4]);
        assert!(default_animation.looping);

        let set_animation = ast
            .nodes
            .iter()
            .find_map(|node| match node {
                AstNode::SetAnimation {
                    resource_name,
                    frame_time,
                    frames,
                    looping,
                    ..
                } => Some((resource_name, frame_time, frames, looping)),
                _ => None,
            })
            .expect("animation node should be emitted");

        assert_eq!(set_animation.0, "hero");
        assert_eq!(*set_animation.1, 6);
        assert_eq!(set_animation.2, &vec![1, 2, 3, 4]);
        assert!(*set_animation.3);
    }

    #[test]
    fn animation_frame_time_disables_auto_animation_when_fps_is_zero() {
        assert_eq!(animation_frame_time(60, 0), 0);
    }

    #[test]
    fn generate_ast_emits_tilemap_nodes_for_tilemap_component() {
        let project = Project {
            rds_version: "1.0".to_string(),
            schema_version: crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string(),
            name: "Tilemap Demo".to_string(),
            target: "megadrive".to_string(),
            resolution: Resolution {
                width: 320,
                height: 224,
            },
            fps: 60,
            palette_mode: "4x16".to_string(),
            entry_scene: "main".to_string(),
            build: None,
            settings: Default::default(),
            template_metadata: None,
        };
        let scene = Scene {
            scene_id: "main".to_string(),
            schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string()),
            display_name: Some("Main".to_string()),
            background_layers: Vec::new(),
            entities: vec![Entity {
                entity_id: "background".to_string(),
                display_name: None,
                prefab: None,
                transform: Transform { x: 16, y: 24 },
                components: Components {
                    tilemap: Some(crate::ugdm::components::TilemapComponent {
                        pattern_height: None,
                        tileset: "assets/tilesets/level.ppm".to_string(),
                        map_width: 32,
                        map_height: 32,
                        scroll_x: 4,
                        scroll_y: 8,
                        cells: Vec::new(),
                        plane: None,
                        priority: false,
                        priority_regions: Vec::new(),
                    }),
                    ..Components::default()
                },
            }],
            palettes: Vec::new(),
            retrofx: None,
            collision_map: None,
            layers: None,
        };

        let ast = generate_ast(&project, &scene);
        let tilemap_assets = collect_tilemap_assets(&ast);

        assert_eq!(tilemap_assets.len(), 1);
        assert_eq!(tilemap_assets[0].resource_name, "background_tilemap");
        assert_eq!(tilemap_assets[0].asset_path, "assets/tilesets/level.ppm");

        assert!(ast.nodes.iter().any(|node| matches!(
            node,
            AstNode::DrawTilemap {
                resource_name,
                x,
                y,
                scroll_x,
                scroll_y,
                ..
            } if resource_name == "background_tilemap"
                && *x == 16
                && *y == 24
                && *scroll_x == 4
                && *scroll_y == 8
        )));
    }

    #[test]
    fn layouts_sharing_an_authored_atlas_keep_independent_cells_in_sgdk() {
        let project: Project = serde_json::from_value(serde_json::json!({
            "rds_version": "1.0", "name": "Shared", "target": "megadrive",
            "resolution": {"width": 320, "height": 224}, "fps": 60,
            "palette_mode": "4x16", "entry_scene": "main"
        }))
        .unwrap();
        let atlas = "assets/tilesets/pixel/piso_maptile_abc123abc123abc123abc123abc123ab.png";
        let scene: Scene = serde_json::from_value(serde_json::json!({
            "scene_id": "main", "background_layers": [], "entities": [
                {"entity_id": "first", "transform": {"x": 0, "y": 0}, "components": {
                    "tilemap": {"tileset": atlas, "map_width": 2, "map_height": 1, "cells": [1, 2]}
                }},
                {"entity_id": "second", "transform": {"x": 32, "y": 0}, "components": {
                    "tilemap": {"tileset": atlas, "map_width": 1, "map_height": 2, "cells": [2, 4294967295_u32]}
                }}
            ]
        })).unwrap();
        let ast = generate_ast(&project, &scene);
        let assets = collect_tilemap_assets(&ast);
        assert_eq!(assets.len(), 2);
        assert_eq!(assets[0].cells, vec![1, 2]);
        assert_eq!(assets[1].cells, vec![2, u32::MAX]);
        assert_eq!(assets[0].asset_path, assets[1].asset_path);
        let c = crate::compiler::sgdk_emitter::emit_sgdk(&ast, "Shared").main_c;
        assert!(!c.contains("VDP_drawImageEx(BG_A, &second_tilemap"));
        assert!(c.contains("second_tilemap_cells.tiles + 8"));
        assert!(c.contains(
            "VDP_setTileMapXY(BG_A, TILE_ATTR_FULL(PAL0, FALSE, FALSE, FALSE, 0), 4, 1);"
        ));
    }

    #[test]
    fn mounted_image_cells_compile_as_the_base_image_without_duplicate_tiles() {
        // JV01: ImageIngress grava a imagem montada como celulas 1..N. Antes, cada celula virava
        // um tile extra carregado DEPOIS dos tiles da imagem (2x a imagem na VRAM).
        let project: Project = serde_json::from_value(serde_json::json!({
            "rds_version": "1.0", "schema_version": crate::ugdm::entities::CURRENT_SCHEMA_VERSION,
            "name": "Mounted", "target": "megadrive", "resolution": {"width": 320, "height": 224},
            "fps": 60, "palette_mode": "4x16", "entry_scene": "main"
        }))
        .unwrap();
        let layer = |id: &str, cells: Vec<u32>| Entity {
            entity_id: id.to_string(),
            display_name: None,
            prefab: None,
            transform: Transform { x: 0, y: 0 },
            components: Components {
                tilemap: Some(crate::ugdm::components::TilemapComponent {
                    pattern_height: None,
                    tileset: format!("assets/tilesets/pixel/{id}.png"),
                    map_width: 40,
                    map_height: 28,
                    scroll_x: 0,
                    scroll_y: 0,
                    cells,
                    plane: None,
                    priority: false,
                    priority_regions: Vec::new(),
                }),
                ..Components::default()
            },
        };
        let mounted: Vec<u32> = (1..=1120).collect();
        let mut painted = mounted.clone();
        painted[0] = 7; // uma celula realmente repintada
        let scene = |entities: Vec<Entity>| Scene {
            scene_id: "main".to_string(),
            schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string()),
            display_name: None,
            background_layers: Vec::new(),
            entities,
            palettes: Vec::new(),
            retrofx: None,
            collision_map: None,
            layers: None,
        };
        let emit = |entities| {
            crate::compiler::sgdk_emitter::emit_sgdk(&generate_ast(&project, &scene(entities)), "M")
        };
        let mounted_out = emit(vec![
            layer("ceu", mounted.clone()),
            layer("chao", mounted.clone()),
        ]);
        let plain_out = emit(vec![layer("ceu", Vec::new()), layer("chao", Vec::new())]);
        assert_eq!(
            mounted_out.main_c, plain_out.main_c,
            "imagem montada = imagem base"
        );
        assert_eq!(mounted_out.resources_res, plain_out.resources_res);
        assert!(!mounted_out.main_c.contains("VDP_loadTileData"));
        assert!(!mounted_out.resources_res.contains("_cells"));
        // controle: uma unica celula diferente mantem a sobreposicao pintada inteira
        let painted_out = emit(vec![layer("ceu", painted)]);
        assert!(painted_out
            .resources_res
            .contains("TILESET ceu_tilemap_cells"));
        assert!(painted_out.main_c.contains("VDP_loadTileData"));
        // padrao parcial ou fora de ordem nao e "montado"
        assert!(!is_mounted_image_cells(40, 28, &mounted[..1119]));
        assert!(!is_mounted_image_cells(
            40,
            28,
            &[vec![2, 1], (3..=1120).collect()].concat()
        ));
        assert!(!is_mounted_image_cells(0, 0, &[]));
    }

    #[test]
    fn generate_ast_emits_aabb_collision_checks_for_compatible_layers() {
        let project = Project {
            rds_version: "1.0".to_string(),
            schema_version: crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string(),
            name: "Collision Demo".to_string(),
            target: "megadrive".to_string(),
            resolution: Resolution {
                width: 320,
                height: 224,
            },
            fps: 60,
            palette_mode: "4x16".to_string(),
            entry_scene: "main".to_string(),
            build: None,
            settings: Default::default(),
            template_metadata: None,
        };
        let scene = Scene {
            scene_id: "main".to_string(),
            schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string()),
            display_name: Some("Main".to_string()),
            background_layers: Vec::new(),
            entities: vec![
                Entity {
                    entity_id: "player".to_string(),
                    display_name: None,
                    prefab: None,
                    transform: Transform { x: 16, y: 24 },
                    components: Components {
                        collision: Some(crate::ugdm::components::CollisionComponent {
                            shape: "aabb".to_string(),
                            width: 16,
                            height: 24,
                            offset: Some(crate::ugdm::components::CollisionOffset { x: 2, y: 4 }),
                            solid: true,
                            layer: Some("player".to_string()),
                            collides_with: vec!["enemy".to_string()],
                        }),
                        ..Components::default()
                    },
                },
                Entity {
                    entity_id: "badnik".to_string(),
                    display_name: None,
                    prefab: None,
                    transform: Transform { x: 40, y: 28 },
                    components: Components {
                        collision: Some(crate::ugdm::components::CollisionComponent {
                            shape: "aabb".to_string(),
                            width: 24,
                            height: 24,
                            offset: None,
                            solid: true,
                            layer: Some("enemy".to_string()),
                            collides_with: vec!["player".to_string()],
                        }),
                        ..Components::default()
                    },
                },
            ],
            palettes: Vec::new(),
            retrofx: None,
            collision_map: None,
            layers: None,
        };

        let ast = generate_ast(&project, &scene);
        let collision_checks = collect_collision_checks(&ast);

        assert_eq!(collision_checks.len(), 1);
        assert_eq!(collision_checks[0].result_name, "collision_player_badnik");
        assert_eq!(
            collision_checks[0].left,
            CollisionBox {
                entity_id: "player".to_string(),
                x: 18,
                y: 28,
                width: 16,
                height: 24,
            }
        );
        assert_eq!(
            collision_checks[0].right,
            CollisionBox {
                entity_id: "badnik".to_string(),
                x: 40,
                y: 28,
                width: 24,
                height: 24,
            }
        );
    }

    #[test]
    fn generate_ast_skips_aabb_collision_checks_for_non_matching_layers() {
        let project = Project {
            rds_version: "1.0".to_string(),
            schema_version: crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string(),
            name: "Collision Demo".to_string(),
            target: "megadrive".to_string(),
            resolution: Resolution {
                width: 320,
                height: 224,
            },
            fps: 60,
            palette_mode: "4x16".to_string(),
            entry_scene: "main".to_string(),
            build: None,
            settings: Default::default(),
            template_metadata: None,
        };
        let scene = Scene {
            scene_id: "main".to_string(),
            schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string()),
            display_name: Some("Main".to_string()),
            background_layers: Vec::new(),
            entities: vec![
                Entity {
                    entity_id: "player".to_string(),
                    display_name: None,
                    prefab: None,
                    transform: Transform { x: 16, y: 24 },
                    components: Components {
                        collision: Some(crate::ugdm::components::CollisionComponent {
                            shape: "aabb".to_string(),
                            width: 16,
                            height: 24,
                            offset: None,
                            solid: true,
                            layer: Some("player".to_string()),
                            collides_with: vec!["enemy".to_string()],
                        }),
                        ..Components::default()
                    },
                },
                Entity {
                    entity_id: "ring".to_string(),
                    display_name: None,
                    prefab: None,
                    transform: Transform { x: 40, y: 28 },
                    components: Components {
                        collision: Some(crate::ugdm::components::CollisionComponent {
                            shape: "aabb".to_string(),
                            width: 8,
                            height: 8,
                            offset: None,
                            solid: false,
                            layer: Some("collectible".to_string()),
                            collides_with: vec!["terrain".to_string()],
                        }),
                        ..Components::default()
                    },
                },
            ],
            palettes: Vec::new(),
            retrofx: None,
            collision_map: None,
            layers: None,
        };

        let ast = generate_ast(&project, &scene);

        assert!(collect_collision_checks(&ast).is_empty());
    }

    #[test]
    fn generate_ast_emits_input_reads_and_action_bindings() {
        let project = Project {
            rds_version: "1.0".to_string(),
            schema_version: crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string(),
            name: "Input Demo".to_string(),
            target: "megadrive".to_string(),
            resolution: Resolution {
                width: 320,
                height: 224,
            },
            fps: 60,
            palette_mode: "4x16".to_string(),
            entry_scene: "main".to_string(),
            build: None,
            settings: Default::default(),
            template_metadata: None,
        };
        let mut player_mapping = std::collections::BTreeMap::new();
        player_mapping.insert("move_left".to_string(), "DPAD_LEFT".to_string());
        player_mapping.insert("jump".to_string(), "BUTTON_A".to_string());
        let mut support_mapping = std::collections::BTreeMap::new();
        support_mapping.insert("move_right".to_string(), "DPAD_RIGHT".to_string());

        let scene = Scene {
            scene_id: "main".to_string(),
            schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string()),
            display_name: Some("Main".to_string()),
            background_layers: Vec::new(),
            entities: vec![
                Entity {
                    entity_id: "player".to_string(),
                    display_name: None,
                    prefab: None,
                    transform: Transform { x: 16, y: 24 },
                    components: Components {
                        input: Some(crate::ugdm::components::InputComponent {
                            device: "joypad_1".to_string(),
                            mapping: player_mapping,
                        }),
                        ..Components::default()
                    },
                },
                Entity {
                    entity_id: "support".to_string(),
                    display_name: None,
                    prefab: None,
                    transform: Transform { x: 40, y: 24 },
                    components: Components {
                        input: Some(crate::ugdm::components::InputComponent {
                            device: "joypad_1".to_string(),
                            mapping: support_mapping,
                        }),
                        ..Components::default()
                    },
                },
            ],
            palettes: Vec::new(),
            retrofx: None,
            collision_map: None,
            layers: None,
        };

        let ast = generate_ast(&project, &scene);
        let input_reads = collect_input_reads(&ast);
        let input_actions = collect_input_actions(&ast);

        assert_eq!(
            input_reads,
            vec![InputRead {
                device: "joypad_1".to_string(),
                state_var: "joypad_1_state".to_string(),
            }]
        );
        assert_eq!(input_actions.len(), 3);
        assert_eq!(input_actions[0].result_name, "input_player_jump");
        assert_eq!(input_actions[0].button, "BUTTON_A");
        assert_eq!(input_actions[1].result_name, "input_player_move_left");
        assert_eq!(input_actions[1].button, "DPAD_LEFT");
        assert_eq!(input_actions[2].result_name, "input_support_move_right");
        assert_eq!(input_actions[2].button, "DPAD_RIGHT");
        assert!(ast.nodes.iter().any(|node| matches!(
            node,
            AstNode::ReadInputDevice { device, state_var }
                if device == "joypad_1" && state_var == "joypad_1_state"
        )));
    }

    #[test]
    fn generate_ast_emits_apply_physics_for_sprite_entities() {
        let project = Project {
            rds_version: "1.0".to_string(),
            schema_version: crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string(),
            name: "Physics Demo".to_string(),
            target: "megadrive".to_string(),
            resolution: Resolution {
                width: 320,
                height: 224,
            },
            fps: 60,
            palette_mode: "4x16".to_string(),
            entry_scene: "main".to_string(),
            build: None,
            settings: Default::default(),
            template_metadata: None,
        };
        let scene = Scene {
            scene_id: "main".to_string(),
            schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string()),
            display_name: Some("Main".to_string()),
            background_layers: Vec::new(),
            entities: vec![Entity {
                entity_id: "hero".to_string(),
                display_name: None,
                prefab: None,
                transform: Transform { x: 32, y: 48 },
                components: Components {
                    sprite: Some(SpriteComponent {
                        asset: "assets/sprites/hero.png".to_string(),
                        frame_width: 16,
                        frame_height: 16,
                        pivot: None,
                        palette_slot: 0,
                        animations: std::collections::BTreeMap::new(),
                        priority: "foreground".to_string(),
                        meta_sprite: false,
                        commands: Vec::new(),
                    }),
                    physics: Some(crate::ugdm::components::PhysicsComponent {
                        gravity: true,
                        gravity_strength: 6,
                        max_velocity: Some(crate::ugdm::components::Velocity { x: 48, y: 96 }),
                        friction: 2,
                        bounce: 35,
                    }),
                    ..Components::default()
                },
            }],
            palettes: Vec::new(),
            retrofx: None,
            collision_map: None,
            layers: None,
        };

        let ast = generate_ast(&project, &scene);
        let applications = collect_physics_applications(&ast);

        assert_eq!(
            applications,
            vec![PhysicsApplication {
                var_name: "spr_hero".to_string(),
                gravity: true,
                gravity_strength: 6,
                max_velocity_x: 48,
                max_velocity_y: 96,
                friction: 2,
                bounce: 35,
                floor_y: None,
                ground: None,
            }]
        );
        assert!(ast.nodes.iter().any(|node| matches!(
            node,
            AstNode::ApplyPhysics {
                var_name,
                gravity,
                gravity_strength,
                max_velocity_x,
                max_velocity_y,
                friction,
                bounce,
                ..
            } if var_name == "spr_hero"
                && *gravity
                && *gravity_strength == 6
                && *max_velocity_x == 48
                && *max_velocity_y == 96
                && *friction == 2
                && *bounce == 35
        )));

        // A larger painted sprite must not silently widen its physical body.
        let mut scene = scene;
        scene.entities[0]
            .components
            .sprite
            .as_mut()
            .unwrap()
            .frame_width = 32;
        scene.entities[0]
            .components
            .sprite
            .as_mut()
            .unwrap()
            .frame_height = 32;
        scene.entities[0].components.collision =
            Some(crate::ugdm::components::CollisionComponent {
                shape: "rectangle".to_string(),
                width: 14,
                height: 32,
                offset: None,
                solid: true,
                layer: None,
                collides_with: Vec::new(),
            });
        scene.collision_map = Some(crate::ugdm::entities::CollisionMap {
            materials: Vec::new(),
            tile_width: 8,
            tile_height: 8,
            width: 2,
            height: 2,
            data: vec![0, 0, 1, 1],
        });
        let changed = generate_ast(&project, &scene);
        let body = collect_physics_applications(&changed)[0]
            .ground
            .clone()
            .expect("ground probe for collision map");
        assert_eq!((body.body_width, body.body_height), (14, 32));
    }

    #[test]
    fn generate_ast_emits_audio_nodes_from_audio_components() {
        let project = Project {
            rds_version: "1.0".to_string(),
            schema_version: crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string(),
            name: "Audio Demo".to_string(),
            target: "megadrive".to_string(),
            resolution: Resolution {
                width: 320,
                height: 224,
            },
            fps: 60,
            palette_mode: "4x16".to_string(),
            entry_scene: "main".to_string(),
            build: None,
            settings: Default::default(),
            template_metadata: None,
        };
        let mut player_sfx = HashMap::new();
        player_sfx.insert("jump".to_string(), "assets/audio/jump.wav".to_string());
        player_sfx.insert("dash".to_string(), "assets/audio/dash.wav".to_string());
        let mut support_sfx = HashMap::new();
        support_sfx.insert("jump".to_string(), "assets/audio/duplicate.wav".to_string());

        let scene = Scene {
            scene_id: "main".to_string(),
            schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string()),
            display_name: Some("Main".to_string()),
            background_layers: Vec::new(),
            entities: vec![
                Entity {
                    entity_id: "player".to_string(),
                    display_name: None,
                    prefab: None,
                    transform: Transform { x: 16, y: 24 },
                    components: Components {
                        audio: Some(crate::ugdm::components::AudioComponent {
                            sfx: player_sfx,
                            bgm: Some("assets/audio/stage_theme.xgm".to_string()),
                        }),
                        ..Components::default()
                    },
                },
                Entity {
                    entity_id: "support".to_string(),
                    display_name: None,
                    prefab: None,
                    transform: Transform { x: 40, y: 24 },
                    components: Components {
                        audio: Some(crate::ugdm::components::AudioComponent {
                            sfx: support_sfx,
                            bgm: Some("assets/audio/ignored_theme.xgm".to_string()),
                        }),
                        ..Components::default()
                    },
                },
            ],
            palettes: Vec::new(),
            retrofx: None,
            collision_map: None,
            layers: None,
        };

        let ast = generate_ast(&project, &scene);

        assert_eq!(
            collect_sfx_resources(&ast),
            vec![
                ("dash".to_string(), "assets/audio/dash.wav".to_string()),
                ("jump".to_string(), "assets/audio/jump.wav".to_string()),
            ]
        );
        assert_eq!(
            collect_bgm_tracks(&ast),
            vec![(
                "stage_theme".to_string(),
                "assets/audio/stage_theme.xgm".to_string()
            )]
        );
        assert!(ast.nodes.iter().any(|node| matches!(
            node,
            AstNode::InitAudio { sfx_resources }
                if sfx_resources.len() == 2
                    && sfx_resources[0].0 == "dash"
                    && sfx_resources[1].0 == "jump"
        )));
        assert!(ast.nodes.iter().any(|node| matches!(
            node,
            AstNode::PlayBgm {
                resource_name,
                asset_path,
            } if resource_name == "stage_theme"
                && asset_path == "assets/audio/stage_theme.xgm"
        )));
    }

    #[test]
    fn generate_ast_emits_retrofx_nodes_for_enabled_layers_and_lines() {
        let project = Project {
            rds_version: "1.0".to_string(),
            schema_version: crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string(),
            name: "RetroFX Demo".to_string(),
            target: "megadrive".to_string(),
            resolution: Resolution {
                width: 320,
                height: 224,
            },
            fps: 60,
            palette_mode: "4x16".to_string(),
            entry_scene: "main".to_string(),
            build: None,
            settings: Default::default(),
            template_metadata: None,
        };
        let mut scene = Scene {
            scene_id: "main".to_string(),
            schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string()),
            display_name: Some("Main".to_string()),
            background_layers: Vec::new(),
            entities: Vec::new(),
            palettes: Vec::new(),
            retrofx: Some(crate::ugdm::entities::RetroFXConfig {
                scroll_entity_id: None,
                parallax_layers: vec![
                    crate::ugdm::entities::RetroFXParallaxLayer {
                        id: "p1".to_string(),
                        name: "BG_A".to_string(),
                        speed_x: 2,
                        speed_y: 1,
                        vertical_strip: false,
                        enabled: true,
                    },
                    crate::ugdm::entities::RetroFXParallaxLayer {
                        id: "p2".to_string(),
                        name: "BG_B".to_string(),
                        speed_x: 4,
                        speed_y: 0,
                        vertical_strip: false,
                        enabled: false,
                    },
                ],
                raster_lines: vec![
                    crate::ugdm::entities::RetroFXRasterLine {
                        id: "r1".to_string(),
                        scanline: 128,
                        offset_x: 6,
                        enabled: true,
                    },
                    crate::ugdm::entities::RetroFXRasterLine {
                        id: "r2".to_string(),
                        scanline: 260,
                        offset_x: 12,
                        enabled: true,
                    },
                ],
                wave: None,
            }),
            collision_map: None,
            layers: None,
        };

        let ast = generate_ast(&project, &scene);

        assert_eq!(
            collect_parallax_layers(&ast),
            vec![ParallaxLayerConfig {
                layer_name: "BG_A".to_string(),
                speed_x: 2,
                speed_y: 1,
                vertical_strip: false,
            }]
        );
        assert_eq!(
            collect_raster_lines(&ast),
            vec![
                RasterLineConfig {
                    scanline: 128,
                    offset_x: 6,
                },
                RasterLineConfig {
                    scanline: 223,
                    offset_x: 12,
                },
            ]
        );
        assert!(ast.nodes.iter().any(|node| matches!(
            node,
            AstNode::SetupParallax { layers }
                if layers.len() == 1
                    && layers[0].layer_name == "BG_A"
                    && layers[0].speed_x == 2
                    && layers[0].speed_y == 1
        )));
        assert!(ast.nodes.iter().any(|node| matches!(
            node,
            AstNode::SetupRasterEffect { lines }
                if lines.len() == 2
                    && lines[0].scanline == 128
                    && lines[1].scanline == 223
        )));

        let emit = |scene: &Scene| {
            crate::compiler::sgdk_emitter::emit_sgdk(&generate_ast(&project, scene), "FX").main_c
        };
        assert!(emit(&scene).contains("VDP_setHorizontalScrollLine(BG_A,"));
        scene.entities.push(
            serde_json::from_value(serde_json::json!({
                "entity_id": "sky", "transform": {"x": 0, "y": 0},
                "components": {"tilemap": {"tileset": "assets/sky.ppm", "map_width": 40,
                    "map_height": 28, "scroll_x": 0, "scroll_y": 0}}
            }))
            .unwrap(),
        );
        scene.retrofx.as_mut().unwrap().scroll_entity_id = Some("sky".into());
        let linked = emit(&scene);
        assert!(linked.contains("VDP_setHorizontalScrollLine(BG_B,"));
        assert!(linked.contains("VDP_setVerticalScroll(BG_B, retro_parallax_offset_0_y"));
        assert!(linked.contains("VDP_getPlaneAddress(BG_B, 40, row)"));
        scene.entities[0].components.tilemap.as_mut().unwrap().plane = Some("BG_A".into());
        assert!(emit(&scene).contains("VDP_setHorizontalScrollLine(BG_A,"));
        scene.entities[0].entity_id = "different".into();
        assert!(
            crate::compiler::platform_support::scene_support_issues("megadrive", &scene)
                .iter()
                .any(|issue| issue.node_type == "retrofx_scroll")
        );
    }

    #[test]
    fn generate_ast_compiles_effect_parallax_nodes_into_retrofx_setup() {
        let project = Project {
            rds_version: "1.0".to_string(),
            schema_version: crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string(),
            name: "Logic RetroFX".to_string(),
            target: "megadrive".to_string(),
            resolution: Resolution {
                width: 320,
                height: 224,
            },
            fps: 60,
            palette_mode: "4x16".to_string(),
            entry_scene: "main".to_string(),
            build: None,
            settings: Default::default(),
            template_metadata: None,
        };
        let logic_graph = json!({
            "version": 1,
            "nodes": [
                {
                    "id": "start",
                    "type": "event_start",
                    "label": "On Start",
                    "x": 0,
                    "y": 0,
                    "inputs": [],
                    "outputs": [{ "id": "exec", "label": "exec", "kind": "exec" }],
                    "params": {}
                },
                {
                    "id": "parallax",
                    "type": "effect_parallax",
                    "label": "Parallax",
                    "x": 120,
                    "y": 0,
                    "inputs": [{ "id": "exec", "label": "exec", "kind": "exec" }],
                    "outputs": [{ "id": "exec", "label": "exec", "kind": "exec" }],
                    "params": { "layer": "BG_A", "speed_x": 3, "speed_y": 1 }
                },
                {
                    "id": "raster",
                    "type": "effect_raster",
                    "label": "Raster",
                    "x": 240,
                    "y": 0,
                    "inputs": [{ "id": "exec", "label": "exec", "kind": "exec" }],
                    "outputs": [{ "id": "exec", "label": "exec", "kind": "exec" }],
                    "params": { "scanline": 96, "offset_x": 4 }
                }
            ],
            "edges": [
                { "id": "edge_1", "fromNode": "start", "fromPort": "exec", "toNode": "parallax", "toPort": "exec" },
                { "id": "edge_2", "fromNode": "parallax", "fromPort": "exec", "toNode": "raster", "toPort": "exec" }
            ]
        });
        let scene = Scene {
            scene_id: "main".to_string(),
            schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string()),
            display_name: Some("Main".to_string()),
            background_layers: Vec::new(),
            entities: vec![Entity {
                entity_id: "controller".to_string(),
                display_name: None,
                prefab: None,
                transform: Transform { x: 0, y: 0 },
                components: Components {
                    logic: Some(crate::ugdm::components::LogicComponent {
                        graph: Some(logic_graph.to_string()),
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
        };

        let ast = generate_ast(&project, &scene);
        let sgdk = crate::compiler::sgdk_emitter::emit_sgdk(&ast, "Logic RetroFX");

        assert_eq!(
            collect_parallax_layers(&ast),
            vec![ParallaxLayerConfig {
                layer_name: "BG_A".to_string(),
                speed_x: 3,
                speed_y: 1,
                vertical_strip: false,
            }]
        );
        assert_eq!(
            collect_raster_lines(&ast),
            vec![RasterLineConfig {
                scanline: 96,
                offset_x: 4,
            }]
        );
        assert!(sgdk
            .main_c
            .contains("VDP_setHorizontalScrollLine(BG_A, 0, retro_hscroll_table, 224, DMA);"));
        assert!(sgdk.main_c.contains("retro_hscroll_table[96] += 4;"));
    }

    #[test]
    fn generate_ast_compiles_sprite_anim_nodes_into_setup_set_animation() {
        let project = Project {
            rds_version: "1.0".to_string(),
            schema_version: crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string(),
            name: "Logic Animation".to_string(),
            target: "megadrive".to_string(),
            resolution: Resolution {
                width: 320,
                height: 224,
            },
            fps: 60,
            palette_mode: "4x16".to_string(),
            entry_scene: "main".to_string(),
            build: None,
            settings: Default::default(),
            template_metadata: None,
        };
        let mut animations = std::collections::BTreeMap::new();
        animations.insert(
            "idle".to_string(),
            AnimationDef {
                occurrence_ids: None,
                pose_alignment: Default::default(),
                pose_sockets: Default::default(),
                pose_code_drafts: Default::default(),
                frame_events: Vec::new(),
                frames: vec![0],
                fps: 6,
                looping: true,
                frame_durations: None,
                loop_start: None,
                mugen_frames: None,
                onion_skin: None,
                hitboxes: Vec::new(),
                occurrence_phases: None,
                aerial: false,
            },
        );
        animations.insert(
            "run".to_string(),
            AnimationDef {
                occurrence_ids: None,
                pose_alignment: Default::default(),
                pose_sockets: Default::default(),
                pose_code_drafts: Default::default(),
                frame_events: Vec::new(),
                frames: vec![1, 2, 3],
                fps: 12,
                looping: true,
                frame_durations: None,
                loop_start: None,
                mugen_frames: None,
                onion_skin: None,
                hitboxes: Vec::new(),
                occurrence_phases: None,
                aerial: false,
            },
        );
        let logic_graph = json!({
            "version": 1,
            "nodes": [
                {
                    "id": "start",
                    "type": "event_start",
                    "label": "On Start",
                    "x": 0,
                    "y": 0,
                    "inputs": [],
                    "outputs": [{ "id": "exec", "label": "exec", "kind": "exec" }],
                    "params": {}
                },
                {
                    "id": "anim",
                    "type": "sprite_anim",
                    "label": "Set Animation",
                    "x": 120,
                    "y": 0,
                    "inputs": [{ "id": "exec", "label": "exec", "kind": "exec" }],
                    "outputs": [{ "id": "exec", "label": "exec", "kind": "exec" }],
                    "params": { "target": "hero", "anim": "run" }
                }
            ],
            "edges": [
                { "id": "edge_1", "fromNode": "start", "fromPort": "exec", "toNode": "anim", "toPort": "exec" }
            ]
        });
        let scene = Scene {
            scene_id: "main".to_string(),
            schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string()),
            display_name: Some("Main".to_string()),
            background_layers: Vec::new(),
            entities: vec![Entity {
                entity_id: "hero".to_string(),
                display_name: None,
                prefab: None,
                transform: Transform { x: 16, y: 24 },
                components: Components {
                    sprite: Some(SpriteComponent {
                        asset: "assets/sprites/hero.png".to_string(),
                        frame_width: 16,
                        frame_height: 16,
                        pivot: None,
                        palette_slot: 0,
                        animations,
                        priority: "foreground".to_string(),
                        meta_sprite: false,
                        commands: Vec::new(),
                    }),
                    logic: Some(crate::ugdm::components::LogicComponent {
                        graph: Some(logic_graph.to_string()),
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
        };

        let ast = generate_ast(&project, &scene);
        let game_loop_index = ast
            .nodes
            .iter()
            .position(|node| matches!(node, AstNode::GameLoopBegin))
            .expect("game loop should exist");
        let runtime_anim_index = ast
            .nodes
            .iter()
            .enumerate()
            .find_map(|(index, node)| match node {
                AstNode::SetAnimation {
                    var_name,
                    resource_name,
                    anim_index,
                    frame_time,
                    frames,
                    looping,
                } if *anim_index == 1 => Some((
                    index,
                    var_name.clone(),
                    resource_name.clone(),
                    *frame_time,
                    frames.clone(),
                    *looping,
                )),
                _ => None,
            })
            .expect("sprite_anim should emit a SetAnimation node");

        assert!(runtime_anim_index.0 < game_loop_index);
        assert_eq!(runtime_anim_index.1, "spr_hero");
        assert_eq!(runtime_anim_index.2, "hero");
        assert_eq!(runtime_anim_index.3, 5);
        assert_eq!(runtime_anim_index.4, vec![1, 2, 3]);
        assert!(runtime_anim_index.5);

        // A misspelled clip must not silently turn into the first pose.
        for (action, field, value) in [
            ("sprite_anim", "anim", "unknown_clip"),
            ("set_animation_state", "state", "unknown_clip"),
            ("set_animation_state", "state", "99"),
        ] {
            let mut broken = scene.clone();
            let mut invalid = logic_graph.clone();
            invalid["nodes"][0]["type"] = json!("event_update");
            invalid["nodes"][1]["type"] = json!(action);
            invalid["nodes"][1]["params"][field] = json!(value);
            broken.entities[0].components.logic.as_mut().unwrap().graph = Some(invalid.to_string());
            let ast = generate_ast(&project, &broken);
            assert!(
                ast.logic_scripts
                    .iter()
                    .flat_map(|script| &script.ops)
                    .any(|op| {
                        matches!(op, LogicOp::SourceMapped {node_id, ..} if node_id == "anim")
                            && matches!(semantic_op(op), LogicOp::SourceBridgeError { .. })
                    }),
                "{action} {value}"
            );
        }
    }

    #[test]
    fn generate_ast_compiles_scroll_tilemap_nodes_into_runtime_scroll_commands() {
        let project = Project {
            rds_version: "1.0".to_string(),
            schema_version: crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string(),
            name: "Logic Scroll".to_string(),
            target: "megadrive".to_string(),
            resolution: Resolution {
                width: 320,
                height: 224,
            },
            fps: 60,
            palette_mode: "4x16".to_string(),
            entry_scene: "main".to_string(),
            build: None,
            settings: Default::default(),
            template_metadata: None,
        };
        let logic_graph = json!({
            "version": 1,
            "nodes": [
                {
                    "id": "start",
                    "type": "event_start",
                    "label": "On Start",
                    "x": 0,
                    "y": 0,
                    "inputs": [],
                    "outputs": [{ "id": "exec", "label": "exec", "kind": "exec" }],
                    "params": {}
                },
                {
                    "id": "scroll",
                    "type": "scroll_tilemap",
                    "label": "Scroll Tilemap",
                    "x": 120,
                    "y": 0,
                    "inputs": [{ "id": "exec", "label": "exec", "kind": "exec" }],
                    "outputs": [{ "id": "exec", "label": "exec", "kind": "exec" }],
                    "params": { "layer": "BG_B", "dx": 3, "dy": -2 }
                }
            ],
            "edges": [
                { "id": "edge_1", "fromNode": "start", "fromPort": "exec", "toNode": "scroll", "toPort": "exec" }
            ]
        });
        let scene = Scene {
            scene_id: "main".to_string(),
            schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string()),
            display_name: Some("Main".to_string()),
            background_layers: Vec::new(),
            entities: vec![Entity {
                entity_id: "controller".to_string(),
                display_name: None,
                prefab: None,
                transform: Transform { x: 0, y: 0 },
                components: Components {
                    logic: Some(crate::ugdm::components::LogicComponent {
                        graph: Some(logic_graph.to_string()),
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
        };

        let ast = generate_ast(&project, &scene);

        assert!(ast.nodes.iter().any(|node| matches!(
            node,
            AstNode::ScrollTilemap { layer, dx, dy }
                if layer == "BG_B" && *dx == 3 && *dy == -2
        )));
    }

    #[test]
    fn generate_ast_compiles_move_camera_nodes_with_follow_sprite_offsets() {
        let project = Project {
            rds_version: "1.0".to_string(),
            schema_version: crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string(),
            name: "Logic Camera".to_string(),
            target: "megadrive".to_string(),
            resolution: Resolution {
                width: 320,
                height: 224,
            },
            fps: 60,
            palette_mode: "4x16".to_string(),
            entry_scene: "main".to_string(),
            build: None,
            settings: Default::default(),
            template_metadata: None,
        };
        let logic_graph = json!({
            "version": 1,
            "nodes": [
                {
                    "id": "start",
                    "type": "event_start",
                    "label": "On Start",
                    "x": 0,
                    "y": 0,
                    "inputs": [],
                    "outputs": [{ "id": "exec", "label": "exec", "kind": "exec" }],
                    "params": {}
                },
                {
                    "id": "camera",
                    "type": "move_camera",
                    "label": "Move Camera",
                    "x": 120,
                    "y": 0,
                    "inputs": [{ "id": "exec", "label": "exec", "kind": "exec" }],
                    "outputs": [{ "id": "exec", "label": "exec", "kind": "exec" }],
                    "params": { "target": "camera_rig", "x": 4, "y": -6 }
                }
            ],
            "edges": [
                { "id": "edge_1", "fromNode": "start", "fromPort": "exec", "toNode": "camera", "toPort": "exec" }
            ]
        });
        let scene = Scene {
            scene_id: "main".to_string(),
            schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string()),
            display_name: Some("Main".to_string()),
            background_layers: Vec::new(),
            entities: vec![
                Entity {
                    entity_id: "hero".to_string(),
                    display_name: None,
                    prefab: None,
                    transform: Transform { x: 16, y: 24 },
                    components: Components {
                        sprite: Some(SpriteComponent {
                            asset: "assets/sprites/hero.png".to_string(),
                            frame_width: 16,
                            frame_height: 16,
                            pivot: None,
                            palette_slot: 0,
                            animations: std::collections::BTreeMap::new(),
                            priority: "foreground".to_string(),
                            meta_sprite: false,
                            commands: Vec::new(),
                        }),
                        ..Components::default()
                    },
                },
                Entity {
                    entity_id: "camera_rig".to_string(),
                    display_name: None,
                    prefab: None,
                    transform: Transform { x: 0, y: 0 },
                    components: Components {
                        camera: Some(crate::ugdm::components::CameraComponent {
                            patterns: Vec::new(),
                            visual: None,
                            follow_entity: Some("hero".to_string()),
                            offset_x: 12,
                            offset_y: 8,
                        }),
                        logic: Some(crate::ugdm::components::LogicComponent {
                            graph: Some(logic_graph.to_string()),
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
                },
            ],
            palettes: Vec::new(),
            retrofx: None,
            collision_map: None,
            layers: None,
        };

        let ast = generate_ast(&project, &scene);

        assert!(ast.nodes.iter().any(|node| matches!(
            node,
            AstNode::MoveCamera { target, x, y }
                if target == "spr_hero" && *x == 16 && *y == 2
        )));
    }

    #[test]
    fn generate_ast_compiles_logic_and_between_overlap_nodes_into_bool_guard() {
        let project = Project {
            rds_version: "1.0".to_string(),
            schema_version: crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string(),
            name: "Logic And".to_string(),
            target: "megadrive".to_string(),
            resolution: Resolution {
                width: 320,
                height: 224,
            },
            fps: 60,
            palette_mode: "4x16".to_string(),
            entry_scene: "main".to_string(),
            build: None,
            settings: Default::default(),
            template_metadata: None,
        };
        let logic_graph = json!({
            "version": 1,
            "nodes": [
                {
                    "id": "start",
                    "type": "event_start",
                    "label": "On Start",
                    "x": 0,
                    "y": 0,
                    "inputs": [],
                    "outputs": [{ "id": "exec", "label": "exec", "kind": "exec" }],
                    "params": {}
                },
                {
                    "id": "overlap_a",
                    "type": "condition_overlap",
                    "label": "Overlap A",
                    "x": 120,
                    "y": 0,
                    "inputs": [],
                    "outputs": [
                        { "id": "true", "label": "True", "kind": "exec" },
                        { "id": "false", "label": "False", "kind": "exec" }
                    ],
                    "params": { "a": "player", "b": "enemy" }
                },
                {
                    "id": "overlap_b",
                    "type": "condition_overlap",
                    "label": "Overlap B",
                    "x": 120,
                    "y": 120,
                    "inputs": [],
                    "outputs": [
                        { "id": "true", "label": "True", "kind": "exec" },
                        { "id": "false", "label": "False", "kind": "exec" }
                    ],
                    "params": { "a": "player", "b": "pickup" }
                },
                {
                    "id": "logic_gate",
                    "type": "logic_and",
                    "label": "AND",
                    "x": 260,
                    "y": 60,
                    "inputs": [
                        { "id": "a", "label": "A", "kind": "data", "dataType": "bool" },
                        { "id": "b", "label": "B", "kind": "data", "dataType": "bool" }
                    ],
                    "outputs": [{ "id": "out", "label": "Out", "kind": "data", "dataType": "bool" }],
                    "params": {}
                },
                {
                    "id": "guarded_overlap",
                    "type": "condition_overlap",
                    "label": "Guarded",
                    "x": 420,
                    "y": 0,
                    "inputs": [{ "id": "guard", "label": "guard", "kind": "data", "dataType": "bool" }],
                    "outputs": [
                        { "id": "true", "label": "True", "kind": "exec" },
                        { "id": "false", "label": "False", "kind": "exec" }
                    ],
                    "params": { "a": "player", "b": "enemy" }
                },
                {
                    "id": "sound",
                    "type": "action_sound",
                    "label": "Play Sound",
                    "x": 580,
                    "y": 0,
                    "inputs": [{ "id": "exec", "label": "exec", "kind": "exec" }],
                    "outputs": [{ "id": "exec", "label": "exec", "kind": "exec" }],
                    "params": { "sfx": "jump" }
                }
            ],
            "edges": [
                { "id": "edge_exec_1", "fromNode": "start", "fromPort": "exec", "toNode": "guarded_overlap", "toPort": "exec" },
                { "id": "edge_exec_2", "fromNode": "guarded_overlap", "fromPort": "true", "toNode": "sound", "toPort": "exec" },
                { "id": "edge_data_1", "fromNode": "overlap_a", "fromPort": "true", "toNode": "logic_gate", "toPort": "a" },
                { "id": "edge_data_2", "fromNode": "overlap_b", "fromPort": "true", "toNode": "logic_gate", "toPort": "b" },
                { "id": "edge_data_3", "fromNode": "logic_gate", "fromPort": "out", "toNode": "guarded_overlap", "toPort": "guard" }
            ]
        });
        let scene = Scene {
            scene_id: "main".to_string(),
            schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string()),
            display_name: Some("Main".to_string()),
            background_layers: Vec::new(),
            entities: vec![
                Entity {
                    entity_id: "player".to_string(),
                    display_name: None,
                    prefab: None,
                    transform: Transform { x: 16, y: 24 },
                    components: Components {
                        sprite: Some(SpriteComponent {
                            asset: "assets/sprites/player.png".to_string(),
                            frame_width: 16,
                            frame_height: 16,
                            pivot: None,
                            palette_slot: 0,
                            animations: std::collections::BTreeMap::new(),
                            priority: "foreground".to_string(),
                            meta_sprite: false,
                            commands: Vec::new(),
                        }),
                        collision: Some(crate::ugdm::components::CollisionComponent {
                            shape: "aabb".to_string(),
                            width: 16,
                            height: 16,
                            offset: None,
                            solid: true,
                            layer: Some("player".to_string()),
                            collides_with: vec!["enemy".to_string(), "pickup".to_string()],
                        }),
                        logic: Some(crate::ugdm::components::LogicComponent {
                            graph: Some(logic_graph.to_string()),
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
                },
                Entity {
                    entity_id: "enemy".to_string(),
                    display_name: None,
                    prefab: None,
                    transform: Transform { x: 32, y: 24 },
                    components: Components {
                        sprite: Some(SpriteComponent {
                            asset: "assets/sprites/enemy.png".to_string(),
                            frame_width: 16,
                            frame_height: 16,
                            pivot: None,
                            palette_slot: 0,
                            animations: std::collections::BTreeMap::new(),
                            priority: "foreground".to_string(),
                            meta_sprite: false,
                            commands: Vec::new(),
                        }),
                        collision: Some(crate::ugdm::components::CollisionComponent {
                            shape: "aabb".to_string(),
                            width: 16,
                            height: 16,
                            offset: None,
                            solid: true,
                            layer: Some("enemy".to_string()),
                            collides_with: vec!["player".to_string()],
                        }),
                        ..Components::default()
                    },
                },
                Entity {
                    entity_id: "pickup".to_string(),
                    display_name: None,
                    prefab: None,
                    transform: Transform { x: 24, y: 24 },
                    components: Components {
                        sprite: Some(SpriteComponent {
                            asset: "assets/sprites/pickup.png".to_string(),
                            frame_width: 16,
                            frame_height: 16,
                            pivot: None,
                            palette_slot: 0,
                            animations: std::collections::BTreeMap::new(),
                            priority: "foreground".to_string(),
                            meta_sprite: false,
                            commands: Vec::new(),
                        }),
                        collision: Some(crate::ugdm::components::CollisionComponent {
                            shape: "aabb".to_string(),
                            width: 16,
                            height: 16,
                            offset: None,
                            solid: false,
                            layer: Some("pickup".to_string()),
                            collides_with: vec!["player".to_string()],
                        }),
                        ..Components::default()
                    },
                },
            ],
            palettes: Vec::new(),
            retrofx: None,
            collision_map: None,
            layers: None,
        };

        let ast = generate_ast(&project, &scene);

        let guarded = ast
            .logic_scripts
            .iter()
            .flat_map(|script| script.ops.iter())
            .find_map(|op| match semantic_op(op) {
                LogicOp::ConditionBool {
                    condition, if_true, ..
                } => Some((condition, if_true)),
                _ => None,
            })
            .expect("logic_and should compile into a guarded condition");

        assert!(matches!(
            guarded.0,
            LogicBoolExpr::And { result_name, .. } if result_name == "_and_guarded_overlap"
        ));
        assert_eq!(guarded.1.len(), 1);
        assert!(matches!(
            semantic_op(&guarded.1[0]),
            LogicOp::PlaySound { sfx } if sfx == "jump"
        ));
    }

    #[test]
    fn generate_ast_compiles_var_math_compare_and_true_false_branching() {
        let project = Project {
            rds_version: "1.0".to_string(),
            schema_version: crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string(),
            name: "Logic Vars".to_string(),
            target: "megadrive".to_string(),
            resolution: Resolution {
                width: 320,
                height: 224,
            },
            fps: 60,
            palette_mode: "4x16".to_string(),
            entry_scene: "main".to_string(),
            build: None,
            settings: Default::default(),
            template_metadata: None,
        };
        let logic_graph = json!({
            "version": 1,
            "nodes": [
                {
                    "id": "start",
                    "type": "event_start",
                    "label": "On Start",
                    "x": 0,
                    "y": 0,
                    "inputs": [],
                    "outputs": [{ "id": "exec", "label": "exec", "kind": "exec" }],
                    "params": {}
                },
                {
                    "id": "score_get",
                    "type": "var_get",
                    "label": "Get Score",
                    "x": 120,
                    "y": 0,
                    "inputs": [],
                    "outputs": [{ "id": "value", "label": "value", "kind": "data", "dataType": "number" }],
                    "params": { "var_name": "score" }
                },
                {
                    "id": "math_add",
                    "type": "logic_math",
                    "label": "Add",
                    "x": 240,
                    "y": 0,
                    "inputs": [],
                    "outputs": [{ "id": "value", "label": "value", "kind": "data", "dataType": "number" }],
                    "params": { "operator": "+", "b": 2 }
                },
                {
                    "id": "math_mul",
                    "type": "logic_math",
                    "label": "Mul",
                    "x": 360,
                    "y": 0,
                    "inputs": [],
                    "outputs": [{ "id": "value", "label": "value", "kind": "data", "dataType": "number" }],
                    "params": { "operator": "*", "b": 3 }
                },
                {
                    "id": "set_score",
                    "type": "var_set",
                    "label": "Set Score",
                    "x": 480,
                    "y": 0,
                    "inputs": [{ "id": "exec", "label": "exec", "kind": "exec" }],
                    "outputs": [{ "id": "exec", "label": "exec", "kind": "exec" }],
                    "params": { "var_name": "score" }
                },
                {
                    "id": "compare",
                    "type": "condition_compare",
                    "label": "Compare",
                    "x": 600,
                    "y": 0,
                    "inputs": [{ "id": "exec", "label": "exec", "kind": "exec" }],
                    "outputs": [
                        { "id": "true", "label": "True", "kind": "exec" },
                        { "id": "false", "label": "False", "kind": "exec" }
                    ],
                    "params": { "operator": ">=", "b": 10 }
                },
                {
                    "id": "true_sound",
                    "type": "action_sound",
                    "label": "True Sound",
                    "x": 720,
                    "y": -40,
                    "inputs": [{ "id": "exec", "label": "exec", "kind": "exec" }],
                    "outputs": [{ "id": "exec", "label": "exec", "kind": "exec" }],
                    "params": { "sfx": "win" }
                },
                {
                    "id": "false_sound",
                    "type": "action_sound",
                    "label": "False Sound",
                    "x": 720,
                    "y": 40,
                    "inputs": [{ "id": "exec", "label": "exec", "kind": "exec" }],
                    "outputs": [{ "id": "exec", "label": "exec", "kind": "exec" }],
                    "params": { "sfx": "lose" }
                }
            ],
            "edges": [
                { "id": "exec_1", "fromNode": "start", "fromPort": "exec", "toNode": "set_score", "toPort": "exec" },
                { "id": "exec_2", "fromNode": "set_score", "fromPort": "exec", "toNode": "compare", "toPort": "exec" },
                { "id": "data_1", "fromNode": "score_get", "fromPort": "value", "toNode": "math_add", "toPort": "a" },
                { "id": "data_2", "fromNode": "math_add", "fromPort": "value", "toNode": "math_mul", "toPort": "a" },
                { "id": "data_3", "fromNode": "math_mul", "fromPort": "value", "toNode": "set_score", "toPort": "value" },
                { "id": "data_4", "fromNode": "score_get", "fromPort": "value", "toNode": "compare", "toPort": "a" },
                { "id": "exec_3", "fromNode": "compare", "fromPort": "true", "toNode": "true_sound", "toPort": "exec" },
                { "id": "exec_4", "fromNode": "compare", "fromPort": "false", "toNode": "false_sound", "toPort": "exec" }
            ]
        });
        let scene = Scene {
            scene_id: "main".to_string(),
            schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string()),
            display_name: Some("Main".to_string()),
            background_layers: Vec::new(),
            entities: vec![Entity {
                entity_id: "logic_host".to_string(),
                display_name: None,
                prefab: None,
                transform: Transform { x: 0, y: 0 },
                components: Components {
                    logic: Some(crate::ugdm::components::LogicComponent {
                        graph: Some(logic_graph.to_string()),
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
        };

        let ast = generate_ast(&project, &scene);
        let script = ast
            .logic_scripts
            .first()
            .expect("logic script should exist");

        assert!(script.ops.iter().any(|op| matches!(
            semantic_op(op),
            LogicOp::SetVar {
                var_name,
                value: LogicMathExpr::Mul(left, right)
            }
            if var_name == "score"
                && matches!(left.as_ref(), LogicMathExpr::Add(add_left, add_right)
                    if matches!(add_left.as_ref(), LogicMathExpr::Var(name) if name == "score")
                    && matches!(add_right.as_ref(), LogicMathExpr::Literal(2)))
                && matches!(right.as_ref(), LogicMathExpr::Literal(3))
        )));

        assert!(script.ops.iter().any(|op| matches!(
            semantic_op(op),
            LogicOp::ConditionBool {
                condition: LogicBoolExpr::Compare { op: CompareOp::Gte, left, right },
                if_true,
                if_false,
            }
            if matches!(left.as_ref(), LogicMathExpr::Var(name) if name == "score")
                && matches!(right.as_ref(), LogicMathExpr::Literal(10))
                && if_true.len() == 1
                && matches!(semantic_op(&if_true[0]), LogicOp::PlaySound { sfx } if sfx == "win")
                && if_false.len() == 1
                && matches!(semantic_op(&if_false[0]), LogicOp::PlaySound { sfx } if sfx == "lose")
        )));
    }

    #[test]
    fn generate_ast_maps_all_compare_operators_from_nodegraph() {
        let project = Project {
            rds_version: "1.0".to_string(),
            schema_version: crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string(),
            name: "Logic Compare Ops".to_string(),
            target: "megadrive".to_string(),
            resolution: Resolution {
                width: 320,
                height: 224,
            },
            fps: 60,
            palette_mode: "4x16".to_string(),
            entry_scene: "main".to_string(),
            build: None,
            settings: Default::default(),
            template_metadata: None,
        };
        let operators = [
            ("==", CompareOp::Eq),
            ("!=", CompareOp::Neq),
            (">", CompareOp::Gt),
            (">=", CompareOp::Gte),
            ("<", CompareOp::Lt),
            ("<=", CompareOp::Lte),
        ];

        for (index, (operator, expected_op)) in operators.into_iter().enumerate() {
            let graph = json!({
                "version": 1,
                "nodes": [
                    {
                        "id": "start",
                        "type": "event_start",
                        "label": "On Start",
                        "x": 0,
                        "y": 0,
                        "inputs": [],
                        "outputs": [{ "id": "exec", "label": "exec", "kind": "exec" }],
                        "params": {}
                    },
                    {
                        "id": "lhs",
                        "type": "var_get",
                        "label": "LHS",
                        "x": 120,
                        "y": 0,
                        "inputs": [],
                        "outputs": [{ "id": "value", "label": "value", "kind": "data", "dataType": "number" }],
                        "params": { "var_name": "score" }
                    },
                    {
                        "id": "compare",
                        "type": "condition_compare",
                        "label": "Compare",
                        "x": 240,
                        "y": 0,
                        "inputs": [{ "id": "exec", "label": "exec", "kind": "exec" }],
                        "outputs": [{ "id": "true", "label": "True", "kind": "exec" }],
                        "params": { "operator": operator, "b": 7 }
                    }
                ],
                "edges": [
                    { "id": "exec_1", "fromNode": "start", "fromPort": "exec", "toNode": "compare", "toPort": "exec" },
                    { "id": "data_1", "fromNode": "lhs", "fromPort": "value", "toNode": "compare", "toPort": "a" }
                ]
            });
            let scene = Scene {
                scene_id: "main".to_string(),
                schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string()),
                display_name: Some("Main".to_string()),
                background_layers: Vec::new(),
                entities: vec![Entity {
                    entity_id: format!("logic_host_{}", index),
                    display_name: None,
                    prefab: None,
                    transform: Transform { x: 0, y: 0 },
                    components: Components {
                        logic: Some(crate::ugdm::components::LogicComponent {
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
            };

            let ast = generate_ast(&project, &scene);
            let script = ast
                .logic_scripts
                .first()
                .expect("logic script should exist");
            assert!(
                script.ops.iter().any(|op| matches!(
                    semantic_op(op),
                    LogicOp::ConditionBool {
                        condition: LogicBoolExpr::Compare { op, .. },
                        ..
                    } if *op == expected_op
                )),
                "operator {} should map to {:?}",
                operator,
                expected_op
            );
        }
    }

    #[test]
    fn generate_ast_compiles_logic_graph_into_runtime_scripts() {
        let project = Project {
            rds_version: "1.0".to_string(),
            schema_version: crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string(),
            name: "Logic Demo".to_string(),
            target: "megadrive".to_string(),
            resolution: Resolution {
                width: 320,
                height: 224,
            },
            fps: 60,
            palette_mode: "4x16".to_string(),
            entry_scene: "main".to_string(),
            build: None,
            settings: Default::default(),
            template_metadata: None,
        };

        let logic_graph = json!({
            "version": 1,
            "nodes": [
                {
                    "id": "start",
                    "type": "event_start",
                    "label": "On Start",
                    "x": 0,
                    "y": 0,
                    "inputs": [],
                    "outputs": [{ "id": "exec", "label": "â–¶", "kind": "exec" }],
                    "params": {}
                },
                {
                    "id": "move",
                    "type": "sprite_move",
                    "label": "Move Sprite",
                    "x": 120,
                    "y": 0,
                    "inputs": [{ "id": "exec", "label": "â–¶", "kind": "exec" }],
                    "outputs": [{ "id": "exec", "label": "â–¶", "kind": "exec" }],
                    "params": { "target": "player", "dx": 2, "dy": -1 }
                },
                {
                    "id": "overlap",
                    "type": "condition_overlap",
                    "label": "On Overlap",
                    "x": 240,
                    "y": 0,
                    "inputs": [],
                    "outputs": [
                        { "id": "true", "label": "True â–¶", "kind": "exec" },
                        { "id": "false", "label": "False â–¶", "kind": "exec" }
                    ],
                    "params": { "a": "player", "b": "enemy" }
                },
                {
                    "id": "sound",
                    "type": "action_sound",
                    "label": "Play Sound",
                    "x": 360,
                    "y": 0,
                    "inputs": [{ "id": "exec", "label": "â–¶", "kind": "exec" }],
                    "outputs": [{ "id": "exec", "label": "â–¶", "kind": "exec" }],
                    "params": { "sfx": "jump" }
                }
            ],
            "edges": [
                { "id": "edge_1", "fromNode": "start", "fromPort": "exec", "toNode": "move", "toPort": "exec" },
                { "id": "edge_2", "fromNode": "move", "fromPort": "exec", "toNode": "overlap", "toPort": "exec" },
                { "id": "edge_3", "fromNode": "overlap", "fromPort": "true", "toNode": "sound", "toPort": "exec" }
            ]
        })
        .to_string();

        let scene = Scene {
            scene_id: "main".to_string(),
            schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string()),
            display_name: Some("Main".to_string()),
            background_layers: Vec::new(),
            entities: vec![
                Entity {
                    entity_id: "player".to_string(),
                    display_name: None,
                    prefab: None,
                    transform: Transform { x: 16, y: 24 },
                    components: Components {
                        sprite: Some(SpriteComponent {
                            asset: "assets/sprites/player.png".to_string(),
                            frame_width: 16,
                            frame_height: 16,
                            pivot: None,
                            palette_slot: 0,
                            animations: std::collections::BTreeMap::new(),
                            priority: "foreground".to_string(),
                            meta_sprite: false,
                            commands: Vec::new(),
                        }),
                        collision: Some(crate::ugdm::components::CollisionComponent {
                            shape: "aabb".to_string(),
                            width: 16,
                            height: 16,
                            offset: None,
                            solid: true,
                            layer: Some("player".to_string()),
                            collides_with: vec!["enemy".to_string()],
                        }),
                        logic: Some(crate::ugdm::components::LogicComponent {
                            graph: Some(logic_graph),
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
                },
                Entity {
                    entity_id: "enemy".to_string(),
                    display_name: None,
                    prefab: None,
                    transform: Transform { x: 48, y: 24 },
                    components: Components {
                        sprite: Some(SpriteComponent {
                            asset: "assets/sprites/enemy.png".to_string(),
                            frame_width: 16,
                            frame_height: 16,
                            pivot: None,
                            palette_slot: 0,
                            animations: std::collections::BTreeMap::new(),
                            priority: "foreground".to_string(),
                            meta_sprite: false,
                            commands: Vec::new(),
                        }),
                        collision: Some(crate::ugdm::components::CollisionComponent {
                            shape: "aabb".to_string(),
                            width: 16,
                            height: 16,
                            offset: Some(crate::ugdm::components::CollisionOffset { x: 1, y: 2 }),
                            solid: true,
                            layer: Some("enemy".to_string()),
                            collides_with: vec!["player".to_string()],
                        }),
                        ..Components::default()
                    },
                },
            ],
            palettes: Vec::new(),
            retrofx: None,
            collision_map: None,
            layers: None,
        };

        let ast = generate_ast(&project, &scene);

        assert_eq!(ast.logic_scripts.len(), 1);
        assert_eq!(
            *semantic_op(&start_ops(&ast.logic_scripts[0].ops)[0]),
            LogicOp::MoveSprite {
                target_var: "spr_player".to_string(),
                dx: 2,
                dy: -1,
                face: false,
            }
        );

        let start_script = start_ops(&ast.logic_scripts[0].ops);
        let LogicOp::ConditionOverlap {
            left,
            right,
            if_true,
            if_false,
        } = semantic_op(&start_script[1])
        else {
            panic!("expected overlap condition");
        };

        assert_eq!(left.entity_id, "player");
        assert_eq!(right.entity_id, "enemy");
        assert_eq!(right.offset_x, 1);
        assert_eq!(right.offset_y, 2);
        assert!(matches!(
            left.position,
            LogicPositionSource::SpriteVar { ref var_name } if var_name == "spr_player"
        ));
        assert!(matches!(
            right.position,
            LogicPositionSource::SpriteVar { ref var_name } if var_name == "spr_enemy"
        ));
        assert_eq!(if_true.len(), 1);
        assert!(matches!(
            semantic_op(&if_true[0]),
            LogicOp::PlaySound { sfx } if sfx == "jump"
        ));
        assert!(if_false.is_empty());
    }

    #[test]
    fn event_start_runs_once_per_match_not_every_frame() {
        let project = Project {
            rds_version: "1.0".to_string(),
            schema_version: crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string(),
            name: "Start Once".to_string(),
            target: "megadrive".to_string(),
            resolution: Resolution {
                width: 320,
                height: 224,
            },
            fps: 60,
            palette_mode: "4x16".to_string(),
            entry_scene: "main".to_string(),
            build: None,
            settings: Default::default(),
            template_metadata: None,
        };
        let graph = json!({
            "version": 1,
            "nodes": [
                { "id": "start", "type": "event_start", "label": "Start", "x": 0, "y": 0, "params": {} },
                { "id": "reset", "type": "var_set", "label": "Reset", "x": 0, "y": 0, "params": { "var_name": "coins", "value": 0 } },
                { "id": "tick", "type": "event_update", "label": "Tick", "x": 0, "y": 0, "params": {} },
                { "id": "add", "type": "var_set", "label": "Add", "x": 0, "y": 0, "params": { "var_name": "frames", "value": 1 } }
            ],
            "edges": [
                { "id": "e1", "fromNode": "start", "fromPort": "exec", "toNode": "reset", "toPort": "exec" },
                { "id": "e2", "fromNode": "tick", "fromPort": "exec", "toNode": "add", "toPort": "exec" }
            ]
        })
        .to_string();
        let scene = Scene {
            scene_id: "main".to_string(),
            schema_version: None,
            display_name: None,
            background_layers: Vec::new(),
            entities: vec![Entity {
                entity_id: "host".to_string(),
                display_name: None,
                prefab: None,
                transform: Transform { x: 0, y: 0 },
                components: Components {
                    logic: Some(crate::ugdm::components::LogicComponent {
                        graph: Some(graph),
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
        };
        // AST real (sem o desembrulho dos testes): o script de inicio esta guardado.
        let ast = super::generate_ast(&project, &scene);
        let c = crate::compiler::sgdk_emitter::emit_sgdk(&ast, &project.name).main_c;
        let guard = c
            .lines()
            .find_map(|line| {
                line.trim()
                    .strip_prefix("if ((logic_var_rds_started_")
                    .map(|rest| rest.to_string())
            })
            .expect("start guard in the main loop");
        assert!(guard.ends_with("== 0)) {"), "{c}");
        let guard_at = c.find("if ((logic_var_rds_started_").unwrap();
        let block = &c[guard_at..];
        let block = &block[..block.find("\n        }").expect("end of guard block")];
        assert!(block.contains("logic_var_coins = 0;"), "{c}");
        assert!(!block.contains("logic_var_frames = 1;"), "{c}");
        // O tick continua sem guarda (roda a cada quadro).
        assert!(c.contains("logic_var_frames = 1;"), "{c}");
        assert_eq!(c.matches("logic_var_rds_started_").count(), 3, "{c}"); // declaracao, teste e marca

        // Grafos byte a byte iguais em entidades diferentes precisam de guardas distintas.
        // O AST real e o C emitido devem executar o inicio uma vez por instancia.
        let mut two_entities = scene.clone();
        let mut other = two_entities.entities[0].clone();
        other.entity_id = "other_host".to_string();
        two_entities.entities.push(other);
        let two_ast = super::generate_ast(&project, &two_entities);
        let two_c = crate::compiler::sgdk_emitter::emit_sgdk(&two_ast, &project.name).main_c;
        let guards: Vec<&str> = two_c
            .lines()
            .filter(|line| line.starts_with("static volatile s32 logic_var_rds_started_"))
            .collect();
        assert_eq!(guards.len(), 2, "{two_c}");
        assert_ne!(guards[0], guards[1], "guardas compartilhadas: {two_c}");
    }

    #[test]
    fn set_velocity_targets_the_physics_var_of_entities_sharing_a_sprite_asset() {
        // Duas entidades com o mesmo sprite: a segunda recebe `spr_<recurso>__<id>`.
        // O salto (set_velocity) precisa escrever na mesma variavel que a fisica le.
        let project = Project {
            rds_version: "1.0".to_string(),
            schema_version: crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string(),
            name: "Shared Sprite".to_string(),
            target: "megadrive".to_string(),
            resolution: Resolution {
                width: 320,
                height: 224,
            },
            fps: 60,
            palette_mode: "4x16".to_string(),
            entry_scene: "main".to_string(),
            build: None,
            settings: Default::default(),
            template_metadata: None,
        };
        let fox = |id: &str, graph: Option<String>| Entity {
            entity_id: id.to_string(),
            display_name: None,
            prefab: None,
            transform: Transform { x: 40, y: 96 },
            components: Components {
                sprite: Some(SpriteComponent {
                    asset: "assets/sprites/fox.png".to_string(),
                    frame_width: 16,
                    frame_height: 16,
                    pivot: None,
                    palette_slot: 0,
                    animations: std::collections::BTreeMap::new(),
                    priority: "foreground".to_string(),
                    meta_sprite: false,
                    commands: Vec::new(),
                }),
                physics: Some(crate::ugdm::components::PhysicsComponent {
                    gravity: true,
                    gravity_strength: 6,
                    max_velocity: None,
                    friction: 1,
                    bounce: 0,
                }),
                logic: graph.map(|graph| crate::ugdm::components::LogicComponent {
                    graph: Some(graph),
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
        };
        let jump = |target: &str, vy: i32| {
            json!({
                "version": 1,
                "nodes": [
                    { "id": "tick", "type": "event_update", "label": "Tick", "x": 0, "y": 0, "params": {} },
                    { "id": "press", "type": "input_pressed", "label": "Press", "x": 0, "y": 0, "params": { "pad": "JOY_1", "button": "BUTTON_B" } },
                    { "id": "ground", "type": "condition_on_ground", "label": "Grounded", "x": 0, "y": 0, "params": { "target": target } },
                    { "id": "jump", "type": "set_velocity", "label": "Jump", "x": 0, "y": 0, "params": { "target": target, "vx": 0, "vy": vy } }
                ],
                "edges": [
                    { "id": "e1", "fromNode": "tick", "fromPort": "exec", "toNode": "press", "toPort": "exec" },
                    { "id": "e2", "fromNode": "press", "fromPort": "exec", "toNode": "ground", "toPort": "exec" },
                    { "id": "e3", "fromNode": "ground", "fromPort": "true", "toNode": "jump", "toPort": "exec" }
                ]
            })
            .to_string()
        };
        let scene = Scene {
            scene_id: "main".to_string(),
            schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string()),
            display_name: None,
            background_layers: Vec::new(),
            entities: vec![fox("fox", None), fox("fox_2", Some(jump("fox_2", -40)))],
            palettes: Vec::new(),
            retrofx: None,
            collision_map: None,
            layers: None,
        };
        let emitted = crate::compiler::sgdk_emitter::emit_sgdk(
            &generate_ast(&project, &scene),
            &project.name,
        );
        let c = &emitted.main_c;
        // A fisica da segunda entidade usa a variavel de instancia...
        assert!(c.contains("spr_fox__fox_2_vel_y += 6;"), "{c}");
        // ...e o salto escreve nela, nao numa variavel orfa derivada do id.
        assert!(c.contains("spr_fox__fox_2_vel_y = -40;"), "{c}");
        assert!(!c.contains("spr_fox_2_vel_y"), "{c}");
        // A primeira entidade nao e afetada pelo salto da segunda.
        assert!(!c.contains("spr_fox_vel_y = -40;"), "{c}");
        // SNES traduz o apoio para o mesmo estado por entidade. Sem piso o flag
        // fica em zero; nao ha #error escondendo o no.
        let snes = crate::compiler::snes_emitter::emit_snes(
            &generate_ast(&project, &scene),
            &project.name,
        )
        .main_c;
        assert!(snes.contains("(spr_fox__fox_2_on_ground)"), "{snes}");
        assert!(
            snes.contains("spr_fox__fox_2_vel_y = logic_var_fox_2_vy;"),
            "{snes}"
        );
        assert!(
            !snes.contains("spr_fox_vel_y = logic_var_fox_2_vy;"),
            "{snes}"
        );
        assert!(
            !snes.contains("estado de apoio no chao nao existe"),
            "{snes}"
        );
        // O salto so ocorre com apoio da propria entidade: estado por entidade,
        // zerado a cada quadro pela fisica.
        assert!(c.contains("if ((spr_fox__fox_2_on_ground)) {"), "{c}");
        assert!(c.contains("static u8 spr_fox__fox_2_on_ground = 0;"), "{c}");
        assert!(c.contains("static u8 spr_fox_on_ground = 0;"), "{c}");
        assert!(c.contains("spr_fox__fox_2_on_ground = 0;\n"), "{c}");
        assert!(!c.contains("(spr_fox_on_ground)"), "{c}");

        // Com mapa de colisao: apoio = solido logo abaixo dos pes em todo quadro (nao so
        // no quadro do encaixe), para uma pressao de salto nunca cair num quadro "sem chao".
        let mut map = crate::ugdm::entities::CollisionMap::empty(8, 8, 40, 28);
        for col in 0..40 {
            map.data[26 * 40 + col] = 1;
        }
        let map_data = map.data.clone();
        let emit_with = |scene: &Scene| {
            crate::compiler::sgdk_emitter::emit_sgdk_with_collision(
                &generate_ast(&project, scene),
                &project.name,
                Some(&map_data),
            )
            .main_c
        };
        let mut floor_scene = scene.clone();
        floor_scene.collision_map = Some(map.clone());
        // Mapa + colisao: apoio = solido logo abaixo dos pes em todo quadro (nao so no
        // quadro do encaixe), para uma pressao de salto nunca cair num quadro "sem chao".
        let mut tile_scene = floor_scene.clone();
        for entity in &mut tile_scene.entities {
            entity.components.collision = Some(crate::ugdm::components::CollisionComponent {
                shape: "aabb".to_string(),
                width: 16,
                height: 16,
                offset: None,
                solid: true,
                layer: None,
                collides_with: vec!["ground".to_string()],
            });
        }
        let grounded = emit_with(&tile_scene);
        assert!(
            grounded.contains("|| rds_solid_at(spr_fox__fox_2_next_x + 8, spr_fox__fox_2_next_y + 16))) spr_fox__fox_2_on_ground = 1;"),
            "{grounded}"
        );
    }

    #[test]
    fn generate_ast_compiles_nocode_game_nodes_to_sgdk_c_without_stable_claim() {
        let project = Project {
            rds_version: "1.0".to_string(),
            schema_version: crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string(),
            name: "No Code SGDK".to_string(),
            target: "megadrive".to_string(),
            resolution: Resolution {
                width: 320,
                height: 224,
            },
            fps: 60,
            palette_mode: "4x16".to_string(),
            entry_scene: "main".to_string(),
            build: None,
            settings: Default::default(),
            template_metadata: None,
        };
        let mut animations = std::collections::BTreeMap::new();
        animations.insert(
            "idle".to_string(),
            AnimationDef {
                occurrence_ids: None,
                pose_alignment: Default::default(),
                pose_sockets: Default::default(),
                pose_code_drafts: Default::default(),
                frame_events: Vec::new(),
                frames: vec![0],
                fps: 6,
                looping: true,
                frame_durations: None,
                loop_start: None,
                mugen_frames: None,
                onion_skin: None,
                hitboxes: Vec::new(),
                occurrence_phases: None,
                aerial: false,
            },
        );
        animations.insert(
            "run".to_string(),
            AnimationDef {
                occurrence_ids: None,
                pose_alignment: Default::default(),
                pose_sockets: Default::default(),
                pose_code_drafts: Default::default(),
                frame_events: Vec::new(),
                frames: vec![1, 2, 3],
                fps: 12,
                looping: true,
                frame_durations: None,
                loop_start: None,
                mugen_frames: None,
                onion_skin: None,
                hitboxes: Vec::new(),
                occurrence_phases: None,
                aerial: false,
            },
        );
        let mut sfx = HashMap::new();
        sfx.insert("step".to_string(), "assets/audio/step.wav".to_string());
        sfx.insert("fire".to_string(), "assets/audio/fire.wav".to_string());
        let logic_graph = json!({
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

        let scene = Scene {
            scene_id: "main".to_string(),
            schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string()),
            display_name: Some("Main".to_string()),
            background_layers: Vec::new(),
            entities: vec![
                Entity {
                    entity_id: "world".to_string(),
                    display_name: None,
                    prefab: None,
                    transform: Transform { x: 0, y: 0 },
                    components: Components {
                        tilemap: Some(crate::ugdm::components::TilemapComponent {
                            pattern_height: None,
                            tileset: "assets/tilemaps/stage.png".to_string(),
                            map_width: 64,
                            map_height: 32,
                            scroll_x: 0,
                            scroll_y: 0,
                            cells: Vec::new(),
                            plane: None,
                            priority: false,
                            priority_regions: Vec::new(),
                        }),
                        ..Components::default()
                    },
                },
                Entity {
                    entity_id: "player".to_string(),
                    display_name: None,
                    prefab: None,
                    transform: Transform { x: 40, y: 96 },
                    components: Components {
                        sprite: Some(SpriteComponent {
                            asset: "assets/sprites/player.png".to_string(),
                            frame_width: 16,
                            frame_height: 16,
                            pivot: None,
                            palette_slot: 0,
                            animations: animations.clone(),
                            priority: "foreground".to_string(),
                            meta_sprite: false,
                            commands: Vec::new(),
                        }),
                        input: Some(crate::ugdm::components::InputComponent {
                            device: "joypad_1".to_string(),
                            mapping: std::collections::BTreeMap::new(),
                        }),
                        audio: Some(crate::ugdm::components::AudioComponent { sfx, bgm: None }),
                        logic: Some(crate::ugdm::components::LogicComponent {
                            graph: Some(logic_graph.to_string()),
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
                },
                Entity {
                    entity_id: "enemy".to_string(),
                    display_name: None,
                    prefab: None,
                    transform: Transform { x: 160, y: 96 },
                    components: Components {
                        sprite: Some(SpriteComponent {
                            asset: "assets/sprites/enemy.png".to_string(),
                            frame_width: 16,
                            frame_height: 16,
                            pivot: None,
                            palette_slot: 1,
                            animations,
                            priority: "foreground".to_string(),
                            meta_sprite: false,
                            commands: Vec::new(),
                        }),
                        ..Components::default()
                    },
                },
            ],
            palettes: Vec::new(),
            retrofx: None,
            collision_map: None,
            layers: None,
        };

        let ast = generate_ast(&project, &scene);
        let emitted = crate::compiler::sgdk_emitter::emit_sgdk(&ast, &project.name);

        assert!(emitted
            .main_c
            .contains("if ((JOY_readJoypad(JOY_1) & BUTTON_RIGHT)) {"));
        // input_pressed is a rising edge, not a held state.
        assert!(emitted.main_c.contains(
            "if (((JOY_readJoypad(JOY_1) & BUTTON_A) && !(rds_joy_prev_1 & BUTTON_A))) {"
        ));
        assert!(emitted.main_c.contains("static u16 rds_joy_prev_1 = 0;"));
        assert!(emitted
            .main_c
            .contains("rds_joy_prev_1 = JOY_readJoypad(JOY_1);\n        SYS_doVBlankProcess();"));
        assert!(emitted.main_c.contains("static s16 spr_player_x = "));
        assert!(emitted.main_c.contains("logic_var_player_vx = 2;"));
        assert!(emitted.main_c.contains("logic_var_player_vy = 0;"));
        assert!(emitted.main_c.contains("spr_player_x = 72;"));
        assert!(emitted.main_c.contains("spr_player_y = 96;"));
        assert!(emitted
            .main_c
            .contains("SPR_setPosition(spr_player, spr_player_x, spr_player_y);"));
        assert!(emitted.main_c.contains("SPR_setAnim(spr_player, 1);"));
        assert!(emitted
            .main_c
            .contains("s32 cx = (s32)(spr_player_x - 160);"));
        assert!(emitted.main_c.contains(", -rds_camera_x);"));
        assert!(emitted.main_c.contains(
            "#define SPR_setPosition(s, x, y) rds_camera_sprite_position((s), (x), (y))"
        ));
        assert!(emitted.main_c.contains(
            "VDP_setTileMapXY(BG_A, TILE_ATTR_FULL(PAL0, FALSE, FALSE, FALSE, 12), 3, 14);"
        ));
        assert!(emitted
            .main_c
            .contains("// Hardware budget check: VRAM 64KB, sprites 80, sprites/scanline 20"));
        assert!(emitted
            .main_c
            .contains("SPR_setPosition(spr_enemy, 200, 96);"));
        assert!(emitted
            .main_c
            .contains("SPR_setVisibility(spr_enemy, VISIBLE);"));
        assert!(emitted
            .main_c
            .contains("XGM_startPlayPCM(SFX_STEP, 1, SOUND_PCM_CH2);"));
        assert!(emitted
            .main_c
            .contains("XGM_startPlayPCM(SFX_FIRE, 1, SOUND_PCM_CH2);"));
        assert!(emitted
            .main_c
            .contains("SPR_setVisibility(spr_enemy, HIDDEN);"));
        assert!(emitted
            .resources_res
            .contains("WAV step \"assets/audio/step.wav\" XGM"));
        assert!(emitted
            .resources_res
            .contains("WAV fire \"assets/audio/fire.wav\" XGM"));
    }

    #[test]
    fn generate_ast_with_prefabs_uses_inherited_prefab_components() {
        let project_dir = fixture_dir("prefab_dummy");
        let project = load_project(&project_dir).expect("load prefab fixture");
        let scene = load_scene(&project_dir, &project.entry_scene).expect("load prefab scene");

        let ast = generate_ast_with_prefabs(&project_dir, &project, &scene)
            .expect("generate ast with prefabs");

        assert!(ast.sprite_assets.iter().any(|asset| {
            asset.resource_name == "hero_instance" && asset.asset_path == "assets/sprites/hero.png"
        }));
        assert!(ast.nodes.iter().any(|node| matches!(
            node,
            AstNode::SpawnSprite { resource_name, x, y, .. }
                if resource_name == "hero_instance" && *x == 48 && *y == 80
        )));
    }

    #[test]
    fn generate_ast_compiles_fsm_builder_into_state_machine_logic() {
        let project = Project {
            rds_version: "1.0".to_string(),
            schema_version: crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string(),
            name: "FSM Demo".to_string(),
            target: "megadrive".to_string(),
            resolution: Resolution {
                width: 320,
                height: 224,
            },
            fps: 60,
            palette_mode: "4x16".to_string(),
            entry_scene: "main".to_string(),
            build: None,
            settings: Default::default(),
            template_metadata: None,
        };
        let logic_graph = json!({
            "version": 1,
            "nodes": [
                { "id": "idle", "type": "fsm_state", "label": "Idle", "x": 0, "y": 0, "inputs": [], "outputs": [], "params": { "state_name": "idle", "initial": 1 } },
                { "id": "run", "type": "fsm_state", "label": "Run", "x": 200, "y": 0, "inputs": [], "outputs": [], "params": { "state_name": "run", "initial": 0 } },
                { "id": "speed", "type": "var_get", "label": "Speed", "x": 100, "y": 120, "inputs": [], "outputs": [], "params": { "var_name": "speed" } },
                { "id": "idle_to_run", "type": "fsm_transition", "label": "Go Run", "x": 80, "y": 0, "inputs": [], "outputs": [], "params": { "target_state": "run" } },
                { "id": "run_to_idle", "type": "fsm_transition", "label": "Go Idle", "x": 280, "y": 0, "inputs": [], "outputs": [], "params": { "target_state": "idle" } },
                { "id": "move", "type": "sprite_move", "label": "Move", "x": 360, "y": 0, "inputs": [], "outputs": [], "params": { "target": "player", "dx": 2, "dy": 0 } }
            ],
            "edges": [
                { "id": "e1", "fromNode": "idle", "fromPort": "transitions", "toNode": "idle_to_run", "toPort": "exec" },
                { "id": "e2", "fromNode": "speed", "fromPort": "value", "toNode": "idle_to_run", "toPort": "condition" },
                { "id": "e3", "fromNode": "run", "fromPort": "exec", "toNode": "move", "toPort": "exec" },
                { "id": "e4", "fromNode": "run", "fromPort": "transitions", "toNode": "run_to_idle", "toPort": "exec" },
                { "id": "e5", "fromNode": "speed", "fromPort": "value", "toNode": "run_to_idle", "toPort": "condition" }
            ]
        });
        let scene = Scene {
            scene_id: "main".to_string(),
            schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string()),
            display_name: Some("Main".to_string()),
            background_layers: Vec::new(),
            entities: vec![Entity {
                entity_id: "player".to_string(),
                display_name: None,
                prefab: None,
                transform: Transform { x: 16, y: 24 },
                components: Components {
                    sprite: Some(SpriteComponent {
                        asset: "assets/sprites/player.png".to_string(),
                        frame_width: 16,
                        frame_height: 16,
                        pivot: None,
                        palette_slot: 0,
                        animations: std::collections::BTreeMap::new(),
                        priority: "foreground".to_string(),
                        meta_sprite: false,
                        commands: Vec::new(),
                    }),
                    logic: Some(crate::ugdm::components::LogicComponent {
                        graph: Some(logic_graph.to_string()),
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
        };

        let ast = generate_ast(&project, &scene);
        let state_machine = ast
            .logic_scripts
            .iter()
            .flat_map(|script| script.ops.iter())
            .find_map(|op| match semantic_op(op) {
                LogicOp::StateMachine {
                    machine_var,
                    states,
                } => Some((machine_var, states)),
                _ => None,
            })
            .expect("fsm graph should compile into a state machine");

        assert_eq!(state_machine.0, "fsm_state_player");
        assert_eq!(state_machine.1.len(), 2);
        assert_eq!(state_machine.1[0].state_name, "idle");
        assert_eq!(state_machine.1[1].state_name, "run");
        assert_eq!(state_machine.1[0].transitions[0].target_state, "run");
        assert_eq!(state_machine.1[1].transitions[0].target_state, "idle");
        assert_eq!(state_machine.1[1].body.len(), 1);
        assert!(matches!(
            semantic_op(&state_machine.1[1].body[0]),
            LogicOp::MoveSprite { target_var, dx: 2, dy: 0, .. } if target_var == "spr_player"
        ));
    }

    #[test]
    fn generate_ast_compiles_action_music_node_into_play_music_op() {
        let project = Project {
            rds_version: "1.0".to_string(),
            schema_version: crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string(),
            name: "Music Demo".to_string(),
            target: "megadrive".to_string(),
            resolution: Resolution {
                width: 320,
                height: 224,
            },
            fps: 60,
            palette_mode: "4x16".to_string(),
            entry_scene: "main".to_string(),
            build: None,
            settings: Default::default(),
            template_metadata: None,
        };
        let logic_graph = json!({
            "version": 1,
            "nodes": [
                { "id": "start", "type": "event_start", "label": "Start", "x": 0, "y": 0, "inputs": [], "outputs": [], "params": {} },
                { "id": "play", "type": "action_music", "label": "Play", "x": 0, "y": 0, "inputs": [], "outputs": [], "params": { "action": "play", "track": "stage_theme", "fade_ms": 750 } },
                { "id": "stop", "type": "action_music", "label": "Stop", "x": 0, "y": 0, "inputs": [], "outputs": [], "params": { "action": "stop" } }
            ],
            "edges": [
                { "id": "e1", "fromNode": "start", "fromPort": "exec", "toNode": "play", "toPort": "exec" },
                { "id": "e2", "fromNode": "play", "fromPort": "exec", "toNode": "stop", "toPort": "exec" }
            ]
        });
        let scene = Scene {
            scene_id: "main".to_string(),
            schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string()),
            display_name: Some("Main".to_string()),
            background_layers: Vec::new(),
            entities: vec![Entity {
                entity_id: "player".to_string(),
                display_name: None,
                prefab: None,
                transform: Transform { x: 16, y: 24 },
                components: Components {
                    sprite: Some(SpriteComponent {
                        asset: "assets/sprites/player.png".to_string(),
                        frame_width: 16,
                        frame_height: 16,
                        pivot: None,
                        palette_slot: 0,
                        animations: std::collections::BTreeMap::new(),
                        priority: "foreground".to_string(),
                        meta_sprite: false,
                        commands: Vec::new(),
                    }),
                    logic: Some(crate::ugdm::components::LogicComponent {
                        graph: Some(logic_graph.to_string()),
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
        };

        let ast = generate_ast(&project, &scene);
        let music_ops: Vec<(&String, &String)> = ast
            .logic_scripts
            .iter()
            .flat_map(|script| script.ops.iter())
            .filter_map(|op| match semantic_op(op) {
                LogicOp::PlayMusic { action, track, .. } => Some((action, track)),
                _ => None,
            })
            .collect();

        // The "play" node keeps its explicit track; the "stop" node falls back to
        // the canonical default track ("bgm") since none was provided.
        assert!(music_ops
            .iter()
            .any(|(action, track)| action.as_str() == "play" && track.as_str() == "stage_theme"));
        assert!(music_ops
            .iter()
            .any(|(action, track)| action.as_str() == "stop" && track.as_str() == "bgm"));
    }

    #[test]
    fn generate_ast_compiles_flow_nodes_into_runtime_loops() {
        let project = Project {
            rds_version: "1.0".to_string(),
            schema_version: crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string(),
            name: "Flow Demo".to_string(),
            target: "megadrive".to_string(),
            resolution: Resolution {
                width: 320,
                height: 224,
            },
            fps: 60,
            palette_mode: "4x16".to_string(),
            entry_scene: "main".to_string(),
            build: None,
            settings: Default::default(),
            template_metadata: None,
        };
        let logic_graph = json!({
            "version": 1,
            "nodes": [
                { "id": "start", "type": "event_start", "label": "Start", "x": 0, "y": 0, "inputs": [], "outputs": [], "params": {} },
                { "id": "speed", "type": "var_get", "label": "Speed", "x": 0, "y": 0, "inputs": [], "outputs": [], "params": { "var_name": "speed" } },
                { "id": "if_node", "type": "flow_if", "label": "If", "x": 0, "y": 0, "inputs": [], "outputs": [], "params": {} },
                { "id": "while_node", "type": "flow_while", "label": "While", "x": 0, "y": 0, "inputs": [], "outputs": [], "params": {} },
                { "id": "for_node", "type": "flow_for", "label": "For", "x": 0, "y": 0, "inputs": [], "outputs": [], "params": { "var_name": "idx", "count": 3 } },
                { "id": "move", "type": "sprite_move", "label": "Move", "x": 0, "y": 0, "inputs": [], "outputs": [], "params": { "target": "player", "dx": 1, "dy": 0 } },
                { "id": "sound", "type": "action_sound", "label": "Sound", "x": 0, "y": 0, "inputs": [], "outputs": [], "params": { "sfx": "jump" } }
            ],
            "edges": [
                { "id": "e1", "fromNode": "start", "fromPort": "exec", "toNode": "if_node", "toPort": "exec" },
                { "id": "e2", "fromNode": "speed", "fromPort": "value", "toNode": "if_node", "toPort": "condition" },
                { "id": "e3", "fromNode": "if_node", "fromPort": "true", "toNode": "while_node", "toPort": "exec" },
                { "id": "e4", "fromNode": "speed", "fromPort": "value", "toNode": "while_node", "toPort": "condition" },
                { "id": "e5", "fromNode": "while_node", "fromPort": "body", "toNode": "move", "toPort": "exec" },
                { "id": "e6", "fromNode": "while_node", "fromPort": "done", "toNode": "for_node", "toPort": "exec" },
                { "id": "e7", "fromNode": "for_node", "fromPort": "body", "toNode": "sound", "toPort": "exec" }
            ]
        });
        let scene = Scene {
            scene_id: "main".to_string(),
            schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string()),
            display_name: Some("Main".to_string()),
            background_layers: Vec::new(),
            entities: vec![Entity {
                entity_id: "player".to_string(),
                display_name: None,
                prefab: None,
                transform: Transform { x: 16, y: 24 },
                components: Components {
                    sprite: Some(SpriteComponent {
                        asset: "assets/sprites/player.png".to_string(),
                        frame_width: 16,
                        frame_height: 16,
                        pivot: None,
                        palette_slot: 0,
                        animations: std::collections::BTreeMap::new(),
                        priority: "foreground".to_string(),
                        meta_sprite: false,
                        commands: Vec::new(),
                    }),
                    logic: Some(crate::ugdm::components::LogicComponent {
                        graph: Some(logic_graph.to_string()),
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
        };

        let ast = generate_ast(&project, &scene);
        let ops = &start_ops(&ast.logic_scripts[0].ops);

        assert!(matches!(
            semantic_op(&ops[0]),
            LogicOp::ConditionBool { .. }
        ));
        assert!(matches!(
            semantic_op(&ops[0]),
            LogicOp::ConditionBool { if_true, .. }
                if matches!(semantic_op(&if_true[0]), LogicOp::WhileLoop { .. })
        ));
    }

    #[test]
    fn generate_ast_compiles_timeline_sequence_into_counter_slots() {
        let project = Project {
            rds_version: "1.0".to_string(),
            schema_version: crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string(),
            name: "Timeline Demo".to_string(),
            target: "megadrive".to_string(),
            resolution: Resolution {
                width: 320,
                height: 224,
            },
            fps: 60,
            palette_mode: "4x16".to_string(),
            entry_scene: "main".to_string(),
            build: None,
            settings: Default::default(),
            template_metadata: None,
        };
        let logic_graph = json!({
            "version": 1,
            "nodes": [
                { "id": "start", "type": "event_start", "label": "Start", "x": 0, "y": 0, "inputs": [], "outputs": [], "params": {} },
                { "id": "timeline", "type": "timeline_sequence", "label": "Timeline", "x": 0, "y": 0, "inputs": [], "outputs": [], "params": {
                    "timeline_name": "intro",
                    "slot_0_delay": 15,
                    "slot_1_delay": 30,
                    "slot_2_delay": 45
                }},
                { "id": "move", "type": "sprite_move", "label": "Move", "x": 0, "y": 0, "inputs": [], "outputs": [], "params": { "target": "player", "dx": 2, "dy": 0 } },
                { "id": "sound", "type": "action_sound", "label": "Sound", "x": 0, "y": 0, "inputs": [], "outputs": [], "params": { "sfx": "jump" } }
            ],
            "edges": [
                { "id": "e1", "fromNode": "start", "fromPort": "exec", "toNode": "timeline", "toPort": "exec" },
                { "id": "e2", "fromNode": "timeline", "fromPort": "slot_0", "toNode": "move", "toPort": "exec" },
                { "id": "e3", "fromNode": "timeline", "fromPort": "slot_1", "toNode": "sound", "toPort": "exec" }
            ]
        });
        let scene = Scene {
            scene_id: "main".to_string(),
            schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string()),
            display_name: Some("Main".to_string()),
            background_layers: Vec::new(),
            entities: vec![Entity {
                entity_id: "player".to_string(),
                display_name: None,
                prefab: None,
                transform: Transform { x: 16, y: 24 },
                components: Components {
                    sprite: Some(SpriteComponent {
                        asset: "assets/sprites/player.png".to_string(),
                        frame_width: 16,
                        frame_height: 16,
                        pivot: None,
                        palette_slot: 0,
                        animations: std::collections::BTreeMap::new(),
                        priority: "foreground".to_string(),
                        meta_sprite: false,
                        commands: Vec::new(),
                    }),
                    logic: Some(crate::ugdm::components::LogicComponent {
                        graph: Some(logic_graph.to_string()),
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
        };

        let ast = generate_ast(&project, &scene);
        let timeline = ast
            .logic_scripts
            .iter()
            .flat_map(|script| script.ops.iter())
            .find_map(|op| match semantic_op(op) {
                LogicOp::TimelineSequence {
                    counter_var, slots, ..
                } => Some((counter_var, slots)),
                _ => None,
            })
            .expect("timeline graph should compile into timeline op");

        assert_eq!(timeline.0, "timeline_intro");
        assert_eq!(timeline.1.len(), 2);
        assert_eq!(timeline.1[0].delay_frames, 15);
        assert!(matches!(
            semantic_op(&timeline.1[0].actions[0]),
            LogicOp::MoveSprite { .. }
        ));
        assert_eq!(timeline.1[1].delay_frames, 30);
        assert!(matches!(
            semantic_op(&timeline.1[1].actions[0]),
            LogicOp::PlaySound { .. }
        ));
    }

    #[test]
    fn generate_ast_compiles_hardware_event_nodes_into_event_scripts() {
        let project = Project {
            rds_version: "1.0".to_string(),
            schema_version: crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string(),
            name: "Event Demo".to_string(),
            target: "megadrive".to_string(),
            resolution: Resolution {
                width: 320,
                height: 224,
            },
            fps: 60,
            palette_mode: "4x16".to_string(),
            entry_scene: "main".to_string(),
            build: None,
            settings: Default::default(),
            template_metadata: None,
        };
        let logic_graph = json!({
            "version": 1,
            "nodes": [
                { "id": "vblank", "type": "event_vblank", "label": "VBlank", "x": 0, "y": 0, "inputs": [], "outputs": [], "params": {} },
                { "id": "hblank", "type": "event_hblank", "label": "HBlank", "x": 0, "y": 0, "inputs": [], "outputs": [], "params": {} },
                { "id": "dma_done", "type": "event_dma_done", "label": "DMA", "x": 0, "y": 0, "inputs": [], "outputs": [], "params": {} },
                { "id": "move", "type": "sprite_move", "label": "Move", "x": 0, "y": 0, "inputs": [], "outputs": [], "params": { "target": "player", "dx": 1, "dy": 0 } },
                { "id": "sound", "type": "action_sound", "label": "Sound", "x": 0, "y": 0, "inputs": [], "outputs": [], "params": { "sfx": "jump" } }
            ],
            "edges": [
                { "id": "e1", "fromNode": "vblank", "fromPort": "exec", "toNode": "move", "toPort": "exec" },
                { "id": "e2", "fromNode": "hblank", "fromPort": "exec", "toNode": "sound", "toPort": "exec" }
            ]
        });
        let scene = Scene {
            scene_id: "main".to_string(),
            schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string()),
            display_name: Some("Main".to_string()),
            background_layers: Vec::new(),
            entities: vec![Entity {
                entity_id: "player".to_string(),
                display_name: None,
                prefab: None,
                transform: Transform { x: 16, y: 24 },
                components: Components {
                    sprite: Some(SpriteComponent {
                        asset: "assets/sprites/player.png".to_string(),
                        frame_width: 16,
                        frame_height: 16,
                        pivot: None,
                        palette_slot: 0,
                        animations: std::collections::BTreeMap::new(),
                        priority: "foreground".to_string(),
                        meta_sprite: false,
                        commands: Vec::new(),
                    }),
                    logic: Some(crate::ugdm::components::LogicComponent {
                        graph: Some(logic_graph.to_string()),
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
        };

        let ast = generate_ast(&project, &scene);
        let events = ast
            .logic_scripts
            .iter()
            .filter_map(|script| script.ops.first())
            .filter_map(|op| match semantic_op(op) {
                LogicOp::HardwareEvent { event, ops } => Some((event, ops)),
                _ => None,
            })
            .collect::<Vec<_>>();

        assert_eq!(events.len(), 3);
        assert!(matches!(
            events[0].0,
            HardwareEventKind::VBlank | HardwareEventKind::HBlank | HardwareEventKind::DmaDone
        ));
        assert!(events
            .iter()
            .any(|(event, ops)| matches!(event, HardwareEventKind::VBlank)
                && matches!(semantic_op(&ops[0]), LogicOp::MoveSprite { .. })));
        assert!(events
            .iter()
            .any(|(event, ops)| matches!(event, HardwareEventKind::HBlank)
                && matches!(semantic_op(&ops[0]), LogicOp::PlaySound { .. })));
    }

    // ── Step 1: AnimationDef roundtrip proof ────────────────────────────────

    #[test]
    fn multiframe_sprite_animations_produce_correct_ast_sprite_assets() {
        let mut animations = std::collections::BTreeMap::new();
        animations.insert(
            "idle".to_string(),
            AnimationDef {
                occurrence_ids: None,
                pose_alignment: Default::default(),
                pose_sockets: Default::default(),
                pose_code_drafts: Default::default(),
                frame_events: Vec::new(),
                frames: vec![0, 1],
                fps: 8,
                looping: true,
                frame_durations: None,
                loop_start: None,
                mugen_frames: None,
                onion_skin: None,
                hitboxes: Vec::new(),
                occurrence_phases: None,
                aerial: false,
            },
        );
        animations.insert(
            "run".to_string(),
            AnimationDef {
                occurrence_ids: None,
                pose_alignment: Default::default(),
                pose_sockets: Default::default(),
                pose_code_drafts: Default::default(),
                frame_events: Vec::new(),
                frames: vec![2, 3],
                fps: 15,
                looping: true,
                frame_durations: None,
                loop_start: None,
                mugen_frames: None,
                onion_skin: None,
                hitboxes: Vec::new(),
                occurrence_phases: None,
                aerial: false,
            },
        );

        let project = Project {
            rds_version: "1.0".to_string(),
            schema_version: crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string(),
            name: "AnimTest".to_string(),
            target: "megadrive".to_string(),
            resolution: Resolution {
                width: 320,
                height: 224,
            },
            fps: 60,
            palette_mode: "4x16".to_string(),
            entry_scene: "main".to_string(),
            build: None,
            settings: Default::default(),
            template_metadata: None,
        };
        let scene = Scene {
            scene_id: "main".to_string(),
            schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string()),
            display_name: Some("Main".to_string()),
            background_layers: Vec::new(),
            entities: vec![Entity {
                entity_id: "hero".to_string(),
                display_name: Some("Hero".to_string()),
                prefab: None,
                transform: Transform { x: 16, y: 24 },
                components: Components {
                    hud: None,
                    path: None,
                    pose_attachment: None,
                    sprite: Some(SpriteComponent {
                        asset: "assets/sprites/hero.png".to_string(),
                        frame_width: 16,
                        frame_height: 16,
                        pivot: None,
                        palette_slot: 0,
                        animations,
                        priority: "foreground".to_string(),
                        meta_sprite: false,
                        commands: Vec::new(),
                    }),
                    collision: None,
                    input: None,
                    physics: None,
                    audio: None,
                    logic: None,
                    camera: None,
                    tilemap: None,
                },
            }],
            palettes: Vec::new(),
            retrofx: None,
            collision_map: None,
            layers: None,
        };

        let ast = generate_ast(&project, &scene);

        // Verify sprite asset has 2 named animations sorted alphabetically
        assert_eq!(ast.sprite_assets.len(), 1);
        let asset = &ast.sprite_assets[0];
        assert_eq!(asset.resource_name, "hero");
        assert_eq!(asset.animations.len(), 2);
        assert_eq!(asset.animations[0].name, "idle");
        assert_eq!(asset.animations[0].frames, vec![0, 1]);
        assert!(asset.animations[0].looping);
        assert_eq!(asset.animations[1].name, "run");
        assert_eq!(asset.animations[1].frames, vec![2, 3]);
        assert!(asset.animations[1].looping);

        // frame_time: 60fps project / 8fps anim = 8, 60/15 = 4
        assert_eq!(asset.animations[0].frame_time, 8);
        assert_eq!(asset.animations[1].frame_time, 4);

        // Default animation is the first alphabetically (idle)
        assert!(asset.default_animation.is_some());
        assert_eq!(asset.default_animation.as_ref().unwrap().name, "idle");

        // SetAnimation node exists in the AST
        assert!(ast.nodes.iter().any(|node| matches!(
            node,
            AstNode::SetAnimation { var_name, .. } if var_name == "spr_hero"
        )));
    }

    // ── Regressao A-01: operador de logic_math nao pode virar outro operador ──
    //
    // O subset local (`nodeEngine.ts`) avalia `%` como resto e trata divisao por
    // zero como 0. O caminho canonico NodeGraph -> IR -> C precisa concordar ou
    // bloquear; o que nao pode acontecer e traduzir silenciosamente para um
    // operador diferente. Precedente de contrato: `input_command` emite
    // `#error` para tokens fora do subset em vez de gerar codigo aproximado.

    fn math_probe_project() -> Project {
        Project {
            rds_version: "1.0".to_string(),
            schema_version: crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string(),
            name: "Math Operator Regression".to_string(),
            target: "megadrive".to_string(),
            resolution: Resolution {
                width: 320,
                height: 224,
            },
            fps: 60,
            palette_mode: "4x16".to_string(),
            entry_scene: "main".to_string(),
            build: None,
            settings: Default::default(),
            template_metadata: None,
        }
    }

    fn math_probe_scene(graph: serde_json::Value) -> Scene {
        Scene {
            scene_id: "main".to_string(),
            schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string()),
            display_name: Some("Main".to_string()),
            background_layers: Vec::new(),
            entities: vec![Entity {
                entity_id: "player".to_string(),
                display_name: None,
                prefab: None,
                transform: Transform { x: 16, y: 24 },
                components: Components {
                    logic: Some(crate::ugdm::components::LogicComponent {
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

    /// `score = score <operator> divisor`, com a porta `b` opcionalmente ligada.
    /// Sem a aresta `b`, `resolve_math_expr_from_input` cai no default literal 0.
    fn math_probe_graph(operator: &str, wire_b: bool) -> serde_json::Value {
        let mut edges = vec![
            json!({ "id": "x1", "fromNode": "start", "fromPort": "exec", "toNode": "set_v", "toPort": "exec" }),
            json!({ "id": "d1", "fromNode": "get_a", "fromPort": "value", "toNode": "math", "toPort": "a" }),
            json!({ "id": "d2", "fromNode": "math", "fromPort": "value", "toNode": "set_v", "toPort": "value" }),
        ];
        if wire_b {
            edges.push(
                json!({ "id": "d3", "fromNode": "get_b", "fromPort": "value", "toNode": "math", "toPort": "b" }),
            );
        }
        json!({
            "version": 1,
            "nodes": [
                { "id": "start", "type": "event_start", "label": "On Start", "x": 0, "y": 0, "inputs": [], "outputs": [], "params": {} },
                { "id": "get_a", "type": "var_get", "label": "Score", "x": 0, "y": 0, "inputs": [], "outputs": [], "params": { "var_name": "score" } },
                { "id": "get_b", "type": "var_get", "label": "Divisor", "x": 0, "y": 0, "inputs": [], "outputs": [], "params": { "var_name": "divisor" } },
                { "id": "math", "type": "logic_math", "label": "Math Exp", "x": 0, "y": 0, "inputs": [], "outputs": [], "params": { "operator": operator } },
                { "id": "set_v", "type": "var_set", "label": "Set Score", "x": 0, "y": 0, "inputs": [], "outputs": [], "params": { "var_name": "score" } }
            ],
            "edges": edges
        })
    }

    /// Retorna o C emitido para MD e SNES a partir do mesmo grafo.
    fn math_probe_emitted_c(operator: &str, wire_b: bool) -> (String, String) {
        let ast = generate_ast(
            &math_probe_project(),
            &math_probe_scene(math_probe_graph(operator, wire_b)),
        );
        (
            crate::compiler::sgdk_emitter::emit_sgdk(&ast, "math_probe").main_c,
            crate::compiler::snes_emitter::emit_snes(&ast, "math_probe").main_c,
        )
    }

    #[test]
    fn ordered_transitions_compile_once_and_keep_the_final_fallback() {
        let mut graph = json!({
            "nodes":[
                {"id":"state","type":"fsm_state","params":{"state_name":"idle","initial":1}},
                {"id":"first","type":"fsm_transition","params":{"target_state":"idle"}},
                {"id":"second","type":"fsm_transition","params":{"target_state":"idle"}},
                {"id":"fallback","type":"var_set","params":{"var_name":"miss","value":7}}
            ],
            "edges":[
                {"fromNode":"state","fromPort":"transitions","toNode":"first","toPort":"exec"},
                {"fromNode":"first","fromPort":"next","toNode":"second","toPort":"exec"},
                {"fromNode":"second","fromPort":"next","toNode":"fallback","toPort":"exec"}
            ]
        });
        let compile = |graph| super::generate_ast(&math_probe_project(), &math_probe_scene(graph));
        let ast = compile(graph.clone());
        let LogicOp::StateMachine { states, .. } = &ast.logic_scripts[0].ops[0] else {
            panic!("expected a state machine");
        };
        let rules = &states[0].transitions;
        assert_eq!(rules.len(), 2);
        assert!(rules[0].if_unmatched.is_empty());
        assert_eq!(rules[1].if_unmatched.len(), 1);
        assert!(
            matches!(semantic_op(&rules[1].if_unmatched[0]), LogicOp::SetVar { var_name, .. } if var_name == "miss")
        );
        for c in [
            crate::compiler::sgdk_emitter::emit_sgdk(&ast, "states").main_c,
            crate::compiler::snes_emitter::emit_snes(&ast, "states").main_c,
        ] {
            assert!(!c.contains("#error"));
            assert_eq!(c.matches("logic_var_miss = 7;").count(), 1);
        }
        graph["nodes"][3]["type"] = json!("missing_action");
        let invalid = compile(graph);
        assert!(
            crate::compiler::sgdk_emitter::emit_sgdk(&invalid, "invalid")
                .main_c
                .contains("#error")
        );
    }

    #[test]
    fn bounded_counter_preserves_start_limit_and_increment_in_both_emitters() {
        let scene = math_probe_scene(json!({
            "version":1,
            "nodes":[
                {"id":"start","type":"event_start"},
                {"id":"reset","type":"var_set","params":{"var_name":"ctr_tempo","value":2}},
                {"id":"tick","type":"event_update"},
                {"id":"read","type":"var_get","params":{"var_name":"ctr_tempo"}},
                {"id":"below","type":"condition_compare","params":{"operator":"<","b":8}},
                {"id":"add","type":"logic_math","params":{"operator":"+","b":1}},
                {"id":"write","type":"var_set","params":{"var_name":"ctr_tempo","value":0}}
            ],
            "edges":[
                {"fromNode":"start","fromPort":"exec","toNode":"reset","toPort":"exec"},
                {"fromNode":"tick","fromPort":"exec","toNode":"below","toPort":"exec"},
                {"fromNode":"read","fromPort":"value","toNode":"below","toPort":"a"},
                {"fromNode":"below","fromPort":"true","toNode":"write","toPort":"exec"},
                {"fromNode":"read","fromPort":"value","toNode":"add","toPort":"a"},
                {"fromNode":"add","fromPort":"value","toNode":"write","toPort":"value"}
            ]
        }));
        for target in ["megadrive", "snes"] {
            let mut project = math_probe_project();
            project.target = target.into();
            let ast = super::generate_ast(&project, &scene);
            let c = if target == "megadrive" {
                crate::compiler::sgdk_emitter::emit_sgdk(&ast, "counter").main_c
            } else {
                crate::compiler::snes_emitter::emit_snes(&ast, "counter").main_c
            };
            for fragment in [
                "logic_var_rds_started_",
                "logic_var_ctr_tempo = 2;",
                "logic_var_ctr_tempo < 8",
                "logic_var_ctr_tempo = (logic_var_ctr_tempo + 1);",
            ] {
                assert!(c.contains(fragment), "{target} missing {fragment}");
            }
        }
    }

    #[test]
    fn logic_math_unsupported_operator_blocks_instead_of_compiling_as_addition() {
        // `%` e avaliado pelo subset local mas nao existe no IR. Ele NAO pode
        // ser reescrito como `+`; deve bloquear o build com motivo explicito.
        for operator in ["%", "mod", "&", "<<"] {
            let (md, snes) = math_probe_emitted_c(operator, true);

            for (target, source) in [("megadrive", &md), ("snes", &snes)] {
                assert!(
                    !source.contains("(logic_var_score + logic_var_divisor)"),
                    "[{target}] operador {operator:?} foi compilado silenciosamente como adicao"
                );
                assert!(
                    source.contains("#error")
                        && source.contains(operator)
                        && source.to_lowercase().contains("logic_math"),
                    "[{target}] operador {operator:?} nao suportado deveria emitir #error com o \
                     motivo; nenhum bloqueio foi encontrado no C gerado"
                );
            }
        }
    }

    #[test]
    fn logic_math_division_by_literal_zero_blocks_instead_of_emitting_trap() {
        // Porta `b` desconectada resolve para literal 0. Emitir `(x / 0)` gera
        // trap de divisao por zero no 68000, enquanto o subset local promete 0.
        let (md, snes) = math_probe_emitted_c("/", false);

        for (target, source) in [("megadrive", &md), ("snes", &snes)] {
            assert!(
                !source.contains("/ 0)"),
                "[{target}] divisao por zero literal chegou ao C gerado"
            );
            assert!(
                source.contains("#error") && source.to_lowercase().contains("logic_math"),
                "[{target}] divisao por zero literal deveria bloquear o build com #error"
            );
        }
    }

    #[test]
    fn logic_math_supported_operators_remain_unchanged_and_deterministic() {
        // Guarda de nao-regressao: o subset suportado nao pode mudar de forma
        // nem deixar de ser deterministico entre execucoes.
        for (operator, rendered) in [
            ("+", "(logic_var_score + logic_var_divisor)"),
            ("-", "(logic_var_score - logic_var_divisor)"),
            ("*", "(logic_var_score * logic_var_divisor)"),
            ("/", "(logic_var_score / logic_var_divisor)"),
        ] {
            let (md, snes) = math_probe_emitted_c(operator, true);
            let (md_again, snes_again) = math_probe_emitted_c(operator, true);

            assert_eq!(
                md, md_again,
                "C do MD nao foi deterministico para {operator:?}"
            );
            assert_eq!(
                snes, snes_again,
                "C do SNES nao foi deterministico para {operator:?}"
            );

            for (target, source) in [("megadrive", &md), ("snes", &snes)] {
                assert!(
                    source.contains(rendered),
                    "[{target}] operador suportado {operator:?} deveria emitir {rendered}"
                );
                assert!(
                    !source.contains("#error"),
                    "[{target}] operador suportado {operator:?} nao pode bloquear o build"
                );
            }
        }
    }
}
