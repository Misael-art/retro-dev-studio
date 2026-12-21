// A folha é decodificada uma vez por projeto e caminho. Os cartões só leem o
// resultado. Trocar de projeto descarta as imagens retidas.
import { imageDataToPngDataUrl, isPpmPath, loadProjectPpmImageData } from "../../core/ppmImage";
import { resolveProjectAssetPreviewSrc } from "../../core/pathUtils";

export type LogicSheet = { src: string; width: number; height: number };

const sheets = new Map<string, LogicSheet>();
const pending = new Map<string, Promise<LogicSheet | null>>();

function keyOf(projectDir: string, relativePath: string): string {
  return JSON.stringify([projectDir, relativePath]);
}

function measure(src: string): Promise<LogicSheet | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve({
      src,
      width: image.naturalWidth || image.width,
      height: image.naturalHeight || image.height,
    });
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

export function peekLogicSheet(projectDir: string, relativePath: string): LogicSheet | null {
  return sheets.get(keyOf(projectDir, relativePath)) ?? null;
}

export function loadLogicSheet(projectDir: string, relativePath: string): Promise<LogicSheet | null> {
  const key = keyOf(projectDir, relativePath);
  const ready = sheets.get(key);
  if (ready) return Promise.resolve(ready);
  const flight = pending.get(key);
  if (flight) return flight;
  const request = (async () => {
    try {
      const src = isPpmPath(relativePath)
        ? imageDataToPngDataUrl(await loadProjectPpmImageData(projectDir, relativePath))
        : resolveProjectAssetPreviewSrc(projectDir, relativePath);
      const sheet = await measure(src);
      if (sheet) sheets.set(key, sheet);
      return sheet;
    } catch {
      return null;
    } finally {
      pending.delete(key);
    }
  })();
  pending.set(key, request);
  return request;
}

export function clearLogicSheets(): void {
  sheets.clear();
  pending.clear();
}
