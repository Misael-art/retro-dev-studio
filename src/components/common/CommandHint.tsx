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
    function hide() {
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
    function enter(event: Event) {
      const button = event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-tool-hint]") : null;
      if (!button || (event.type === "mouseover" && owner === button)) return;
      hide();
      owner = button;
      const show = () => {
        if (!button.isConnected || !hint) return;
        const rect = button.getBoundingClientRect();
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
        hint.style.left = Math.max(4, Math.min(rect.left, innerWidth - hint.offsetWidth - 4)) + "px";
        hint.style.top = (rect.bottom + hint.offsetHeight + 8 < innerHeight
          ? rect.bottom + 4 : Math.max(4, rect.top - hint.offsetHeight - 4)) + "px";
      };
      if (event.type === "focusin") show();
      else timer = setTimeout(show, 380);
    }
    function leave(event: MouseEvent | FocusEvent) {
      if (event.type === "mouseout" && owner === document.activeElement) return;
      if (owner && event.target instanceof Node && owner.contains(event.target)
        && !(event.relatedTarget instanceof Node && owner.contains(event.relatedTarget))) hide();
    }
    function key(event: KeyboardEvent) { if (event.key === "Escape") hide(); }
    document.addEventListener("focusin", enter);
    document.addEventListener("mouseover", enter);
    document.addEventListener("focusout", leave);
    document.addEventListener("mouseout", leave);
    document.addEventListener("keydown", key);
    document.addEventListener("click", hide);
    document.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      hide();
      document.removeEventListener("focusin", enter);
      document.removeEventListener("mouseover", enter);
      document.removeEventListener("focusout", leave);
      document.removeEventListener("mouseout", leave);
      document.removeEventListener("keydown", key);
      document.removeEventListener("click", hide);
      document.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [id]);
  return <div ref={hintRef} id={id} popover="manual" role="tooltip" hidden className="rds-command-hint" />;
}
