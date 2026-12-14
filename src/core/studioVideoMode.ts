// Editor defaults for the video modes currently used by the project adapters.
// SNES banks describe the 4bpp resource being edited, not the whole CGRAM.
export const studioVideoModes = {
  megadrive: { width: 320, height: 224, paletteBanks: 4, label: "Mega Drive", spriteLimit: 80 },
  snes: { width: 256, height: 224, paletteBanks: 8, label: "SNES", spriteLimit: 128 },
  sms: { width: 256, height: 192, paletteBanks: 2, label: "Master System", spriteLimit: 64 },
} as const;

export type StudioVideoTarget = keyof typeof studioVideoModes;

export function studioVideoMode(target: StudioVideoTarget, megadriveWidth = 320, megadriveHeight = 224) {
  if (target !== "megadrive") return studioVideoModes[target];
  const h32 = megadriveWidth === 256;
  return { ...studioVideoModes.megadrive, width: h32 ? 256 : 320,
    height: megadriveHeight === 240 ? 240 : 224, spriteLimit: h32 ? 64 : 80 };
}

export function studioFrame(target: StudioVideoTarget, megadriveWidth?: number, megadriveHeight?: number) {
  const { width, height } = studioVideoMode(target, megadriveWidth, megadriveHeight);
  return { width, height };
}


export function megadriveDmaBudget(width: number, fps: number): number {
  if (width === 256) return fps === 50 ? 6500 : 6000;
  return fps === 50 ? 8000 : 7372;
}

/** Validator budgets cover the scene. Camera culling and the core are separate observations. */
export function sceneHardwareSummary(
  target: StudioVideoTarget,
  scene: import("./ipc/sceneService").Scene | null,
  status: import("./store/editorStore").HwStatus | null,
  fresh: boolean,
  round = false,
) {
  const actors = scene?.entities.filter(entity => entity.components.sprite) ?? [];
  const count = actors.length;
  const instances = round ? `${count} lutadores` : `${count} ${count === 1 ? "instância" : "instâncias"}`;
  const planes = target === "sms" ? "1 fundo"
    : target === "snes" ? "Modo 1 · BG1/BG2 · BG3 experimental (2 bpp)"
    : "Planos A/B · Window substitui A na região";
  const layers = `Camadas de edição ${scene?.layers?.length ?? 0}`;
  if (round || status?.analysis_mode === "native_c") {
    return { instances, sprites: instances, peak: "Uso definido pelo C", planes, layers };
  }
  if (!fresh || !status) {
    return { instances, sprites: instances, peak: "Orçamento pendente", planes, layers };
  }
  // MD currently counts sprite components. Do not relabel that figure as a SAT measurement.
  const dimensions = target === "sms" && actors.length && actors.every(({ components }) =>
    (components.sprite?.frame_height ?? 0) % 16 === 0) ? " de 8 × 16" : "";
  const sprites = target === "megadrive" ? `${instances} · limite de ${status.sprite_limit} peças · validador de sprites ${status.sprite_count}/${status.sprite_limit}`
    : `${instances} · ${status.sprite_count}/${status.sprite_limit} peças${dimensions}`;
  return { instances, sprites, peak: `Pico por linha ${status.scanline_sprite_peak}/${status.scanline_sprite_limit}`, planes, layers };
}
