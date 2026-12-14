import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useEditorStore } from "../../core/store/editorStore";
import PlatformPortDialog from "./PlatformPortDialog";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

it("compares the same draft without writing and ignores a late budget from another console", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const previous = useEditorStore.getState();
  const scene = { scene_id: "main", entities: [], background_layers: [] };
  const budget = (vram: number, errors: string[] = []) => ({ ok: true, error: "", hw_status: {
    vram_used: vram, vram_limit: 16384, palette_banks_used: 1, palette_banks_limit: 2,
    scanline_sprite_peak: 8, scanline_sprite_limit: 8, dma_limit: 0, errors, warnings: ["Pico previsto"],
  } });
  let finish!: (result: ReturnType<typeof budget>) => void;
  invoke.mockImplementation(async (command, { previewTarget }) => {
    if (command !== "validate_scene_draft") throw new Error(command);
    if (previewTarget === "snes") return new Promise(resolve => { finish = resolve; });
    return previewTarget === "sms" ? budget(512, ["O emissor não preserva vãos"]) : budget(128);
  });
  const choose = async (target: string) => {
    const select = document.querySelector<HTMLSelectElement>('[data-testid="port-destination"]')!;
    await act(async () => {
      select.value = target;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
  };
  try {
    useEditorStore.setState({ activeProjectDir: "/port-test", activeScene: scene });
    await act(async () => root.render(<PlatformPortDialog projectDir="/port-test" projectName="Teste" source="md" onClose={() => {}} />));
    await choose("snes");
    await choose("sms");
    await act(async () => finish(budget(999)));
    const text = document.querySelector('[data-testid="port-budget"]')!.textContent!;
    expect(text).toContain("VRAM 512/16384 B");
    expect(text).toContain("Bloqueio · O emissor não preserva vãos");
    expect(text).toContain("Aviso · Pico previsto");
    expect(text).not.toMatch(/999|DMA/);
    expect(invoke.mock.calls.map(([, args]) => args.previewTarget)).toEqual(["megadrive", "snes", "megadrive", "sms"]);
    for (const [command, args] of invoke.mock.calls) {
      expect(command).toBe("validate_scene_draft");
      expect(args.sceneJson).toBe(JSON.stringify(scene));
    }
    expect(useEditorStore.getState().activeScene).toBe(scene);
    expect(useEditorStore.getState().hwStatus).toBe(previous.hwStatus);
  } finally {
    act(() => root.unmount());
    useEditorStore.setState(previous, true);
    host.remove();
  }
});
