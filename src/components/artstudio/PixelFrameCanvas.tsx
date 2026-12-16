import { useEffect, useRef } from "react";
import { compositeFrame, mdLevelTo8, pixelCss, pixelIndex, pixelLine, type PixelDoc } from "../../core/pixelEditor";

import { effectRgb, type PixelEffect } from "../../core/pixelImageOps";

export default function PixelFrameCanvas({ doc, index, scale, label, className, effect, cutX, cutY }: {
  doc: PixelDoc; index: number; scale?: number; label: string; className?: string; effect?: PixelEffect; cutX?: number[]; cutY?: number[];
}) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const step = effect ? Math.ceil(Math.max(doc.width, doc.height) / 32) : 1;
    canvas.width = Math.ceil(doc.width / step);
    canvas.height = Math.ceil(doc.height / step);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const pixels = compositeFrame(doc, index);
    const rgbAt = (x: number, y: number) => {
      const pixel = pixels[Math.max(0, Math.min(doc.height - 1, y)) * doc.width + Math.max(0, Math.min(doc.width - 1, x))];
      return pixelIndex(pixel) ? doc.palettes[pixelLine(pixel)][pixelIndex(pixel)].map(mdLevelTo8) : [0, 0, 0];
    };
    const luma = ([r, g, b]: number[]) => r * .299 + g * .587 + b * .114;
    const kernel = [1, 2, 1];
    for (let y = 0; y < doc.height; y += step) {
      for (let x = 0; x < doc.width; x += step) {
        const css = pixelCss(doc, pixels[y * doc.width + x]);
        if (!css) continue;
        if (effect) {
          let rgb = rgbAt(x, y);
          if (effect === "pixelate") rgb = rgbAt(x - x % 3, y - y % 3);
          const blurred = effect === "blur" || effect === "glow" ? [0, 1, 2].map(channel =>
            kernel.reduce((sum, wy, dy) => sum + kernel.reduce((row, wx, dx) =>
              row + rgbAt(x + dx - 1, y + dy - 1)[channel] * wy * wx / 16, 0), 0)) : rgb;
          const edge = effect === "lightning" || effect === "cel"
            ? Math.abs(luma(rgbAt(x + 1, y)) - luma(rgbAt(x - 1, y)))
              + Math.abs(luma(rgbAt(x, y + 1)) - luma(rgbAt(x, y - 1))) : 0;
          ctx.fillStyle = `rgb(${effectRgb(rgb, effect, {}, blurred, edge).map(value => Math.round(Math.max(0, Math.min(255, value)))).join(",")})`;
        } else ctx.fillStyle = css;
        ctx.fillRect(x / step, y / step, 1, 1);
      }
    }
    ctx.fillStyle = "rgba(255,50,80,.7)";
    cutX?.forEach(x => ctx.fillRect(x, 0, 1, doc.height));
    cutY?.forEach(y => ctx.fillRect(0, y, doc.width, 1));
  }, [doc, index, effect, cutX, cutY]);
  return <canvas ref={ref} aria-label={label} className={className} style={scale ? {
    width: doc.width * scale, height: doc.height * scale, imageRendering: "pixelated"
  } : undefined} />;
}
