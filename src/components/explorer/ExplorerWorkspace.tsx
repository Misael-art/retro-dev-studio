import Icon from "../common/Icon";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import AssetPreview from "../common/AssetPreview";
import { CGraphPanel } from "./CGraphPanel";
import ReplaceLinkedAtlasPanel from "./ReplaceLinkedAtlasPanel";
import {
  listScenes,
  switchScene,
  type SceneInfo,
  type LegacySgdkIndex,
} from "../../core/ipc/sceneService";
import {
  listProjectAssets,
  readLegacyProjectFile,
  type LegacyProjectFilePreview,
  type ProjectAssetEntry,
} from "../../core/ipc/toolsService";
import { listenToProjectAssetChanges } from "../../core/ipc/projectWatcherService";
import { hydrateSceneResult, persistActiveScene } from "../../core/scenePersistence";
import { type AssetCategory, useEditorStore } from "../../core/store/editorStore";
import { buildTilemapAuthoringBrush } from "../../core/entityAuthoring";
import { studioVideoModes } from "../../core/studioVideoMode";
import { nativeAnimationNames, unavailableAnimationReason } from "../../core/characterTimeline";
import { useSceneAttentionStore } from "../../core/sceneAttentionStore";
import { resolveProjectAssetPreviewSrc } from "../../core/pathUtils";
import { collectAssetReferences } from "../tools/assetBrowserModel";

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface ExplorerWorkspaceProps {
  adapterDocument?: ReactNode;
  onSelectionChange?: (label: string | null) => void;
  onOpenSceneEditor?: () => void;
  onOpenElements?: () => void;
}

interface LegacyIndexSection {
  id: string;
  label: string;
  files: string[];
}

interface AssetTreeNode {
  name: string;
  path: string;
  isDir: boolean;
  children: AssetTreeNode[];
  asset?: ProjectAssetEntry;
  fileCount: number;
}

type ExplorerSelection =
  | { kind: "scene"; scene: SceneInfo }
  | { kind: "asset"; asset: ProjectAssetEntry }
  | { kind: "legacy"; path: string }
  | null;

function buildLegacyIndexSections(index: LegacySgdkIndex | null): LegacyIndexSection[] {
  if (!index) {
    return [];
  }

  return [
    { id: "source", label: "src/", files: index.source_files },
    { id: "headers", label: "inc/", files: index.header_files },
    { id: "manifests", label: "res/", files: index.manifest_files },
    { id: "resources", label: "assets host", files: index.resource_files },
    { id: "output", label: "out/", files: index.output_files },
  ].filter((section) => section.files.length > 0);
}

function countLegacyIndexedFiles(index: LegacySgdkIndex | null): number {
  if (!index) {
    return 0;
  }

  return (
    index.source_files.length +
    index.header_files.length +
    index.manifest_files.length +
    index.resource_files.length +
    index.output_files.length
  );
}

function buildAssetTree(assets: ProjectAssetEntry[]): AssetTreeNode {
  const root: AssetTreeNode = { name: "", path: "", isDir: true, children: [], fileCount: 0 };

  for (const asset of assets) {
    const segments = asset.relative_path.replace(/\\/g, "/").split("/");
    let current = root;
    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index];
      const isLast = index === segments.length - 1;

      if (isLast) {
        current.children.push({
          name: segment,
          path: asset.relative_path,
          isDir: false,
          children: [],
          asset,
          fileCount: 0,
        });
        continue;
      }

      let folder = current.children.find((child) => child.isDir && child.name === segment);
      if (!folder) {
        folder = {
          name: segment,
          path: segments.slice(0, index + 1).join("/"),
          isDir: true,
          children: [],
          fileCount: 0,
        };
        current.children.push(folder);
      }
      current = folder;
    }
  }

  function countFiles(node: AssetTreeNode): number {
    if (!node.isDir) {
      return 1;
    }
    const total = node.children.reduce((sum, child) => sum + countFiles(child), 0);
    node.fileCount = total;
    return total;
  }

  countFiles(root);
  return root;
}

function AssetTreeBranch({
  node,
  collapsed,
  selectedPath,
  onToggle,
  onSelect,
  depth,
}: {
  node: AssetTreeNode;
  collapsed: Set<string>;
  selectedPath: string | null;
  onToggle: (path: string) => void;
  onSelect: (asset: ProjectAssetEntry) => void;
  depth: number;
}) {
  if (node.isDir) {
    const isCollapsed = collapsed.has(node.path);
    return (
      <>
        {node.name ? (
          <button
            type="button"
            onClick={() => onToggle(node.path)}
            className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] text-[#a1a1aa] transition-colors hover:bg-[#0f172a] hover:text-[#e4e4e7]"
            style={{ paddingLeft: `${depth * 14 + 8}px` }}
          >
            <span className="text-[8px]">{isCollapsed ? "\u25b8" : "\u25be"}</span>
            <span className="font-semibold">{node.name}/</span>
            <span className="ml-auto text-[10px] text-[#52525b]">{node.fileCount}</span>
          </button>
        ) : null}

        {!isCollapsed &&
          node.children.map((child) => (
            <AssetTreeBranch
              key={child.path}
              node={child}
              collapsed={collapsed}
              selectedPath={selectedPath}
              onToggle={onToggle}
              onSelect={onSelect}
              depth={node.name ? depth + 1 : depth}
            />
          ))}
      </>
    );
  }

  const asset = node.asset!;
  const selected = asset.relative_path === selectedPath;

  return (
    <button
      type="button"
      data-testid={`explorer-asset-${asset.relative_path}`}
      onClick={() => onSelect(asset)}
      title={asset.relative_path}
      className={`flex w-full items-center gap-2 rounded-lg py-1 text-left text-[11px] transition-colors ${
        selected
          ? "bg-[#cba6f7]/10 text-[#f5e1ff]"
          : "text-[#d4d4d8] hover:bg-[#0f172a] hover:text-[#ffffff]"
      }`}
      style={{ paddingLeft: `${depth * 14 + 8}px` }}
    >
      <span className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-[#27272a] bg-[#0b1120] text-[9px] font-semibold uppercase text-[#7dd3fc]">
        {asset.kind === "image" ? "IMG" : asset.kind === "audio" ? "AUD" : "FILE"}
      </span>
      <span className="min-w-0 truncate">{node.name}</span>
    </button>
  );
}


const ASSET_CATEGORIES: AssetCategory[] = ["Todos", "Sprites", "Fundos", "Tilesets", "Áudio", "Outros"];
const GALLERY_PAGE = 36;

function assetCategory(asset: ProjectAssetEntry): Exclude<AssetCategory, "Todos"> {
  if (asset.kind === "audio") return "Áudio";
  const path = asset.relative_path.replace(/\\/g, "/");
  if (/(?:^|\/)(?:backgrounds|scenery)\//i.test(path)) return "Fundos";
  if (/(?:^|\/)(?:tilesets|tilemaps)\//i.test(path) || asset.sgdk_resource?.resource_kind === "TILESET") return "Tilesets";
  return asset.kind === "image" ? "Sprites" : "Outros";
}

function AssetGalleryThumbnail({ asset, projectDir, sprite }: {
  asset: ProjectAssetEntry;
  projectDir: string;
  sprite?: NonNullable<ProjectAssetEntry["sgdk_resource"]>["sprite"];
}) {
  const frame = asset.sgdk_resource?.sprite ?? sprite;
  const scale = frame && frame.frame_width > 0 && frame.frame_height > 0
    ? Math.min(3, 96 / frame.frame_width, 76 / frame.frame_height) : 1;
  const crop = frame && asset.image_width && asset.image_height && frame.frame_width > 0 && frame.frame_height > 0
    ? { width: frame.frame_width * scale, height: frame.frame_height * scale } : undefined;
  return <div className={crop ? "rds-resource-frame" : "contents"} style={crop}>
    <AssetPreview projectDir={projectDir} relativePath={asset.relative_path} alt="" eager pixelated
      imageClassName={crop ? "max-w-none max-h-none" : "h-20 w-full object-contain"} fallbackClassName="p-2 text-xs"
      imageStyle={crop ? { width: asset.image_width! * scale, height: asset.image_height! * scale } : undefined} />
  </div>;
}

function AssetImageStage({ asset, projectDir, manual, setManual }: {
  asset: ProjectAssetEntry;
  projectDir: string;
  manual: number | null;
  setManual: (zoom: number | null) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<[number, number] | null>(
    asset.image_width && asset.image_height ? [asset.image_width, asset.image_height] : null
  );
  const [area, setArea] = useState<[number, number]>([0, 0]);
  useEffect(() => {
    const stage = frame.current;
    if (!stage) return;
    const measure = () => setArea([stage.clientWidth, stage.clientHeight]);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);
  const fit = size && area[0] > 24 && area[1] > 24 ? Math.min((area[0] - 24) / size[0], (area[1] - 24) / size[1]) : null;
  const scale = manual ?? (fit && fit >= 1 ? Math.floor(fit) : fit);
  const step = (delta: number) => setManual(Math.max(1, Math.min(32, Math.floor(scale ?? 1) + delta)));
  return <>
    <div ref={frame} className="rds-explorer-image-stage" data-testid="explorer-image-stage" data-zoom={manual === null ? "auto" : "manual"}>
      <div className="rds-explorer-image-centering">
        <AssetPreview projectDir={projectDir} relativePath={asset.relative_path} alt={asset.relative_path}
          testId="explorer-image-preview" imageClassName="object-contain" eager pixelated
          imageStyle={size && scale ? { width: Math.round(size[0] * scale), height: Math.round(size[1] * scale), maxWidth: "none" } : { maxHeight: 200 }}
          onImageSize={(width, height) => { if (width && height) setSize([width, height]); }}
          fallbackClassName="p-4 text-center text-xs" />
      </div>
    </div>
    <div className="flex shrink-0 flex-wrap items-center gap-1" aria-label="Zoom da prévia">
      <button type="button" className="rds-authoring-button" data-testid="explorer-zoom-auto" aria-pressed={manual === null} onClick={() => setManual(null)}>Auto</button>
      <button type="button" className="rds-authoring-button" aria-pressed={manual === 1} onClick={() => setManual(1)}>1×</button>
      <button type="button" className="rds-authoring-button" aria-label="Diminuir zoom da imagem" onClick={() => step(-1)}>−</button>
      <button type="button" className="rds-authoring-button" aria-label="Aumentar zoom da imagem" onClick={() => step(1)}>+</button>
      {scale !== null && <span className="px-2 text-xs">{Math.round(scale * 100)}%</span>}
    </div>
  </>;
}

const scrollAreas = [".rds-explorer-library", ".rds-explorer-content", ".rds-explorer-file-properties", ".rds-explorer-image-stage"];

export default function ExplorerWorkspace(props: ExplorerWorkspaceProps) {
  const project = useEditorStore(state => state.activeProjectDir);
  return <ProjectExplorer key={project} {...props} />;
}

function ProjectExplorer({
  adapterDocument,
  onSelectionChange,
  onOpenSceneEditor,
  onOpenElements,
}: ExplorerWorkspaceProps) {
  const {
    activeProjectDir,
    activeTarget,
    activeScenePath,
    activeScene,
    sceneRevision,
    projectSourceKind,
    projectLegacyIndex,
    setActiveScene,
    setActiveScenePath,
    setSelectedEntityId,
    openStudioEditor,
    setArtStudioAssetPath,
    explorerAssetPath,
    explorerSession,
    rememberExplorerSession,
    setExplorerAssetPath,
    setEditorMode,
    setActiveTilemapId,
    setActiveBrush,
    logMessage,
  } = useEditorStore();

  const [scenes, setScenes] = useState<SceneInfo[]>([]);
  const [assets, setAssets] = useState<ProjectAssetEntry[]>([]);
  const assetRequest = useRef(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const saved = explorerSession?.projectDir === activeProjectDir && explorerSession.assetPath === explorerAssetPath
    ? explorerSession : null;
  const pendingRestore = useRef(saved);
  const [otherSelection, setSelection] = useState<ExplorerSelection>(null);
  const selectedAsset = assets.find(asset => asset.relative_path === explorerAssetPath);
  const selection = useMemo<ExplorerSelection>(() => {
    if (!explorerAssetPath) return otherSelection;
    return selectedAsset ? { kind: "asset", asset: selectedAsset } : null;
  }, [explorerAssetPath, otherSelection, selectedAsset]);
  const [useKey, setUseKey] = useState(saved?.useKey ?? null);
  const [showUses, setShowUses] = useState(saved?.showUses ?? false);
  const [zoom, setZoom] = useState<number | null>(saved?.zoom ?? null);
  const [legacyPreview, setLegacyPreview] = useState<LegacyProjectFilePreview | null>(null);
  const [legacyBusy, setLegacyBusy] = useState(false);
  const [legacyError, setLegacyError] = useState<string | null>(null);
  const [switchingScene, setSwitchingScene] = useState(false);
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(saved?.collapsedFolders ?? new Set());

  const [view, setView] = useState<"gallery" | "list">(saved?.view ?? "gallery");
  const [query, setQuery] = useState(saved?.query ?? "");
  const [category, setCategory] = useState<AssetCategory>(saved?.category ?? "Todos");
  const [galleryLimit, setGalleryLimit] = useState(saved?.galleryLimit ?? GALLERY_PAGE);
  const visibleAssets = useMemo(() => {
    const match = query.trim().toLocaleLowerCase();
    return assets.filter(asset => (category === "Todos" || category === assetCategory(asset))
      && asset.relative_path.toLocaleLowerCase().includes(match));
  }, [assets, category, query]);
  const assetTree = useMemo(() => buildAssetTree(visibleAssets), [visibleAssets]);
  const assetReferences = useMemo(() => collectAssetReferences(activeScene, activeScenePath), [activeScene, activeScenePath]);
  const spritesByAsset = useMemo(() => {
    const sprites = new Map<string, NonNullable<ProjectAssetEntry["sgdk_resource"]>["sprite"]>();
    for (const entity of activeScene?.entities ?? []) {
      const sprite = entity.components.sprite;
      if (sprite?.asset && !sprites.has(sprite.asset)) sprites.set(sprite.asset, sprite);
    }
    return sprites;
  }, [activeScene]);
  const selectedAssetUses = selection?.kind === "asset" ? assetReferences.get(selection.asset.relative_path) ?? [] : [];
  const selectableUses = selectedAssetUses.filter((use) => activeScene?.entities.some((entity) => entity.entity_id === use.entityId));
  // Index is only the current HTML option. The binding survives sorting and remounts.
  const keyFor = (use: typeof selectableUses[number]) => JSON.stringify([
    activeProjectDir, activeScenePath, activeScene?.scene_id, explorerAssetPath, use.entityId, use.binding,
  ]);
  const chosenUse = useKey ? selectableUses.find(use => keyFor(use) === useKey) ?? null
    : selectableUses.length === 1 ? selectableUses[0] : null;
  const expired = !!useKey && !chosenUse;
  const needsChoice = expired || (selectableUses.length > 1 && !chosenUse);
  const reason = expired
    ? "O vínculo anterior não está disponível nesta cena. Escolha novamente uma instância ou reabra o arquivo sem vínculo."
    : "Escolha uma instância em Propriedades do arquivo.";
  const linkedEntity = activeScene?.entities.find(entity => entity.entity_id === chosenUse?.entityId);
  const linkedSprite = chosenUse?.binding === "sprite.asset" ? linkedEntity?.components.sprite : undefined;
  const linkedAnimations = nativeAnimationNames(linkedSprite, activeTarget, projectSourceKind);
  const firstAnimation = linkedAnimations[0] ?? Object.entries(linkedSprite?.animations ?? {})
    .find(([, animation]) => Array.isArray(animation.mugen_frames) && animation.frames.length > 0)?.[0];
  const animationReason = linkedSprite && !firstAnimation ? unavailableAnimationReason(linkedSprite, studioVideoModes[activeTarget].label) : undefined;
  const linkedPalette = linkedSprite ? activeScene?.palettes?.find(palette => palette.slot === linkedSprite.palette_slot) : undefined;
  const isLegacyOverlayProject = projectSourceKind === "external_sgdk" && Boolean(projectLegacyIndex);
  const resolvedKey = chosenUse ? keyFor(chosenUse) : null;
  useEffect(() => {
    if (!useKey && resolvedKey) setUseKey(resolvedKey);
  }, [resolvedKey, useKey]);

  useEffect(() => {
    const session = pendingRestore.current;
    if (!session || session !== saved || !selectedAsset || !root.current || (session.useKey && !activeScene)) return;
    pendingRestore.current = null;
    scrollAreas.forEach((selector, i) => {
      const area = root.current?.querySelector<HTMLElement>(selector);
      if (area) [area.scrollLeft, area.scrollTop] = session.scroll[i];
    });
    const trigger = root.current.querySelector<HTMLButtonElement>(`[data-testid="${session.trigger}"]`);
    const target = needsChoice || !trigger || trigger.disabled
      ? root.current.querySelector<HTMLElement>("#explorer-asset-use") ?? root.current.querySelector<HTMLElement>("#explorer-use-reason") : trigger;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [saved, selectedAsset, activeScene, needsChoice]);

  function rememberOrigin(trigger: string) {
    if (!explorerAssetPath) return;
    rememberExplorerSession({
      projectDir: activeProjectDir, assetPath: explorerAssetPath, useKey: resolvedKey,
      trigger, view, query, category, galleryLimit, collapsedFolders, showUses, zoom,
      scroll: scrollAreas.map(selector => {
        const area = root.current?.querySelector<HTMLElement>(selector);
        return [area?.scrollLeft ?? 0, area?.scrollTop ?? 0];
      }),
    });
  }

  const legacyIndexedFileCount = useMemo(
    () => countLegacyIndexedFiles(projectLegacyIndex),
    [projectLegacyIndex]
  );
  const legacySections = useMemo(
    () => (projectSourceKind === "external_sgdk" ? buildLegacyIndexSections(projectLegacyIndex) : []),
    [projectLegacyIndex, projectSourceKind]
  );

  useEffect(() => {
    if (!onSelectionChange) {
      return;
    }

    if (!selection) {
      onSelectionChange(null);
      return;
    }

    if (selection.kind === "scene") {
      onSelectionChange(selection.scene.path);
      return;
    }

    if (selection.kind === "asset") {
      onSelectionChange(selection.asset.relative_path);
      return;
    }

    onSelectionChange(selection.path);
  }, [onSelectionChange, selection]);

  useEffect(() => {
    if (!activeProjectDir) {
      setScenes([]);
      setAssets([]);
      setSelection(null);
      setError(null);
      return;
    }

    let cancelled = false;

    async function loadExplorerData() {
      const request = ++assetRequest.current;
      setBusy(true);
      try {
        const [sceneList, assetList] = await Promise.all([
          listScenes(activeProjectDir),
          listProjectAssets(activeProjectDir),
        ]);

        if (cancelled) {
          return;
        }

        setScenes(sceneList);
        if (request === assetRequest.current) {
          setAssets(assetList);
          setError(null);
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(describeError(loadError));
        }
      } finally {
        if (!cancelled) {
          setBusy(false);
        }
      }
    }

    void loadExplorerData();

    return () => {
      cancelled = true;
    };
  }, [activeProjectDir]);

  useEffect(() => {
    if (!activeProjectDir) {
      return;
    }

    let cancelled = false;
    let stopListening: (() => void) | null = null;

    void listenToProjectAssetChanges((payload) => {
      if (cancelled || payload.project_dir !== activeProjectDir) {
        return;
      }

      const request = ++assetRequest.current;
      void listProjectAssets(activeProjectDir)
        .then((result) => {
          if (!cancelled && request === assetRequest.current) {
            setAssets(result);
            setError(null);
          }
        })
        .catch((loadError) => {
          if (!cancelled && request === assetRequest.current) {
            setError(describeError(loadError));
          }
        });
    })
      .then((stop) => {
        if (cancelled) {
          stop();
          return;
        }
        stopListening = stop;
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      stopListening?.();
    };
  }, [activeProjectDir]);

  useEffect(() => {
    if (selection?.kind !== "legacy") {
      setLegacyPreview(null);
      setLegacyBusy(false);
      setLegacyError(null);
      return;
    }

    if (!activeProjectDir) {
      return;
    }

    const legacyPath = selection.path;

    let cancelled = false;

    async function loadLegacyPreview() {
      setLegacyBusy(true);
      setLegacyError(null);
      try {
        const result = await readLegacyProjectFile(activeProjectDir, legacyPath);
        if (!cancelled) {
          setLegacyPreview(result);
        }
      } catch (previewError) {
        if (!cancelled) {
          setLegacyPreview(null);
          setLegacyError(describeError(previewError));
        }
      } finally {
        if (!cancelled) {
          setLegacyBusy(false);
        }
      }
    }

    void loadLegacyPreview();

    return () => {
      cancelled = true;
    };
  }, [activeProjectDir, selection]);

  async function handleActivateScene(scenePath: string) {
    if (!activeProjectDir || switchingScene) {
      return;
    }

    if (!(await persistActiveScene(activeProjectDir, "Explorer"))) {
      return;
    }

    setSwitchingScene(true);
    try {
      const result = await switchScene(activeProjectDir, scenePath);
      if (!result.ok) {
        throw new Error(result.error);
      }

      const hydrated = await hydrateSceneResult(activeProjectDir, result);
      if (!hydrated) {
        throw new Error("Falha ao reidratar a cena selecionada.");
      }

      setSelectedEntityId(null);
      setActiveScenePath(result.scene_path);
      setActiveScene(hydrated.resolvedScene, hydrated.sourceScene, hydrated.graphs);
      setSelection({
        kind: "scene",
        scene: {
          path: result.scene_path,
          display_name: hydrated.resolvedScene.display_name ?? hydrated.resolvedScene.scene_id,
          scene_id: hydrated.resolvedScene.scene_id,
        },
      });
      setExplorerAssetPath(null);
      logMessage(
        "success",
        `[Explorer] Cena ativa: ${hydrated.resolvedScene.display_name ?? hydrated.resolvedScene.scene_id}`
      );
    } catch (sceneError) {
      logMessage("error", `[Explorer] Falha ao trocar cena: ${describeError(sceneError)}`);
    } finally {
      setSwitchingScene(false);
    }
  }

  function handleRefresh() {
    if (!activeProjectDir) {
      return;
    }

    const request = ++assetRequest.current;
    setBusy(true);
    Promise.all([listScenes(activeProjectDir), listProjectAssets(activeProjectDir)])
      .then(([sceneList, assetList]) => {
        setScenes(sceneList);
        if (request === assetRequest.current) {
          setAssets(assetList);
          setError(null);
        }
      })
      .catch((refreshError) => {
        setError(describeError(refreshError));
      })
      .finally(() => {
        setBusy(false);
      });
  }

  function toggleFolder(path: string) {
    setCollapsedFolders((current) => {
      const next = new Set(current);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  }

  function openSelectedAssetInArt() {
    if (selection?.kind !== "asset" || selection.asset.kind !== "image") return;
    if (needsChoice) return;
    rememberOrigin("explorer-edit-asset");
    const entity = activeScene?.entities.find((candidate) => candidate.entity_id === chosenUse?.entityId);
    if (chosenUse?.binding === "tilemap.tileset" && entity?.components.tilemap) {
      openStudioEditor({ focus: { task: "scene", entityId: entity.entity_id } });
      setEditorMode("paint");
      setActiveTilemapId(entity.entity_id);
      const brush = buildTilemapAuthoringBrush(entity);
      if (brush) setActiveBrush(brush);
      return;
    }
    setArtStudioAssetPath(selection.asset.relative_path);
    openStudioEditor({ focus: { task: "pixels", entityId: linkedSprite && entity ? entity.entity_id : null } });
  }

  function openSelectedAssetUse(task: "scene" | "actions", trigger = task === "scene" ? "explorer-view-in-scene" : "explorer-open-logic") {
    if (!chosenUse) return;
    const entity = activeScene?.entities.find((candidate) => candidate.entity_id === chosenUse.entityId);
    if (!entity || (task === "actions" && !entity.components.logic)) return;
    rememberOrigin(trigger);
    openStudioEditor({ focus: { task, entityId: entity.entity_id } });
    if (task === "scene") setEditorMode("select");
  }

  function selectAsset(asset: ProjectAssetEntry) {
    setSelection(null);
    setExplorerAssetPath(asset.relative_path);
    setUseKey(null);
    setZoom(null);
    setShowUses(false);
  }

  const sceneCount = scenes.length;
  const legacyCount = legacySections.reduce((count, section) => count + section.files.length, 0);
  const selectedAssetPath = selection?.kind === "asset" ? selection.asset.relative_path : null;

  return (
    <div ref={root} className="rds-explorer flex h-full min-h-0 flex-col bg-[var(--rds-surface-panel)]" data-testid="explorer-workspace">
      <div role="group" aria-label="Catálogo do projeto" className="flex items-center justify-between gap-2 border-b border-[#27272a] px-3 py-1">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2">
            <span className="rounded-full border border-[#f9e2af]/30 bg-[#f9e2af]/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-[#f9e2af]">
              Explorer
            </span>

          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#94a3b8]">
            <span className="rounded-full border border-[#27272a] bg-[#111827] px-2.5 py-1">
              Cenas {adapterDocument && activeScene ? 1 : sceneCount}
            </span>
            <span className="rounded-full border border-[#27272a] bg-[#111827] px-2.5 py-1">
              {adapterDocument ? "Fonte do round" : `Assets ${assets.length}`}
            </span>
            {legacyCount > 0 ? (
              <span className="rounded-full border border-[#27272a] bg-[#111827] px-2.5 py-1">
                Host SGDK {legacyCount}
              </span>
            ) : null}
          </div>
        </div>

        <button
          type="button"
          aria-label="Atualizar arquivos" data-tool-hint="Atualizar arquivos do projeto"
          onClick={handleRefresh}
          disabled={!activeProjectDir || busy}
          className="rounded-xl border border-[#313244] bg-[#111827] px-3 py-2 text-[11px] font-semibold text-[#cbd5e1] transition-colors hover:bg-[#1f2937] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Icon name="refresh" size={16} /><span className="sr-only">{busy ? "Atualizando..." : "Atualizar"}</span>
        </button>
      </div>

      <div className="rds-explorer-layout">
        <aside className="rds-explorer-library" aria-label="Biblioteca do projeto">
          <div className="flex flex-col gap-3 p-3">
            {!adapterDocument && <div className="grid gap-2">
              <label className="text-xs font-semibold" htmlFor="explorer-search">Arquivos</label>
              <input type="search" id="explorer-search" placeholder="Buscar arquivo…" value={query}
                className="rounded border border-[var(--rds-border-default)] bg-[var(--rds-surface-panel)] p-2 text-sm"
                onChange={event => { setQuery(event.target.value); setGalleryLimit(GALLERY_PAGE); }} />
              <div className="grid grid-cols-2 gap-1" aria-label="Vista dos arquivos" role="group">
                <button type="button" className="rds-authoring-button" aria-pressed={view === "gallery"} onClick={() => setView("gallery")}>Galeria</button>
                <button type="button" className="rds-authoring-button" aria-pressed={view === "list"} onClick={() => setView("list")}>Lista</button>
              </div>
              <div className="flex flex-wrap gap-1" aria-label="Tipos de arquivo" role="group">
                {ASSET_CATEGORIES.map(type => <button key={type} type="button" className="rds-authoring-button"
                  aria-pressed={category === type} onClick={() => { setCategory(type); setGalleryLimit(GALLERY_PAGE); }}>{type}</button>)}
              </div>
              {onOpenElements && <button type="button" className="rds-authoring-button justify-self-start" onClick={onOpenElements}>
                <Icon name="grid" size={14} /> Paleta de elementos
              </button>}
            </div>}
            {isLegacyOverlayProject ? (
              <section
                data-testid="legacy-host-summary"
                className="rounded-2xl border border-[#3f3f46] bg-[#111827] p-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#f9e2af]">
                      Overlay SGDK
                    </div>
                    <p className="mt-2 break-all font-mono text-[10px] text-[#cbd5e1]">
                      {projectLegacyIndex?.host_root}
                    </p>
                  </div>
                  <span className="rounded-full border border-[#f9e2af]/30 bg-[#f9e2af]/10 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-[0.16em] text-[#f9e2af]">
                    Read-only host
                  </span>
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5 text-[9px] text-[#cbd5e1]">
                  <span className="rounded-full border border-[#313244] bg-[#0b1120] px-2 py-0.5">
                    Overlay rds/
                  </span>
                  <span className="rounded-full border border-[#313244] bg-[#0b1120] px-2 py-0.5">
                    {legacyIndexedFileCount} arquivo(s) indexado(s)
                  </span>
                  <span className="rounded-full border border-[#313244] bg-[#0b1120] px-2 py-0.5">
                    Build &amp; Run delega ao build C do host (Makefile ou wrapper SGDKForge)
                  </span>
                  <span className="rounded-full border border-[#f9e2af]/30 bg-[#f9e2af]/10 px-2 py-0.5 text-[#f9e2af]">
                    Experimental
                  </span>
                </div>
                <ul data-testid="legacy-host-edit-scope" className="mt-3 space-y-1 text-[11px] leading-5 text-[#94a3b8]">
                  <li>
                    <span className="font-semibold text-[#a6e3a1]">Consumido pelo build C:</span> assets projetados de{" "}
                    <span className="font-mono text-[#e4e4e7]">res/</span> editados no mesmo arquivo (hardlink). Edições desvinculadas recusam o build.
                  </li>
                  <li>
                    <span className="font-semibold text-[#f9e2af]">Só organização no Studio:</span> cenas, entidades e grafos do overlay{" "}
                    <span className="font-mono text-[#e4e4e7]">rds/</span>. Recursos de animação ficam no catálogo, sem instância em cena; instâncias, estados e transições são do C.
                  </li>
                  <li>
                    <span className="font-semibold text-[#a6e3a1]">Consumido pelo build C:</span> lógica C de{" "}
                    <span className="font-mono text-[#e4e4e7]">src/</span> e{" "}
                    <span className="font-mono text-[#e4e4e7]">inc/</span> editada pelos nodes (grafo em{" "}
                    <span className="font-mono text-[#e4e4e7]">rds/code/</span>; build em cópia).
                  </li>
                  <li>
                    <span className="font-semibold text-[#f38ba8]">Requer integração adicional:</span> manifests{" "}
                    <span className="font-mono text-[#e4e4e7]">.res</span> (somente leitura nesta workspace).
                  </li>
                </ul>
              </section>
            ) : null}

            <section className={`rounded border border-[var(--rds-border-default)] p-2 ${view === "gallery" && !adapterDocument ? "order-2" : ""}`}>
              <div className="mb-2 text-xs font-semibold">
                Cenas
              </div>
              <div className="space-y-1">
                {adapterDocument && activeScene ? <button type="button" onClick={onOpenSceneEditor} className="w-full rounded-lg px-2 py-1 text-left text-[#cdd6f4]">{activeScene.display_name}</button> : scenes.length > 0 ? (
                  scenes.map((scene) => {
                    const selected = selection?.kind === "scene" && selection.scene.path === scene.path;
                    const active = activeScenePath === scene.path;
                    return (
                      <button
                        key={scene.path}
                        type="button"
                        onClick={() => { setExplorerAssetPath(null); setSelection({ kind: "scene", scene }); }}
                        className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[12px] transition-colors ${
                          selected
                            ? "bg-[#7dd3fc]/12 text-[#e0f2fe]"
                            : "text-[#d4d4d8] hover:bg-[#111827] hover:text-[#ffffff]"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="truncate font-medium">{scene.display_name}</div>
                          <div className="truncate text-[10px] text-[#64748b]">{scene.path}</div>
                        </div>
                        {active ? (
                          <span className="rounded-full border border-[#a6e3a1]/30 bg-[#a6e3a1]/10 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-[0.16em] text-[#bbf7d0]">
                            Active
                          </span>
                        ) : null}
                      </button>
                    );
                  })
                ) : (
                  <div className="rounded-xl border border-dashed border-[#334155] px-3 py-4 text-[11px] text-[#64748b]">
                    Nenhuma cena encontrada.
                  </div>
                )}
              </div>
            </section>

            <section className={view === "gallery" && !adapterDocument ? "order-1" : ""} aria-label="Recursos do projeto">
              {adapterDocument ? <span className="break-all px-2 font-mono text-xs">src/duel_mirror_round.inc</span>
                : visibleAssets.length === 0 ? <p className="p-2 text-xs">Nenhum arquivo para estes filtros.</p>
                : view === "gallery" ? <>
                  <div className="rds-explorer-gallery" data-testid="explorer-gallery">
                    {visibleAssets.slice(0, galleryLimit).map(asset => (
                      <button key={asset.relative_path} type="button" className="rds-explorer-asset-card"
                        data-testid={`explorer-asset-${asset.relative_path}`} aria-pressed={asset.relative_path === selectedAssetPath}
                        onClick={() => selectAsset(asset)} title={asset.relative_path}>
                        <span className="rds-explorer-thumbnail" aria-hidden="true">
                          {asset.kind === "image" && activeProjectDir ? (
                            <AssetGalleryThumbnail asset={asset} projectDir={activeProjectDir} sprite={spritesByAsset.get(asset.relative_path)} />
                          ) : <Icon name={asset.kind === "audio" ? "music" : "studio-files"} size={31} />}
                        </span>
                        <span className="block w-full truncate font-semibold">{asset.relative_path.split("/").pop()}</span>
                        <span className="block text-[var(--rds-text-secondary)]">{assetCategory(asset)}</span>
                      </button>
                    ))}
                  </div>
                  {visibleAssets.length > galleryLimit && <button type="button" className="rds-authoring-button mt-2"
                    onClick={() => setGalleryLimit(limit => limit + GALLERY_PAGE)}>Mostrar mais</button>}
                </> : <AssetTreeBranch node={assetTree} collapsed={collapsedFolders} selectedPath={selectedAssetPath}
                  onToggle={toggleFolder} onSelect={selectAsset} depth={0} />}
            </section>

            {legacySections.length > 0 ? (
              <section className="rounded-2xl border border-[#1f2937] bg-[#0f172a]/60 p-3">
                <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-[#f9e2af]">
                  Host SGDK
                </div>
                <div className="space-y-3">
                  {legacySections.map((section) => (
                    <div key={section.id} className="rounded-xl border border-[#1f2937] bg-[#0b1120] p-2">
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#f9e2af]">
                          {section.label}
                        </span>
                        <span className="text-[10px] text-[#52525b]">{section.files.length}</span>
                      </div>
                      <div className="space-y-1">
                        {section.files.map((file) => {
                          const selected = selection?.kind === "legacy" && selection.path === file;
                          return (
                            <button
                              key={file}
                              type="button"
                              onClick={() => { setExplorerAssetPath(null); setSelection({ kind: "legacy", path: file }); }}
                              className={`w-full rounded-lg px-2 py-1 text-left font-mono text-[10px] transition-colors ${
                                selected
                                  ? "bg-[#f9e2af]/10 text-[#f9e2af]"
                                  : "text-[#d4d4d8] hover:bg-[#111827]"
                              }`}
                              title={file}
                            >
                              {file}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}
          </div>
        </aside>

        <section className="rds-explorer-content">
          <div className={selection?.kind === "asset" ? "h-full min-h-0" : "min-h-full p-4"}>
            {error ? (
              <div className="rounded-2xl border border-[#f38ba8]/35 bg-[#f38ba8]/10 px-4 py-3 text-[12px] text-[#fecdd3]">
                {error}
              </div>
            ) : null}

            {adapterDocument}
            {!adapterDocument && !error && !selection ? (
              <div className="flex min-h-[360px] items-center justify-center rounded-3xl border border-dashed border-[#334155] bg-[#0b1120]/60 px-8 text-center">
                <div>
                  <div className="text-[12px] font-semibold uppercase tracking-[0.2em] text-[#7dd3fc]">
                    Explorer Ready
                  </div>
                  <p
                    data-testid="explorer-empty-state-copy"
                    className="mt-3 max-w-lg text-[13px] leading-6 text-[#94a3b8]"
                  >
                    {isLegacyOverlayProject
                      ? "Selecione uma cena do overlay, um asset canonico ou um arquivo legado do host SGDK para navegar entre o que continua editavel em rds/ e o que permanece somente leitura."
                      : "Selecione uma cena, asset ou arquivo legado para navegar pela estrutura sintetizada do projeto."}
                  </p>
                </div>
              </div>
            ) : null}

            {selection?.kind === "scene" ? (
              <div className="space-y-4">
                <div className="rounded-3xl border border-[#1f2937] bg-[#0b1120]/70 p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[#7dd3fc]">
                        Scene File
                      </div>
                      <h2 className="mt-2 text-xl font-semibold text-[#f8fafc]">
                        {selection.scene.display_name}
                      </h2>
                      <p className="mt-2 font-mono text-[12px] text-[#94a3b8]">{selection.scene.path}</p>
                      <p
                        data-testid="explorer-selection-source"
                        className="mt-3 text-[11px] text-[#94a3b8]"
                      >
                        Origem:{" "}
                        <span className="font-semibold text-[#e4e4e7]">
                          {isLegacyOverlayProject ? "overlay rds/scenes" : "projeto canônico"}
                        </span>
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleActivateScene(selection.scene.path)}
                        disabled={!activeProjectDir || switchingScene || activeScenePath === selection.scene.path}
                        className="rounded-xl border border-[#7dd3fc]/30 bg-[#7dd3fc]/10 px-3 py-2 text-[12px] font-semibold text-[#dff6ff] transition-colors hover:bg-[#7dd3fc]/18 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {switchingScene && activeScenePath !== selection.scene.path ? "Abrindo..." : "Ativar cena"}
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenSceneEditor?.()}
                        className="rounded-xl border border-[#313244] bg-[#111827] px-3 py-2 text-[12px] font-semibold text-[#cbd5e1] transition-colors hover:bg-[#1f2937]"
                      >
                        Abrir no Scene Editor
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            {selection?.kind === "asset" && (
              <div className="rds-explorer-asset-layout">
                <section className="rds-explorer-file-preview" aria-label="Prévia do arquivo">
                  <div>
                    <h2 className="break-words text-lg font-semibold">{selection.asset.relative_path.split("/").pop()}</h2>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {selection.asset.kind === "image" && (
                        <button type="button" data-testid="explorer-edit-asset" onClick={openSelectedAssetInArt}
                          disabled={needsChoice} aria-describedby={needsChoice ? "explorer-use-reason" : undefined} className="rds-authoring-button"
                          title={needsChoice ? reason : undefined}>
                          <Icon name="brush" size={15} /> {chosenUse?.binding === "tilemap.tileset" ? "Editar tilemap" : "Editar em Pixels"}
                        </button>
                      )}
                      {linkedEntity && linkedSprite && (
                        <button type="button" data-testid="explorer-open-animate" className="rds-authoring-button"
                          aria-disabled={!firstAnimation} title={animationReason} data-tool-hint={animationReason}
                          onClick={() => {
                            if (!firstAnimation) return;
                            rememberOrigin("explorer-open-animate");
                            openStudioEditor({ focus: { task: "character", entityId: linkedEntity.entity_id, animation: firstAnimation } });
                          }}>
                          <Icon name="play" size={15} /> Animar
                        </button>
                      )}
                      {selectableUses.length > 0 && (
                        <button type="button" data-testid="explorer-view-in-scene" className="rds-authoring-button"
                          onClick={() => openSelectedAssetUse("scene")} disabled={!chosenUse} title={needsChoice ? reason : undefined} aria-describedby={needsChoice ? "explorer-use-reason" : undefined}>Ver na cena</button>
                      )}
                      <button type="button" data-testid="explorer-view-uses" className="rds-authoring-button" aria-expanded={showUses}
                        onClick={() => setShowUses(value => !value)}>Ver usos ({selectedAssetUses.length})</button>
                    </div>
                  </div>
                  {selection.asset.kind === "image" && activeProjectDir ? (
                    <AssetImageStage key={selection.asset.relative_path} asset={selection.asset} projectDir={activeProjectDir} manual={zoom} setManual={setZoom} />
                  ) : (
                    <div className="grid min-h-48 place-items-center rounded border border-[var(--rds-border-default)]">
                      {selection.asset.kind === "audio" && activeProjectDir && /\.(?:wav|ogg|mp3|flac|m4a)$/i.test(selection.asset.relative_path)
                        ? <audio aria-label="Ouvir arquivo" controls preload="none" src={resolveProjectAssetPreviewSrc(activeProjectDir, selection.asset.relative_path) ?? undefined} />
                        : <p className="p-3 text-sm">Prévia indisponível para este formato.</p>}
                    </div>
                  )}
                </section>
                <aside className="rds-explorer-file-properties" data-testid="explorer-file-properties" aria-label="Propriedades do arquivo">
                  <h3 className="border-b border-[var(--rds-border-default)] pb-2 text-sm font-semibold">Propriedades do arquivo</h3>
                  <dl className="rds-explorer-metadata">
                    <dt>Tipo</dt><dd>{linkedSprite ? "Atlas de sprite" : assetCategory(selection.asset)}</dd>
                    {selection.asset.image_width && selection.asset.image_height ? <>
                      <dt>Dimensões</dt><dd>{selection.asset.image_width} × {selection.asset.image_height} px</dd>
                    </> : null}
                    {linkedSprite && <>
                      <dt>Célula</dt><dd>{linkedSprite.frame_width} × {linkedSprite.frame_height} px</dd>
                    </>}
                    <dt>Caminho</dt><dd className="break-all font-mono">{selection.asset.relative_path}</dd>
                    <dt className="sr-only">Origem</dt>
                    <dd data-testid="explorer-selection-source" className="col-span-2 break-all" title={selection.asset.absolute_path}>
                      Origem: {isLegacyOverlayProject ? "assets canônicos do overlay" : "projeto canônico"}
                    </dd>
                  </dl>
                  {linkedSprite && <>
                    <h4 className="mt-4 text-xs font-semibold">Paleta vinculada · PAL {linkedSprite.palette_slot ?? 0}</h4>
                    {linkedPalette && <div className="mt-2 flex flex-wrap gap-1" aria-label="Cores da paleta">
                      {linkedPalette.colors.map((color, index) => <span key={index} className="size-4 rounded border border-[var(--rds-border-default)]"
                        style={{ backgroundColor: color }} title={color} />)}
                    </div>}
                    <button type="button" data-testid="explorer-open-palette" className="rds-authoring-button mt-2" onClick={() => {
                      openSelectedAssetUse("scene", "explorer-open-palette");
                      useSceneAttentionStore.getState().requestPalettes();
                    }}><Icon name="palette" size={14} /> Abrir paleta</button>
                  </>}
                  {needsChoice && <p role="status" tabIndex={-1} id="explorer-use-reason">{reason}</p>}
                  {(selectableUses.length > 1 || (expired && selectableUses.length > 0)) && (
                    <label className="mt-4 grid gap-1 text-xs" htmlFor="explorer-asset-use">Instância usada nas ações
                      <select id="explorer-asset-use" data-testid="explorer-asset-use" value={chosenUse ? selectableUses.indexOf(chosenUse) : -1}
                        aria-describedby={needsChoice ? "explorer-use-reason" : undefined}
                        onChange={event => {
                          const use = selectableUses[Number(event.target.value)];
                          setUseKey(use ? keyFor(use) : null);
                        }} className="w-full rounded border border-[var(--rds-border-default)] p-2">
                        <option value={-1}>Escolha uma instância</option>
                        {selectableUses.map((use, index) => <option key={keyFor(use)} data-entity-id={use.entityId} value={index}>{use.label}</option>)}
                      </select>
                    </label>
                  )}
                  {showUses && (
                    <div data-testid="explorer-asset-uses" className="mt-3 rounded border border-[var(--rds-border-default)] p-2 text-xs">
                      {selectedAssetUses.length === 0 ? <p>Sem uso na cena ativa.</p> :
                        <ul className="space-y-1">{selectedAssetUses.map((use, index) => <li key={`${use.entityId}-${index}`}>
                          {use.label}{use.positionLabel ? ` · ${use.positionLabel}` : ""}
                        </li>)}</ul>}
                    </div>
                  )}
                  {linkedEntity?.components.logic && (
                    <button type="button" data-testid="explorer-open-logic" className="rds-authoring-button mt-3"
                      onClick={() => openSelectedAssetUse("actions")}>Lógica do objeto</button>
                  )}
                  {activeProjectDir && activeScene && selection.asset.kind === "image" && (
                    <ReplaceLinkedAtlasPanel
                      key={JSON.stringify([activeProjectDir, activeScenePath, sceneRevision, selection.asset.relative_path, chosenUse?.entityId])}
                      projectDir={activeProjectDir} scene={activeScene} assets={assets}
                      asset={selection.asset.relative_path} chosen={chosenUse?.entityId}
                    />
                  )}
                </aside>
              </div>
            )}

            {selection?.kind === "legacy" ? (
              <div className="space-y-4">
                {activeProjectDir && /^(src|inc)\/.*\.(c|h)$/i.test(selection.path) ? (
                  <CGraphPanel projectDir={activeProjectDir} sourceFile={selection.path} />
                ) : null}
                <div className="rounded-3xl border border-[#1f2937] bg-[#0b1120]/70 p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[#f9e2af]">
                        Legacy Host File
                      </div>
                      <h2 className="mt-2 break-all font-mono text-[16px] font-semibold text-[#f8fafc]">
                        {selection.path}
                      </h2>
                    </div>
                    <span className="rounded-full border border-[#313244] bg-[#111827] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#f9e2af]">
                      {/^(src|inc)\/.*\.(c|h)$/i.test(selection.path) ? "Original · edite pelos nodes" : "Read-only"}
                    </span>
                  </div>

                  {legacyBusy ? (
                    <div className="mt-4 text-[12px] text-[#89b4fa]">Carregando preview...</div>
                  ) : null}

                  {legacyError ? (
                    <div className="mt-4 rounded-2xl border border-[#f38ba8]/35 bg-[#f38ba8]/10 px-4 py-3 text-[12px] text-[#fecdd3]">
                      {legacyError}
                    </div>
                  ) : null}

                  {legacyPreview ? (
                    <>
                      <p className="mt-4 break-all font-mono text-[11px] text-[#64748b]">
                        {legacyPreview.absolute_path}
                      </p>
                      <p className="mt-2 text-[12px] text-[#94a3b8]">{legacyPreview.note}</p>
                      <pre className="mt-4 max-h-[420px] overflow-auto rounded-2xl border border-[#1f2937] bg-[#020617] p-4 text-[11px] leading-6 text-[#cbd5e1]">
                        {legacyPreview.content}
                      </pre>
                    </>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        </section>
      </div>
    </div>
  );
}
