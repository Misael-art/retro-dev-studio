import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const saveMock = vi.fn();
const projectColors = vi.fn();
const loadMock = vi.fn();
const prepareMock = vi.fn();
const chooseMock = vi.fn();
vi.mock("../../core/imageIngress", async importOriginal => ({ ...await importOriginal<typeof import("../../core/imageIngress")>(), prepareImage: (...args: unknown[]) => prepareMock(...args) }));
vi.mock("../../core/sceneryImport", async importOriginal => ({ ...await importOriginal<typeof import("../../core/sceneryImport")>(), chooseImagePath: (...args: unknown[]) => chooseMock(...args) }));
vi.mock("../../core/ipc/artStudioService", () => ({
  savePixelArtAsset: (...args: unknown[]) => saveMock(...args),
  loadPixelArtDoc: (...args: unknown[]) => loadMock(...args),
}));
vi.mock("../../core/pixelEditor", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../core/pixelEditor")>();
  return {
    ...actual,
    exportPixelAsset: async (doc: import("../../core/pixelEditor").PixelDoc, output?: "rgb222") => {
      projectColors(output);
      return {
        png: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
        line: 0,
        width: doc.width,
        height: actual.pixelFrameHeight(doc),
        document: actual.serializePixelDoc(doc),
      };
    },
  };
});

import PixelEditor from "./PixelEditor";
import { useEditorStore } from "../../core/store/editorStore";
import { createPixelDoc, serializePixelDoc } from "../../core/pixelEditor";
import { validateImageBinding } from "../../core/imageIngress";
import type { Scene } from "../../core/ipc/sceneService";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  saveMock.mockReset();
  loadMock.mockReset();
  prepareMock.mockReset();
  chooseMock.mockReset();
  useEditorStore.setState({ pixelEditorSessions: {} });
  HTMLCanvasElement.prototype.getContext = vi.fn(() => null) as never;
  HTMLCanvasElement.prototype.setPointerCapture = vi.fn();
  HTMLCanvasElement.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, width: 320, height: 320, right: 320, bottom: 320, x: 0, y: 0, toJSON: () => ({}) });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const q = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement;

function pointer(type: string, x: number, y: number, button = 0) {
  const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button });
  Object.assign(event, { pointerId: 1 });
  q("pixel-canvas").dispatchEvent(event);
}

function render(projectDir: string | null = "/proj") {
  const onSaved = vi.fn();
  act(() => root.render(<PixelEditor projectDir={projectDir} source={null} log={vi.fn()} onSaved={onSaved} />));
  return { onSaved };
}

describe("PixelEditor", () => {
  it("N04 previews SMS colors and exports an adapted PNG only for the chosen save", async () => {
    const original = useEditorStore.getState().activeTarget;
    try {
      useEditorStore.setState({ activeTarget: "sms" });
      saveMock.mockResolvedValue({ png_absolute: "/proj/a.png", png_relative: "a.png" });
      render();
      act(() => q("pixel-task-colors").click());
      expect(q("sms-palette-preview").textContent).toContain("15 cores opacas");
      await act(async () => q("pixel-save-rgb222").click());
      expect(projectColors).toHaveBeenLastCalledWith("rgb222");
      expect(q("pixel-status").textContent).toContain("cores originais");
      await act(async () => q("pixel-save").click());
      expect(projectColors).toHaveBeenLastCalledWith(undefined);
      expect(saveMock.mock.calls[1][3]).toEqual(saveMock.mock.calls[0][3]);
    } finally {
      act(() => useEditorStore.setState({ activeTarget: original }));
    }
  });

  it("UX10 chooses a secondary ink without a right click and identifies both indices", () => {
    render();
    act(() => q("pixel-task-colors").click());
    act(() => q("pixel-ink-secondary").click());
    act(() => q("pixel-slot-0-3").click());
    expect(q("pixel-slot-0-3").getAttribute("aria-label")).toContain("secundária");
    expect(q("pixel-slot-0-1").getAttribute("aria-label")).toContain("primária");
    expect(q("pixel-ink-secondary").textContent).toContain("3");
    act(() => q("pixel-ink-primary").click());
    act(() => q("pixel-slot-0-4").click());
    expect(q("pixel-slot-0-4").getAttribute("aria-label")).toContain("primária");
    act(() => { q("pixel-slot-0-5").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })); });
    expect(q("pixel-slot-0-5").getAttribute("aria-label")).toContain("secundária");
    act(() => { q("pixel-slot-0-5").dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true })); });
    expect(document.activeElement).toBe(q("pixel-color-R"));
    act(() => { q("pixel-color-R").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(document.activeElement).toBe(q("pixel-slot-0-5"));
    expect(q("pixel-color-editor")).toBeNull();
    expect(saveMock).not.toHaveBeenCalled();
  });

  it("keeps navigation available before the asset arrives and can retry a failed load in StrictMode", async () => {
    const props = { projectDir: "/proj", log: vi.fn(), onSaved: vi.fn(), workspaceSwitcher: <button>Animar</button> };
    await act(async () => root.render(<PixelEditor {...props} pendingSource="Carregando fox.png…" source={null} />));
    expect(q("pixel-tools").textContent).toContain("Animar");
    expect(q("pixel-save-state").textContent).toContain("fox.png");
    expect(useEditorStore.getState().pixelEditorSessions).toEqual({});
    loadMock.mockRejectedValue(new Error("Imagem indisponível"));
    await act(async () => root.render(<StrictMode><PixelEditor {...props}
      source={{ url: "", sourcePath: "/proj/assets/sprites/pixel/fox.png", name: "fox", frameWidth: 16,
        frameHeight: 16, frames: [0], autoOpen: true, sessionKey: "fox" }} /></StrictMode>));
    expect(q("pixel-save-state").textContent).toContain("Imagem indisponível");
    expect(useEditorStore.getState().pixelEditorSessions).toEqual({});
    loadMock.mockResolvedValue(serializePixelDoc(createPixelDoc(16, 16, { name: "fox" })));
    await act(async () => q("pixel-save-state").querySelector("button")!.click());
    expect((q("pixel-doc-name") as HTMLInputElement).value).toBe("fox");
    expect((q("pixel-save") as HTMLButtonElement).disabled).toBe(false);
    expect((q("pixel-doc-target") as HTMLSelectElement).disabled).toBe(true);
  });

  it("does not edit or save a temporary document while opening the selected sheet", async () => {
    const original = createPixelDoc(16, 16, { name: "fox", frames: 5 });
    let finish!: (value: string) => void;
    loadMock.mockReturnValue(new Promise<string>(resolve => { finish = resolve; }));
    await act(async () => root.render(<PixelEditor projectDir="/proj"
      source={{ url: "fox.png", sourcePath: "/proj/assets/sprites/pixel/fox.png", name: "fox",
        frameWidth: 16, frameHeight: 16, frames: [0, 1, 2, 3, 4], initialFrame: 1, openAsCopy: true }}
      log={vi.fn()} onSaved={vi.fn()} />));
    const target = q("pixel-doc-target") as HTMLSelectElement;
    await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true })); });
    expect(saveMock).not.toHaveBeenCalled();
    expect(target.disabled).toBe(true);
    expect(q("pixel-save-state").textContent).toContain("Carregando");
    expect(useEditorStore.getState().pixelEditorSessions).toEqual({});
    await act(async () => finish(serializePixelDoc(original)));
    expect(target.disabled).toBe(false);
    act(() => { target.value = "plane"; target.dispatchEvent(new Event("change", { bubbles: true })); });
    const [session] = Object.values(useEditorStore.getState().pixelEditorSessions);
    expect(session.doc.frames).toHaveLength(5);
    expect(session.frameIndex).toBe(1);
    expect(session.doc.target).toBe("plane");
    expect(session.past[session.past.length - 1]?.target).toBe("sprite");
  });

  it("restores manual zoom when returning to the same project and lets the user fit again", () => {
    render();
    const initialZoom = Number.parseInt(q("pixel-zoom").textContent ?? "", 10);
    const increase = container.querySelector<HTMLButtonElement>('button[aria-label="Aumentar zoom"]')!;
    act(() => increase.click());
    expect(q("pixel-zoom").textContent).toBe(`${initialZoom + 1}×`);
    act(() => root.render(null));
    render();
    expect(q("pixel-zoom").textContent).toBe(`${initialZoom + 1}×`);
    const fit = q("pixel-auto-zoom");
    act(() => fit.click());
    expect(useEditorStore.getState().pixelEditorSessions["/proj"].manualZoom).toBeUndefined();
  });

  it("only writes preview FPS on explicit apply and undoes all document frame times together", async () => {
    const original = createPixelDoc(16, 16, { name: "tempo", frames: 2 });
    original.frames[1].durationMs = 150;
    loadMock.mockResolvedValue(serializePixelDoc(original));
    await act(async () => root.render(<PixelEditor projectDir="/proj" source={{ url: "", name: "tempo",
      sourcePath: "/proj/assets/sprites/pixel/tempo.png", frameWidth: 16, frameHeight: 16, frames: [0, 1],
      autoOpen: true }} log={vi.fn()} onSaved={vi.fn()} />));
    const session = () => useEditorStore.getState().pixelEditorSessions["/proj"];
    const before = session();
    const speed = q("pixel-preview-fps") as HTMLInputElement;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(speed, "20");
      speed.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(session().doc).toBe(before.doc);
    expect(session().past).toHaveLength(before.past.length);
    act(() => q("pixel-apply-fps").click());
    expect(session().doc.frames.map(frame => frame.durationMs)).toEqual([50, 50]);
    expect(session().past).toHaveLength(before.past.length + 1);
    act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Desfazer"]')!.click());
    expect(session().doc.frames).toEqual(before.doc.frames);
    expect(saveMock).not.toHaveBeenCalled();
  });

  it("distinguishes the shared resource from a resized copy and preserves animation", async () => {
    const original = createPixelDoc(16, 16, { name: "shared", frames: 3 });
    original.frames.forEach((frame, i) => { frame.durationMs = 70 + i * 20; frame.cels[0][0] = 1; });
    loadMock.mockResolvedValue(serializePixelDoc(original));
    await act(async () => root.render(<PixelEditor projectDir="/proj" source={{ url: "", sourcePath: "/proj/assets/sprites/pixel/shared.png", name: "shared", frameWidth: 16, frameHeight: 16, frames: [0, 1, 2], autoOpen: true }} log={vi.fn()} onSaved={vi.fn()} />));
    expect(q("pixel-edit-context").textContent).toContain("Editando recurso compartilhado: shared");
    act(() => { const size = q("pixel-doc-size") as HTMLSelectElement; size.value = "32x32"; size.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(q("pixel-edit-context").textContent).toContain("Editando outro recurso");
    const copy = useEditorStore.getState().pixelEditorSessions["/proj"].doc;
    expect(copy.name).not.toBe(original.name);
    expect(copy.frames.map(f => f.durationMs)).toEqual(original.frames.map(f => f.durationMs));
    expect(saveMock).not.toHaveBeenCalled();
  });
  it("recognizes an existing pixel document opened from the resource library", async () => {
    const existing = createPixelDoc(16, 16, { name: "library_image", frames: 4 });
    existing.frames[2].durationMs = 170;
    loadMock.mockResolvedValue(serializePixelDoc(existing));
    const asset = "assets/sprites/pixel/library_image.png";
    await act(async () => root.render(<PixelEditor projectDir="/proj"
      source={{ url: "", sourcePath: `/proj/${asset}`, projectAsset: asset, name: "library_image", frameWidth: 16, frameHeight: 16, frames: [0, 1, 2, 3] }}
      log={vi.fn()} onSaved={vi.fn()} />));
    expect(q("pixel-edit-context").dataset.sourceAsset).toBe(asset);
    expect(q("pixel-edit-context").querySelector("p")?.title).toBe(asset);
    expect(q("pixel-import-art").textContent).toBe("Recuperar imagem salva");
    await act(async () => q("pixel-import-art").click());
    expect(q("pixel-edit-context").textContent).toContain("Editando recurso compartilhado: library_image");
    expect(useEditorStore.getState().pixelEditorSessions["/proj"].doc.frames).toEqual(existing.frames);
    expect(saveMock).not.toHaveBeenCalled();
  });
  it("holds a linked atlas edit before writing files when an authored pose still uses its removed frame", async () => {
    const original = createPixelDoc(16, 16, { name: "bound", frames: 2 });
    const asset = "assets/sprites/pixel/bound.png";
    const scene: Scene = {
      scene_id: "room", background_layers: [], entities: [{
        entity_id: "edited", transform: { x: 0, y: 0 }, components: { sprite: {
          asset, frame_width: 16, frame_height: 16,
          animations: { idle: { frames: [0, 1], fps: 12, loop: true, occurrence_ids: ["a", "b"] } },
        } },
      }],
    };
    const onSaved = vi.fn();
    loadMock.mockResolvedValue(serializePixelDoc(original));
    await act(async () => root.render(<PixelEditor projectDir="/proj"
      source={{ url: "", sourcePath: `/proj/${asset}`, name: "bound", frameWidth: 16, frameHeight: 16, frames: [0, 1], autoOpen: true }}
      log={vi.fn()} beforeSave={(doc, previous) => validateImageBinding(scene, "edited", doc, previous)} onSaved={onSaved} />));
    act(() => q("pixel-frame-1").click());
    act(() => q("pixel-frame-remove").click());
    await act(async () => q("pixel-save").click());
    expect(q("pixel-status").textContent).toContain("O quadro 2");
    expect(saveMock).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });
  it("returns the writer's logical paths even when Windows adds a long-path prefix to the absolute path", async () => {
    const original = createPixelDoc(16, 16, { name: "bound", frames: 2 });
    const projectDir = String.raw`D:\Projects\Demo`;
    const asset = "assets/sprites/pixel/bound.png";
    const saved = {
      png_absolute: String.raw`\\?\D:\Projects\Demo\assets\sprites\pixel\bound_copy.png`,
      png_relative: "assets/sprites/pixel/bound_copy.png",
      doc_relative: "assets/sprites/pixel/bound_copy.rdspixel.json",
    };
    const onSaved = vi.fn();
    loadMock.mockResolvedValue(serializePixelDoc(original));
    saveMock.mockResolvedValueOnce(saved);
    await act(async () => root.render(<PixelEditor projectDir={projectDir}
      source={{ url: "", sourcePath: `${projectDir}/${asset}`, name: "bound", frameWidth: 16, frameHeight: 16, frames: [0, 1], autoOpen: true }}
      log={vi.fn()} onSaved={onSaved} />));
    await act(async () => q("pixel-save-copy").click());
    expect(onSaved).toHaveBeenCalledWith(saved.png_absolute, expect.objectContaining({ frames: expect.any(Array) }), original, saved);
  });
  it("starts without motion ghosts, exposes one bank, and restores all frames after successive frame sizes", async () => {
    const gif = createPixelDoc(64, 56, { name: "moving", frames: 53 });
    gif.frames.forEach((f, i) => { f.cels[0][55 * 64 + 63] = 1; f.durationMs = 40 + i * 10; });
    loadMock.mockResolvedValue(serializePixelDoc(gif));
    await act(async () => root.render(<PixelEditor projectDir="/proj" source={{url:"",sourcePath:"assets/sprites/pixel/moving.png",name:"moving",frameWidth:64,frameHeight:56,frames:Array.from({length:53},(_,i)=>i),autoOpen:true}} log={vi.fn()} onSaved={vi.fn()}/>));
    expect((q("pixel-onion") as HTMLInputElement).checked).toBe(false);
    expect(q("pixel-onion-notice")).toBeNull();
    act(() => q("pixel-onion").click());
    expect(q("pixel-onion-notice").textContent).toContain("não são salvos");
    expect(q("pixel-palette-line-1")).toBeNull();
    const choose = (value: string) => act(() => { const select = q("pixel-doc-size") as HTMLSelectElement; select.value = value; select.dispatchEvent(new Event("change", {bubbles:true})); });
    for (const value of ["8x8", "32x32", "64x56"]) {
      choose(value);
      const doc = useEditorStore.getState().pixelEditorSessions["/proj"].doc;
      expect(doc.frames).toHaveLength(53);
      expect(doc.frames.every(f => f.cels[0].some(v => v > 0))).toBe(true);
      expect(doc.frames.map(f => f.durationMs)).toEqual(gif.frames.map(f => f.durationMs));
    }
    expect(useEditorStore.getState().pixelEditorSessions["/proj"].doc.frames).toEqual(gif.frames);
    choose("8x8"); act(() => q("pixel-restore-size").click());
    expect(useEditorStore.getState().pixelEditorSessions["/proj"].doc.frames).toEqual(gif.frames);
    act(() => q("pixel-show-all-palettes").click());
    act(() => q("pixel-enable-palette-1").click());
    expect(q("pixel-palette-line-1")).not.toBeNull();
    act(() => q("pixel-disable-palette-1").click());
    expect(q("pixel-palette-line-1")).toBeNull();
    expect(useEditorStore.getState().pixelEditorSessions["/proj"].doc.frames).toEqual(gif.frames);
  });
  it("does not publish a completed save into a different image context", async () => {
    let finish!: (value: unknown) => void;
    saveMock.mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
    const {onSaved}=render();
    await act(async()=>q("pixel-save").click());
    expect(saveMock).toHaveBeenCalledOnce();
    act(()=>root.render(<PixelEditor projectDir="/proj" source={{url:"",name:"another",sourcePath:"assets/sprites/another.png",frameWidth:32,frameHeight:32,frames:[0]}} log={vi.fn()} onSaved={onSaved}/>));
    await act(async()=>finish({png_relative:"assets/sprites/pixel/old.png",png_absolute:"/proj/assets/sprites/pixel/old.png"}));
    expect(onSaved).not.toHaveBeenCalled();
  });
  it("reopens the preserved source with its background and allows returning to previous edits", async () => {
    render();act(()=>q("pixel-frame-duplicate").click());
    const before = useEditorStore.getState().pixelEditorSessions["/proj"].doc;
    const original = createPixelDoc(24,24,{frames:3});
    prepareMock.mockResolvedValue({doc_json:serializePixelDoc(original)});
    act(()=>root.render(<PixelEditor projectDir="/proj" source={{url:"",sourcePath:"assets/sprites/pixel/gif.png",originalPath:"/proj/.rds/art-sources/source.gif",name:"gif",frameWidth:24,frameHeight:24,frames:[0,1,2]}} log={vi.fn()} onSaved={vi.fn()}/>));
    await act(async()=>q("pixel-reopen-original").click());
    expect(prepareMock).toHaveBeenCalledWith("/proj",expect.objectContaining({path:"/proj/.rds/art-sources/source.gif"}),"sprite","keep",undefined);
    expect(useEditorStore.getState().pixelEditorSessions["/proj"].doc.frames).toHaveLength(3);
    key("z");expect(useEditorStore.getState().pixelEditorSessions["/proj"].doc).toEqual(before);
  });
  it("opens all native animation frames automatically and preserves the previous unsaved document in Undo", async () => {
    render();
    act(() => q("pixel-frame-duplicate").click());
    const previous = useEditorStore.getState().pixelEditorSessions["/proj"].doc;
    const gif = createPixelDoc(24, 24, { name: "gif", frames: 6 });
    gif.frames[1].durationMs = 150;
    loadMock.mockResolvedValue(serializePixelDoc(gif));
    await act(async () => root.render(<PixelEditor projectDir="/proj" source={{ url: "", sourcePath: "assets/sprites/pixel/gif.png", name: "gif", frameWidth: 24, frameHeight: 24, frames: [0,1,2,3,4,5], autoOpen: true }} log={vi.fn()} onSaved={vi.fn()}/>));
    expect(container.querySelectorAll('[data-testid^="pixel-frame-"][data-active]')).toHaveLength(6);
    expect(useEditorStore.getState().pixelEditorSessions["/proj"].doc.frames[1].durationMs).toBe(150);
    key("z");
    expect(useEditorStore.getState().pixelEditorSessions["/proj"].doc).toEqual(previous);
  });
  const savedResult = { png_relative: "assets/sprites/pixel/novo_sprite.png", doc_relative: "x", png_absolute: "/proj/assets/sprites/pixel/novo_sprite.png" };
  const key = (key: string) => act(() => q("pixel-editor").dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true })));

  it("keeps the document, selection and undo history across unmounts without crossing projects", () => {
    render();
    act(() => q("pixel-frame-duplicate").click());
    act(() => root.render(null));
    render("/other");
    expect(container.querySelectorAll('[data-testid^="pixel-frame-"][data-active]').length).toBe(1);
    act(() => root.render(null));
    render();
    expect(container.querySelectorAll('[data-testid^="pixel-frame-"][data-active]').length).toBe(2);
    key("z");
    expect(container.querySelectorAll('[data-testid^="pixel-frame-"][data-active]').length).toBe(1);
    key("y");
    expect(container.querySelectorAll('[data-testid^="pixel-frame-"][data-active]').length).toBe(2);
    expect(q("pixel-save-state").textContent).toContain("Salve antes de fechar");
  });

  it("marks Undo pending and Redo saved only when the document matches the written revision", async () => {
    saveMock.mockResolvedValue(savedResult);
    render();
    act(() => q("pixel-frame-duplicate").click());
    await act(async () => q("pixel-save").click());
    expect(q("pixel-editor").dataset.dirty).toBe("false");
    key("z");
    expect(q("pixel-editor").dataset.dirty).toBe("true");
    expect(q("pixel-save").textContent).not.toContain("Salvo");
    expect(q("pixel-status").textContent).not.toContain("PNG e documento salvos");
    key("y");
    expect(q("pixel-editor").dataset.dirty).toBe("false");
  });

  it("a delayed save cannot mark newer edits saved or send the old sheet to Art", async () => {
    let resolve!: (value: typeof savedResult) => void;
    saveMock.mockReturnValue(new Promise((done) => { resolve = done; }));
    const { onSaved } = render();
    await act(async () => q("pixel-save").click());
    expect((q("pixel-save") as HTMLButtonElement).disabled).toBe(true);
    act(() => q("pixel-frame-duplicate").click());
    await act(async () => resolve(savedResult));
    expect(q("pixel-editor").dataset.dirty).toBe("true");
    expect(q("pixel-save").textContent).not.toContain("Salvo");
    expect(onSaved).not.toHaveBeenCalled();
    expect(q("pixel-status").textContent).toContain("versão anterior");
  });

  it("keeps edits and retry available after a failed save", async () => {
    saveMock.mockRejectedValue(new Error("disco somente leitura"));
    render();
    act(() => q("pixel-frame-duplicate").click());
    await act(async () => q("pixel-save").click());
    expect(q("pixel-status").textContent).toContain("Falha ao salvar");
    expect(q("pixel-editor").dataset.dirty).toBe("true");
    expect((q("pixel-save") as HTMLButtonElement).disabled).toBe(false);
    saveMock.mockResolvedValue(savedResult);
    await act(async () => q("pixel-save").click());
    expect(q("pixel-editor").dataset.dirty).toBe("false");
  });
  it("shows tools with shortcuts and switches tool by keyboard", () => {
    render();
    expect(q("pixel-tool-pencil").dataset.active).toBe("true");
    expect(q("pixel-tool-bucket").title).toContain("(B)");
    act(() => q("pixel-editor").dispatchEvent(new KeyboardEvent("keydown", { key: "b", bubbles: true })));
    expect(q("pixel-tool-bucket").dataset.active).toBe("true");
    expect(q("pixel-tool-bucket").textContent).toContain("Balde");
    expect(q("pixel-tool-help").textContent).toContain("Preenche");
  });

  it("brings the chosen task controls back into view even when selecting the same task", () => {
    render();
    const options = container.querySelector('[aria-label="Opções da tarefa de edição"]') as HTMLDivElement;
    options.scrollTop = 600; act(() => q("pixel-task-colors").click()); expect(options.scrollTop).toBe(0);
    options.scrollTop = 300; act(() => q("pixel-task-colors").click()); expect(options.scrollTop).toBe(0);
  });

  it("keeps the direct effects catalog and all drawing tools under the workspace switcher", () => {
    act(() => root.render(<PixelEditor projectDir="/proj" source={null} log={vi.fn()} onSaved={vi.fn()}
      workspaceSwitcher={<nav aria-label="Bancadas de edição">Cena · Pixels · Animar</nav>} />));
    const rail = q("pixel-tools");
    expect(rail.firstElementChild?.textContent).toBe("Cena · Pixels · Animar");
    expect(rail.querySelectorAll('[data-testid^="pixel-tool-"]')).toHaveLength(14);
    act(() => q("pixel-task-colors").click());
    const catalog = q("pixel-effect-catalog");
    expect(catalog.querySelectorAll('button[data-testid^="pixel-filter-"]')).toHaveLength(13);
    expect(catalog.textContent).toContain("Desfoque gaussiano");
    expect((q("pixel-color-adjustments") as HTMLDetailsElement).open).toBe(false);
  });

  it("previews, cancels and applies an image filter as one undoable edit", () => {
    render();
    act(() => { pointer("pointerdown", 5, 5); pointer("pointerup", 5, 5); });
    const before = serializePixelDoc(useEditorStore.getState().pixelEditorSessions["/proj"].doc);
    act(() => q("pixel-task-colors").click());
    act(() => q("pixel-filter-invert").click());
    expect(q("pixel-image-proposal")).not.toBeNull();
    const board = container.querySelector<HTMLElement>(".rds-pixel-comparison")!;
    expect(board.dataset.solid).toBe("false");
    act(() => q("pixel-compare-solid").click());
    expect(board.dataset.solid).toBe("true");
    expect(board.querySelector("figure")?.style.backgroundColor).toBe("rgb(24, 32, 43)");
    act(() => q("pixel-compare-light").click());
    expect(board.querySelector("figure")?.style.backgroundColor).toBe("rgb(234, 223, 207)");
    act(() => q("pixel-compare-solid").click());
    expect(board.querySelector("figure")?.style.backgroundColor).toBe("");
    expect((q("pixel-save") as HTMLButtonElement).disabled).toBe(true);
    expect(serializePixelDoc(useEditorStore.getState().pixelEditorSessions["/proj"].doc)).toBe(before);
    act(() => q("pixel-cancel-image").click());
    expect(serializePixelDoc(useEditorStore.getState().pixelEditorSessions["/proj"].doc)).toBe(before);
    act(() => q("pixel-filter-invert").click());
    act(() => q("pixel-apply-image").click());
    expect(serializePixelDoc(useEditorStore.getState().pixelEditorSessions["/proj"].doc)).not.toBe(before);
    key("z");
    expect(serializePixelDoc(useEditorStore.getState().pixelEditorSessions["/proj"].doc)).toBe(before);
  });

  it("generates depth stages in the effects panel and commits the manual level through Undo", async () => {
    const original = createPixelDoc(32, 32, { name: "fox", frames: 2 });
    original.frames.forEach((frame, i) => frame.cels[0].fill(i + 1));
    loadMock.mockResolvedValue(serializePixelDoc(original));
    await act(async () => root.render(<PixelEditor projectDir="/proj" source={{
      url: "", sourcePath: "/proj/assets/sprites/pixel/fox.png", name: "fox", frameWidth: 32, frameHeight: 32, frames: [0, 1], autoOpen: true,
    }} log={vi.fn()} onSaved={vi.fn()} />));
    act(() => q("pixel-task-colors").click());
    await act(async () => {
      (q("pixel-depth-zoom") as HTMLDetailsElement).open = true;
      q("pixel-depth-zoom").dispatchEvent(new Event("toggle", { bubbles: true }));
    });
    act(() => q("pixel-depth-generate").click());
    expect(q("pixel-depth-zoom").textContent).toContain("4 estágios · 2 quadros");
    act(() => q("pixel-depth-next").click());
    expect(q("pixel-image-proposal").textContent).toContain("Pseudo-zoom −1 · 29×29");
    act(() => q("pixel-apply-image").click());
    const doc = useEditorStore.getState().pixelEditorSessions["/proj"].doc;
    expect(doc.depthZoom?.[doc.layers[0].id].sourceFrames[0].level).toBe(1);
    expect(doc.frames[0].cels[0].filter(Boolean)).toHaveLength(29 * 29);
    expect(doc.frames[1].cels[0]).toEqual(original.frames[1].cels[0]);
    key("z");
    expect(useEditorStore.getState().pixelEditorSessions["/proj"].doc.frames).toEqual(original.frames);
  });

  it("previews palette steps without changing the atlas and adds baked frames via the existing proposal", async () => {
    const original = createPixelDoc(32, 32, { name: "fx_test", frames: 2 });
    original.frames.forEach((frame, i) => { frame.cels[0][20 * 32 + 14 + i] = 9; });
    loadMock.mockResolvedValue(serializePixelDoc(original));
    await act(async () => root.render(<PixelEditor projectDir="/proj" source={{
      url: "", sourcePath: "/proj/assets/sprites/pixel/fx_test.png", name: "fx_test", frameWidth: 32, frameHeight: 32, frames: [0, 1], autoOpen: true,
    }} log={vi.fn()} onSaved={vi.fn()} />));
    act(() => q("pixel-task-colors").click());
    expect((q("pixel-classic-effect") as HTMLSelectElement).options).toHaveLength(11);
    act(() => q("pixel-classic-generate").click());
    expect(q("pixel-image-proposal").textContent).toContain("Ciclagem de paleta");
    expect(q("pixel-classic-tile-cost").textContent).toContain("0 extras");
    expect(q("pixel-apply-image")).toBeNull();
    act(() => q("pixel-cancel-image").click());
    expect(useEditorStore.getState().pixelEditorSessions["/proj"].doc.frames).toEqual(original.frames);
    act(() => {
      const select = q("pixel-classic-effect") as HTMLSelectElement;
      select.value = "wave"; select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    act(() => q("pixel-classic-generate").click());
    expect(q("pixel-apply-image").textContent).toBe("Adicionar clipe ao atlas");
    act(() => q("pixel-apply-image").click());
    const appended = useEditorStore.getState().pixelEditorSessions["/proj"].doc;
    expect(appended.frames).toHaveLength(10);
    expect(appended.frames.slice(2).every(frame => frame.generatedClip?.name === "fx_wave")).toBe(true);
    expect(saveMock).not.toHaveBeenCalled();
    key("z");
    expect(useEditorStore.getState().pixelEditorSessions["/proj"].doc.frames).toEqual(original.frames);
  });

  it("previews border overflow in composition and cleans pixels in the tile inspector", async () => {
    const original = createPixelDoc(32, 32, { name: "bordas" });
    original.frames[0].cels[0][0] = 3;
    loadMock.mockResolvedValue(serializePixelDoc(original));
    await act(async () => root.render(<PixelEditor projectDir="/proj" source={{
      url: "", sourcePath: "/proj/assets/sprites/pixel/bordas.png", name: "bordas", frameWidth: 32, frameHeight: 32, frames: [0], autoOpen: true,
    }} log={vi.fn()} onSaved={vi.fn()} />));
    act(() => q("pixel-task-compose").click());
    const finishes = q("pixel-finishes") as HTMLDetailsElement;
    act(() => { finishes.open = true; q("pixel-add-outline").click(); });
    expect(q("pixel-image-message").textContent).toContain("2 pixels ficaram fora do quadro");
    expect(q("pixel-image-proposal").textContent).toContain("Prévia · Contorno");
    act(() => q("pixel-cancel-image").click());
    expect(q("pixel-cleanup")).toBeNull();
    act(() => q("pixel-task-tiles").click());
    expect(q("pixel-finishes")).toBeNull();
    act(() => { (q("pixel-cleanup") as HTMLDetailsElement).open = true; q("pixel-preview-cleanup").click(); });
    expect(q("pixel-image-proposal").textContent).toContain("Limpeza de pixels e furos");
    act(() => q("pixel-apply-image").click());
    expect(useEditorStore.getState().pixelEditorSessions["/proj"].doc.frames[0].cels[0][0]).toBe(0);
    key("z");
    expect(useEditorStore.getState().pixelEditorSessions["/proj"].doc.frames[0].cels[0][0]).toBe(3);
  });

  it("color isolation protects other colors and transparent pixels while drawing", () => {
    render();
    act(() => { pointer("pointerdown", 5, 5); pointer("pointerup", 5, 5); });
    act(() => q("pixel-task-colors").click()); act(() => q("pixel-isolate-color").click());
    act(() => q("pixel-slot-0-2").click());
    act(() => { pointer("pointerdown", 5, 5); pointer("pointerup", 5, 5); });
    act(() => { pointer("pointerdown", 25, 5); pointer("pointerup", 25, 5); });
    const pixels = useEditorStore.getState().pixelEditorSessions["/proj"].doc.frames[0].cels[0];
    expect(pixels[0]).toBe(2); expect(pixels[2]).toBe(0);
  });

  it("duplicates and merges a layer with undo instead of flattening the document implicitly", () => {
    render(); act(() => q("pixel-task-layers").click());
    act(() => q("pixel-layer-duplicate").click());
    expect(useEditorStore.getState().pixelEditorSessions["/proj"].doc.layers).toHaveLength(2);
    expect(q("pixel-layer-select-1").getAttribute("aria-pressed")).toBe("true");
    act(() => q("pixel-layer-merge").click());
    expect(useEditorStore.getState().pixelEditorSessions["/proj"].doc.layers).toHaveLength(1);
    key("z"); expect(useEditorStore.getState().pixelEditorSessions["/proj"].doc.layers).toHaveLength(2);
  });

  it("keeps artwork protected when a group is collapsed and restores editing after undo", () => {
    render();
    act(() => q("pixel-task-layers").click());
    const action = (text: string) => [...container.querySelectorAll("button")].find(button => button.textContent === text)!;
    const named = (label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
    const current = () => useEditorStore.getState().pixelEditorSessions["/proj"].doc;
    const draw = () => { pointer("pointerdown", 5, 5); pointer("pointerup", 5, 5); };

    act(() => action("Criar grupo").click());
    const group = current().layerGroups![0];
    act(() => action("+ Sombra").click());
    expect(current().layers[1].groupId).toBe(group.id);
    act(() => named(`Recolher ${group.name}`).click());
    expect(q("pixel-layer-select-1")).toBeNull();
    act(() => named(`Bloquear ${group.name}`).click());
    act(draw);
    expect(current().frames[0].cels[1][0]).toBe(0);
    key("z");
    act(() => named(`Expandir ${group.name}`).click());
    expect(q("pixel-layer-select-1").getAttribute("aria-pressed")).toBe("true");
    act(draw);
    expect(current().frames[0].cels[1][0]).toBe(1);
  });

  it("rejects a delayed collage when the user has continued editing", async () => {
    let resolve!: (value: unknown) => void;
    chooseMock.mockResolvedValue("/inputs/picture.png");
    prepareMock.mockImplementation(() => new Promise(done => { resolve = done; }));
    render(); act(() => q("pixel-task-compose").click());
    await act(async () => q("pixel-collage").click());
    act(() => q("pixel-frame-duplicate").click());
    await act(async () => resolve({ source_relative: ".rds/art-sources/source.png", frame_count: 1, name: "picture" }));
    const doc = useEditorStore.getState().pixelEditorSessions["/proj"].doc;
    expect(doc.frames).toHaveLength(2); expect(doc.layers).toHaveLength(1);
    expect(prepareMock).toHaveBeenCalledOnce();
  });

  it("passes the chosen conversion method when reopening the preserved original", async () => {
    render();
    const original = createPixelDoc(16, 16); original.conversionMethod = "dominant";
    prepareMock.mockResolvedValue({ doc_json: serializePixelDoc(original) });
    act(() => root.render(<PixelEditor projectDir="/proj" source={{url:"",sourcePath:"assets/sprites/pixel/source.png",originalPath:"/proj/.rds/art-sources/original.png",name:"source",frameWidth:16,frameHeight:16,frames:[0]}} log={vi.fn()} onSaved={vi.fn()} />));
    act(() => q("pixel-task-image").click());
    const select = container.querySelector('select[aria-label="Método de conversão"]') as HTMLSelectElement;
    act(() => { select.value = "dominant"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await act(async () => q("pixel-reconvert").click());
    expect(prepareMock).toHaveBeenLastCalledWith("/proj", expect.objectContaining({path:"/proj/.rds/art-sources/original.png"}), "sprite", "keep", "dominant");
    expect(useEditorStore.getState().pixelEditorSessions["/proj"].doc.conversionMethod).toBe("dominant");
  });

  it("forks scene geometry edits and keeps one-step Undo after the saved copy reopens", async () => {
    const shared = createPixelDoc(24, 16, { name: "shared", target: "plane" }), onSaved = vi.fn();
    loadMock.mockResolvedValue(serializePixelDoc(shared));
    saveMock.mockImplementation((_project: string, name: string) => Promise.resolve({ png_relative: `assets/tilesets/pixel/${name}.png`, png_absolute: `/proj/assets/tilesets/pixel/${name}.png` }));
    const source = { url: "", sourcePath: "/proj/assets/tilesets/pixel/shared.png", name: "shared", frameWidth: 24, frameHeight: 16, frames: [0], autoOpen: true };
    await act(async () => root.render(<PixelEditor projectDir="/proj" source={source} log={vi.fn()} onSaved={onSaved} />));
    act(() => q("pixel-task-image").click()); act(() => q("pixel-rotate-image").click()); act(() => q("pixel-apply-image").click());
    await act(async () => q("pixel-save").click());
    expect(saveMock).toHaveBeenLastCalledWith("/proj", expect.stringContaining("shared_copy_"), expect.any(Uint8Array), expect.any(String));
    const copy = useEditorStore.getState().pixelEditorSessions["/proj"].doc;
    expect([copy.width, copy.height]).toEqual([16, 24]); expect(shared.width).toBe(24);
    loadMock.mockResolvedValue(serializePixelDoc(copy));
    await act(async () => root.render(<PixelEditor projectDir="/proj" source={{...source,sourcePath:`/proj/assets/tilesets/pixel/${copy.name}.png`,frameWidth:16,frameHeight:24}} log={vi.fn()} onSaved={onSaved} />));
    key("z"); const undone = useEditorStore.getState().pixelEditorSessions["/proj"].doc;
    expect([undone.name, undone.width, undone.height]).toEqual(["shared", 24, 16]);
  });

  it("paints with the active palette and updates the per-line color count", () => {
    render();
    expect(q("pixel-palette-count-0").textContent).toContain("0/15");
    act(() => q("pixel-show-all-palettes").click());
    act(() => q("pixel-enable-palette-2").click());
    act(() => q("pixel-slot-2-5").click());
    expect(q("pixel-palette-line-2").dataset.active).toBe("true");
    act(() => {
      pointer("pointerdown", 5, 5);
      pointer("pointerup", 5, 5);
    });
    expect(q("pixel-palette-count-2").textContent).toContain("1/15 usadas · restam 14");
    expect(q("pixel-hardware-ok")).not.toBeNull();
  });

  it("blocks mixing palette lines inside one 8x8 tile while the lock is on", () => {
    render();
    act(() => q("pixel-show-all-palettes").click());
    act(() => q("pixel-enable-palette-1").click());
    act(() => q("pixel-slot-0-1").click());
    act(() => {
      pointer("pointerdown", 5, 5);
      pointer("pointerup", 5, 5);
    });
    act(() => q("pixel-slot-1-1").click());
    act(() => {
      pointer("pointerdown", 15, 5);
      pointer("pointerup", 15, 5);
    });
    expect(q("pixel-status").textContent).toContain("recusado");
    expect(q("pixel-palette-count-1").textContent).toContain("0/15");
    expect(container.querySelector('[data-testid="pixel-warnings"]')).toBeNull();
  });

  it("adds and duplicates frames, and undo restores", () => {
    render();
    act(() => q("pixel-frame-duplicate").click());
    act(() => q("pixel-frame-add").click());
    expect(container.querySelectorAll('[data-testid^="pixel-frame-"][data-active]').length).toBe(3);
    act(() => q("pixel-editor").dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true })));
    expect(container.querySelectorAll('[data-testid^="pixel-frame-"][data-active]').length).toBe(2);
  });

  it("saves PNG and native document to the project", async () => {
    saveMock.mockResolvedValue({ png_relative: "assets/sprites/pixel/novo_sprite.png", doc_relative: "x", png_absolute: "/proj/assets/sprites/pixel/novo_sprite.png" });
    const { onSaved } = render();
    await act(async () => {
      q("pixel-save").click();
    });
    expect(saveMock).toHaveBeenCalledWith("/proj", "novo_sprite", expect.any(Uint8Array), expect.stringContaining("retrodev.pixel/v1"));
    expect(onSaved).toHaveBeenCalledWith("/proj/assets/sprites/pixel/novo_sprite.png", expect.objectContaining({ frames: expect.any(Array) }));
    expect(q("pixel-save").textContent).toContain("Salvo");
  });
});
