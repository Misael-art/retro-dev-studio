import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import CommandHint from "./CommandHint";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("describes the same refusal on focus and hover and keeps existing descriptions after Escape", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  vi.useFakeTimers();
  try {
    act(() => root.render(<><CommandHint /><span id="scope">Cena</span>
      <button aria-disabled="true" aria-describedby="scope" data-tool-hint="Desenhar" title="Camada bloqueada">Pintar</button></>));
    const button = host.querySelector("button")!;
    const hint = host.querySelector<HTMLElement>('[role="tooltip"]')!;
    button.focus();
    expect(hint.hidden).toBe(false);
    expect(hint.textContent).toBe("Camada bloqueada");
    expect(button.getAttribute("aria-describedby")).toBe("scope " + hint.id);
    button.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(button.getAttribute("aria-describedby")).toBe("scope");
    expect(hint.hidden).toBe(true);
    button.blur();
    button.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    vi.advanceTimersByTime(400);
    expect(hint.hidden).toBe(false);
    expect(hint.textContent).toBe("Camada bloqueada");
    button.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
    expect(hint.hidden).toBe(true);
    expect(button.getAttribute("aria-describedby")).toBe("scope");
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  }
});

it("UX10 keeps the explanation reachable across the gap and dismisses it on exit", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  vi.useFakeTimers();
  try {
    act(() => root.render(<><CommandHint /><button data-tool-hint="Mover">A</button></>));
    const button = host.querySelector("button")!;
    const hint = host.querySelector<HTMLElement>('[role="tooltip"]')!;
    button.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    vi.advanceTimersByTime(400);
    button.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: host }));
    vi.advanceTimersByTime(50);
    hint.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, relatedTarget: host }));
    vi.advanceTimersByTime(500);
    expect(hint.hidden).toBe(false);
    hint.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: host }));
    vi.advanceTimersByTime(500);
    expect(hint.hidden).toBe(true);
    expect(button.hasAttribute("aria-describedby")).toBe(false);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  }
});
