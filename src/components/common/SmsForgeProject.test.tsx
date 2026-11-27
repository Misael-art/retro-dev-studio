import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import SmsForgeProject from "./SmsForgeProject";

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
    act(() => root.render(<SmsForgeProject visible onClose={() => {}} />));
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
