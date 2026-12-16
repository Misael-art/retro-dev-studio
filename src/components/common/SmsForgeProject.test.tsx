import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useSmsProject } from "./SmsForgeProject";
import { useEditorStore, type EditorWorkspace } from "../../core/store/editorStore";

const runInStudio = vi.fn<(rom: string, label: string) => Promise<boolean>>(async () => true);
function SmsProjectHarness({ internal = false }: { internal?: boolean }) {
  const [, setArea] = useState<EditorWorkspace>("scene");
  const sms = useSmsProject({ mode: "open", setArea, onOpened: () => {}, onCancel: () => {}, ...(internal ? { runInStudio } : {}) });
  return sms.project ? sms.test : sms.chooser;
}

const { invoke, open } = vi.hoisted(() => ({ invoke: vi.fn(), open: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open }));

it("only plays the receipt for the selected SMSForge build and clears it on a failed rebuild", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const button = (id: string) => document.querySelector<HTMLButtonElement>(`[data-testid="smsforge-${id}"]`)!;
  const select = (value: string) => act(() => {
    const element = document.querySelector<HTMLSelectElement>("[data-testid=smsforge-variant]")!;
    element.value = value;
    element.dispatchEvent(new Event("change", { bubbles: true }));
  });
  try {
    open.mockResolvedValue("/games/duel");
    invoke.mockResolvedValueOnce({ name: "duel", directory: "/games/duel", variants: [
      { path: "base.json", label: "Padrão" }, { path: "fight.json", label: "Duelo" },
    ] });
    act(() => root.render(<SmsProjectHarness />));
    const picker = [...document.querySelectorAll("button")].find(b => b.textContent === "Selecionar pasta…")!;
    await act(async () => picker.click());
    expect(button("build").disabled).toBe(true);
    select("fight.json");
    invoke.mockResolvedValueOnce({ name: "duel", session: "built", bytes: 1024, sha256: "abc", rom: "/built.sms", log: "/log" });
    await act(async () => button("build").click());
    expect(invoke).toHaveBeenLastCalledWith("smsforge_build", { directory: "/games/duel", variant: "fight.json" });
    await act(async () => button("play").click());
    expect(invoke).toHaveBeenLastCalledWith("smsforge_play", { session: "built" });
    invoke.mockRejectedValueOnce("Fôlego em espera");
    await act(async () => button("build").click());
    expect(document.querySelector("[role=alert]")?.textContent).toContain("Fôlego");
    expect(button("play").disabled).toBe(true);
    select("base.json");
    expect(button("play").disabled).toBe(true);
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

it("tests the compiled ROM in the Studio emulator and keeps Emulicious as an optional external path", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const button = (id: string) => document.querySelector<HTMLButtonElement>(`[data-testid="smsforge-${id}"]`)!;
  try {
    invoke.mockClear();
    open.mockResolvedValue("/games/duel");
    invoke.mockResolvedValueOnce({ name: "duel", directory: "/games/duel", variants: [{ path: "fight.json", label: "Duelo" }] });
    act(() => root.render(<SmsProjectHarness internal />));
    await act(async () => [...document.querySelectorAll("button")].find(b => b.textContent === "Selecionar pasta…")!.click());
    expect(button("play").textContent).toBe("Testar no Studio");
    invoke.mockResolvedValueOnce({ name: "duel", session: "built", bytes: 1024, sha256: "abc", rom: "/built/duel.sms", log: "/log" });
    await act(async () => button("build").click());
    invoke.mockResolvedValue({ frame: 10, running: true, ram: btoa("\0".repeat(8192)), vram: btoa("\0".repeat(16384)), palette: btoa("\0".repeat(32)), rom_sha256: "abc" });
    await act(async () => button("play").click());
    expect(runInStudio).toHaveBeenLastCalledWith("/built/duel.sms", "Master System · duel");
    expect(invoke).not.toHaveBeenCalledWith("smsforge_play", expect.anything());
    expect(invoke).toHaveBeenLastCalledWith("emulator_sms_sample");
    expect(document.querySelector("[data-testid=smsforge-status]")?.textContent).toContain("emulador do Studio");
    runInStudio.mockResolvedValueOnce(false);
    await act(async () => button("play").click());
    expect(document.querySelector("[role=alert]")?.textContent).toContain("não carregou a ROM");
    invoke.mockResolvedValueOnce("emulicious/1");
    await act(async () => button("play-external").click());
    expect(invoke).toHaveBeenCalledWith("smsforge_play", { session: "built" });
  } finally {
    invoke.mockReset();
    act(() => root.unmount());
    host.remove();
  }
});

it("saves canvas edits into the new game's manifest before building", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
  const project = { name: "Aurora", directory: "/games/Aurora", variants: [{ path: ".mddev/project.json", label: "Projeto padrão" }],
    arena: { p1: 111, p2: 144 }, art: { arena: "bg", p1: "a", p2: "b" } };
  try {
    open.mockResolvedValue(project.directory);
    invoke.mockResolvedValueOnce(project);
    await act(async () => root.render(<SmsProjectHarness />));
    await act(async () => { [...document.querySelectorAll("button")].find(b => b.textContent === "Selecionar pasta…")!.click(); });
    const p1 = () => useEditorStore.getState().activeScene!.entities.find(entity => entity.entity_id === "p1")!;
    act(() => useEditorStore.getState().updateEntity("p1", { transform: { x: 103 - 32, y: 0 } }));
    expect(p1().transform.x + 32).toBe(103);
    act(() => useEditorStore.getState().undo());
    expect(p1().transform.x + 32).toBe(111);
    act(() => useEditorStore.getState().redo());
    invoke.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ session: "new", bytes: 16, sha256: "abc", rom: "/built/Aurora.sms", log: "/log" });
    await act(async () => find("smsforge-build").click());
    expect(invoke.mock.calls.slice(-2)).toEqual([
      ["smsforge_save_arena", { directory: project.directory, previous: project.arena, next: {p1: 103, p2: 144} }],
      ["smsforge_build", { directory: project.directory, variant: ".mddev/project.json" }],
    ]);
  } finally { act(() => root.unmount()); host.remove(); }
});

it("remembers the chosen port destination per game and keeps the SMS build available", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
  try {
    open.mockResolvedValue("/games/port");
    invoke.mockResolvedValueOnce({ name: "Port", directory: "/games/port", variants: [{path: ".mddev/project.json", label: "Base"}] });
    await act(async () => root.render(<SmsProjectHarness />));
    await act(async () => [...document.querySelectorAll("button")].find(b => b.textContent === "Selecionar pasta…")!.click());
    await act(async () => find("smsforge-port").click());
    const select = find("port-destination") as HTMLSelectElement;
    expect([...select.options].map(o => o.value)).toEqual(expect.arrayContaining(["md","snes","nes","pcengine","gg"]));
    expect(select.querySelector("option[value=sms]")).toBeNull();
    await act(async () => { select.value = "md"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(find("port-comparison").textContent).toContain("Mega Drive");
    expect(find("port-comparison").textContent).toContain("permanece no Master System");
    expect(document.querySelector('[data-testid="port-budget"]')).toBeNull();
    expect(localStorage.getItem("rds.port-target.v1:/games/port")).toBeNull();
    await act(async () => find("port-save").click());
    expect((find("smsforge-build") as HTMLButtonElement).disabled).toBe(false);
    await act(async () => find("smsforge-port").click());
    expect((find("port-destination") as HTMLSelectElement).value).toBe("md");
  } finally { act(() => root.unmount()); host.remove(); localStorage.removeItem("rds.port-target.v1:/games/port"); }
});

it("samples the Studio emulator, derives FPS from core frames and flags a foreign ROM", async () => {
  const { default: SmsRuntimePanel } = await import("./SmsRuntimePanel");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  vi.useFakeTimers();
  const raw = (frame: number, rom_sha256 = "rom-a") => ({ frame, running: true, rom_sha256,
    ram: btoa("\x34" + "\0".repeat(8191)), vram: btoa("\0".repeat(16384)), palette: btoa("\0".repeat(32)),
    vdp_registers: [0x04, 0x60, 0xff, 0xff, 0xff, 0xff, 0xfb, 0, 0, 0, 0xff, 0, 0, 0, 0, 0] });
  try {
    invoke.mockResolvedValueOnce(raw(100));
    await act(async () => root.render(<SmsRuntimePanel source={{ kind: "studio" }} sha256="rom-a" />));
    expect(invoke).toHaveBeenLastCalledWith("emulator_sms_sample");
    expect(host.querySelector("[data-testid=sms-frame]")?.textContent).toBe("100");
    expect(host.querySelector("[data-testid=sms-fps]")?.textContent).toBe("…");
    expect(host.querySelector("[data-testid=sms-ram]")?.textContent).toContain("C000   34");
    expect(host.querySelector("[data-testid=sms-vdp-registers]")?.textContent).toContain("R0=04 R1=60");
    invoke.mockResolvedValueOnce(raw(139));
    await act(async () => { await vi.advanceTimersByTimeAsync(650); });
    expect(Number(host.querySelector("[data-testid=sms-fps]")?.textContent)).toBeGreaterThan(0);
    expect(host.querySelector("[data-testid=sms-foreign-rom]")).toBeNull();
    invoke.mockResolvedValueOnce(raw(140, "rom-b"));
    await act(async () => { await vi.advanceTimersByTimeAsync(650); });
    expect(host.querySelector("[data-testid=sms-foreign-rom]")?.textContent).toContain("rom-b");
  } finally {
    act(() => root.unmount()); host.remove(); vi.useRealTimers(); invoke.mockReset();
  }
});

it("reads the selected emulator session and removes stale telemetry when the session ends", async () => {
  const { default: SmsRuntimePanel } = await import("./SmsRuntimePanel");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  vi.useFakeTimers();
  try {
    invoke.mockResolvedValueOnce({ frame: 120, fps: 59.8, running: true,
      ram: btoa("\x12" + "\0".repeat(8191)), vram: btoa("\0".repeat(16384)), palette: btoa("\0".repeat(32)) });
    await act(async () => root.render(<SmsRuntimePanel source={{ kind: "emulicious", play: "build/run" }} sha256="test-rom" />));
    expect(invoke).toHaveBeenLastCalledWith("smsforge_sample", {play: "build/run"});
    expect(host.querySelector("[data-testid=sms-frame]")?.textContent).toBe("120");
    expect(host.querySelector("[data-testid=sms-ram]")?.textContent).toContain("C000   12");
    expect(host.querySelectorAll("svg rect")).toHaveLength(64);
    invoke.mockRejectedValueOnce("Sessão encerrada.");
    await act(async () => { await vi.advanceTimersByTimeAsync(650); });
    expect(host.querySelector("[data-testid=sms-live]")).toBeNull();
    expect(host.querySelector("[role=status]")?.textContent).toBe("Sessão encerrada.");
  } finally {
    act(() => root.unmount()); host.remove(); vi.useRealTimers();
  }
});

it("shares the Art Studio bank manager and protects unavailable SMS colors", async () => {
  const { SmsPalettes } = await import("./SmsAuthoring");
  const host = document.createElement("div");
  const root = createRoot(host);
  const save = vi.fn();
  const tables = [Array(16).fill(0), Array(16).fill(7)];
  try {
    act(() => root.render(<SmsPalettes tables={tables} busy={false} save={save} />));
    const banks = [...host.querySelectorAll<HTMLFieldSetElement>('[data-testid="artstudio-palette-manager"] fieldset')];
    expect(banks.map(bank => bank.disabled)).toEqual([false, false, true, true]);
    expect(banks[2].textContent).toContain("dois bancos");
    const sprites = banks[1].querySelectorAll("button");
    expect(sprites).toHaveLength(16);
    expect(sprites[0].disabled).toBe(true);
    act(() => sprites[5].click());
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="Aplicar cor 63"]')!.click());
    expect(save).toHaveBeenCalledWith(1, 5, 63);
  } finally { act(() => root.unmount()); }
});
