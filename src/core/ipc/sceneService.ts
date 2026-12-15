import { invoke } from "@tauri-apps/api/core";

// ── UGDM types (mirror of Rust structs) ───────────────────────────────────────

export interface Transform {
  x: number;
  y: number;
}

export interface PoseAlignment {
  /** Ponto marcado na célula original do atlas, em pixels. */
  anchor: Transform;
  /** Translação da ocorrência inteira, incluindo as caixas vinculadas. */
  offset: Transform;
}

export interface AnimationDef {
  frames: number[];
  fps: number;
  loop: boolean;
  /** Ticks de 1/60 s por ocorrência na ROM Mega Drive; -1 = parado no perfil MUGEN. */
  frame_durations?: number[];
  loop_start?: number;
  /** Presente so nas animacoes importadas de MUGEN; `duration` espelha `frame_durations`. */
  mugen_frames?: MugenAnimationFrame[];
  onion_skin?: SpriteAnimationOnionSkin;
  hitboxes?: SpriteAnimationHitbox[];
  /** Identidade estável por ocorrência (paralelo a `frames`); ausente em projetos antigos. */
  occurrence_ids?: string[];
  /** Pontos e deslocamentos por identidade de ocorrência. */
  pose_alignment?: Record<string, PoseAlignment>;
  /** Coordenada na célula original, por ocorrência e nome do encaixe. */
  pose_sockets?: Record<string, Array<{ name: string; point: Pivot }>>;
  /** Texto pendente do campo C por ocorrência. O compilador usa os ticks do modelo. */
  pose_code_drafts?: Record<string, string | null>;
  /** Eventos autorais ancorados em ocorrência + tick local. */
  frame_events?: FrameEvent[];
  /**
   * Fase de combate por ocorrência, paralela a `frames`.
   * `startup` | `active` | `recovery` ou `""` (slot ainda sem fase).
   * Ausente: a emissão de caixas de ataque permanece a de projetos antigos.
   */
  occurrence_phases?: string[];
  /** Movimento aéreo: o diagnóstico de base flutuando não se aplica. */
  aerial?: boolean;
}

export type FrameEventKind = "sound";

export interface FrameEvent {
  id: string;
  occurrence: string;
  /** Tick local na ocorrência (0 = primeiro tick visível), em 1/60 s. */
  tick: number;
  kind: FrameEventKind;
  /** Ação de SFX do `AudioComponent` da entidade. */
  sound?: string;
  /** `authored`: criado no editor, não convertido do CNS. */
  origin?: string;
}

export interface MugenAnimationFrame {
  group: number;
  image: number;
  axis?: Pivot | null;
  duration: number;
  flags?: string[];
  clsn1?: MugenCollisionBox[];
  clsn2?: MugenCollisionBox[];
  /** Caixas desta ocorrência editadas no Studio (autoral). */
  clsn_edited?: boolean;
}

/** Caixa relativa ao eixo do personagem, em pixels (convenção MUGEN: y negativo = acima do pé). */
export interface MugenCollisionBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface SpriteAnimationOnionSkin {
  enabled: boolean;
  previous: boolean;
  next: boolean;
  opacity: number;
}

export type SpriteAnimationHitboxKind = "attack" | "hurt" | "push" | "collision";

export interface SpriteAnimationHitbox {
  /** Image index used by Atlas. A pose-specific box also carries its occurrence. */
  frame: number;
  occurrence_id?: string;
  kind: SpriteAnimationHitboxKind;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Pivot {
  x: number;
  y: number;
}

export interface SpriteCommandStep {
  tokens: string[];
  display: string[];
}

export interface SpriteCommandBinding {
  id: string;
  display_name: string;
  notation: string;
  source: string;
  target_animation: string;
  max_frames: number;
  button_profile: string;
  unsupported_tokens?: string[];
  steps?: SpriteCommandStep[];
}

export interface SpriteComponent {
  asset: string;
  frame_width: number;
  frame_height: number;
  pivot?: Pivot;
  palette_slot?: number;
  animations?: Record<string, AnimationDef>;
  priority?: string;
  /** Experimental: SGDK ResComp decomposes meta-sprites automatically. */
  meta_sprite?: boolean;
  /** Experimental: command.dat input bindings for ArtStudio/NodeGraph bridge. */
  commands?: SpriteCommandBinding[];
}

export interface CollisionOffset {
  x: number;
  y: number;
}

export interface CollisionComponent {
  shape: string;
  width: number;
  height: number;
  offset?: CollisionOffset;
  solid?: boolean;
  layer?: string;
  collides_with?: string[];
}

export interface InputComponent {
  device: string;
  mapping: Record<string, string>;
}

export interface Velocity {
  x: number;
  y: number;
}

export interface PhysicsComponent {
  gravity?: boolean;
  gravity_strength?: number;
  max_velocity?: Velocity;
  friction?: number;
  bounce?: number;
}

export interface AudioComponent {
  sfx?: Record<string, string>;
  bgm?: string;
}

export interface LogicVariable {
  type: string;
  default: unknown;
  min?: number;
  max?: number;
}

export interface ImportedLogicSemantics {
  source?: string;
  gameplay_class?: string;
  entity_role?: string;
  confidence?: string;
  role_reason?: string;
  driver_functions?: string[];
  source_paths?: string[];
  audit_flags?: string[];
  extraction_kind?: string;
  converted_nodes_count?: number;
  bridge_count?: number;
  gap_count?: number;
  status?: string;
  states_detected?: number;
  transitions_detected?: number;
  blocking_gaps?: string[];
}

/**
 * Mirror de `ugdm::components::RecoveredRule` (Experimental).
 *
 * Bloque opaco para o backend: guardase e devolvese tal cal para que a
 * entidade poida reabrirse sen volver á ROM. Quen o interpreta e revalida a
 * identidade e a capa de interface (`core/nodegraph/rexGameplayScene.ts`).
 */
export interface RecoveredRule {
  version: number;
  profile_id: string;
  rom_path: string;
  rom_sha256: string;
  entry: number;
  exits: number[];
  blocks: [number, number][];
  operator: string;
  threshold_recovered: number;
  threshold_current: number;
  threshold_min: number;
  threshold_max: number;
  /** `graph_json` do núcleo, verbatim: nós, arestas e mapeamentos con bytes. */
  graph_json: string;
  limitations: string[];
}

export interface LogicComponent {
  graph?: string;
  graph_ref?: string | null;
  graph_origin?: "imported_ref" | "user_edited_ref" | "rom_recovered" | null;
  logic_hints?: string[];
  /** Caminhos no doador (ex. C) rastreados sem carregar AST no frontend. */
  external_source_refs?: string[];
  imported_semantics?: ImportedLogicSemantics | null;
  /** Experimental: regra de gameplay recuperada e persistida na escena. */
  recovered_rule?: RecoveredRule | null;
  variables?: Record<string, LogicVariable>;
}

export interface CameraComponent {
  follow_entity?: string;
  offset_x?: number;
  offset_y?: number;
  /** Absent = legacy behavior. Conversion is an explicit editor transaction. */
  visual?: VisualCameraConfig | null;
  patterns?: SavedCameraPattern[];
}

export type CameraPattern = "fixed" | "platformer" | "exploration" | "auto_horizontal" | "auto_vertical" | "rooms" | "beat_em_up" | "arena" | "sequence";
export interface CameraArea { x: number; y: number; width: number; height: number }
export interface CameraRoom { id: string; name: string; area: CameraArea; priority: number; smooth: boolean }
export interface CameraWaypoint { x: number; y: number; frames: number; wait: number }
export interface CameraParallax { entity_id: string; ratio_x: number; ratio_y: number }
export interface CameraAdvancedConfig {
  rooms: CameraRoom[];
  targets: string[];
  path: CameraWaypoint[];
  return_to_target: boolean;
  allow_backtracking: boolean;
  activation: CameraArea | null;
  priority: number;
  smooth_transition: boolean;
  parallax: CameraParallax[];
}
export interface SavedCameraPattern {
  id: string;
  name: string;
  config: VisualCameraConfig;
  offset_x: number;
  offset_y: number;
  x: number;
  y: number;
}
export interface VisualCameraConfig {
  version: 1;
  active: boolean;
  pattern: CameraPattern;
  anchor_x: number;
  anchor_y: number;
  screen_x: number;
  screen_y: number;
  horizontal: boolean;
  vertical: boolean;
  /** Integer response divisor: 1 = immediate. Frame rate follows the project. */
  response_x: number;
  response_y: number;
  dead_zone_x: number;
  dead_zone_y: number;
  look_ahead: number;
  max_speed: number;
  /** Signed pixels per second; runtime retains subpixel remainder. */
  speed: number;
  paused: boolean;
  bounds: CameraArea;
  advanced?: CameraAdvancedConfig;
}

export interface TilePriorityRegion {
  /** Coordenadas locais, em células de 8 px. A última região prevalece na sobreposição. */
  x: number;
  y: number;
  width: number;
  height: number;
  high: boolean;
}

export interface TilemapComponent {
  /** Height in the source atlas. The logical map cell stays 8 pixels tall. */
  pattern_height?: 8 | 16;
  tileset: string;
  map_width: number;
  map_height: number;
  scroll_x?: number;
  scroll_y?: number;
  /** Malha pintada por célula. Row-major, tamanho `map_width * map_height`.
   *  0 = vazio; >0 = índice do tile no tileset. Omisso em projetos importados. */
  cells?: number[];
  /** Plano do hardware (R5): "BG_A" frente, "BG_B" fundo; ausente = ordem automática. */
  plane?: "BG_A" | "BG_B" | null;
  /** Prioridade alta: o plano fica na frente de sprites de prioridade baixa. */
  priority?: boolean;
  priority_regions?: TilePriorityRegion[];
}

export interface Components {
  sprite?: SpriteComponent;
  collision?: CollisionComponent;
  input?: InputComponent;
  physics?: PhysicsComponent;
  audio?: AudioComponent;
  logic?: LogicComponent;
  camera?: CameraComponent;
  tilemap?: TilemapComponent;
  hud?: HudTextComponent | null;
  /** Trajeto autoral (Experimental, R5): retas entre pontos relativos ao início do objeto. */
  path?: PathComponent | null;
  pose_attachment?: PoseAttachment | null;
}

export interface PoseAttachment {
  actor: string;
  socket: string;
  offset: Pivot;
}

/** Texto de interface autoral (Experimental): grade de texto do destino, tiles de 8 px. */
export interface PathPoint {
  x: number;
  y: number;
  /** Quadros para CHEGAR a este ponto (no ponto 0, só o retorno do modo loop). */
  frames: number;
  /** Pausa ao chegar, em quadros. */
  wait: number;
  /** Controle da curva quadrática do segmento que chega a este ponto; ausente = reta. */
  curve?: { x: number; y: number } | null;
}

export interface PathComponent {
  mode: "once" | "loop" | "pingpong";
  points: PathPoint[];
  /** true (padrão): anda desde o início; false: espera o nó «Iniciar trajeto». */
  autostart?: boolean;
}

export interface HudTextComponent {
  column: number;
  row: number;
  label: string;
  value?: { kind: "strike_hp" | "logic_var"; source: string } | null;
  digits?: number;
  bar_tiles?: number;
}

export interface Entity {
  entity_id: string;
  display_name?: string | null;
  prefab?: string | null;
  transform: Transform;
  components: Components;
}

export interface ScrollSpeed {
  x: number;
  y: number;
}

export interface BackgroundLayer {
  layer_id: string;
  depth: number;
  tileset: string;
  scroll_speed?: ScrollSpeed;
  tilemap?: string;
}

export interface PaletteEntry {
  slot: number;
  colors: string[];
  /** Recurso do plano de paletas (sem id = paleta de referência do editor, formato anterior). */
  id?: string;
  name?: string;
  /** Banco fixado (reserva/compartilhamento explícito). */
  bank?: number;
  /** Entidades que usam este recurso em vez da paleta do próprio arquivo. */
  uses?: string[];
  origin?: string;
}

export interface RetroFXParallaxLayer {
  /** Mega Drive column scroll in units of two tiles. Absent for horizontal bands. */
  vertical_strip?: boolean;
  id: string;
  name: string;
  speed_x: number;
  speed_y: number;
  enabled: boolean;
}

export interface RetroFXRasterLine {
  id: string;
  scanline: number;
  offset_x: number;
  enabled: boolean;
}

export interface RetroFXWaveBand {
  entity_id: string;
  first_line: number;
  last_line: number;
  amplitude: number;
  wavelength: number;
  speed: number;
  phase: number;
}

export interface RetroFXConfig {
  /** Mega Drive. Ausente mantém o Plano A dos efeitos antigos. */
  scroll_entity_id?: string | null;
  parallax_layers: RetroFXParallaxLayer[];
  raster_lines: RetroFXRasterLine[];
  wave?: RetroFXWaveBand | null;
}

/** Camada de editor (schema 1.5.0+). Agrupa entidades por visibilidade e lock. */
export interface SceneLayer {
  /** Identificador único da camada (slug). */
  id: string;
  /** Nome exibido no painel de camadas. */
  name: string;
  /** Tipo da camada: "sprite" | "tile" | "background" | "object". */
  kind: string;
  /** Se false, entidades desta camada são omitidas do viewport. Padrão: true. */
  visible: boolean;
  /** Se true, bloqueia edição no viewport. Padrão: false. */
  locked: boolean;
  /** Ordem visual (z-order). Menor = mais atrás. */
  depth: number;
  /** IDs das entidades atribuídas a esta camada. */
  entity_ids: string[];
}

/** Mapa de colisão grid-based (schema 1.4.0+). */
export interface CollisionMap {
  /** Tamanho do tile em pixels (horizontal). Padrão: 8. */
  tile_width: number;
  /** Tamanho do tile em pixels (vertical). Padrão: 8. */
  tile_height: number;
  /** Número de tiles na horizontal. */
  width: number;
  /** Número de tiles na vertical. */
  height: number;
  /** Dados: 0 = livre, 1 = sólido. Tamanho = width * height. */
  data: number[];
  materials?: SurfaceMaterial[];
}

export interface SurfaceMaterial {
  name: string;
  friction: number;
  step_sound?: string;
  cells: number[];
}

export interface Scene {
  scene_id: string;
  schema_version?: string | null;
  display_name?: string | null;
  entities: Entity[];
  background_layers: BackgroundLayer[];
  /** Authoring projection of an installed SDCC round recipe. */
  sms_round_profile?: import("../smsFightScene").SmsRoundProfile;
  palettes?: PaletteEntry[];
  retrofx?: RetroFXConfig | null;
  /** Mapa de colisão grid-based (schema 1.4.0+). Null = sem mapa de colisão. */
  collision_map?: CollisionMap | null;
  /** Camadas de editor (schema 1.5.0+). Null = sem sistema de camadas. */
  layers?: SceneLayer[] | null;
}

export interface SceneInfo {
  path: string;
  scene_id: string;
  display_name: string;
  /** True for the project's entry scene (where "Testar projeto" starts). */
  is_entry?: boolean;
}

export interface LegacySgdkIndex {
  host_root: string;
  source_files: string[];
  header_files: string[];
  manifest_files: string[];
  resource_files: string[];
  output_files: string[];
}

export interface SceneDataResult {
  ok: boolean;
  error: string;
  scene_json: string;
  project_name: string;
  target: string;
  project_fps?: number | null;
  project_video_width?: number | null;
  project_video_height?: number | null;
  project_video_interlace?: number | null;
  scene_path: string;
  studio_context_json?: string | null;
  source_kind: string;
  legacy_sgdk_index?: LegacySgdkIndex | null;
}

export interface ResolveSceneResult {
  ok: boolean;
  error: string;
  scene_json: string;
  graphs?: Record<string, string>;
}

// ── IPC wrappers ──────────────────────────────────────────────────────────────

export function getSceneData(projectDir: string, scenePath?: string): Promise<SceneDataResult> {
  return invoke("get_scene_data", { projectDir, scenePath });
}

export function getReferenceTemplateComposition(projectDir: string, scenePath: string): Promise<Scene> {
  return invoke("get_reference_template_composition", { projectDir, scenePath });
}

export function sceneDraftStorage(projectDir: string, scenePath: string, operation: "read" | "write" | "remove", value: string | null = null, expected: string | null = null): Promise<string | null> {
  return invoke("scene_draft_storage", { projectDir, scenePath, operation, value, expected });
}

export function saveSceneData(
  projectDir: string,
  sceneJson: string,
  scenePath?: string,
  resolvedSceneJson?: string,
  expectedSceneJson?: string,
  expectedGraphs?: Record<string, string>,
  studioContextJson?: string,
): Promise<{ ok: boolean; message: string; scene_json?: string | null; conflict?: boolean; graphs?: Record<string, string> }> {
  return invoke("save_scene_data", { projectDir, sceneJson, scenePath, resolvedSceneJson, expectedSceneJson, expectedGraphs, studioContextJson });
}

export function listScenes(projectDir: string): Promise<SceneInfo[]> {
  return invoke("list_scenes", { projectDir });
}

/** Explicitly sets where the game starts. Opening a scene never changes it. */
export function setProjectEntryScene(projectDir: string, scenePath: string): Promise<string> {
  return invoke<string>("set_project_entry_scene", { projectDir, scenePath });
}

export function switchScene(projectDir: string, scenePath: string): Promise<SceneDataResult> {
  return invoke("switch_scene", { projectDir, scenePath });
}

export function createScene(projectDir: string, displayName?: string): Promise<SceneInfo> {
  return invoke("create_scene", { projectDir, displayName });
}

export function resolveScenePrefabs(
  projectDir: string,
  scene: Scene
): Promise<ResolveSceneResult> {
  return invoke("resolve_scene_prefabs", {
    projectDir,
    sceneJson: JSON.stringify(scene),
  });
}

export function parseSceneJson(sceneJson?: string | null): Scene | null {
  if (!sceneJson) {
    return null;
  }

  try {
    return JSON.parse(sceneJson) as Scene;
  } catch {
    return null;
  }
}

/** Parseia scene_json da SceneDataResult em um objeto Scene tipado. */
export function parseScene(result: SceneDataResult): Scene | null {
  if (!result.ok) return null;
  return parseSceneJson(result.scene_json);
}
