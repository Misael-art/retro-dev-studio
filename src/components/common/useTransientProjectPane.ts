import { useEffect, type RefObject } from "react";

const projectPane = "[data-project-pane]";
const menu = "details[open], [role='menu'], [role='listbox'], [role='dialog']";
const field = "input, textarea, select, [contenteditable='true']";

export function useTransientProjectPane(
  open: boolean,
  close: () => void,
  trigger: RefObject<HTMLButtonElement | null>,
) {
  useEffect(() => {
    if (!open) return;
    let pointer: { x: number; y: number; protected: boolean } | undefined;
    let leavingByTab = false;
    let dismissal: number | undefined;

    function pointerDown(event: PointerEvent) {
      leavingByTab = false;
      pointer = {
        x: event.clientX,
        y: event.clientY,
        protected: event.button !== 0 || (event.target instanceof Element
          && Boolean(event.target.closest(`${projectPane}, ${menu}, ${field}, [data-separator]`))),
      };
    }

    function pointerMove(event: PointerEvent) {
      if (pointer && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) >= 7) {
        pointer.protected = true;
      }
    }

    function click(event: MouseEvent) {
      const started = pointer;
      pointer = undefined;
      if (event.detail > 0 && (!started || started.protected
        || Math.hypot(event.clientX - started.x, event.clientY - started.y) >= 7)) return;
      if (!(event.target instanceof Element)
        || !event.target.closest('[data-testid="studio-workspace-shell"]')
        || event.target.closest(`${projectPane}, ${menu}, ${field}, summary, [data-separator]`)) return;
      // Let the destination handle the click while its layout and focus are intact.
      window.clearTimeout(dismissal);
      dismissal = window.setTimeout(close, 0);
    }

    function tab(event: KeyboardEvent) {
      leavingByTab = event.key === "Tab" && event.target instanceof Element
        && Boolean(event.target.closest(projectPane));
    }

    function focusIn(event: FocusEvent) {
      if (!leavingByTab) return;
      leavingByTab = false;
      if (event.target instanceof Element && !event.target.closest(`${projectPane}, ${menu}`)) close();
    }

    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || event.repeat
        || !(event.target instanceof Element) || !event.target.closest(projectPane)
        || event.target.closest(`${menu}, ${field}`)) return;
      event.preventDefault();
      close();
      trigger.current?.focus();
    }

    document.addEventListener("pointerdown", pointerDown, true);
    document.addEventListener("pointermove", pointerMove, true);
    document.addEventListener("click", click, true);
    document.addEventListener("keydown", tab, true);
    document.addEventListener("keydown", escape);
    document.addEventListener("focusin", focusIn);
    return () => {
      window.clearTimeout(dismissal);
      document.removeEventListener("pointerdown", pointerDown, true);
      document.removeEventListener("pointermove", pointerMove, true);
      document.removeEventListener("click", click, true);
      document.removeEventListener("keydown", tab, true);
      document.removeEventListener("keydown", escape);
      document.removeEventListener("focusin", focusIn);
    };
  }, [open, close, trigger]);
}
