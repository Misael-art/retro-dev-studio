// Clipboard/drop transport and scene proposal over the existing art/palette writers.
import { occurrenceIds } from "./characterTimeline";
import { invoke } from "@tauri-apps/api/core";
import type { AnimationDef, Entity, PaletteEntry, Scene } from "./ipc/sceneService";
import { createSpriteEntityFromAsset, createTilemapEntityFromAsset } from "./editorEntityFactory";
import { fetchPalettePlan, newErrors, type PalettePlan } from "./palettePlan";
import { buildSheetIndices, deserializePixelDoc, exportPixelAsset, mdColorToCss, pixelFrameHeight, pixelFrameTicks, type PixelDoc, type PixelConversion } from "./pixelEditor";
import { savePixelArtAsset } from "./ipc/artStudioService";

export type ImageRole = "sprite" | "background";
export interface ImageInput { name?: string; bytes?: number[]; path?: string; url?: string }
export interface PreparedImage {
  source_relative: string; name: string; source_width: number; source_height: number; frame_count: number;
  preview_base64: string; suggested_role: ImageRole; background_mode: string; warnings: string[]; doc_json: string | null;
  preview_url?: string;
  sheet_hint?: boolean;
}
export interface ImageCandidate { entity: Entity; doc: PixelDoc; assetPath: string; prepared: PreparedImage }
export type SheetBackground = "auto" | "keep" | "uniform" | "checker" | "cells";
export interface SheetRect { x: number; y: number; width: number; height: number }
export interface SheetClip { name: string; frames: SheetRect[]; fps: number; loop: boolean; anchor: "base" | "center" | "layout" }
export interface SheetAnnotation { rect: SheetRect; text: string; ignore: boolean }
export interface PreparedSheet {
  clips: SheetClip[]; annotations: SheetAnnotation[]; empty: SheetRect[]; background: string;
  warnings: string[]; original_base64: string; preview_base64: string;
}
export interface SheetSelection { clips: SheetClip[]; background: SheetBackground; ignore: SheetRect[] }

export function detectSpriteSheet(projectRoot: string, source: string, background: SheetBackground): Promise<PreparedSheet> {
  return invoke("art_detect_sheet", { projectRoot, source, background });
}

export function convertSpriteSheet(projectRoot: string, image: PreparedImage, selection: SheetSelection, conversion: PixelConversion): Promise<PreparedImage> {
  return invoke("art_convert_sheet", { projectRoot, source: image.source_relative, name: image.name, selection, conversion });
}
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const IMAGE_CONVERSIONS: { id: PixelConversion; name: string; description: string }[] = [
  { id: "balanced", name: "Agrupamento de cores", description: "Inspirado no agrupamento k-means do SGDKForge, adaptado com frequência e inicialização determinística. Equilibra áreas grandes e detalhes no RGB333 do Mega Drive." },
  { id: "dominant", name: "Contornos limpos", description: "Fluxo sem dithering do SMSForge adaptado ao Mega Drive. Prioriza cores frequentes; indicado para sprites e pixel art." },
  { id: "floyd", name: "Gradientes suaves", description: "Difusão Floyd–Steinberg do SMSForge adaptada ao Mega Drive. Aproxima transições com pequenos pontos; pode aumentar os tiles únicos." },
];

export async function imageFileInput(file: File): Promise<ImageInput> {
  if (file.size > MAX_IMAGE_BYTES) throw new Error("A imagem excede 20 MB. Nenhum objeto foi alterado.");
  const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader(); reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(new Error("Não foi possível ler a imagem.")); reader.readAsArrayBuffer(file);
  });
  return { name: file.name || "imagem_colada", bytes: Array.from(new Uint8Array(bytes)) };
}

/** Read markup without attaching it to the document or executing anything. */
export function imageTransferSources(transfer: DataTransfer): (File | ImageInput)[] {
  const providedFiles = Array.from(transfer.files ?? []);
  if (!providedFiles.length) for (const item of Array.from(transfer.items ?? [])) {const file=item.kind==="file"?item.getAsFile():null;if(file)providedFiles.push(file);}
  const files = providedFiles.filter(f => f.type.startsWith("image/") || /\.(png|gif|jpe?g|webp|bmp|ppm)$/i.test(f.name));
  const html = transfer.getData("text/html").slice(0, 256 * 1024);
  // Template content stays inert, including image/iframe resource loading.
  // Parse only for metadata; copied markup never enters the live document.
  const markup = document.createElement("template");
  markup.innerHTML = html;
  const src = markup.content.querySelector("img")?.getAttribute("src");
  const uri = transfer.getData("text/uri-list").split(/\r?\n/).find(line => line && !line.startsWith("#"));
  const plain = transfer.getData("text/plain").trim();
  const url = [src, uri, /\.(png|gif|jpe?g|webp|bmp)(?:[?#]|$)/i.test(plain) ? plain : null].find(s => s?.startsWith("https://") && s.length <= 8192);
  // Prefer the original browser image, including extensionless CDN URLs.
  // A flattened PNG cannot tell us whether the original was animated. Retain
  // an explicitly supplied animation file; otherwise never silently flatten.
  const animationFile = files.some(f => f.type === "image/gif" || /\.(gif|webp|apng)$/i.test(f.name));
  if (url && !animationFile) {
    try {
      const path = new URL(url).pathname.split("/").pop() || "imagem_web";
      let name = path;
      try { name = decodeURIComponent(path); } catch { /* Retain malformed percent escapes as a safe display name. */ }
      return [{ url, name }];
    } catch { return files; }
  }
  if (src?.startsWith("data:image/")) {
    const match=src.match(/^data:image\/(png|gif|webp|bmp|jpe?g);base64,([a-z0-9+/=\s]+)$/i);
    if(match)try{const raw=atob(match[2]);return [new File([Uint8Array.from(raw,c=>c.charCodeAt(0))],`imagem_colada.${match[1]}`,{type:`image/${match[1]}`})];}catch{/* Keep an available raster file if embedded data is malformed. */}
  }
  if (!files.length) {
    const local = transfer.getData("text/uri-list") || plain;
    const paths: ImageInput[] = [];
    for (const line of local.split(/\r?\n/).slice(0,16)) {
      if (!/^file:\/\//i.test(line)) continue;
      try {
        const parsed = new URL(line);
        if (parsed.hostname && parsed.hostname !== "localhost") continue;
        let path = decodeURIComponent(parsed.pathname);
        if (/^\/[a-z]:\//i.test(path)) path = path.slice(1);
        if (/\.(png|gif|jpe?g|webp|bmp|ppm)$/i.test(path)) paths.push({ path, name: path.split(/[\\/]/).pop() });
      } catch { /* A malformed file URI must not break ordinary paste. */ }
    }
    if (paths.length) return paths;
  }
  return files;
}

export function editableImageTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest("input,textarea,[contenteditable='true'],[role='textbox']"));
}

export function prepareImage(projectRoot: string, input: ImageInput, role?: ImageRole, background = "auto", conversion?: PixelConversion): Promise<PreparedImage> {
  return invoke<PreparedImage>("art_ingest_input", { projectRoot, input, role: role ?? null, background, ...(conversion ? { conversion } : {}) });
}

export async function captureClipboardImage(projectRoot:string):Promise<PreparedImage|null> {
  const capture=await invoke<{image:PreparedImage|null;html:string|null}>("art_ingest_clipboard",{projectRoot});
  if (!capture) return null;
  if(capture.html){
    const sources=imageTransferSources({files:[],items:[],getData:(type:string)=>type==="text/html"?capture.html??"":""} as unknown as DataTransfer);
    const source=sources[0];
    if(source)return prepareImage(projectRoot,source instanceof File?await imageFileInput(source):source);
  }
  return capture.image;
}

/** SGDK timers are bytes. Split long holds into occurrences of the same source
 * frame instead of wrapping their delay or duplicating the source PNG pixels. */
export function pixelDocAnimation(doc: PixelDoc, indices = doc.frames.flatMap((frame, index) => frame.generatedClip ? [] : [index]), loop = true, projectFps = 60): AnimationDef {
  const frames: number[] = [], frame_durations: number[] = [];
  const poses = indices.length ? indices : [0];
  poses.forEach(index => {
    const frame = doc.frames[index];
    let ticks = pixelFrameTicks(frame.durationMs, projectFps);
    while (ticks > 0) {
      frames.push(index); frame_durations.push(Math.min(ticks, 255)); ticks -= 255;
      if (frames.length > 255) throw new Error("A animação excede 255 ocorrências no Mega Drive. O original foi preservado; use uma versão com menos quadros ou menor duração.");
    }
  });
  return { frames, frame_durations, fps: Math.max(1, Math.min(projectFps, Math.round(1000 / doc.frames[poses[0]].durationMs))), loop };
}

function importedSheetAnimations(doc: PixelDoc, projectFps: number): Record<string, AnimationDef> | undefined {
  if (!doc.spriteSheetClips?.length) return undefined;
  const indices = new Map(doc.frames.map((frame, index) => [frame.id, index]));
  return Object.fromEntries(doc.spriteSheetClips.map(clip => {
    const definition = pixelDocAnimation(doc, clip.frameIds.map(id => indices.get(id)!), clip.loop, projectFps);
    return [clip.name, { ...definition, fps: clip.fps, occurrence_ids: occurrenceIds(definition) }];
  }));
}

export async function publishImage(projectDir: string, prepared: PreparedImage, role: ImageRole, scene: Scene, position?: { x: number; y: number }, projectFps = 60): Promise<ImageCandidate> {
  if (!prepared.doc_json) throw new Error("A conversão da imagem não foi concluída.");
  const doc = deserializePixelDoc(prepared.doc_json);
  const animations = role === "sprite" ? importedSheetAnimations(doc, projectFps) ?? { idle: pixelDocAnimation(doc, undefined, true, projectFps) } : undefined;
  doc.name = `${prepared.name}_${crypto.randomUUID().replace(/-/g, "")}`;
  const exported = await exportPixelAsset(doc);
  const saved = await savePixelArtAsset(projectDir, doc.name, exported.png, exported.document);
  const common = { assetPath: saved.png_relative, existingEntityIds: scene.entities.map(e => e.entity_id), suggestedName: prepared.name, ...position };
  const entity = role === "background" ? createTilemapEntityFromAsset({ ...common, mapWidth: doc.width / 8, mapHeight: doc.height / 8 })
    : createSpriteEntityFromAsset({ ...common, target: "megadrive", includeStarterLogic: scene.entities.length === 0 && scene.background_layers.length === 0 });
  if (entity.components.tilemap) entity.components.tilemap.cells = Array.from({length: doc.width * doc.height / 64}, (_, i) => i + 1);
  if (entity.components.sprite) entity.components.sprite = {
    ...entity.components.sprite, frame_width: doc.width, frame_height: pixelFrameHeight(doc), meta_sprite: doc.width > 32 || pixelFrameHeight(doc) > 32,
    animations,
  };
  entity.components.logic = { ...entity.components.logic, logic_hints: [...(entity.components.logic?.logic_hints ?? []), `pixel_art:document=${saved.doc_relative}`, ...(prepared.source_relative ? [`art_ingress:original=${prepared.source_relative}`] : [])] };
  return { entity, doc, assetPath: saved.png_relative, prepared };
}

export function imageAnimations(definitions: Record<string, AnimationDef> | undefined, doc: PixelDoc, previous?: PixelDoc, projectFps = 60) {
  const animations = { ...(definitions && Object.keys(definitions).length ? definitions : importedSheetAnimations(previous ?? doc, projectFps)) };
  const previousFrames = previous?.frames ?? doc.frames;
  const nextIndices = new Map(doc.frames.map((frame, index) => [frame.id, index]));
  const ambiguous = previous && (nextIndices.size !== doc.frames.length || new Set(previousFrames.map((frame) => frame.id)).size !== previousFrames.length);
  const originals = new Map(previousFrames.map(frame => [frame.id, frame]));
  const variants = doc.frames.filter(frame => frame.variant && !originals.has(frame.id));
  const scopedAtlas = previousFrames.some(frame => frame.variant) || doc.frames.some(frame => frame.variant);
  for (const [name, definition] of Object.entries(animations)) {
    if (name === "idle" && !scopedAtlas && !isAuthoredIdle(definition)) continue;
    if (ambiguous) throw new Error(`A animação «${name}» usa um atlas com identidades de quadros ambíguas.`);
    const remap = (index: number) => {
      let source = previousFrames[index];
      const seen = new Set<string>();
      while (source?.variant && !nextIndices.has(source.id) && !seen.has(source.id)) {
        seen.add(source.id);
        source = originals.get(source.variant.sourceId)!;
      }
      const next = source && nextIndices.get(source.id);
      if (next === undefined) throw new Error(`O quadro ${index + 1} é usado em «${name}». Restaure-o ou remapeie essa ocorrência antes de salvar.`);
      return next;
    };
    let mapped = remapAnimationImages(definition, remap);
    // Undoing a split can bring the two copies of a frame-wide box together.
    if (mapped.hitboxes && definition.hitboxes && mapped !== definition && scopedAtlas) {
      const firstSource = new Map<string, number>();
      const restored = mapped.hitboxes.filter((box, i) => {
        if (box.occurrence_id) return true;
        const key = JSON.stringify([box.frame, box.kind, box.x, box.y, box.width, box.height]);
        const oldFrame = definition.hitboxes![i].frame;
        if (firstSource.has(key)) return firstSource.get(key) === oldFrame;
        firstSource.set(key, oldFrame);
        return true;
      });
      if (restored.length !== mapped.hitboxes.length) mapped = { ...mapped, hitboxes: restored };
    }
    const ids = occurrenceIds(definition);
    for (const { id, variant } of variants) {
      if (!variant || variant.animation !== name) continue;
      const source = nextIndices.get(variant.sourceId);
      const next = nextIndices.get(id)!;
      const affected = new Set(variant.occurrences);
      if (source === undefined || variant.occurrences.some(occ => mapped.frames[ids.indexOf(occ)] !== source)) {
        throw new Error(`As ocorrências de «${name}» mudaram. Confira a seleção antes de salvar.`);
      }
      const frames = mapped.frames.map((frame, i) => affected.has(ids[i]) ? next : frame);
      const hitboxes = mapped.hitboxes?.flatMap(box => {
        if (box.frame !== source || (box.occurrence_id && !affected.has(box.occurrence_id))) return [box];
        const copy = { ...box, frame: next };
        return !box.occurrence_id && frames.includes(source) ? [box, copy] : [copy];
      });
      mapped = { ...mapped, frames, occurrence_ids: ids, ...(hitboxes ? { hitboxes } : {}) };
    }
    animations[name] = mapped;
  }
  if (variants.some(frame => !animations[frame.variant!.animation])) throw new Error("A animação da variante deixou de existir.");
  const previousIdle = animations.idle;
  if (previousIdle ? !scopedAtlas && !isAuthoredIdle(previousIdle) : Object.keys(animations).length === 0) {
    animations.idle = pixelDocAnimation(doc, undefined, previousIdle?.loop ?? true, projectFps);
  }
  const clips = new Map<string, { indices: number[]; loop: boolean }>();
  doc.frames.forEach(({ generatedClip }, index) => {
    if (!generatedClip || Object.prototype.hasOwnProperty.call(animations, generatedClip.name)) return;
    const clip = clips.get(generatedClip.name) ?? { indices: [], loop: generatedClip.loop };
    clip.indices.push(index);
    clips.set(generatedClip.name, clip);
  });
  for (const [name, clip] of clips) animations[name] = pixelDocAnimation(doc, clip.indices, clip.loop, projectFps);
  return animations;
}

function remapAnimationImages(definition: AnimationDef, remap: (index: number) => number): AnimationDef {
  const frames = definition.frames.map(remap);
  const hitboxes = definition.hitboxes?.map((box) => {
    const frame = remap(box.frame);
    return frame === box.frame ? box : { ...box, frame };
  });
  if (frames.every((index, occurrence) => index === definition.frames[occurrence])
      && !hitboxes?.some((box, index) => box !== definition.hitboxes?.[index])) return definition;
  return { ...definition, frames, ...(hitboxes ? { hitboxes } : {}) };
}

export function atlasUses(owners: readonly Entity[]): number[] {
  return [...new Set(owners.flatMap((entity) => Object.values(entity.components.sprite?.animations ?? {}).flatMap(
    ({ frames, hitboxes }) => [...frames, ...(hitboxes ?? []).map(({ frame }) => frame)],
  )))].sort((left, right) => left - right);
}

/** Replace only scene references. Both source files remain available for undo. */
export function replaceLinkedAtlas(
  scene: Scene,
  entityIds: readonly string[],
  asset: string,
  mapping: ReadonlyMap<number, number>,
  pixelDocumentPath?: string,
  originalSource?: string,
): Scene {
  const selected = new Set(entityIds);
  const remap = (index: number) => {
    const next = mapping.get(index);
    if (next === undefined || !Number.isSafeInteger(next) || next < 0) throw new Error(`O quadro ${index + 1} precisa de uma correspondência.`);
    return next;
  };
  return {
    ...scene,
    entities: scene.entities.map((entity) => {
      const sprite = entity.components.sprite;
      if (!selected.has(entity.entity_id) || !sprite) return entity;
      const animations = Object.fromEntries(Object.entries(sprite.animations ?? {}).map(([name, definition]) =>
        [name, remapAnimationImages(definition, remap)]));
      const logic = entity.components.logic;
      const hints = (logic?.logic_hints ?? []).filter((hint) =>
        !hint.startsWith("pixel_art:document=") && !hint.startsWith("art_ingress:original="));
      if (pixelDocumentPath) hints.push(`pixel_art:document=${pixelDocumentPath}`);
      if (originalSource && /^\.rds\/art-sources\/[a-f0-9]{64}\.[a-z0-9]+$/.test(originalSource)) hints.push(`art_ingress:original=${originalSource}`);
      return { ...entity, components: { ...entity.components, sprite: { ...sprite, asset, animations },
        ...(logic || hints.length ? { logic: { ...logic, logic_hints: hints } } : {}) } };
    }),
  };
}

function isAuthoredIdle(definition: AnimationDef) {
  return Boolean(definition.occurrence_ids || definition.mugen_frames || definition.pose_alignment || definition.pose_sockets
    || definition.pose_code_drafts || definition.frame_events || definition.hitboxes || definition.onion_skin
    || definition.loop_start != null);
}

/** Checks linked, authored occurrences before the pixel writer changes any project file. */
export function validateImageBinding(scene: Scene, id: string, doc: PixelDoc, previous?: PixelDoc, projectFps = 60): void {
  const entity = scene.entities.find((item) => item.entity_id === id);
  if (entity?.components.sprite) imageAnimations(entity.components.sprite?.animations, doc, previous, projectFps);
}

export function applyImageEdits(scene: Scene, id: string, asset: string, doc: PixelDoc, previous?: PixelDoc, document?: string, projectFps = 60): Scene {
  const oldEntity = scene.entities.find(e => e.entity_id === id);
  if (!oldEntity) return scene;
  const assetOf = (e: Entity) => e.components.sprite?.asset ?? e.components.tilemap?.tileset;
  const previousAsset = assetOf(oldEntity);
  const affected = new Set(scene.entities.filter(e => e.entity_id === id || (asset === previousAsset && assetOf(e) === previousAsset)).map(e => e.entity_id));
  const colors = doc.palettes[buildSheetIndices(doc).line].map((c, i) => i ? mdColorToCss(c) : "");
  return { ...scene,
    palettes: scene.palettes?.map(p => {
      if (!p.id || !p.uses?.some(use => affected.has(use))) return p;
      const retained = p.uses.filter(use => !affected.has(use));
      // A copied/edited image must not recolor unrelated users of a shared
      // explicit palette. Its own PNG becomes the planner's palette source.
      return retained.length ? { ...p, uses: retained } : { ...p, colors };
    }),
    entities: scene.entities.map(entity => {
      if (entity.entity_id !== id) return entity;
      const sprite = entity.components.sprite, tilemap = entity.components.tilemap;
      const logic = entity.components.logic;
      const mounted = tilemap && tilemap.cells?.every((cell,i) => cell === i + 1);
      return { ...entity, components: { ...entity.components,
        ...(sprite ? { sprite: { ...sprite, asset, frame_width: doc.width, frame_height: pixelFrameHeight(doc), meta_sprite: doc.width > 32 || pixelFrameHeight(doc) > 32,
          animations: imageAnimations(entity.components.sprite?.animations, doc, previous, projectFps) } } : {}),
        ...(tilemap ? { tilemap: { ...tilemap, tileset: asset, ...(mounted ? { map_width: doc.width / 8, map_height: doc.height / 8, cells: Array.from({length: doc.width * doc.height / 64}, (_,i) => i+1) } : {}) } } : {}),
        ...(document ? { logic: { ...logic, logic_hints: [
          ...(logic?.logic_hints ?? []).filter((hint) => !hint.startsWith("pixel_art:document=")),
          `pixel_art:document=${document}`,
        ] } } : {}),
      } };
    }),
  };
}

export function replaceImageBank(scene: Scene, candidate: ImageCandidate, plan: PalettePlan, bank: number): PaletteEntry[] {
  const affected = new Set(plan.resources.filter(r => r.bank === bank).flatMap(r => r.uses.map(u => u.entity_id)));
  affected.add(candidate.entity.entity_id);
  const palettes = structuredClone(scene.palettes ?? []).map(p => ({ ...p, uses: p.uses?.filter(id => !affected.has(id)) }));
  // Free old reservations in the chosen bank; preserve the palette itself in
  // the project so Undo and other scenes keep their original resource.
  for (const p of palettes) if (p.bank === bank) delete p.bank;
  palettes.push({ id: `imagem:${candidate.entity.entity_id}`, name: `${candidate.prepared.name} · cores`, slot: bank, bank,
    origin: "autoral", colors: candidate.doc.palettes[buildSheetIndices(candidate.doc).line].map((c, i) => i ? mdColorToCss(c) : ""), uses: [...affected] });
  return palettes;
}

export function insertImageEntity(entities: Entity[], entity: Entity): Entity[] {
  const index = entity.components.tilemap ? entities.findIndex(e => e.components.sprite) : -1;
  return index < 0 ? [...entities, entity] : [...entities.slice(0,index), entity, ...entities.slice(index)];
}

export async function proposeImage(projectDir: string, scene: Scene, candidate: ImageCandidate, bank?: number): Promise<{ scene: Scene; before: PalettePlan; plan: PalettePlan; errors: string[] }> {
  const before = await fetchPalettePlan(projectDir, scene);
  const palettes = bank === undefined ? scene.palettes : replaceImageBank(scene, candidate, before, bank);
  const proposal = { ...scene, palettes, entities: insertImageEntity(scene.entities,candidate.entity) };
  const plan = await fetchPalettePlan(projectDir, proposal);
  return { scene: proposal, before, plan, errors: newErrors(before, plan).map(d => d.message) };
}
