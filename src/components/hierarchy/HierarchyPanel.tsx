import { entityLockScopeKey } from "../../core/sceneComposition";
import { describeEntityEditLock, entityEditLock } from "../../core/sceneComposition";
import { loadShellPersona } from "../../core/surfaceRegistry";
import { useEffect, useMemo, useRef, useState } from "react";
import { chooseAndImportImage } from "../../core/sceneryImport";
import { createTilemapEntityFromAsset } from "../../core/editorEntityFactory";
import EmptyState from "../common/EmptyState";
import Icon, { type IconName } from "../common/Icon";
import Panel from "../common/Panel";
import SceneWorkspaceNotice from "../common/SceneWorkspaceNotice";
import { useEditorStore } from "../../core/store/editorStore";
import {
  createScene,
  getSceneData,
  listScenes,
  setProjectEntryScene,
  switchScene,
  type SceneInfo,
} from "../../core/ipc/sceneService";
import { hydrateSceneResult, persistActiveScene } from "../../core/scenePersistence";
import { listProjectAssets } from "../../core/ipc/toolsService";
import { pickDefaultSpriteAsset } from "../../core/editorEntityFactory";
import { classifyImageAssetInstantiation, createEntityFromProjectAsset } from "../../core/assetInstantiation";
import { getEntityDisplayName } from "../../core/entityDisplay";
import { resolveImportedEntityContext } from "../../core/importedEntityContext";
import {
  getWorkspaceEntityRole,
  resolveSceneWorkspaceContext,
} from "../../core/sceneWorkspaceContext";
import {
  buildTilemapAuthoringBrush,
  resolvePrimaryAuthoringSurface,
} from "../../core/entityAuthoring";
import { getEntityLogicImportSignal } from "../../core/sgdkLogicDiagnostics";
import type { Entity } from "../../core/ipc/sceneService";

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const TYPE_ICON: Record<string, IconName> = {
  sprite: "studio-art",
  tilemap: "tilemap",
  camera: "camera",
  audio: "music",
  layer: "layers",
  object: "square",
};

const GROUP_ORDER: string[] = ["camera", "sprite", "tilemap", "audio", "object"];

const GROUP_LABELS: Record<string, string> = {
  camera: "Câmeras",
  sprite: "Sprites",
  tilemap: "Cenários",
  audio: "Áudio",
  object: "Outros",
};

interface EntityGroup {
  type: string;
  entities: Entity[];
}

function tilemapPaintInfo(entity: {
  components?: { tilemap?: { map_width?: number; map_height?: number; cells?: number[] } };
}): { filled: number; total: number } | null {
  const tm = entity.components?.tilemap;
  if (!tm) return null;
  const total = (tm.map_width ?? 0) * (tm.map_height ?? 0);
  const filled = (tm.cells ?? []).reduce(
    (acc, v) => acc + ((v | 0) > 0 ? 1 : 0),
    0
  );
  return { filled, total };
}

function importedRoleBadgeClass(roleLabel: string | null): string {
  switch (roleLabel) {
    case "Jogador":
      return "border-[#89b4fa]/35 bg-[#89b4fa]/10 text-[#89b4fa]";
    case "Inimigo":
    case "Lutador":
    case "Projetil":
      return "border-[#f38ba8]/35 bg-[#f38ba8]/10 text-[#f38ba8]";
    case "Apoio":
    case "HUD / UI":
      return "border-[#a6e3a1]/35 bg-[#a6e3a1]/10 text-[#a6e3a1]";
    default:
      return "border-[#313244] bg-[#11111b] text-[#cdd6f4]";
  }
}

function importedRoleShortLabel(roleLabel: string | null): string {
  switch (roleLabel) {
    case "Jogador":
      return "PLR";
    case "Inimigo":
      return "ENM";
    case "Lutador":
      return "FGT";
    case "Projetil":
      return "PRJ";
    case "Apoio":
      return "SUP";
    case "HUD / UI":
      return "HUD";
    default:
      return "IMP";
  }
}

function importedEntityKindChip(entityType: string, roleLabel: string | null): string | null {
  if (entityType === "tilemap") return "Tilemap";
  if (entityType === "camera") return "Entrada";
  if (roleLabel === "Jogador") return "Driver";
  if (roleLabel === "Inimigo" || roleLabel === "Lutador" || roleLabel === "Projetil") return "Actor";
  if (roleLabel === "Apoio") return "Suporte";
  if (roleLabel === "HUD / UI") return "HUD";
  return null;
}

/** Project whose scene this panel last loaded from disk (survives remounts). */
let lastHydratedProjectDir: string | null = null;

export default function HierarchyPanel({
  onOpenProject,
}: {
  /** Acao real de abrir projeto (fluxo canonico do shell); habilita o CTA do estado vazio. */
  onOpenProject?: () => void;
} = {}) {
  const {
    selectedEntityId, setSelectedEntityId,
    activeProjectDir,
    activeTarget,
    activeScenePath,
    activeScene, setActiveScene,
    setActiveScenePath,
    projectSourceKind,
    projectLegacyIndex,
    addEntity, removeEntity,
    logMessage,
    setActiveWorkspace,
    setActiveViewportTab,
    setActiveTilemapId,
    setEditorMode,
    setActiveBrush,
  } = useEditorStore();
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [newName, setNewName] = useState("Entity");
  const [starterNotice, setStarterNotice] = useState("");
  useEffect(() => setStarterNotice(""), [activeProjectDir, activeScene?.scene_id]);
  const [isAdding, setIsAdding] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isLoadingScenes, setIsLoadingScenes] = useState(false);
  const [isSwitchingScene, setIsSwitchingScene] = useState(false);
  const [isCreatingScene, setIsCreatingScene] = useState(false);
  const [sceneItems, setSceneItems] = useState<SceneInfo[]>([]);
  const [filterText, setFilterText] = useState("");
  const [settingEntry, setSettingEntry] = useState(false);
  const entryScenePath = sceneItems.find((item) => item.is_entry)?.path ?? null;
  // Publish the backend-reported entry scene so the toolbar can tell "this scene" from "the project".
  useEffect(() => {
    useEditorStore.getState().setProjectEntryScenePath(entryScenePath);
  }, [entryScenePath]);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const hydrationGenerationRef = useRef(0);

  async function refreshSceneCatalog(projectDir: string) {
    const scenes = await listScenes(projectDir);
    setSceneItems(scenes);
    return scenes;
  }

  async function activateScene(scenePath: string, options?: { skipPersist?: boolean }) {
    if (!activeProjectDir || !scenePath || isSwitchingScene) {
      return false;
    }
    if (!options?.skipPersist && !(await persistActiveScene(activeProjectDir, "Hierarchy", undefined, { onlyIfChanged: true }))) {
      return false;
    }

    setIsSwitchingScene(true);
    try {
      const result = await switchScene(activeProjectDir, scenePath);
      if (!result.ok) {
        logMessage("error", `[Hierarchy] ${result.error}`);
        return false;
      }

      const hydrated = await hydrateSceneResult(activeProjectDir, result);
      if (!hydrated) {
        logMessage("error", "[Hierarchy] Falha ao reidratar a cena selecionada.");
        return false;
      }

      setSelectedEntityId(null);
      setActiveScenePath(result.scene_path);
      setActiveScene(hydrated.resolvedScene, hydrated.sourceScene, hydrated.graphs);
      logMessage(
        "success",
        `[Hierarchy] Cena ativa: ${hydrated.resolvedScene.display_name ?? hydrated.resolvedScene.scene_id}`
      );
      return true;
    } catch (error) {
      logMessage("error", `[Hierarchy] Falha ao trocar cena: ${describeError(error)}`);
      return false;
    } finally {
      setIsSwitchingScene(false);
    }
  }

  // Recarrega cena sempre que o projeto ativo mudar
  useEffect(() => {
    const generation = ++hydrationGenerationRef.current;
    let cancelled = false;

    if (!activeProjectDir && useEditorStore.getState().projectSourceKind.startsWith("sms_")) {
      const scene = useEditorStore.getState().activeScene;
      setSceneItems(scene ? [{ path: ".mddev/project.json", scene_id: scene.scene_id, display_name: scene.display_name ?? "Arena", is_entry: true }] : []);
      return;
    }
    if (!activeProjectDir) {
      setSceneItems([]);
      setActiveScenePath("");
      setActiveScene(null);
      return;
    }

    // Captura a revisao no inicio do efeito para detectar se outra fonte
    // (ex.: hydrateProjectState em App.tsx, setSceneDraft do E2E) configurou
    // ou modificou a cena durante o fluxo assincrono.
    const projectDirAtStart = activeProjectDir;
    const revisionAtStart = useEditorStore.getState().sceneRevision;
    const isCurrent = () => {
      const state = useEditorStore.getState();
      return !cancelled && generation === hydrationGenerationRef.current && state.activeProjectDir === projectDirAtStart && state.sceneRevision === revisionAtStart;
    };

    setIsLoadingScenes(true);
    // The panel remounts on every workspace switch. When the editor already holds this
    // project's scene, only refresh the scene catalog: re-reading the scene from disk
    // here would silently discard edits that are not saved yet.
    const sceneAlreadyLoaded =
      Boolean(useEditorStore.getState().activeScene) && lastHydratedProjectDir === projectDirAtStart;
    void (async () => {
      try {
        const scenes = await listScenes(projectDirAtStart);
        if (!isCurrent()) return;
        if (sceneAlreadyLoaded) {
          setSceneItems(scenes);
          return;
        }
        const result = await getSceneData(projectDirAtStart);
        if (!isCurrent()) return;

        // Se a revisao mudou, a cena ja foi configurada por outro fluxo.
        // Apenas atualiza catalogo e path, nao sobrescreve a cena.
        const hydrated = await hydrateSceneResult(projectDirAtStart, result);
        if (!isCurrent()) return;

        // Segunda guarda: durante a hidratacao assincrona, outro fluxo
        // pode ter configurado a cena. Nao sobrescrever.
        setSceneItems(scenes);
        setActiveScenePath(result.scene_path);
        setActiveScene(
          hydrated?.resolvedScene ?? null,
          hydrated?.sourceScene ?? null,
          hydrated?.graphs
        );
        lastHydratedProjectDir = hydrated ? projectDirAtStart : null;
        if (!result.ok) {
          logMessage("warn", `[Hierarchy] ${result.error}`);
        } else if (!hydrated) {
          logMessage("error", "[Hierarchy] Falha ao reidratar a cena carregada.");
        }
      } catch (error: unknown) {
        if (!isCurrent()) return;
        logMessage("error", `[Hierarchy] Falha ao carregar cena: ${describeError(error)}`);
        setSceneItems([]);
        setActiveScenePath("");
        setActiveScene(null);
      } finally {
        if (!cancelled && generation === hydrationGenerationRef.current) {
          setIsLoadingScenes(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeProjectDir, projectSourceKind, logMessage, setActiveScene, setActiveScenePath]);

  const entities = activeScene?.entities ?? [];
  const bgLayers = activeScene?.background_layers ?? [];
  const sceneLayerCount = activeScene?.layers?.length ?? 0;

  const displayNameCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entity of entities) {
      const name = getEntityDisplayName(entity).toLowerCase();
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return counts;
  }, [entities]);
  const filterLower = filterText.trim().toLowerCase();
  const filteredEntities = filterText
    ? entities.filter((entity) =>
      [getEntityDisplayName(entity), entity.entity_id, entity.prefab ?? ""].some((value) =>
        value.toLowerCase().includes(filterLower)
      )
    )
    : entities;
  const filteredLayers = filterText
    ? bgLayers.filter((layer) =>
      layer.layer_id.toLowerCase().includes(filterLower)
    )
    : bgLayers;
  const filteredItemCount = filteredEntities.length + filteredLayers.length;
  const sceneContext = useMemo(
    () =>
      resolveSceneWorkspaceContext({
        scene: activeScene,
        scenePath: activeScenePath,
        projectSourceKind,
        projectLegacyIndex,
      }),
    [activeScene, activeScenePath, projectLegacyIndex, projectSourceKind]
  );

  const entityGroups: EntityGroup[] = useMemo(() => {
    const grouped = new Map<string, EntityGroup>();
    for (const type of GROUP_ORDER) {
      grouped.set(type, { type, entities: [] });
    }
    for (const entity of filteredEntities) {
      const type = getWorkspaceEntityRole(entity);
      const group = grouped.get(type);
      if (group) {
        group.entities.push(entity);
      } else {
        const fallback = grouped.get("object")!;
        fallback.entities.push(entity);
      }
    }
    return GROUP_ORDER.map((type) => grouped.get(type)!).filter(
      (group) => group.entities.length > 0
    );
  }, [filteredEntities]);

  function openEntityAuthoringSurface(entity: Entity) {
    const surface = resolvePrimaryAuthoringSurface(entity);
    setSelectedEntityId(entity.entity_id);

    if (surface === "tilemap") {
      setActiveWorkspace("scene");
      setActiveViewportTab("scene");
      setActiveTilemapId(entity.entity_id);
      setEditorMode("paint");
      const brush = buildTilemapAuthoringBrush(entity);
      if (brush) {
        setActiveBrush(brush);
      }
      logMessage(
        "info",
        `[Hierarchy] Tilemap '${getEntityDisplayName(entity)}' aberto para pintura no viewport.`
      );
      return;
    }

    if (surface === "logic") {
      setActiveWorkspace("logic");
      setActiveViewportTab("logic");
      logMessage(
        "info",
        `[Hierarchy] Navegando para Logic Workspace: ${getEntityDisplayName(entity)}.`
      );
      return;
    }

    if (surface === "artstudio") {
      setActiveWorkspace("artstudio");
      setActiveViewportTab("artstudio");
      logMessage(
        "info",
        `[Hierarchy] Navegando para Art Workspace: ${getEntityDisplayName(entity)}.`
      );
      return;
    }

    setActiveWorkspace("scene");
    setActiveViewportTab("scene");
  }

  function toggleGroup(type: string) {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(type)) {
        next.delete(type);
      } else {
        next.add(type);
      }
      return next;
    });
  }

  async function handleAddStarterSprite() {
    const { activeScene: currentScene } = useEditorStore.getState();
    if (!activeProjectDir || !currentScene || isAdding) return;

    setIsAdding(true);
    try {
      setStarterNotice("");
      const assets = await listProjectAssets(activeProjectDir);
      if (useEditorStore.getState().activeScene !== currentScene) return;
      const candidates = assets.filter(asset => asset.kind === "image"
        && asset.sgdk_resource?.resource_kind !== "PALETTE"
        && classifyImageAssetInstantiation({ asset, projectSourceKind, sceneEntities: currentScene.entities }).kind === "sprite");
      const assetPath = pickDefaultSpriteAsset(candidates);
      const asset = candidates.find(candidate => candidate.relative_path === assetPath);
      if (!asset) {
        setStarterNotice("O projeto ainda não tem imagens. Desenhe e salve uma imagem em Pixels e tente de novo.");
        logMessage("warn", "[Hierarchy] Nenhum asset de imagem encontrado em assets/ para instanciar na cena.");
        return;
      }

      // Reuse the catalog layout, editable pixel document and occurrence times.
      const entity = createEntityFromProjectAsset({ asset, target: activeTarget, projectSourceKind, scene: currentScene });

      addEntity(entity);
      setSelectedEntityId(entity.entity_id);
      await persistActiveScene(
        activeProjectDir,
        "Hierarchy",
        `Sprite '${getEntityDisplayName(entity)}' criado a partir de '${assetPath}'.`
      );
    } catch (error: unknown) {
      setStarterNotice(`Não foi possível criar o sprite. ${describeError(error)}`);
      logMessage("error", `[Hierarchy] Falha ao criar sprite inicial: ${describeError(error)}`);
    } finally {
      setIsAdding(false);
    }
  }

  async function handleAddHudText() {
    if (!activeProjectDir || !activeScene || isAdding) return;
    setIsAdding(true);
    try {
      const existing = new Set(activeScene.entities.map((candidate) => candidate.entity_id));
      let n = 1;
      while (existing.has(`texto_${n}`)) n += 1;
      const id = `texto_${n}`;
      addEntity({
        entity_id: id,
        display_name: `Texto ${n}`,
        prefab: null,
        transform: { x: 0, y: 0 },
        components: { hud: { column: 1, row: 25, label: "TEXTO", digits: 3 } },
      });
      setSelectedEntityId(id);
      await persistActiveScene(activeProjectDir, "Hierarchy", `Texto de interface '${id}' adicionado.`);
    } catch (error: unknown) {
      logMessage("error", `[Hierarchy] Falha ao criar texto: ${describeError(error)}`);
    } finally {
      setIsAdding(false);
    }
  }

  async function handleAddScenery() {
    if (!activeProjectDir || !activeScene || isAdding) return;
    setIsAdding(true);
    try {
      const image = await chooseAndImportImage(activeProjectDir);
      if (!image) return;
      for (const warning of image.warnings) logMessage("warn", `[Hierarchy] Cenário: ${warning}`);
      const entity = createTilemapEntityFromAsset({
        assetPath: image.relative_path,
        existingEntityIds: activeScene.entities.map((candidate) => candidate.entity_id),
        mapWidth: image.tiles_wide,
        mapHeight: image.tiles_high,
      });
      addEntity(entity);
      setSelectedEntityId(entity.entity_id);
      await persistActiveScene(
        activeProjectDir,
        "Hierarchy",
        `Cenário '${entity.entity_id}' (${image.tiles_wide}x${image.tiles_high} tiles) adicionado de '${image.relative_path}'.`
      );
    } catch (error: unknown) {
      logMessage("error", `[Hierarchy] Falha ao adicionar cenário: ${describeError(error)}`);
    } finally {
      setIsAdding(false);
    }
  }

  async function handleAddEntity() {
    const displayName = newName.trim();
    if (!activeProjectDir || !activeScene || !displayName || isAdding) return;

    setIsAdding(true);
    try {
      const id = `${displayName.toLowerCase().replace(/\s+/g, "_")}_${Date.now()}`;
      const newEntity = {
        entity_id: id,
        display_name: displayName,
        prefab: null,
        transform: { x: 16, y: 16 },
        components: {},
      };

      addEntity(newEntity);
      setSelectedEntityId(id);

      const saved = await persistActiveScene(activeProjectDir, "Hierarchy", `Entidade '${displayName}' adicionada.`);

      if (saved) {
        setShowAddDialog(false);
        setNewName("Entity");
        return;
      }

      const { activeScene: reloadedScene } = useEditorStore.getState();
      const entityStillExists = reloadedScene?.entities.some((entity) => entity.entity_id === id) ?? false;
      if (!entityStillExists) {
        setSelectedEntityId(null);
      }
    } catch (error: unknown) {
      logMessage("error", `[Hierarchy] Falha ao adicionar entidade: ${describeError(error)}`);
    } finally {
      setIsAdding(false);
    }
  }

  async function handleDeleteEntity() {
    if (!activeProjectDir || !activeScene || !selectedEntityId || selectedEntityId.startsWith("layer::") || isDeleting) {
      return;
    }

    setIsDeleting(true);
    try {
      const entityId = selectedEntityId;
      const targetEntity = activeScene.entities.find((entity) => entity.entity_id === entityId);
      const name = targetEntity ? getEntityDisplayName(targetEntity) : entityId;
      removeEntity(entityId);
      if (useEditorStore.getState().activeScene?.entities.some(e => e.entity_id === entityId)) return;

      const saved = await persistActiveScene(activeProjectDir, "Hierarchy", `Entidade '${name}' removida.`);

      if (saved) {
        return;
      }

      const { activeScene: reloadedScene } = useEditorStore.getState();
      const entityStillExists = reloadedScene?.entities.some((entity) => entity.entity_id === entityId) ?? false;
      if (entityStillExists) {
        setSelectedEntityId(entityId);
      }
    } catch (error: unknown) {
      logMessage("error", `[Hierarchy] Falha ao remover entidade: ${describeError(error)}`);
    } finally {
      setIsDeleting(false);
    }
  }

  async function handleCreateScene() {
    if (!activeProjectDir || isCreatingScene) return;

    const requestedName = window.prompt("Nome da nova cena", "New Scene");
    if (requestedName === null) {
      return;
    }

    if (!(await persistActiveScene(activeProjectDir, "Hierarchy", undefined, { onlyIfChanged: true }))) {
      return;
    }

    setIsCreatingScene(true);
    try {
      const created = await createScene(activeProjectDir, requestedName.trim() || undefined);
      await refreshSceneCatalog(activeProjectDir);
      await activateScene(created.path, { skipPersist: true });
    } catch (error) {
      logMessage("error", `[Hierarchy] Falha ao criar cena: ${describeError(error)}`);
    } finally {
      setIsCreatingScene(false);
    }
  }

  const activeSceneSelectValue = activeScenePath || sceneItems[0]?.path || "";
  const sceneBusy = isLoadingScenes || isSwitchingScene || isCreatingScene;

  return (
    <>
      {/* ── Modal: Nova Entidade ── */}
      {showAddDialog && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50">
          <div role="dialog" aria-modal="true" aria-labelledby="hierarchy-add-entity-title"
            className="bg-[#181825] border border-[#313244] rounded-lg p-4 w-60 flex flex-col gap-3 shadow-2xl">
            <h2 id="hierarchy-add-entity-title" className="text-xs font-bold text-[#cba6f7]">Nova Entidade</h2>
            <input
              autoFocus
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void handleAddEntity()}
              className="bg-[#1e1e2e] border border-[#313244] rounded px-2 py-1.5 text-xs text-[#cdd6f4] focus:outline-none focus:border-[#cba6f7]"
              placeholder="Nome da entidade"
              disabled={isAdding}
            />
            <div className="flex gap-2 justify-end">
              <button
                onClick={() => setShowAddDialog(false)}
                disabled={isAdding}
                className="px-2 py-1 text-xs rounded bg-[#313244] text-[#a6adc8] hover:bg-[#45475a] disabled:cursor-not-allowed disabled:opacity-40"
              >
                Cancelar
              </button>
              <button
                onClick={() => void handleAddEntity()}
                disabled={isAdding}
                className="px-2 py-1 text-xs rounded bg-[#cba6f7] text-[#1e1e2e] font-semibold hover:bg-[#b4a0e0] disabled:cursor-not-allowed disabled:opacity-40"
              >
                {isAdding ? "Salvando..." : "Criar"}
              </button>
            </div>
          </div>
        </div>
      )}

      <Panel
        title="Árvore da cena"
        className="h-full"
        headerActions={
          <div className="flex gap-1">
            <button
              onClick={() => { setNewName("Entity"); setShowAddDialog(true); }}
              disabled={!activeProjectDir || isAdding || isDeleting}
              className="text-xs text-[#6c7086] hover:text-[#a6e3a1] transition-colors px-1 disabled:opacity-30"
              title="Adicionar entidade"
            >
              +
            </button>
            <button
              type="button"
              data-testid="hierarchy-add-scenery"
              onClick={() => void handleAddScenery()}
              disabled={!activeProjectDir || isAdding || isDeleting}
              className="text-xs text-[#6c7086] hover:text-[#a6e3a1] transition-colors px-1 disabled:opacity-30"
              title="Adicionar cenário a partir de uma imagem (tilemap; Experimental)"
              aria-label="Adicionar cenário"
            >
              ▦
            </button>
            <button
              type="button"
              data-testid="hierarchy-add-hud"
              onClick={() => void handleAddHudText()}
              disabled={!activeProjectDir || isAdding || isDeleting}
              className="text-xs text-[#6c7086] hover:text-[#f5c2e7] transition-colors px-1 disabled:opacity-30"
              title="Adicionar texto de interface (Experimental)"
              aria-label="Adicionar texto de interface"
            >
              T
            </button>
            <button
              onClick={() => void handleDeleteEntity()}
              disabled={projectSourceKind === "sms_fighter" || !selectedEntityId || !!selectedEntityId?.startsWith("layer::") || isAdding || isDeleting}
              className="text-xs text-[#6c7086] hover:text-[#f38ba8] transition-colors px-1 disabled:opacity-30"
              title={projectSourceKind === "sms_fighter" ? "A receita do round fixa o cenário e os dois lutadores." : "Remover entidade selecionada"}
            >
              −
            </button>
          </div>
        }
      >
        <div className="border-b border-[#313244] px-3 py-2">
          {useEditorStore.getState().legacyEntityLocksRetained ? <p role="status" className="mb-1 text-[11px] text-[#a6adc8]">Bloqueios antigos sem identidade de projeto foram conservados nas preferências. Confira e bloqueie novamente os objetos deste projeto.</p> : null}
          <div className="flex items-center gap-2">
            <select
              value={activeSceneSelectValue}
              onChange={(event) => {
                void activateScene(event.target.value);
              }}
              disabled={!activeProjectDir || sceneBusy || sceneItems.length === 0}
              className="min-w-0 flex-1 rounded border border-[#313244] bg-[#1e1e2e] px-2 py-1 text-xs text-[#cdd6f4] focus:border-[#89b4fa] focus:outline-none disabled:cursor-not-allowed disabled:opacity-40"
              title={activeSceneSelectValue ? `Cena ativa: ${activeSceneSelectValue}` : "Selecionar cena ativa"}
              aria-label={activeSceneSelectValue ? `Cena ativa (${activeSceneSelectValue})` : "Selecionar cena ativa"}
            >
              {sceneItems.length === 0 ? (
                <option value="">Sem cenas</option>
              ) : (
                sceneItems.map((scene) => (
                  <option key={scene.path} value={scene.path}>
                    {scene.display_name}{scene.is_entry ? " · entrada do jogo" : ""}
                  </option>
                ))
              )}
            </select>
            <button
              onClick={() => void handleCreateScene()}
              disabled={!activeProjectDir || sceneBusy}
              className="rounded bg-[#313244] px-2 py-1 text-[10px] font-semibold text-[#a6adc8] transition-colors hover:bg-[#45475a] disabled:cursor-not-allowed disabled:opacity-40"
              title="Criar nova cena"
            >
              {isCreatingScene ? "Criando..." : "Nova Cena"}
            </button>
          </div>
          {activeProjectDir && activeSceneSelectValue && entryScenePath && activeSceneSelectValue !== entryScenePath ? (
            <div data-testid="hierarchy-entry-scene" className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-[#7f849c]">
              <span>O jogo começa em {sceneItems.find((item) => item.is_entry)?.display_name ?? entryScenePath}.</span>
              <button
                type="button"
                data-testid="hierarchy-set-entry-scene"
                disabled={settingEntry || sceneBusy}
                onClick={() => {
                  setSettingEntry(true);
                  void setProjectEntryScene(activeProjectDir, activeSceneSelectValue)
                    .then(async () => {
                      await refreshSceneCatalog(activeProjectDir);
                      useEditorStore.getState().logMessage("info", `[Cena] Entrada do jogo definida: '${activeSceneSelectValue}'.`);
                    })
                    .catch((error) => useEditorStore.getState().logMessage("error", `[Cena] Não foi possível definir a entrada: ${String(error)}`))
                    .finally(() => setSettingEntry(false));
                }}
                className="rounded border border-[#313244] px-1.5 py-0.5 font-semibold text-[#cdd6f4] hover:border-[#89b4fa] disabled:opacity-40"
              >
                Definir esta como entrada
              </button>
            </div>
          ) : null}
          {!activeSceneSelectValue ? (
            <p className="mt-1 truncate text-[10px] text-[#7f849c]">Nenhuma cena ativa</p>
          ) : null}
          {activeProjectDir && loadShellPersona() !== "guiado" ? (
            <div className="mt-2">
              <SceneWorkspaceNotice
                compact
                context={sceneContext}
                testId="hierarchy-scene-notice"
                actions={
                  sceneContext.focusEntityId ? (
                    <button
                      type="button"
                      onClick={() => setSelectedEntityId(sceneContext.focusEntityId)}
                      className="rounded border border-[#313244] bg-[#11111b] px-2 py-1 text-[10px] font-semibold text-[#cdd6f4] transition-colors hover:border-[#89b4fa] hover:text-[#89b4fa]"
                    >
                      Focar entidade guia
                    </button>
                  ) : undefined
                }
              />
            </div>
          ) : null}
          <div
            data-testid="hierarchy-scene-summary"
            className="mt-1.5 flex flex-wrap gap-x-2 gap-y-0.5 text-[10px] text-[#7f849c]"
          >
            {[
              { label: "Cenas", value: sceneItems.length },
              { label: "Camadas", value: sceneLayerCount },
              { label: "Entidades", value: entities.length },
              { label: "Fundos", value: bgLayers.length },
            ].map((item) => (
              <span key={item.label}>
                {item.label}: <span className="font-semibold text-[#cdd6f4]">{item.value}</span>
              </span>
            ))}
          </div>
        </div>

        <div className="border-b border-[#313244] px-3 py-2 flex items-center gap-2">
          <input
            type="text"
            aria-label="Buscar objetos na cena"
            data-testid="hierarchy-search"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setFilterText("")}
            placeholder="Buscar..."
            disabled={!activeProjectDir || (entities.length === 0 && bgLayers.length === 0 && !filterText)}
            className="w-full rounded border border-[#313244] bg-[#1e1e2e] px-2 py-1 text-xs text-[#cdd6f4] focus:border-[#89b4fa] focus:outline-none disabled:cursor-not-allowed disabled:opacity-40"
          />
          {filterText && (
            <button
              type="button"
              onClick={() => setFilterText("")}
              className="text-[14px] text-[#f38ba8] hover:text-[#eba0ac] font-bold px-1 transition-colors"
              title="Limpar busca"
            >
              ×
            </button>
          )}
        </div>

        <ul className="py-1">
          {/* Background Layers */}
          {filteredLayers.map((layer) => {
            const id = `layer::${layer.layer_id}`;
            const isSelected = id === selectedEntityId;
            return (
              <li
                key={id}
                onClick={() => setSelectedEntityId(id)}
                className={[
                  "flex items-center gap-2 px-3 py-1 cursor-pointer select-none text-xs transition-colors",
                  isSelected
                    ? "bg-[#313244] text-[#cdd6f4]"
                    : "text-[#a6adc8] hover:bg-[#24243a] hover:text-[#cdd6f4]",
                ].join(" ")}
              >
                <span className="text-[#7f849c]"><Icon name={TYPE_ICON.layer} size={13} /></span>
                <span>{layer.layer_id}</span>
                <span className="ml-auto text-[#45475a]">layer</span>
              </li>
            );
          })}

          {/* Entities (grouped by type) */}
          {entityGroups.map((group) => {
            const isCollapsed = collapsedGroups.has(group.type);
            // Selos iguais em todo o grupo viram um resumo único no cabeçalho, em vez de 60 repetições.
            const uniform = (values: (string | null | undefined)[]) =>
              group.entities.length > 1 && values.every((v) => v && v === values[0]) ? (values[0] as string) : null;
            const contexts = group.entities.map((e) => resolveImportedEntityContext(e));
            const sharedRole = uniform(contexts.map((c) => c.roleLabel));
            const sharedConfidence = uniform(contexts.map((c) => c.confidenceLabel));
            const sharedPosition = uniform(contexts.map((c) => c.positionMode));
            const sharedLogic = uniform(group.entities.map((e) => {
              const signal = getEntityLogicImportSignal(e);
              return signal.status === "none" ? null : signal.label;
            }));
            const sharedSummary = [
              sharedRole ? "importados" : null,
              sharedConfidence?.toLowerCase(),
              sharedLogic ? sharedLogic.toLowerCase() : null,
              sharedPosition === "staging" ? "na prateleira de importação" : sharedPosition === "donor" ? "na posição original" : null,
            ].filter(Boolean).join(" · ");
            const hiddenPill = "sr-only";
            return (
              <li key={`group::${group.type}`}>
                <button
                  type="button"
                  onClick={() => toggleGroup(group.type)}
                  aria-expanded={!isCollapsed}
                  className="flex w-full items-center gap-1.5 px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--rds-text-secondary)] transition-colors hover:text-[var(--rds-text-primary)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--rds-focus-ring)]"
                >
                  <span className="text-[8px]">{isCollapsed ? "▸" : "▾"}</span>
                  <Icon name={TYPE_ICON[group.type] ?? "square"} size={12} />
                  <span>{GROUP_LABELS[group.type] ?? group.type}</span>
                  <span className="ml-auto font-mono text-[#45475a]">{group.entities.length}</span>
                </button>
                {!isCollapsed && sharedSummary ? (
                  <p data-testid={`hierarchy-group-summary-${group.type}`} className="px-6 pb-1 text-[9px] normal-case text-[#7f849c]">
                    Todos: {sharedSummary}
                  </p>
                ) : null}
                {!isCollapsed && (
                  <ul>
                    {group.entities.map((entity) => {
                      const name = getEntityDisplayName(entity);
                      const sharedName = (displayNameCounts.get(name.toLowerCase()) ?? 0) > 1;
                      const isSelected = entity.entity_id === selectedEntityId;
                      const type = getWorkspaceEntityRole(entity);
                      const isFocusEntity = entity.entity_id === sceneContext.focusEntityId;
                      const importedContext = resolveImportedEntityContext(entity);
                      const importedKindChip = importedEntityKindChip(type, importedContext.roleLabel);
                      const logicImportSignal = getEntityLogicImportSignal(entity);
                      return (
                        <li
                          key={entity.entity_id}
                          data-testid={`hierarchy-entity-${entity.entity_id}`}
                          onClick={() => setSelectedEntityId(entity.entity_id)}
                          onDoubleClick={() => openEntityAuthoringSurface(entity as Entity)}
                          className={[
                            "group flex items-center gap-2 pl-6 pr-3 py-1 cursor-pointer select-none text-xs transition-colors",
                            isSelected
                              ? "bg-[#313244] text-[#cdd6f4]"
                              : isFocusEntity
                                ? "bg-[#89b4fa]/8 text-[#dbeafe] hover:bg-[#89b4fa]/12"
                                : "text-[#a6adc8] hover:bg-[#24243a] hover:text-[#cdd6f4]",
                          ].join(" ")}
                        >
                          <EntityLockToggle entityId={entity.entity_id} />
                          <button type="button" data-testid={`hierarchy-select-${entity.entity_id}`} aria-pressed={isSelected}
                            aria-label={`Selecionar ${name} · ${entity.entity_id}`}
                            className="flex min-w-[4.5rem] shrink items-center gap-1 rounded text-left focus-visible:ring-2 focus-visible:ring-[var(--rds-focus-ring)]"
                            title={`${name} · ${entity.entity_id}${entity.prefab ? ` · Prefab: ${entity.prefab}` : ""}`}
                          >
                            <span aria-hidden="true" className="text-[#7f849c]"><Icon name={TYPE_ICON[type] ?? "square"} size={13} /></span>
                            <span className="min-w-0">
                              <span className="block truncate">{name}</span>
                              {sharedName ? <span className="block truncate font-mono text-[9px] text-[#a6adc8]">{entity.entity_id}</span> : null}
                            </span>
                          </button>
                          {importedContext.roleLabel ? (
                            <span
                              data-testid={`hierarchy-imported-role-${entity.entity_id}`}
                              className={sharedRole ? hiddenPill : `min-w-0 max-w-[6.5rem] truncate rounded-full border px-1.5 py-0.5 text-[8px] font-semibold uppercase tracking-[0.12em] ${importedRoleBadgeClass(importedContext.roleLabel)}`}
                              title={[
                                importedContext.roleLabel,
                                importedContext.detail ?? importedContext.summary,
                              ]
                                .filter(Boolean)
                                .join(" - ")}
                            >
                              {importedRoleShortLabel(importedContext.roleLabel)}
                            </span>
                          ) : null}
                          {importedContext.confidenceLabel ? (
                            <span
                              className={sharedConfidence ? hiddenPill : "rounded-full border border-[#313244] bg-[#11111b] px-1.5 py-0.5 text-[8px] font-semibold uppercase tracking-[0.12em] text-[#94a3b8]"}
                              title={importedContext.reason ?? undefined}
                            >
                              {importedContext.confidenceLabel}
                            </span>
                          ) : null}
                          {importedKindChip ? (
                            <span className="rounded-full border border-[#313244] bg-[#11111b] px-1.5 py-0.5 text-[8px] font-semibold uppercase tracking-[0.12em] text-[#cdd6f4]">
                              {importedKindChip}
                            </span>
                          ) : null}
                          {logicImportSignal.status !== "none" ? (
                            <span
                              data-testid={`hierarchy-logic-signal-${entity.entity_id}`}
                              className={sharedLogic ? hiddenPill : [
                                "min-w-0 max-w-[6.5rem] truncate rounded-full border px-1.5 py-0.5 text-[8px] font-semibold",
                                logicImportSignal.status === "functional"
                                  ? "border-[#a6e3a1]/35 bg-[#a6e3a1]/10 text-[#a6e3a1]"
                                  : logicImportSignal.status === "bridge_only"
                                    ? "border-[#f9e2af]/35 bg-[#f9e2af]/10 text-[#f9e2af]"
                                    : "border-[#89b4fa]/35 bg-[#89b4fa]/10 text-[#89b4fa]",
                              ].join(" ")}
                              title={logicImportSignal.title}
                            >
                              {logicImportSignal.label}
                            </span>
                          ) : null}
                          {importedContext.positionLabel ? (
                            <span
                              className={sharedPosition ? hiddenPill : `min-w-0 max-w-[6.5rem] truncate rounded-full border px-1.5 py-0.5 text-[8px] font-semibold uppercase tracking-[0.12em] ${
                                importedContext.positionMode === "donor"
                                  ? "border-[#a6e3a1]/35 bg-[#a6e3a1]/10 text-[#a6e3a1]"
                                  : importedContext.positionMode === "staging"
                                    ? "border-[#fab387]/35 bg-[#fab387]/10 text-[#fab387]"
                                    : "border-[#89b4fa]/35 bg-[#89b4fa]/10 text-[#89b4fa]"
                              }`}
                              title={importedContext.positionDetail ?? undefined}
                            >
                              {importedContext.positionMode === "donor"
                                ? "Pos real"
                                : importedContext.positionMode === "staging"
                                  ? "Staging"
                                  : "Pos inferida"}
                            </span>
                          ) : null}
                          {isFocusEntity ? (
                            <span title="Entrada da cena" className="min-w-0 max-w-[4.5rem] truncate rounded-full border border-[#89b4fa]/35 bg-[#89b4fa]/10 px-1.5 py-0.5 text-[8px] font-semibold uppercase tracking-[0.14em] text-[#89b4fa]">
                              Entrada
                            </span>
                          ) : null}
                          {type === "tilemap" && (() => {
                            const info = tilemapPaintInfo(entity);
                            if (!info || info.total === 0) return null;
                            return (
                              <div className="ml-auto flex items-center gap-1">
                                {importedContext.auditFlags.length > 0 ? (
                                  <span
                                    className="rounded px-1 py-0.5 text-[8px] font-semibold uppercase tracking-[0.14em] text-[#89b4fa]"
                                    title={`Audit flags: ${importedContext.auditFlags.join(", ")}`}
                                  >
                                    {importedContext.auditFlags.length} flags
                                  </span>
                                ) : null}
                                {info.filled === 0 ? (
                                  <span
                                    className="rounded px-1 py-0.5 text-[8px] font-semibold uppercase tracking-[0.14em] text-[#fab387]"
                                    title="Tilemap em fallback visual ate materializar cells[]"
                                  >
                                    fallback
                                  </span>
                                ) : null}
                                <span
                                  className={`rounded px-1 py-0.5 font-mono text-[9px] ${
                                    info.filled > 0
                                      ? "bg-[#a6e3a1]/10 text-[#a6e3a1]"
                                      : "text-[#45475a]"
                                  }`}
                                  title={`${info.filled}/${info.total} células pintadas`}
                                >
                                  {info.filled}/{info.total}
                                </span>
                                <button
                                  type="button"
                                  data-testid={`hierarchy-tilemap-edit-${entity.entity_id}`}
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    setSelectedEntityId(entity.entity_id);
                                    setActiveWorkspace("scene");
                                    setActiveViewportTab("scene");
                                    setActiveTilemapId(entity.entity_id);
                                    setEditorMode("paint");
                                    const full = entities.find((e) => e.entity_id === entity.entity_id) as
                                      | Entity
                                      | undefined;
                                    const brush = full ? buildTilemapAuthoringBrush(full) : null;
                                    if (brush) {
                                      setActiveBrush(brush);
                                    }
                                    logMessage(
                                      "info",
                                      `[Hierarchy] Tilemap '${getEntityDisplayName(entity)}' focado para pintura (brush tile #${brush?.tileIndex ?? 1}). Paleta: Tools > Paleta Contextual.`
                                    );
                                  }}
                                  className="rounded border border-[#94e2d5]/35 bg-[#94e2d5]/10 px-1 py-0.5 text-[8px] font-semibold uppercase tracking-[0.12em] text-[#94e2d5] transition-colors hover:bg-[#94e2d5]/20"
                                  title="Editar tilemap no viewport"
                                >
                                  Editar
                                </button>
                              </div>
                            );
                          })()}
                          {type !== "tilemap" && <span className="ml-auto shrink-0 text-[#45475a]">{type}</span>}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}

          {filterText && filteredItemCount === 0 && (entities.length > 0 || bgLayers.length > 0) && (
            <li className="px-3 py-4 text-[11px] italic text-[#6c7086]">
              Nenhum item corresponde a &quot;{filterText}&quot; na cena ativa.
            </li>
          )}

          {entities.length === 0 && bgLayers.length === 0 && activeProjectDir && (
            <li className="px-3 pt-4">
              <div className="flex flex-col gap-2">
                <p className="text-xs italic text-[#45475a]">
                  {sceneContext.isImportedProject
                    ? "Cena importada sem alvo visual claro. Crie um sprite inicial ou use o Asset Browser para continuar a autoria."
                    : sceneContext.isLegacyOverlayProject
                      ? "Overlay SGDK aberto sem entidade visual. Crie um sprite inicial ou use o Asset Browser para ancorar a cena no editor."
                      : "Cena vazia. Crie um sprite inicial ou adicione uma entidade manualmente."}
                </p>
                {starterNotice && <p role="status" data-testid="hierarchy-starter-notice" className="text-xs text-[#f9e2af]">{starterNotice}</p>}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void handleAddStarterSprite()}
                    disabled={isAdding || isDeleting}
                    className="rounded border border-[#89b4fa]/40 bg-[#89b4fa]/10 px-2 py-1 text-[10px] font-semibold text-[#89b4fa] transition-colors hover:bg-[#89b4fa]/20 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {isAdding ? "Criando..." : "Sprite Inicial"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNewName("Entity");
                      setShowAddDialog(true);
                    }}
                    disabled={isAdding || isDeleting}
                    className="rounded border border-[#313244] bg-[#1e1e2e] px-2 py-1 text-[10px] font-semibold text-[#cdd6f4] transition-colors hover:border-[#cba6f7] hover:text-[#cba6f7] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Nova Entidade
                  </button>
                </div>
              </div>
            </li>
          )}

          {entities.length === 0 && bgLayers.length === 0 && !activeProjectDir && (
            <li>
              <EmptyState
                testId="hierarchy-empty-no-project"
                title="Nenhum projeto aberto"
                description="Abra um projeto para compor a cena, ou crie um novo pelo menu Projeto."
                actionLabel={onOpenProject ? "Abrir projeto" : undefined}
                onAction={onOpenProject}
              />
            </li>
          )}

          {(entities.length > 0 || bgLayers.length > 0) &&
            filteredEntities.length === 0 &&
            filteredLayers.length === 0 && (
              <li className="px-3 py-4 text-xs text-[#45475a] italic text-center">
                Nenhum item encontrado.
              </li>
            )}
        </ul>
      </Panel>
    </>
  );
}

/** R3-08: per-object lock (editor-only). Visible on hover/focus; persistent indicator while locked. */
function EntityLockToggle({ entityId }: { entityId: string }) {
  const scenePath = useEditorStore((state) => state.activeScenePath);
  const layers = useEditorStore((state) => state.activeScene?.layers);
  const ownLocks = useEditorStore((state) => state.lockedEntityIdsByScene[entityLockScopeKey(state.activeProjectDir, state.activeScenePath)]);
  const toggleEntityLock = useEditorStore((state) => state.toggleEntityLock);
  const lock = entityEditLock(entityId, layers, ownLocks ?? []);
  const objectLocked = lock.locked && lock.reason === "object";
  const label = objectLocked
    ? "Desbloquear objeto no Canvas"
    : lock.locked
      ? `${describeEntityEditLock(lock)} — bloquear também o objeto`
      : "Bloquear objeto no Canvas";
  return (
    <button
      type="button"
      data-testid={`hierarchy-lock-${entityId}`}
      aria-pressed={objectLocked}
      aria-label={label}
      title={label}
      onClick={(event) => { event.stopPropagation(); toggleEntityLock(scenePath, entityId); }}
      onDoubleClick={(event) => event.stopPropagation()}
      className={[
        "-ml-5 inline-flex w-4 shrink-0 items-center justify-center rounded leading-none focus:outline-none focus-visible:ring-1 focus-visible:ring-[#89b4fa]",
        lock.locked ? "opacity-100 text-[#f9e2af]" : "opacity-0 text-[#7f849c] group-hover:opacity-100 focus-visible:opacity-100",
      ].join(" ")}
    >
      <Icon name={lock.locked ? "lock" : "unlock"} size={12} />
    </button>
  );
}
