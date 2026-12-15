import type { RetroFXConfig, Scene } from "../../core/ipc/sceneService";

export function stripEdge(index: number, count: number, extent: number, vertical: boolean) {
  const unit = vertical ? 16 : 1;
  return Math.floor(index * extent / unit / count) * unit;
}

/** Same integer boundaries, direction and additive raster offsets as render_retrofx_frame. */
export function sceneScroll(scene: Scene, config: RetroFXConfig, entityId: string,
  frame: { width: number; height: number }, tick: number) {
  const active = config.parallax_layers.filter(layer => layer.enabled);
  const layers = active.filter(layer => !layer.vertical_strip);
  const vertical = active.filter(layer => layer.vertical_strip);
  const edge = (i: number) => stripEdge(i, vertical.length, frame.width, true);
  const columns = vertical.map((layer, i) => ({
    left: edge(i), width: edge(i + 1) - edge(i), y: 0 - tick * layer.speed_y,
  }));
  const lines = new Int16Array(frame.height);
  layers.forEach((layer, i) => {
    lines.fill(-tick * layer.speed_x, stripEdge(i, layers.length, frame.height, false),
      stripEdge(i + 1, layers.length, frame.height, false));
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
  return { entityId, width: frame.width, planeWidth, planeHeight, bands, columns,
    y: -tick * (layers[0]?.speed_y ?? 0) };
}
