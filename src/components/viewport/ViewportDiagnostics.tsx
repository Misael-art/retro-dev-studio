import { useEffect, useRef, useState, type ReactNode } from "react";

export default function ViewportDiagnostics({ name, open, children, panel }: {
  name: "scene" | "game";
  open: boolean;
  children: ReactNode;
  panel: ReactNode;
}) {
  const container = useRef<HTMLDivElement>(null);
  const dragOffset = useRef(0);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const [preferred, setPreferred] = useState({ right: 268, bottom: 155 });
  useEffect(() => {
    const node = container.current;
    if (!node) return;
    const measure = () => setDimensions({ width: node.clientWidth, height: node.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const bottom = dimensions.width > 0 && dimensions.width < 630;
  const direction = bottom ? "bottom" : "right";
  const maximum = Math.max(72, bottom ? Math.floor(dimensions.height * .4) : Math.min(440, dimensions.width - 360));
  const minimum = Math.min(maximum, bottom ? 84 : 185);
  const size = Math.min(maximum, Math.max(minimum, preferred[direction]));
  const resize = (value: number) => setPreferred((current) => ({
    ...current, [direction]: Math.min(maximum, Math.max(minimum, value)),
  }));
  const panelId = `${name}-diagnostics`;
  const coordinate = (event: { clientX: number; clientY: number }) => bottom ? event.clientY : event.clientX;

  return <div ref={container} className="rds-viewport-split" data-side={direction}
    style={open ? { gridTemplateColumns: bottom ? undefined : `minmax(0, 1fr) 8px ${size}px`,
      gridTemplateRows: bottom ? `minmax(0, 1fr) 8px ${size}px` : undefined } : undefined}>
    <div className="rds-viewport-stage-slot">{children}</div>
    {open && <div role="separator" tabIndex={0} aria-label="Redimensionar diagnóstico" aria-controls={panelId}
      aria-orientation={bottom ? "horizontal" : "vertical"} aria-valuemin={minimum} aria-valuemax={maximum} aria-valuenow={size}
      className="rds-viewport-splitter"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        dragOffset.current = coordinate(event) + size;
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) resize(dragOffset.current - coordinate(event));
      }}
      onDoubleClick={() => resize(bottom ? 155 : 268)}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 32 : 8;
        const grow = bottom ? "ArrowUp" : "ArrowLeft";
        const shrink = bottom ? "ArrowDown" : "ArrowRight";
        if (![grow, shrink, "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        resize(event.key === grow ? size + step : event.key === shrink ? size - step : event.key === "Home" ? minimum : maximum);
      }} />}
    <aside id={panelId} data-testid={`viewport-${name}-diagnostics`} aria-label={name === "scene" ? "Diagnóstico da Cena" : "Diagnóstico do Teste"}
      hidden={!open} className="rds-viewport-diagnostics">{panel}</aside>
  </div>;
}
