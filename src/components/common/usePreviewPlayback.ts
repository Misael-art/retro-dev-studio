import { useEffect, useState } from "react";

const preference = "(prefers-reduced-motion: reduce)";

/** Only automatic previews follow the system preference. The user can still press Play. */
export function usePreviewPlayback() {
  const [playing, setPlaying] = useState(() => !window.matchMedia?.(preference).matches);
  useEffect(() => {
    const media = window.matchMedia?.(preference);
    if (!media) return;
    const pauseIfRequested = () => {
      if (media.matches) setPlaying(false);
    };
    media.addEventListener?.("change", pauseIfRequested);
    return () => media.removeEventListener?.("change", pauseIfRequested);
  }, []);
  return [playing, setPlaying] as const;
}
