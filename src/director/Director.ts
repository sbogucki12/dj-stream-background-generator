import type { ShaderPreset } from '../presets/types';
import type { Rng } from '../util/rng';
import { createActivation, restartActivation, type Activation, type Slot } from './activation';
import type { Playlist } from './Playlist';

export type DirectorState = 'hold' | 'prewarm' | 'crossfade';
export type ProgramStatus = 'ready' | 'pending' | 'failed';

/** The Director's only view of the engine: is a preset's program ready? */
export interface ProgramProvider {
  status(preset: ShaderPreset): ProgramStatus;
  /** Ask for the preset's program to be compiled soon (idempotent). */
  request(preset: ShaderPreset): void;
}

export interface DirectorTiming {
  /** Seconds a preset holds (after its fade-in completes) before the next transition. */
  readonly cycleSeconds: number;
  /** Duration of automatic crossfades. */
  readonly fadeSeconds: number;
}

/** Start preparing the next preset this long before the hold ends. */
export const PREWARM_LEAD_SECONDS = 5;
/** Give up on a candidate whose program is still compiling after this long. */
export const PREWARM_TIMEOUT_SECONDS = 10;
/** Manual skips use a shorter fade (capped by the configured fade). */
export const SKIP_FADE_SECONDS = 2;
/** Self-crossfade thresholds for preset-local time (see docs/architecture.md §4). */
export const SELF_CROSSFADE_HIGHP = 1800;
export const SELF_CROSSFADE_MEDIUMP = 120;

const HISTORY_LIMIT = 16;

type Skip = 'next' | 'prev' | 'reseed';

/** Quintic smootherstep: zero velocity and acceleration at both ends. */
function smootherstep(x: number): number {
  const t = x <= 0 ? 0 : x >= 1 ? 1 : x;
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/**
 * Decides *what* is on screen and *when* it changes. Knows nothing about GL.
 *
 *   HOLD ──(hold ends in ≤5 s, or skip)──▶ PREWARM ──(program ready && hold over)──▶ CROSSFADE ──▶ HOLD
 *
 * Zero-black-frame contract: a crossfade only begins once the incoming
 * preset's program is ready, so both slots always have something to draw.
 * Ticks on the CPU clock, so it keeps running through GPU context loss.
 */
export class Director {
  state: DirectorState = 'hold';
  current: Activation;
  incoming: Activation | null = null;
  /** Eased blend of incoming over current, in [0, 1]. */
  mix = 0;
  paused = false;
  selfCrossfadeAfter = SELF_CROSSFADE_HIGHP;

  transitions = 0;
  selfCrossfades = 0;
  abandonedCandidates = 0;

  private candidate: ShaderPreset | null = null;
  private skip: Skip | null = null;
  private skipAfterFade: Skip | null = null;
  private holdStart: number;
  private prewarmStart = 0;
  private fadeStart = 0;
  private fadeDuration = 1;
  private readonly history: string[] = [];

  constructor(
    private readonly playlist: Playlist,
    private readonly programs: ProgramProvider,
    private readonly timing: DirectorTiming,
    private readonly rng: Rng,
    first: ShaderPreset,
    now: number,
  ) {
    this.current = createActivation(first, rng, now, 0);
    this.holdStart = now;
    programs.request(first);
  }

  get nextPreset(): ShaderPreset | null {
    return this.incoming ? this.incoming.preset : this.candidate;
  }

  /** Seconds until the current hold ends (Infinity while paused). */
  holdRemaining(now: number): number {
    if (this.paused) return Infinity;
    const hold = Math.max(this.timing.cycleSeconds, this.current.preset.minHoldSeconds ?? 0);
    return this.holdStart + hold - now;
  }

  /** Preset-local time of the current activation (what the shader sees as u_time). */
  currentLocalTime(now: number): number {
    return (now - this.current.activatedAt) * (this.current.preset.timeScale ?? 1);
  }

  /** Fade progress in [0, 1] (linear), 0 outside crossfades. */
  fadeProgress(now: number): number {
    if (this.state !== 'crossfade') return 0;
    const p = (now - this.fadeStart) / this.fadeDuration;
    return p < 0 ? 0 : p > 1 ? 1 : p;
  }

  requestNext(): void {
    this.request('next');
  }

  requestPrevious(): void {
    this.request('prev');
  }

  /** Same preset, new seed: new palette and params (2 s crossfade). */
  requestReseed(): void {
    this.request('reseed');
  }

  togglePause(now: number): boolean {
    this.paused = !this.paused;
    // Resuming gives the current preset a full hold from now.
    if (!this.paused) this.holdStart = now;
    return this.paused;
  }

  tick(now: number): void {
    if (this.state === 'crossfade') {
      this.tickCrossfade(now);
      return;
    }

    // Keep u_time small on long holds (paused or very long cycles): restart the
    // same look under a crossfade. Not needed if a real transition is pending.
    if (this.skip === null && this.currentLocalTime(now) >= this.selfCrossfadeAfter) {
      this.selfCrossfades++;
      this.beginCrossfade(now, restartActivation(this.current, now), this.timing.fadeSeconds, false);
      return;
    }

    const remaining = this.holdRemaining(now);

    if (this.state === 'hold') {
      if (this.skip === null && remaining > PREWARM_LEAD_SECONDS) return;
      this.chooseCandidate();
      this.state = 'prewarm';
      this.prewarmStart = now;
    }

    // PREWARM
    if (this.paused && this.skip === null) {
      // Paused while preparing: stand down until resumed or skipped.
      this.state = 'hold';
      this.candidate = null;
      return;
    }

    const candidate = this.candidate!;
    const status = this.programs.status(candidate);

    if (status === 'failed') {
      this.playlist.markFailed(candidate);
      this.abandonedCandidates++;
      this.chooseCandidate();
      this.prewarmStart = now;
      return;
    }

    if (status === 'pending') {
      if (now - this.prewarmStart > PREWARM_TIMEOUT_SECONDS) {
        console.warn(`[dj] "${candidate.id}" not ready after ${PREWARM_TIMEOUT_SECONDS}s; trying another preset`);
        this.abandonedCandidates++;
        this.chooseCandidate(candidate.id);
        this.prewarmStart = now;
      }
      return; // keep holding the current preset: never cut to black
    }

    // Ready.
    if (this.skip !== null || remaining <= 0) {
      const manual = this.skip !== null;
      const fade = manual ? Math.min(SKIP_FADE_SECONDS, this.timing.fadeSeconds) : this.timing.fadeSeconds;
      const goingBack = this.skip === 'prev';
      const next = createActivation(candidate, this.rng, now, this.otherSlot());
      this.beginCrossfade(now, next, fade, !goingBack);
    }
  }

  private request(kind: Skip): void {
    if (this.state === 'crossfade') {
      // Never cut a fade short (that would pop); queue it for right after.
      this.skipAfterFade = kind;
      return;
    }
    this.skip = kind;
    // A pending auto candidate already is "next"; "prev" (history) and
    // "reseed" (current preset) need a different candidate.
    if (kind !== 'next' && this.state === 'prewarm') {
      this.state = 'hold';
      this.candidate = null;
    }
  }

  private chooseCandidate(avoidId?: string): void {
    let preset: ShaderPreset | null = null;
    if (this.skip === 'reseed') preset = this.current.preset;
    if (this.skip === 'prev') {
      while (!preset && this.history.length > 0) {
        const id = this.history.pop()!;
        const p = this.playlist.byId(id);
        if (p && !this.playlist.isFailed(p)) preset = p;
      }
    }
    if (!preset) {
      preset = this.playlist.pickNext(this.current.preset.id);
      if (avoidId && preset.id === avoidId && this.playlist.size > 2) {
        preset = this.playlist.pickNext(this.current.preset.id);
      }
    }
    this.candidate = preset;
    this.programs.request(preset);
  }

  private beginCrossfade(now: number, next: Activation, duration: number, recordHistory: boolean): void {
    if (recordHistory && next.preset.id !== this.current.preset.id) {
      this.history.push(this.current.preset.id);
      if (this.history.length > HISTORY_LIMIT) this.history.shift();
    }
    this.incoming = next;
    this.state = 'crossfade';
    this.fadeStart = now;
    this.fadeDuration = Math.max(0.001, duration);
    this.mix = 0;
    this.skip = null;
    this.candidate = null;
    this.transitions++;
  }

  private tickCrossfade(now: number): void {
    const p = (now - this.fadeStart) / this.fadeDuration;
    if (p < 1) {
      this.mix = smootherstep(p);
      return;
    }
    // Fade complete: incoming becomes current. Slots simply swap roles, so no
    // copy is needed and the outgoing target is reused for the next fade.
    this.current = this.incoming!;
    this.incoming = null;
    this.mix = 0;
    this.state = 'hold';
    this.holdStart = now;
    if (this.skipAfterFade !== null) {
      this.skip = this.skipAfterFade;
      this.skipAfterFade = null;
    }
  }

  private otherSlot(): Slot {
    return this.current.slot === 0 ? 1 : 0;
  }
}
