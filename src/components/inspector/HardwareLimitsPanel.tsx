import { megadriveDmaBudget, sceneHardwareSummary } from "../../core/studioVideoMode";
import { resolveSceneWorldMetrics } from "../../core/sceneWorldModel";
import {
  expandHardwareSpans,
  partitionSpritesByView,
  predictScanlineFlicker,
  scanlinePixelLimit,
  spriteSpansFromScene,
  VISIBLE_NTSC_LINES,
  type HardwareSliceSaving,
  type ScanlineFlickerPrediction,
} from "../../core/scanlineSpriteMap";
import {
  useEditorStore,
  type HwStatus,
  type HwValidationState,
} from "../../core/store/editorStore";

interface GaugeRowProps {
  label: string;
  used: number;
  limit: number;
  unit?: string;
}

function GaugeRow({ label, used, limit, unit = "" }: GaugeRowProps) {
  const pct = limit > 0 ? Math.min((used / limit) * 100, 100) : 0;
  const exceeded = used > limit;
  const warning = !exceeded && pct >= 80;

  const barColor = exceeded
    ? "bg-[#f38ba8]"
    : warning
      ? "bg-[#fab387]"
      : "bg-[#a6e3a1]";

  const textColor = exceeded
    ? "text-[#f38ba8]"
    : warning
      ? "text-[#fab387]"
      : "text-[#cdd6f4]";

  const usedLabel = unit === "KB" ? `${(used / 1024).toFixed(1)} KB` : `${used}`;
  const limitLabel = unit === "KB" ? `${(limit / 1024).toFixed(0)} KB` : `${limit}`;

  return (
    <div className="px-3 py-1.5">
      <div className="mb-1 flex justify-between text-xs">
        <span className="text-[#7f849c]">{label}</span>
        <span className={`font-mono ${textColor}`}>
          {usedLabel} / {limitLabel}
          {exceeded && <span className="ml-1 font-bold">!</span>}
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1e1e2e]">
        <div
          className={`h-full rounded-full transition-all duration-300 ${barColor}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

function getValidationBadge(state: HwValidationState) {
  switch (state) {
    case "pending":
      return { label: "ANALISANDO", className: "font-semibold text-[#89b4fa]" };
    case "fresh":
      return { label: "LIVE", className: "font-semibold text-[#a6e3a1]" };
    case "stale":
      return { label: "DESATUAL.", className: "font-semibold text-[#fab387]" };
    case "error":
      return { label: "ERRO", className: "font-semibold text-[#f38ba8]" };
    default:
      return { label: "IDLE", className: "font-semibold text-[#45475a]" };
  }
}

function getValidationMessage({
  hwValidationError,
  hwValidatedRevision,
  hwValidationState,
  sceneRevision,
}: {
  hwValidationError: string | null;
  hwValidatedRevision: number;
  hwValidationState: HwValidationState;
  sceneRevision: number;
}) {
  if (hwValidationState === "error" && hwValidationError) {
    return hwValidationError;
  }

  if (hwValidationState === "fresh") {
    return `Preview sincronizado na revisao ${hwValidatedRevision}.`;
  }

  if (hwValidationState === "stale") {
    return `Draft mudou para revisao ${sceneRevision}.`;
  }

  if (hwValidationState === "pending") {
    return `Validando revisao ${sceneRevision}...`;
  }

  return "Sem preview ativo.";
}

function fallbackHwStatus(target: "megadrive" | "snes" | "sms"): HwStatus {
  if (target === "sms") {
    return {
      vram_used: 0,
      vram_limit: 16384,
      sprite_count: 0,
      sprite_limit: 64,
      scanline_sprite_peak: 0,
      scanline_sprite_limit: 8,
      dma_used: 0,
      dma_limit: 0,
      palette_banks_used: 0,
      palette_banks_limit: 2,
      bg_layers: 0,
      bg_layers_limit: 1,
      errors: [],
      warnings: ["O modo 4 não tem orçamento de DMA neste painel."],
    };
  }
  const snes = target === "snes";
  return {
    vram_used: 0,
    vram_limit: 65536,
    sprite_count: 0,
    sprite_limit: snes ? 128 : 80,
    scanline_sprite_peak: 0,
    scanline_sprite_limit: snes ? 32 : 20,
    dma_used: 0,
    dma_limit: snes ? 8192 : 7372,
    palette_banks_used: 0,
    palette_banks_limit: snes ? 8 : 4,
    bg_layers: 0,
    bg_layers_limit: snes ? 4 : 3,
    errors: [],
    warnings: [],
  };
}

function ScanlineFlickerMap({ prediction, spriteLimit, pixelLimit, camera, slice, visibleLines = VISIBLE_NTSC_LINES }: { prediction: ScanlineFlickerPrediction; spriteLimit: number; pixelLimit: number; camera: { label: string; active: number; outside: number } | null; slice: { hardware: number; naive: number } | null; visibleLines?: number }) {
  const shown = prediction.overflows.slice(0, 8);
  const rest = prediction.overflows.length - shown.length;
  return (
    <div data-testid="scanline-flicker-map" className="border-b border-[#313244] px-3 py-1.5 text-[10px] text-[#a6adc8]">
      <div className="font-semibold uppercase tracking-[0.12em] text-[#bac2de]">Mapa de scanline · Experimental</div>
      <p className="text-[#6c7086]">Previsão do editor nas {visibleLines} linhas ativas. O core ainda não confirmou estas linhas.</p>
      <p data-testid="scanline-camera-cull">
        {camera
          ? `Câmera ${camera.label}: ${camera.active} na janela · ${camera.outside} fora, sem sprite nesta previsão.`
          : "Sem câmera: a previsão conta todos os sprites."}
      </p>
      {prediction.peakLine === null ? (
        <p>Nenhum sprite na cena.</p>
      ) : prediction.overflows.length === 0 ? (
        <p data-testid="scanline-flicker-clear">Nenhuma linha acima do limite. Pico {prediction.peakSprites} na linha {prediction.peakLine}.</p>
      ) : (
        <ul className="mt-1 space-y-0.5">
          {shown.map((row) => (
            <li key={row.line} data-testid="scanline-flicker-row" data-line={row.line} className="font-mono text-[#f38ba8]">
              Linha {row.line} · {row.sprites}/{spriteLimit} sprites {pixelLimit !== Number.MAX_SAFE_INTEGER && `· ${row.pixels}/${pixelLimit} px `}· flicker previsto
            </li>
          ))}
          {rest > 0 ? <li data-testid="scanline-flicker-more">e mais {rest} linhas</li> : null}
        </ul>
      )}
      {slice ? (
        <p data-testid="hardware-sprite-slice">Fatiamento: {slice.hardware} sprites de hardware, {slice.naive} no corte de 8×8. O core ainda não mediu.</p>
      ) : null}
    </div>
  );
}

export default function HardwareLimitsPanel({ compact = false }: { compact?: boolean }) {
  const {
    hwStatus,
    projectSourceKind,
    hwValidationError,
    hwValidationState,
    hwValidatedRevision,
    sceneRevision,
    activeTarget,
    megadriveVideoWidth,
    megadriveVideoHeight,
    megadriveVideoInterlace,
    projectFps,
    activeScene,
  } = useEditorStore();

  const fallback = fallbackHwStatus(activeTarget);
  if (activeTarget === "megadrive") {
    fallback.dma_limit = megadriveDmaBudget(megadriveVideoWidth, projectFps);
    if (megadriveVideoWidth === 256) {
      fallback.sprite_limit = 64;
      fallback.scanline_sprite_limit = 16;
    }
  }
  const status: HwStatus = hwStatus ?? fallback;
  const budget = sceneHardwareSummary(activeTarget, activeScene, hwStatus,
    hwValidationState === "fresh" && hwValidatedRevision === sceneRevision, projectSourceKind === "sms_fighter");
  const summary = <p data-testid="scene-hardware-summary" className="px-3 py-1 text-xs text-[var(--rds-text-primary)]">
    {budget.sprites} · {budget.peak}<br />{budget.layers} · {budget.planes}
  </p>;
  const pixelLimit = scanlinePixelLimit(activeTarget, megadriveVideoWidth);
  const profile = activeTarget === "megadrive"
    ? `H${megadriveVideoWidth / 8} · ${megadriveVideoWidth} × ${megadriveVideoHeight} · ${projectFps} Hz de projeto${megadriveVideoInterlace ? ` · Entrelaçamento ${megadriveVideoInterlace}` : ""}`
    : null;
  const visibleLines = activeTarget === "megadrive" ? megadriveVideoHeight
    : activeTarget === "sms" ? 192 : VISIBLE_NTSC_LINES;
  const collected = spriteSpansFromScene(activeScene);
  const expanded = expandHardwareSpans(collected.spans, activeTarget);
  const cameraFrame = activeScene ? resolveSceneWorldMetrics(activeScene, activeTarget, megadriveVideoWidth, megadriveVideoHeight).camera : null;
  const windowed = partitionSpritesByView(expanded.spans, cameraFrame);
  const visibleIds = new Set(windowed.active.map((span) => span.id.split("#")[0]));
  const visibleSlices = expanded.slices.filter((item) => visibleIds.has(item.id));
  const slice = visibleSlices.length === 0
    ? null
    : visibleSlices.reduce<HardwareSliceSaving>(
      (sum, item) => ({ id: "", hardware: sum.hardware + item.hardware, naive: sum.naive + item.naive }),
      { id: "", hardware: 0, naive: 0 },
    );
  const flicker = predictScanlineFlicker(
    windowed.active,
    {
      spriteLimit: status.scanline_sprite_limit,
      pixelLimit,
      visibleLines,
    },
    windowed.active.filter((span) => span.meta).length,
  );
  const cameraCull = cameraFrame
    ? { label: cameraFrame.label, active: windowed.active.length, outside: windowed.outside.length }
    : null;

  const hasErrors = status.errors.length > 0;
  const hasWarnings = status.warnings.length > 0;
  const liveBadge = getValidationBadge(hwValidationState);
  const liveMessage = getValidationMessage({
    hwValidationError,
    hwValidatedRevision,
    hwValidationState,
    sceneRevision,
  });

  if (compact) {
    return (
      <details
        data-testid="hardware-limits-compact"
        className="border-t border-[#313244] bg-[#11111b]/60"
      >
        <summary
          className={`flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-1.5 text-[10px] select-none ${
            hasErrors
              ? "text-[#f38ba8]"
              : hasWarnings
                ? "text-[#fab387]"
                : "text-[#a6adc8]"
          }`}
        >
          <span className="font-semibold uppercase tracking-[0.14em]">Hardware</span>
          <span className="flex items-center gap-1.5">
            <span data-testid="hardware-validation-state" className={liveBadge.className}>
              {liveBadge.label}
            </span>
            <span
              data-testid="hardware-limits-severity"
              className="rounded border border-current/25 px-1.5 py-0.5 text-[9px] font-bold"
            >
              {hasErrors ? "OVERFLOW" : hasWarnings ? "WARN" : "OK"}
            </span>
          </span>
        </summary>
        <div className="border-t border-[#313244]">
          <p className="px-3 py-1 text-[9px] text-[#6c7086]" title={liveMessage}>
            {liveMessage}
          </p>
          {summary}
          {profile && <p className="px-3 pb-1 text-[10px]" data-testid="md-video-profile">{profile} · previsão da Cena</p>}
          {status.analysis_mode === "native_c" ? (
            <p data-testid="hardware-limits-native-c" className="px-3 pb-2 text-[9px] text-[#a6adc8]">
              Projeto C nativo: limites do Mega Drive (VRAM {Math.round(status.vram_limit / 1024)} KB, {status.sprite_limit}{" "}
              sprites). O uso é decidido pelo C em runtime; a barra superior mostra a VRAM real medida no emulador.
            </p>
          ) : (
            <>
              <GaugeRow label="VRAM" used={status.vram_used} limit={status.vram_limit} unit="KB" />
              <GaugeRow label="Sprites" used={status.sprite_count} limit={status.sprite_limit} />
            </>
          )}
          <ScanlineFlickerMap
            prediction={flicker}
            spriteLimit={status.scanline_sprite_limit}
            pixelLimit={pixelLimit}
            camera={cameraCull}
            slice={slice}
            visibleLines={visibleLines}
          />
          {(status.errors[0] || status.warnings[0]) && (
            <p
              className="px-3 pb-2 text-[9px] text-[#fab387]"
              title={[...status.errors, ...status.warnings].join(" · ")}
            >
              {[...status.errors, ...status.warnings].slice(0, 2).join(" · ")}
            </p>
          )}
        </div>
      </details>
    );
  }

  return (
    <div className="flex flex-col gap-0">
      {profile && <p className="px-3 py-1 text-[10px]">{profile} · previsão da Cena</p>}
      <div
        className={`flex items-center justify-between border-b px-3 py-1.5 text-xs font-semibold select-none ${
          hasErrors
            ? "border-[#f38ba8]/30 bg-[#f38ba8]/5 text-[#f38ba8]"
            : hasWarnings
              ? "border-[#fab387]/30 bg-[#fab387]/5 text-[#fab387]"
              : "border-[#313244] bg-transparent text-[#a6e3a1]"
        }`}
      >
        <span>Hardware Limits</span>
        {hasErrors && (
          <span
            data-testid="hardware-limits-severity"
            className="rounded bg-[#f38ba8] px-1.5 py-0.5 text-[10px] font-bold text-[#1e1e2e]"
          >
            OVERFLOW
          </span>
        )}
        {!hasErrors && hasWarnings && (
          <span
            data-testid="hardware-limits-severity"
            className="rounded bg-[#fab387] px-1.5 py-0.5 text-[10px] font-bold text-[#1e1e2e]"
          >
            WARN
          </span>
        )}
        {!hasErrors && !hasWarnings && (
          <span data-testid="hardware-limits-severity" className="text-[10px] text-[#45475a]">
            OK
          </span>
        )}
      </div>

      <div className="flex items-center justify-between border-b border-[#313244] px-3 py-1 text-[10px]">
        <span data-testid="hardware-validation-state" className={liveBadge.className}>
          {liveBadge.label}
        </span>
        <span className="max-w-[11rem] truncate text-right text-[#7f849c]" title={liveMessage}>
          {liveMessage}
        </span>
      </div>

      {summary}
      <GaugeRow
        label="VRAM (residente)"
        used={status.vram_used}
        limit={status.vram_limit}
        unit="KB"
      />
      <GaugeRow
        label="Sprites / tela"
        used={status.sprite_count}
        limit={status.sprite_limit}
      />
      <GaugeRow
        label="Sprites / scanline"
        used={status.scanline_sprite_peak}
        limit={status.scanline_sprite_limit}
      />
      <ScanlineFlickerMap
        prediction={flicker}
        spriteLimit={status.scanline_sprite_limit}
        pixelLimit={pixelLimit}
        camera={cameraCull}
        slice={slice}
        visibleLines={visibleLines}
      />
      {status.dma_limit > 0
        ? <GaugeRow label="DMA / frame" used={status.dma_used} limit={status.dma_limit} unit="KB" />
        : <p className="px-3 text-xs">DMA por quadro · Não se aplica a esta medição.</p>}
      <div className="border-b border-[#313244] px-3 py-1 text-[10px] text-[#7f849c]">
        <span className="font-semibold text-[#bac2de]">
          {status.analysis_mode === "native_frame_upload" ? "Animações: quadros carregados quando usados" : `Modo: ${status.analysis_mode ?? "native_static"}`}
        </span>
        <span className="ml-2">
          Recursos no cartucho: {((status.project_asset_bytes ?? status.vram_used) / 1024).toFixed(1)} KB
        </span>
        <span className="ml-2">
          Reserva na VRAM: {((status.resident_vram_bytes ?? status.vram_used) / 1024).toFixed(1)} KB
        </span>
        <span className="ml-2">
          Fora da reserva simultânea: {((status.streamable_vram_bytes ?? 0) / 1024).toFixed(1)} KB
        </span>
      </div>
      {activeTarget === "megadrive" && (
        <div
          className="border-b border-[#313244] px-3 py-1 font-mono text-[9px] leading-snug text-[#7f849c]"
          data-testid="hardware-md-residency-breakdown"
        >
          QA: spr {Math.floor((status.sprite_resident_bytes ?? 0) / 1024)}KB | tile{" "}
          {Math.floor((status.tilemap_resident_bytes ?? 0) / 1024)}KB | hud{" "}
          {Math.floor((status.hud_resident_bytes ?? 0) / 1024)}KB | strm_spr{" "}
          {Math.floor((status.streamable_sprite_bytes ?? 0) / 1024)}KB | anim_sw{" "}
          {Math.floor((status.animated_swap_bytes ?? 0) / 1024)}KB
          {status.analysis_mode === "sgdk_managed" ? (
            <>
              {" "}
              | banks {status.managed_concurrent_sprite_banks ?? 0}/
              {status.managed_sprite_banks_limit ?? 0} cells {status.managed_sprite_cells_used ?? 0}/
              {status.managed_sprite_cells_budget ?? 0}
            </>
          ) : null}
        </div>
      )}
      <GaugeRow
        label="Palette Banks"
        used={status.palette_banks_used}
        limit={status.palette_banks_limit}
      />
      <GaugeRow
        label="Fundos do perfil geral"
        used={status.bg_layers}
        limit={status.bg_layers_limit}
      />

      {(hasErrors || hasWarnings) && (
        <div className="flex flex-col gap-1 px-3 pb-2 pt-1">
          {status.errors.map((message, index) => (
            <p
              key={`e${index}`}
              data-testid={`hardware-error-${index}`}
              className="text-[10px] leading-tight text-[#f38ba8]"
            >
              x {message}
            </p>
          ))}
          {status.warnings.map((message, index) => (
            <p
              key={`w${index}`}
              data-testid={`hardware-warning-${index}`}
              className="text-[10px] leading-tight text-[#fab387]"
            >
              ! {message}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
