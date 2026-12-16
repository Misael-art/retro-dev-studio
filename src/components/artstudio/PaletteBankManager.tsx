import type { ReactNode } from "react";
import { studioVideoModes, type StudioVideoTarget } from "../../core/studioVideoMode";

export type ArtStudioPaletteEntry = {
  asset: string;
  slot: number;
  colors: string[];
};

export type ArtStudioPaletteSlot = {
  slot: number;
  assets: string[];
  assetCount: number;
  colors: string[];
  conflict: boolean;
  suggestion: string;
};

export type ArtStudioPaletteManager = {
  target: StudioVideoTarget;
  slots: ArtStudioPaletteSlot[];
  status: "ok" | "warn";
  experimentalFeatures: string[];
};

function normalizePaletteSignature(colors: string[]): string {
  return colors.map((color) => color.trim().toLowerCase()).join("|");
}

export function buildArtStudioPaletteManager(
  entries: ArtStudioPaletteEntry[],
  target: StudioVideoTarget
): ArtStudioPaletteManager {
  const slotCount = studioVideoModes[target].paletteBanks;
  const slots: ArtStudioPaletteSlot[] = Array.from({ length: slotCount }, (_, slot) => {
    const slotEntries = entries.filter((entry) => entry.slot === slot);
    const signatures = new Set(slotEntries.map((entry) => normalizePaletteSignature(entry.colors)));
    const colors = Array.from(
      new Set(slotEntries.flatMap((entry) => entry.colors.map((color) => color.trim().toLowerCase())))
    );
    const conflict = signatures.size > 1;
    return {
      slot,
      assets: slotEntries.map((entry) => entry.asset),
      assetCount: slotEntries.length,
      colors,
      conflict,
      suggestion: conflict
        ? "merge palettes or move one asset to another slot"
        : slotEntries.length > 0
          ? "slot compatible"
          : "slot free",
    };
  });

  return {
    target,
    slots,
    status: slots.some((slot) => slot.conflict) ? "warn" : "ok",
    experimentalFeatures: target === "megadrive" ? ["palette_animation", "mid_screen_palette_swap", "shadow_highlight"] : [],
  };
}

export default function PaletteBankManager({ manager, renderBank }: {
  manager: ArtStudioPaletteManager;
  renderBank?: (bank: number) => ReactNode;
}) {
  // PAL0–PAL3 stay in the same locations on MD and SMS; SNES extends the grid.
  const visibleBanks = Math.max(studioVideoModes.megadrive.paletteBanks, manager.slots.length);
  return <section aria-label="Bancos de paleta" data-testid="artstudio-palette-manager"
    className="mt-3 rounded-xl border border-[var(--rds-border-subtle)] bg-[var(--rds-surface-panel)] p-3">
    <div className="flex items-center justify-between gap-2">
      <h3 className="text-sm font-semibold">Bancos de paleta</h3>
      <span className="text-xs">{manager.status === "warn" ? "Conflitos de paleta" : `${manager.slots.length} bancos`}</span>
    </div>
    <div className="mt-2 grid grid-cols-2 gap-2">
      {Array.from({ length: visibleBanks }, (_, index) => {
        const bank = manager.slots[index];
        const reason = bank ? undefined : "O modo de vídeo do Master System oferece dois bancos de paleta.";
        return <fieldset key={index} disabled={!bank} aria-disabled={!bank} title={reason}
          className="min-w-0 rounded-lg border border-[var(--rds-border-subtle)] px-2 py-1.5 text-xs disabled:opacity-60">
          <legend>PAL{index}</legend>
          {bank ? <>
            <span className="block truncate" title={bank.assets.join(", ")}>
              {bank.conflict ? "Conflito de cores" : bank.assets.length ? bank.assets.join(", ") : "Livre"}
            </span>
            {bank.conflict && <small>Combine as paletas ou mova um recurso para outro banco.</small>}
            {renderBank?.(index)}
          </> : <small>{reason}</small>}
        </fieldset>;
      })}
    </div>
    {manager.experimentalFeatures.map(feature => <span key={feature} className="mr-2 text-xs">Experimental · {feature}</span>)}
  </section>;
}
