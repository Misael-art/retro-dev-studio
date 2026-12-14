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
