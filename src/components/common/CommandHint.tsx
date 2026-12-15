import { useEffect, useId, useRef } from "react";

/** A single top-layer hint also works for controls inside scrollable toolbars. */
export default function CommandHint() {
  const id = useId();
  const hintRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const hint = hintRef.current;
    if (!hint) return;
    let owner: HTMLElement | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let leaveTimer: ReturnType<typeof setTimeout> | undefined;
    function hide() {
      clearTimeout(leaveTimer);
      clearTimeout(timer);
      if (owner) {
        const keep = (owner.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(token => token && token !== id);
        if (keep.length) owner.setAttribute("aria-describedby", keep.join(" "));
        else owner.removeAttribute("aria-describedby");
      }
      if (hint) {
        hint.hidePopover?.();
        hint.hidden = true;
      }
      owner = null;
    }
    function position(button: HTMLElement) {
      if (!hint) return;
      const rect = button.getBoundingClientRect();
      hint.style.left = Math.max(4, Math.min(rect.left, innerWidth - hint.offsetWidth - 4)) + "px";
      hint.style.top = (rect.bottom + hint.offsetHeight + 8 < innerHeight
        ? rect.bottom + 4 : Math.max(4, rect.top - hint.offsetHeight - 4)) + "px";
    }
    function enter(event: Event) {
      if (event.target instanceof Node && hint?.contains(event.target)) {
        clearTimeout(leaveTimer);
        return;
      }
      const button = event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-tool-hint]") : null;
      if (!button) {
        if (event.type === "focusin") hide();
        return;
      }
      clearTimeout(leaveTimer);
      if (event.type === "mouseover" && owner === button) return;
      hide();
      owner = button;
      const show = () => {
        if (!button.isConnected || !hint) return;
        const blocked = button.matches(":disabled") || button.getAttribute("aria-disabled") === "true";
        const text = blocked && button.title ? button.title : button.dataset.toolHint || button.title;
        if (!text) return;
        hint.textContent = text;
        const references = (button.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
        if (!references.some(key => document.getElementById(key)?.textContent?.trim() === text)) {
          button.setAttribute("aria-describedby", [...references, id].join(" "));
        }
        hint.hidden = false;
        hint.showPopover?.();
        position(button);
      };
      if (event.type !== "mouseover") show();
      else timer = setTimeout(show, 380);
    }
    function leave(event: MouseEvent | FocusEvent) {
      if (!owner || !(event.target instanceof Node) ||
          (!owner.contains(event.target) && !hint?.contains(event.target))) return;
      const next = event.relatedTarget;
      if (next instanceof Node && (owner.contains(next) || hint?.contains(next))) return;
      if (event.type === "mouseout" && owner.contains(document.activeElement)) return;
      // Keep the same description while the pointer crosses the gap to the hint.
      if (event.type === "mouseout" && next && !hint?.hidden) {
        clearTimeout(leaveTimer);
        leaveTimer = setTimeout(hide, 200);
      } else hide();
    }
    function key(event: KeyboardEvent) {
      if (event.key !== "Escape" || !owner) return;
      if (!hint?.hidden) {
        event.preventDefault();
        event.stopPropagation();
      }
      hide();
    }
    function onClick(event: MouseEvent) {
      if (event.target instanceof Element && event.target.closest('[aria-disabled="true"][data-tool-hint]')) {
        enter(event);
        return;
      }
      hide();
    }
    function scroll() {
      if (owner && owner.contains(document.activeElement) && !hint?.hidden) {
        const rect = owner.getBoundingClientRect();
        if (owner.contains(document.elementFromPoint?.(rect.x + rect.width / 2, rect.y + rect.height / 2) ?? null)) {
          position(owner);
          return;
        }
      }
      hide();
    }
    document.addEventListener("focusin", enter);
    document.addEventListener("mouseover", enter);
    document.addEventListener("focusout", leave);
    document.addEventListener("mouseout", leave);
    document.addEventListener("keydown", key, true);
    document.addEventListener("click", onClick);
    document.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", hide);
    return () => {
      hide();
      document.removeEventListener("focusin", enter);
      document.removeEventListener("mouseover", enter);
      document.removeEventListener("focusout", leave);
      document.removeEventListener("mouseout", leave);
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("click", onClick);
      document.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", hide);
    };
  }, [id]);
  return <div ref={hintRef} id={id} popover="manual" role="tooltip" hidden className="rds-command-hint" />;
}
