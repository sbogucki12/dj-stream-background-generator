/// <reference types="vite/client" />

// Build-time config contract. Every VITE_* value is embedded in the public
// bundle — these are tuning knobs only, never secrets.
interface ImportMetaEnv {
  readonly VITE_CYCLE_SECONDS?: string;
  readonly VITE_FADE_SECONDS?: string;
  readonly VITE_RENDER_SCALE?: string;
  readonly VITE_DPR_CAP?: string;
  readonly VITE_MAX_TIER?: string;
  readonly VITE_DEBUG_HUD?: string;
  readonly VITE_QUALITY_GOVERNOR?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
