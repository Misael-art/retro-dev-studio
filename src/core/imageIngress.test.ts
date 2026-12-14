import { beforeEach, describe, expect, it, vi } from "vitest";
const invokeMock=vi.hoisted(()=>vi.fn());
vi.mock("@tauri-apps/api/core",()=>({invoke:invokeMock}));
import { applyImageEdits, atlasUses, captureClipboardImage, editableImageTarget, imageAnimations, imageFileInput, imageTransferSources, insertImageEntity, MAX_IMAGE_BYTES, pixelDocAnimation, replaceImageBank, replaceLinkedAtlas, validateImageBinding, type ImageCandidate } from "./imageIngress";
import { createSpriteEntityFromAsset, createTilemapEntityFromAsset } from "./editorEntityFactory";
import { createPixelDoc, deserializePixelDoc, moveFrame, serializePixelDoc } from "./pixelEditor";
import type { Scene } from "./ipc/sceneService";
import type { PalettePlan } from "./palettePlan";

const transfer = (files: File[], data: Record<string, string> = {}) => ({ files, getData: (key: string) => data[key] ?? "" }) as unknown as DataTransfer;
const sprite = (name: string) => createSpriteEntityFromAsset({ assetPath: `${name}.png`, existingEntityIds: [], target: "megadrive", suggestedName: name });

describe("image ingress", () => {
  beforeEach(()=>invokeMock.mockReset());
  it("reopens authored sheet clips by frame identity and keeps their cadence after atlas reordering", () => {
    const doc = createPixelDoc(16, 16, { frames: 3 });
    doc.frames[1].durationMs = 150;
    doc.spriteSheetClips = [
      { name: "Correr", frameIds: [doc.frames[1].id, doc.frames[0].id], fps: 8, loop: true },
      { name: "Salto", frameIds: [doc.frames[2].id], fps: 10, loop: false },
    ];
    const source = deserializePixelDoc(serializePixelDoc(doc));
    const definitions = imageAnimations(undefined, source);
    expect(definitions).toEqual({
      Correr: { frames: [1, 0], fps: 8, loop: true, frame_durations: [9, 6], occurrence_ids: ["o1", "o2"] },
      Salto: { frames: [2], fps: 10, loop: false, frame_durations: [6], occurrence_ids: ["o1"] },
    });
    const reordered = moveFrame(source, 2, 0);
    const reopened = imageAnimations(undefined, deserializePixelDoc(serializePixelDoc(reordered)));
    expect(reopened).toEqual(imageAnimations(definitions, reordered, source));
    expect(reopened.Correr.frames).toEqual([2, 1]);
  });
  it("recovers the original animation from native HTML rather than silently flattening its raster snapshot", async () => {
    const original={frame_count:6}, flattened={frame_count:1};
    invokeMock.mockResolvedValueOnce({image:flattened,html:'<img src="https://example.org/ball.gif">'}).mockResolvedValueOnce(original);
    expect(await captureClipboardImage("/project")).toEqual(original);
    expect(invokeMock).toHaveBeenLastCalledWith("art_ingest_input",{projectRoot:"/project",input:{url:"https://example.org/ball.gif",name:"ball.gif"},role:null,background:"auto"});
    invokeMock.mockResolvedValueOnce({image:flattened,html:'<img src="data:image/png;base64,AQID">'}).mockResolvedValueOnce(flattened);
    expect(await captureClipboardImage("/project")).toEqual(flattened);
    expect(invokeMock.mock.lastCall?.[1].input.bytes).toEqual([1,2,3]);
    invokeMock.mockResolvedValueOnce({image:flattened,html:null});
    expect(await captureClipboardImage("/project")).toEqual(flattened);
  });
  it("reports original-image fetch failures without substituting a single flattened frame", async () => {
    invokeMock.mockResolvedValueOnce({image:{frame_count:1},html:'<img src="https://example.org/ball.gif">'}).mockRejectedValueOnce(new Error("Network unavailable"));
    await expect(captureClipboardImage("/project")).rejects.toThrow("Network unavailable");
  });
  it("updates saved frame geometry, animation and a chosen palette together, preserving other scene objects", () => {
    const a=sprite("a"),other=sprite("other");
    const scene={entities:[a,other],palettes:[{id:`imagem:${a.entity_id}`,slot:2,bank:2,uses:[a.entity_id],colors:[]}]} as unknown as Scene;
    const before=structuredClone(scene),doc=createPixelDoc(48,32,{frames:3});doc.palettes[0][1]=[7,0,0];doc.frames[1].durationMs=150;
    const next=applyImageEdits(scene,a.entity_id,"assets/sprites/pixel/new.png",doc);
    expect(scene).toEqual(before);expect(next.entities[1]).toEqual(other);
    expect(next.entities[0].components.sprite).toMatchObject({asset:"assets/sprites/pixel/new.png",frame_width:48,frame_height:32,meta_sprite:true,animations:{idle:{frames:[0,1,2],frame_durations:[6,9,6]}}});
    expect(next.palettes![0]).toMatchObject({bank:2,uses:[a.entity_id]});
    expect(next.palettes![0].colors[1]).toBe("#ff0000");
  });
  it("uses the exported bank and protects unrelated palette consumers when saving a copy", () => {
    const a = sprite("a"), b = sprite("b"); b.components.sprite!.asset = a.components.sprite!.asset;
    const scene = { entities: [a, b], palettes: [{ id: "shared", slot: 2, bank: 2, colors: ["", "#ffffff"], uses: [a.entity_id, b.entity_id] }] } as Scene;
    const before = structuredClone(scene), doc = createPixelDoc(8, 8);
    doc.palettes[0][1] = [0, 0, 7]; doc.palettes[2][1] = [7, 0, 0]; doc.frames[0].cels[0].fill(33);
    const copy = applyImageEdits(scene, a.entity_id, "copy.png", doc);
    expect(scene).toEqual(before);
    expect(copy.entities[1]).toEqual(b);
    expect(copy.palettes![0]).toMatchObject({ colors: ["", "#ffffff"], uses: [b.entity_id], bank: 2 });
    const shared = applyImageEdits(scene, a.entity_id, a.components.sprite!.asset, doc);
    expect(shared.palettes![0].colors[1]).toBe("#ff0000");
    expect(shared.palettes![0].uses).toEqual([a.entity_id, b.entity_id]);
    const separate = { ...scene, palettes: [{ ...scene.palettes![0], uses: [a.entity_id] }] };
    expect(applyImageEdits(separate, a.entity_id, "copy.png", doc).palettes![0].colors[1]).toBe("#ff0000");
  });
  it("relinks an atlas copy by image identity and preserves authored data on each occurrence", () => {
    const edited = sprite("edited"), control = sprite("control");
    const original = createPixelDoc(16, 16, { frames: 3 });
    const animation = {
      frames: [0, 1, 2, 1], fps: 12, loop: false,
      occurrence_ids: ["o1", "o2", "o3", "o4"], frame_durations: [5, 4, 7, 2],
      pose_code_drafts: { o2: "duracao = 9" },
      frame_events: [{ id: "sound", occurrence: "o2", kind: "sound" as const, tick: 2, sound: "passo" }],
      hitboxes: [{ frame: 1, occurrence_id: "o2", kind: "attack" as const, x: 2, y: 3, width: 4, height: 5 }],
    };
    edited.components.sprite!.animations = { idle: animation };
    edited.components.sprite!.pivot = { x: 8, y: 15 };
    edited.components.logic = { logic_hints: ["pixel_art:document=original.rdspixel.json", "art_ingress:original=original.gif"] };
    control.components.sprite!.asset = edited.components.sprite!.asset;
    control.components.sprite!.animations = { idle: { ...animation, frame_durations: [5, 3, 7, 2] } };
    control.components.logic = edited.components.logic;
    const scene: Scene = { scene_id: "scene", entities: [edited, control], background_layers: [] };
    const reordered = { ...original, frames: [original.frames[2], original.frames[0], original.frames[1]] };
    const next = applyImageEdits(scene, edited.entity_id, "copy.png", reordered, original, "copy.rdspixel.json");
    expect(next.entities[0].components.sprite).toMatchObject({
      asset: "copy.png", pivot: { x: 8, y: 15 },
      animations: { idle: { ...animation, frames: [1, 2, 0, 2], hitboxes: [{ ...animation.hitboxes[0], frame: 2 }] } },
    });
    expect(next.entities[1]).toEqual(control);
    expect(next.entities[0].components.logic?.logic_hints).toEqual(["art_ingress:original=original.gif", "pixel_art:document=copy.rdspixel.json"]);
    expect(scene.entities[0].components.sprite?.animations?.idle).toEqual(animation);
    const missing = { ...original, frames: [original.frames[0], original.frames[2]] };
    expect(() => validateImageBinding(scene, edited.entity_id, missing, original)).toThrow("O quadro 2");
    edited.components.sprite!.animations = { passo: animation };
    const linked = applyImageEdits(scene, edited.entity_id, "copy.png", reordered, original);
    expect(Object.keys(linked.entities[0].components.sprite!.animations!)).toEqual(["passo"]);
  });
  it("preserves unequal animation delays and splits long holds without duplicating source frames", () => {
    const doc = createPixelDoc(16,16,{ frames: 3 });
    [40,150,5000].forEach((ms,i) => { doc.frames[i].durationMs = ms; });
    expect(pixelDocAnimation(doc)).toMatchObject({ frames: [0,1,2,2], frame_durations: [2,9,255,45] });
    expect(doc.frames).toHaveLength(3);
  });
  it("requires every used image and preserves both poses of a repeated image through atlas replacement", () => {
    const subject = sprite("subject"), control = sprite("control");
    const animation = {
      frames: [0, 1, 1], frame_durations: [3, 6, 4], occurrence_ids: ["o1", "o2", "o3"], fps: 12, loop: false,
      hitboxes: [{ frame: 2, kind: "attack" as const, x: 2, y: 1, width: 3, height: 4 }],
    };
    subject.components.sprite!.animations = { passo: animation };
    subject.components.logic = { logic_hints: ["action:keep", "pixel_art:document=prior.rdspixel.json"] };
    control.components.sprite!.asset = subject.components.sprite!.asset;
    const scene: Scene = { scene_id: "sandbox", entities: [subject, control], background_layers: [] };
    expect(atlasUses([subject])).toEqual([0, 1, 2]);
    expect(() => replaceLinkedAtlas(scene, [subject.entity_id], "next.png", new Map([[0, 1], [1, 0]]))).toThrow("quadro 3");
    const changed = replaceLinkedAtlas(scene, [subject.entity_id], "next.png", new Map([[0, 2], [1, 0], [2, 1]]), "next.rdspixel.json");
    expect(changed.entities[0].components.sprite!.animations!.passo).toEqual({
      ...animation, frames: [2, 0, 0], hitboxes: [{ ...animation.hitboxes[0], frame: 1 }],
    });
    expect(changed.entities[0].components.logic?.logic_hints).toEqual(["action:keep", "pixel_art:document=next.rdspixel.json"]);
    expect(changed.entities[1]).toBe(control);
    expect(subject.components.sprite!.animations!.passo).toBe(animation);
  });
  it("keeps the original GIF URL when a browser also supplies a flattened PNG", () => {
    const png = new File(["png"], "clipboard.png", { type: "image/png" });
    expect(imageTransferSources(transfer([png], { "text/html": '<img src="https://example.org/ball.gif?x=1">' }))).toEqual([{ url: "https://example.org/ball.gif?x=1", name: "ball.gif" }]);
    expect(imageTransferSources(transfer([png], { "text/html": '<img src="https://example.org/a.png">' }))).toEqual([{url:"https://example.org/a.png",name:"a.png"}]);
    expect(imageTransferSources(transfer([png], { "text/html": '<img src="https://example.org/cdn/image?id=42">' }))).toEqual([{url:"https://example.org/cdn/image?id=42",name:"image"}]);
    const gif=new File(["gif"],"original.gif",{type:"image/gif"});
    expect(imageTransferSources(transfer([gif], {"text/html":'<img src="https://example.org/private">'}))).toEqual([gif]);
    expect(imageTransferSources({files:[],items:[{kind:"file",getAsFile:()=>png}],getData:()=>""} as unknown as DataTransfer)).toEqual([png]);
  });

  it("tolerates malformed URLs and percent escapes and never executes clipboard markup", () => {
    expect(imageTransferSources(transfer([], { "text/plain": "https://%XX/a.png" }))).toEqual([]);
    expect(imageTransferSources(transfer([], { "text/html": '<script>throw 1</script><img src="https://example.org/%XX.gif">' }))[0]).toMatchObject({ name: "%XX.gif" });
    expect(imageTransferSources(transfer([], { "text/html": '<img src="file:///private/a.gif">' }))).toEqual([]);
    expect(imageTransferSources(transfer([], { "text/uri-list": 'file:///tmp/My%20Image.gif\nfile:///tmp/bg.png' }))).toEqual([{path:"/tmp/My Image.gif",name:"My Image.gif"},{path:"/tmp/bg.png",name:"bg.png"}]);
    expect(imageTransferSources(transfer([], { "text/plain": 'file://untrusted-host/private.gif' }))).toEqual([]);
  });

  it("leaves text editing alone and bounds source bytes before IPC", async () => {
    const input = document.createElement("input");
    expect(editableImageTarget(input)).toBe(true);
    expect(editableImageTarget(document.body)).toBe(false);
    const oversized = new File([], "big.png");
    Object.defineProperty(oversized, "size", { value: MAX_IMAGE_BYTES + 1 });
    await expect(imageFileInput(oversized)).rejects.toThrow("20 MB");
    expect(await imageFileInput(new File([new Uint8Array([1, 2, 3])], "small.png"))).toEqual({ name: "small.png", bytes: [1, 2, 3] });
  });

  it("inserts backgrounds before characters while preserving existing object order", () => {
    const a = sprite("a"), b = sprite("b");
    const background = createTilemapEntityFromAsset({ assetPath: "bg.png", existingEntityIds: [], suggestedName: "bg", mapWidth: 2, mapHeight: 2 });
    expect(insertImageEntity([a, b], background)).toEqual([background, a, b]);
    expect(insertImageEntity([background, a], b)).toEqual([background, a, b]);
  });

  it("reassigns only uses of the chosen bank without mutating the scene or deleting old palette resources", () => {
    const a = sprite("a"), b = sprite("b"), fresh = sprite("fresh");
    const scene = { entities: [a, b], palettes: [{ id: "old", name: "Old", slot: 1, bank: 1, colors: ["#ffffff"], uses: [a.entity_id] }, { id: "other", slot: 2, bank: 2, colors: ["#ff0000"], uses: [b.entity_id] }] } as Scene;
    const before = structuredClone(scene);
    const candidate = { entity: fresh, doc: createPixelDoc(16, 16), prepared: { name: "New" } } as ImageCandidate;
    const plan = { resources: [{ bank: 1, uses: [{ entity_id: a.entity_id }] }, { bank: 2, uses: [{ entity_id: b.entity_id }] }] } as PalettePlan;
    const changed = replaceImageBank(scene, candidate, plan, 1);
    expect(scene).toEqual(before);
    expect(changed[0]).toMatchObject({ id: "old", uses: [] });
    expect(changed[0].bank).toBeUndefined();
    expect(changed[1]).toEqual(scene.palettes![1]);
    expect(changed[2]).toMatchObject({ bank: 1, uses: [a.entity_id, fresh.entity_id] });
  });
});

describe("tempo da arte no projeto", () => {
  it("converte GIF, clipes e cópia vinculada em 50 Hz sem alterar as ocorrências autorais", () => {
    const doc = createPixelDoc(16, 16, { frames: 3 });
    doc.frames[0].durationMs = 100;
    doc.frames[1].durationMs = 40;
    doc.frames[2].durationMs = 5200;
    expect(pixelDocAnimation(doc, undefined, false, 50)).toMatchObject({
      frames: [0, 1, 2, 2], frame_durations: [5, 2, 255, 5], loop: false,
    });
    const actor = sprite("ator");
    const scene = { entities: [actor] } as Scene;
    const linked = applyImageEdits(scene, actor.entity_id, "novo.png", doc, undefined, "novo.json", 50);
    expect(linked.entities[0].components.sprite?.animations?.idle.frame_durations).toEqual([5, 2, 255, 5]);
    doc.spriteSheetClips = [{ name: "passo", frameIds: [doc.frames[1].id, doc.frames[0].id], fps: 25, loop: true }];
    const clips = imageAnimations(undefined, doc, undefined, 50);
    expect(clips.passo.frame_durations).toEqual([2, 5]);
    clips.passo.frame_durations = [3, 7];
    expect(imageAnimations(clips, doc, doc, 50).passo.frame_durations).toEqual([3, 7]);
  });
});
