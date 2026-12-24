import { useState } from "react";
import { activeVisualCamera } from "../../core/cameraWorkflow";
import { getEntityDisplayName } from "../../core/entityDisplay";
import { entityEditLock, entityLockScopeKey, resolvedTilemapPlanes } from "../../core/sceneComposition";
import { expandCollision, expandTilemap, expansionIssue } from "../../core/levelExpansion";
import { useEditorStore } from "../../core/store/editorStore";
import { studioFrame } from "../../core/studioVideoMode";
import Dialog from "../common/Dialog";
import SceneArtwork from "./SceneArtwork";
import type { ViewportAssetCacheEntry } from "./sceneArtworkRenderer";

const style = "rds-authoring-button";

export default function LevelSizeControl({ blocked, getAsset, onExpanded }: {
  blocked: boolean;
  getAsset: (path: string) => ViewportAssetCacheEntry | null;
  onExpanded: (id: string) => void;
}) {
  const scene = useEditorStore(s => s.activeScene);
  const project = useEditorStore(s => s.activeProjectDir);
  const path = useEditorStore(s => s.activeScenePath);
  const target = useEditorStore(s => s.activeTarget);
  const videoWidth = useEditorStore(s => s.megadriveVideoWidth);
  const videoHeight = useEditorStore(s => s.megadriveVideoHeight);
  const locks = useEditorStore(s => s.lockedEntityIdsByScene[entityLockScopeKey(project, path)]);
  const selected = useEditorStore(s => s.selectedEntityId);
  const current = useEditorStore(s => s.activeTilemapId);
  const [draft, setDraft] = useState<{id:string; width:number; height:number; edge:boolean} | null>(null);
  if (!scene || !project) return null;
  const frame = studioFrame(target, videoWidth, videoHeight);
  const maps = resolvedTilemapPlanes(scene.entities).filter(m => m.plane !== "WINDOW");
  const initial = maps.find(m => m.entityId === selected) ?? maps.find(m => m.entityId === current)
    ?? maps.find(m => m.plane === "BG_B") ?? maps[0];
  const entity = scene.entities.find(e => e.entity_id === (draft?.id ?? initial?.entityId));
  const map = entity?.components.tilemap;
  const reason = target !== "megadrive" ? "A ampliação integrada está disponível no Mega Drive."
    : blocked ? "Finalize a edição de pixels para ampliar a fase." : !maps.length ? "Crie um mapa de tiles primeiro." : "";
  function choose(id: string) {
    const tm = scene?.entities.find(e => e.entity_id === id)?.components.tilemap;
    if (tm) setDraft({ id, width: tm.map_width, height: tm.map_height, edge: true });
  }
  const open = draft && map && entity;
  const asset = open && map ? getAsset(map.tileset) : null;
  const error = draft && map && entity ? reason || (entityEditLock(draft.id, scene.layers, locks ?? []).locked ? "Desbloqueie o mapa em Construir."
    : !asset?.width || !asset.height ? "Aguarde a imagem do mapa ou confira o arquivo."
    : expansionIssue(scene, draft.id, draft.width, draft.height)) : null;
  const camera = activeVisualCamera(scene);
  const follow = scene.entities.find(e => e.components.camera?.follow_entity && !e.components.camera.visual);
  const size = (w: number, h: number) => w * 8 + " × " + h * 8 + " px";
  function apply() {
    const state = useEditorStore.getState();
    if (!scene || !map || !draft || error || !asset?.width || !asset.height || state.activeScene !== scene
      || state.pendingHistorySnapshot || state.activeScenePath !== path || state.activeProjectDir !== project) return;
    const { id, width, height, edge } = draft;
    const tilemap = expandTilemap(map, width, height, edge, { width: asset.width, height: asset.height });
    const grid = scene.collision_map;
    const collision = grid && expandCollision(grid, width * 8, height * 8, edge);
    state.beginHistoryCapture();
    state.updateEntity(id, { components: { tilemap } }, { recordHistory: false });
    if (collision && collision !== grid) state.setCollisionMap(collision);
    state.commitHistoryCapture();
    setDraft(null);
    onExpanded(id);
  }
  return <>
    <button type="button" className={style} disabled={!!reason} data-testid="level-expand"
      title={reason || "Aumentar o mapa e a colisão sem alterar a resolução do jogo"}
      onClick={() => choose(initial.entityId)}>Ampliar fase</button>
    <Dialog open={!!open} title="Ampliar fase · Mega Drive" onClose={() => setDraft(null)}
      className="!w-[min(680px,94vw)] max-h-[92vh]" testId="level-size-dialog"
      footer={<><button type="button" className={style} onClick={() => setDraft(null)}>Cancelar</button>
        <button type="button" className={style} data-testid="level-apply" onClick={apply}
          disabled={!!error || !draft || !map || (draft.width === map.map_width && draft.height === map.map_height)}>Aplicar e enquadrar</button></>}>
      {draft && map && <div className="space-y-3 text-sm text-[var(--rds-text-primary)]">
        <label>Mapa da fase <select className={style} value={draft.id} onChange={event => choose(event.target.value)}>
          {maps.map(m => <option key={m.entityId} value={m.entityId}>{getEntityDisplayName(scene.entities.find(e=>e.entity_id===m.entityId)!)} · Plano {m.plane.slice(-1)}</option>)}
        </select></label>
        <p>A câmera mostra {frame.width} × {frame.height} px. O mapa pode ocupar várias telas.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={style} data-testid="level-right"
            onClick={() => setDraft({ ...draft, width: draft.width + Math.ceil(frame.width / 8) })}>+ 1 tela à direita →</button>
          <button type="button" className={style} data-testid="level-down"
            onClick={() => setDraft({ ...draft, height: draft.height + Math.ceil(frame.height / 8), edge: false })}>+ 1 tela abaixo ↓</button>
          <button type="button" className={style} onClick={() => choose(draft.id)}>Restaurar medidas</button>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {(["width","height"] as const).map(key => <label key={key}>{key === "width" ? "Colunas" : "Linhas"} <input
            data-testid={"level-" + key} type="number" className={style + " w-20"} max={128}
            min={key === "width" ? map.map_width : map.map_height} value={draft[key] || ""}
            onChange={event => setDraft({...draft, [key]: Number(event.target.value)})} /></label>)}
          <b>{size(map.map_width,map.map_height)} → {size(draft.width,draft.height)}</b>
        </div>
        {!error && <svg className="block h-44 w-full rounded bg-[var(--rds-surface-inset)]" viewBox={`0 0 ${draft.width*8} ${draft.height*8}`}>
          <rect width="100%" height="100%" fill="var(--rds-studio-accent)" opacity=".2" />
          <svg width={map.map_width*8} height={map.map_height*8} overflow="hidden">
            <SceneArtwork project={project} scene={scene} target={target} />
          </svg>
          <rect width={frame.width} height={frame.height} stroke="white" strokeDasharray="5 3" fill="none" strokeWidth={2}/>
        </svg>}
        {error && <p role="alert" className="font-semibold text-[var(--rds-status-error)]">{error}</p>}
        <label>Área nova <select className={style} value={draft.edge ? "edge" : "empty"}
          onChange={event => setDraft({...draft,edge:event.target.value==="edge"})}>
          <option value="edge">Continuar os tiles da borda e a colisão</option>
          <option value="empty">Vazia, sem colisão</option>
        </select></label>
        <p>O tracejado indica uma tela. A área colorida mostra o espaço novo. Os objetos continuam nas posições atuais. Use Desfazer para reverter.</p>
        <p>{camera ? "A câmera visual mantém seus limites. Em Configurar câmera, escolha a camada ampliada para ajustar a área."
          : follow ? "A câmera acompanha " + follow.components.camera?.follow_entity + ". Use Testar projeto para percorrer a fase."
          : "Para rolar no jogo, abra Configurar câmera e escolha o personagem a acompanhar."}</p>
      </div>}
    </Dialog>
  </>;
}
