import AssetPreview from "./AssetPreview";

export default function EntityThumbnail({ entity, projectDir }: { entity: {label:string; spriteAsset:string|null; frameWidth:number; frameHeight:number}; projectDir: string | null }) {
  const box = 22;
  if (!entity.spriteAsset || !projectDir) {
    return <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded bg-[#313244] text-[9px] text-[#a6adc8]">{entity.label.slice(0, 1).toUpperCase()}</span>;
  }
  // Mostra so o primeiro quadro (canto superior esquerdo da folha), escalado para caber.
  const scale = box / Math.max(1, entity.frameWidth, entity.frameHeight);
  return (
    <span
      data-testid="node-entity-thumbnail"
      data-asset={entity.spriteAsset}
      className="relative block shrink-0 overflow-hidden rounded bg-[#11111b]"
      style={{ width: Math.round(entity.frameWidth * scale), height: Math.round(entity.frameHeight * scale) }}
      title={`${entity.label} — ${entity.spriteAsset}`}
    >
      <span className="absolute left-0 top-0 block" style={{ transform: `scale(${scale})`, transformOrigin: "0 0" }}>
        <AssetPreview
          alt={entity.label}
          projectDir={projectDir}
          relativePath={entity.spriteAsset}
          imageClassName="max-w-none"
          fallbackClassName="h-4 w-4"
          fallbackLabel=""
          pixelated
        />
      </span>
    </span>
  );
}
