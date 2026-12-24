import { useEffect, useRef, type CSSProperties } from "react";

import {
  type AssetVisualLoadStatus,
  type ProjectAssetVisualState,
} from "../../core/assetVisualState";
import { useProjectAssetVisualState } from "../../core/useProjectAssetVisualState";

export type AssetPreviewLoadStatus = AssetVisualLoadStatus;

type AssetPreviewProps = {
  alt: string;
  absolutePath?: string | null;
  projectDir?: string | null;
  relativePath?: string | null;
  imageClassName: string;
  imageStyle?: CSSProperties;
  eager?: boolean;
  onImageSize?: (width: number, height: number) => void;
  fallbackClassName: string;
  fallbackLabel?: string;
  pixelated?: boolean;
  testId?: string;
  fallbackTestId?: string;
  legacyFallback?: boolean;
  legacyFallbackDetail?: string | null;
  onStatusChange?: (status: AssetPreviewLoadStatus) => void;
  onVisualStateChange?: (state: ProjectAssetVisualState) => void;
};

export default function AssetPreview({
  alt,
  absolutePath,
  projectDir,
  relativePath,
  imageClassName,
  imageStyle,
  eager = false,
  onImageSize,
  fallbackClassName,
  fallbackLabel,
  pixelated = false,
  testId,
  fallbackTestId,
  legacyFallback = false,
  legacyFallbackDetail = null,
  onStatusChange,
  onVisualStateChange,
}: AssetPreviewProps) {
  const imageRef = useRef<HTMLImageElement>(null);
  const statusCallbackRef = useRef<AssetPreviewProps["onStatusChange"]>(onStatusChange);
  const visualStateCallbackRef = useRef<AssetPreviewProps["onVisualStateChange"]>(onVisualStateChange);

  useEffect(() => {
    statusCallbackRef.current = onStatusChange;
  }, [onStatusChange]);

  useEffect(() => {
    visualStateCallbackRef.current = onVisualStateChange;
  }, [onVisualStateChange]);

  const {
    src,
    previewStatus,
    visualState,
    setLoaded,
    setFailed,
  } = useProjectAssetVisualState({
    absolutePath,
    projectDir,
    relativePath,
    legacyFallback,
    legacyFallbackDetail,
  });

  useEffect(() => {
    const image = imageRef.current;
    if (previewStatus === "loading" && image?.complete && image.naturalWidth > 0) {
      // Cached images may finish before the source effect sets the loading state.
      setLoaded();
      onImageSize?.(image.naturalWidth, image.naturalHeight);
    }
  }, [src, previewStatus, setLoaded, onImageSize]);

  useEffect(() => {
    statusCallbackRef.current?.(previewStatus);
  }, [previewStatus]);

  useEffect(() => {
    visualStateCallbackRef.current?.(visualState);
  }, [visualState]);

  const effectiveFallbackLabel = fallbackLabel ?? visualState.title;

  if (!src || visualState.kind === "idle" || visualState.kind === "missing" || visualState.kind === "failed") {
    return (
      <div
        data-testid={fallbackTestId}
        data-visual-state={visualState.kind}
        aria-label={`${alt}: ${visualState.title}`}
        className={fallbackClassName}
        title={visualState.detail}
      >
        {effectiveFallbackLabel}
      </div>
    );
  }

  return (
    <div className="relative inline-flex max-w-full flex-col items-center justify-center">
      {previewStatus === "loading" ? (
        <div
          className="pointer-events-none absolute inset-0 z-[1] flex items-center justify-center rounded bg-black/25 text-[9px] font-semibold uppercase tracking-wide text-[#a6adc8]"
          aria-live="polite"
        >
          Carregando…
        </div>
      ) : null}
      <img
        ref={imageRef}
        data-testid={testId}
        data-visual-state={visualState.kind}
        src={src}
        alt={alt}
        loading={eager ? "eager" : "lazy"}
        draggable={false}
        onLoad={(event) => {
          setLoaded();
          onImageSize?.(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight);
        }}
        onError={setFailed}
        className={`${imageClassName} ${previewStatus === "loading" ? "opacity-25" : ""}`}
        style={{ imageRendering: pixelated ? "pixelated" : undefined, ...imageStyle }}
      />
    </div>
  );
}
