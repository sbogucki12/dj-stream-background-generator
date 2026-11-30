import type { QualityTier } from '../presets/types';

export interface AppConfig {
  readonly cycleSeconds: number;
  readonly fadeSeconds: number;
  readonly renderScale: number;
  readonly dprCap: number;
  readonly maxTier: QualityTier;
  readonly debug: boolean;
  readonly governor: boolean;
  readonly presetId: string | null;
  readonly seed: number | null;
}

export interface LoadedConfig {
  readonly config: AppConfig;
  readonly warnings: readonly string[];
}

const TIERS: readonly QualityTier[] = ['light', 'medium', 'heavy'];

/** Query pairs beyond this are ignored (the app reads fewer than ten keys). */
const MAX_QUERY_PAIRS = 32;
/** Raw values echoed into warnings are truncated to this many characters. */
const MAX_ECHO_LENGTH = 64;
/** Preset ids are kebab-case; anything else cannot match and is rejected early. */
const PRESET_ID_PATTERN = /^[a-z0-9-]{1,64}$/;
/** Plain decimals only: rejects hex (`0x10`), binary, `Infinity` and empty strings that Number() accepts. */
const DECIMAL_PATTERN = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

/** Shortens an untrusted value before it is echoed into a log line. */
function echo(value: string): string {
  return value.length > MAX_ECHO_LENGTH ? `${value.slice(0, MAX_ECHO_LENGTH)}…` : value;
}

/**
 * Parses a query string without URLSearchParams (missing before Chromium 49,
 * and old webOS browsers are older than that). The result has no prototype, so
 * keys such as `__proto__` or `constructor` are plain data, never inherited
 * members or prototype setters.
 */
function parseQuery(search: string): Record<string, string> {
  const out = Object.create(null) as Record<string, string>;
  const q = search.charAt(0) === '?' ? search.slice(1) : search;
  if (!q) return out;
  const pairs = q.split('&');
  if (pairs.length > MAX_QUERY_PAIRS) pairs.length = MAX_QUERY_PAIRS;
  for (const pair of pairs) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const rawKey = eq < 0 ? pair : pair.slice(0, eq);
    const rawVal = eq < 0 ? '' : pair.slice(eq + 1);
    try {
      out[decodeURIComponent(rawKey)] = decodeURIComponent(rawVal.replace(/\+/g, ' '));
    } catch {
      // Malformed escape sequence: ignore this pair.
    }
  }
  return out;
}

/**
 * Resolves config with precedence: defaults ← VITE_* (build time) ← URL params
 * (runtime). Invalid values are ignored with a warning, never fatal.
 */
export function loadConfig(
  env: ImportMetaEnv = import.meta.env,
  search: string = window.location.search,
): LoadedConfig {
  const warnings: string[] = [];
  const query = parseQuery(search);

  // URL param wins over env var; both are optional strings.
  const pick = (param: string, envValue: string | undefined): [string, string] | null => {
    const fromUrl = query[param];
    if (fromUrl !== undefined) return [`?${param}`, fromUrl];
    if (envValue !== undefined && envValue !== '') return [`env(${param})`, envValue];
    return null;
  };

  const num = (
    param: string,
    envValue: string | undefined,
    min: number,
    max: number,
    fallback: number,
  ): number => {
    const got = pick(param, envValue);
    if (!got) return fallback;
    const raw = got[1].trim();
    const v = Number(raw);
    if (!DECIMAL_PATTERN.test(raw) || !isFinite(v) || v < min || v > max) {
      warnings.push(`${got[0]}="${echo(got[1])}" ignored (expected ${min}–${max})`);
      return fallback;
    }
    return v;
  };

  const bool = (param: string, envValue: string | undefined, fallback: boolean): boolean => {
    const got = pick(param, envValue);
    if (!got) return fallback;
    const v = got[1].trim().toLowerCase();
    if (v === '' || v === '1' || v === 'true' || v === 'yes' || v === 'on') return true;
    if (v === '0' || v === 'false' || v === 'no' || v === 'off') return false;
    warnings.push(`${got[0]}="${echo(got[1])}" ignored (expected true/false)`);
    return fallback;
  };

  const tier = (fallback: QualityTier): QualityTier => {
    const got = pick('tier', env.VITE_MAX_TIER);
    if (!got) return fallback;
    const match = TIERS.filter((t) => t === got[1].trim().toLowerCase())[0];
    if (!match) {
      warnings.push(`${got[0]}="${echo(got[1])}" ignored (expected ${TIERS.join('|')})`);
      return fallback;
    }
    return match;
  };

  const cycleSeconds = num('cycle', env.VITE_CYCLE_SECONDS, 5, 3600, 45);
  let fadeSeconds = num('fade', env.VITE_FADE_SECONDS, 0.5, 60, 6);
  if (fadeSeconds >= cycleSeconds) {
    warnings.push(`fade (${fadeSeconds}s) must be shorter than cycle (${cycleSeconds}s); using ${cycleSeconds / 2}s`);
    fadeSeconds = cycleSeconds / 2;
  }

  const seedRaw = query['seed'];
  let seed: number | null = null;
  if (seedRaw !== undefined) {
    const v = /^\d{1,10}$/.test(seedRaw) ? Number(seedRaw) : NaN;
    if (isFinite(v) && v >= 0 && v <= 4294967295 && Math.floor(v) === v) seed = v;
    else warnings.push(`?seed="${echo(seedRaw)}" ignored (expected integer 0–4294967295)`);
  }

  let presetId: string | null = null;
  const presetRaw = query['preset'];
  if (presetRaw) {
    const id = presetRaw.trim().toLowerCase();
    if (PRESET_ID_PATTERN.test(id)) presetId = id;
    else warnings.push(`?preset="${echo(presetRaw)}" ignored (expected a kebab-case preset id)`);
  }

  return {
    config: {
      cycleSeconds,
      fadeSeconds,
      renderScale: num('scale', env.VITE_RENDER_SCALE, 0.1, 1, 0.5),
      dprCap: num('dpr', env.VITE_DPR_CAP, 0.5, 3, 1),
      maxTier: tier('medium'),
      // HUD + debug keys default on in `npm run dev`, off in production builds.
      debug: bool('debug', env.VITE_DEBUG_HUD, import.meta.env.DEV),
      governor: bool('governor', env.VITE_QUALITY_GOVERNOR, true),
      presetId,
      seed,
    },
    warnings,
  };
}
