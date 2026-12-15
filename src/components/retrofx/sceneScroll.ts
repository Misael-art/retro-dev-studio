import type { RetroFXConfig, Scene } from "../../core/ipc/sceneService";

/** Same integer boundaries, direction and additive raster offsets as render_retrofx_frame. */
export function sceneScroll(scene: Scene, config: RetroFXConfig, entityId: string,
  frame: { width: number; height: number }, tick: number) {
  const layers = config.parallax_layers.filter(layer => layer.enabled);
  const lines = new Int16Array(frame.height);
  layers.forEach((layer, i) => {
    lines.fill(-tick * layer.speed_x, Math.floor(i * frame.height / layers.length),
      Math.floor((i + 1) * frame.height / layers.length));
  });
  for (const line of config.raster_lines) {
    if (line.enabled) lines[Math.min(223, line.scanline)] += line.offset_x;
  }
  const bands: { top: number; height: number; x: number }[] = [];
  lines.forEach((x, top) => {
    const last = bands[bands.length - 1];
    if (last?.x === x) last.height++;
    else bands.push({ top, height: 1, x });
  });
  const size = (cells: number) => cells > 64 ? 1024 : cells > 32 ? 512 : 256;
  let planeWidth = 256, planeHeight = 256;
  for (const entity of scene.entities) {
    const map = entity.components.tilemap;
    if (!map) continue;
    planeWidth = Math.max(planeWidth, size(map.map_width));
    planeHeight = Math.max(planeHeight, size(map.map_height));
  }
  return { entityId, width: frame.width, planeWidth, planeHeight, bands,
    y: -tick * (layers[0]?.speed_y ?? 0) };
}
