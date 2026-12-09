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
