// Editor defaults for the video modes currently used by the project adapters.
// SNES banks describe the 4bpp resource being edited, not the whole CGRAM.
export const studioVideoModes = {
  megadrive: { width: 320, height: 224, paletteBanks: 4, label: "Mega Drive", spriteLimit: 80 },
  snes: { width: 256, height: 224, paletteBanks: 8, label: "SNES", spriteLimit: 128 },
  sms: { width: 256, height: 192, paletteBanks: 2, label: "Master System", spriteLimit: 64 },
} as const;

export type StudioVideoTarget = keyof typeof studioVideoModes;

export function studioFrame(target: StudioVideoTarget) {
  const { width, height } = studioVideoModes[target];
  return { width, height };
}
