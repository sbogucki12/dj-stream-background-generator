export interface QualityLevel {
  /** Multiplier on the configured render scale (0.5 × 0.66 ≈ 0.33). */
  readonly scaleFactor: number;
  /** During crossfades, stop re-rendering the outgoing preset (halves fade cost). */
  readonly freezeOutgoing: boolean;
}

export const QUALITY_LEVELS: readonly QualityLevel[] = [
  { scaleFactor: 1, freezeOutgoing: false },
  { scaleFactor: 0.8, freezeOutgoing: false },
  { scaleFactor: 0.66, freezeOutgoing: false },
  { scaleFactor: 0.66, freezeOutgoing: true },
];

/** Frame-time EMA above this (ms) for DOWNGRADE_AFTER s → lower quality. ≈ 45 fps. */
export const DOWNGRADE_MS = 22;
/** Frame-time EMA below this (ms) for UPGRADE_AFTER s → try higher quality. ≈ 55 fps. */
export const UPGRADE_MS = 18;
const DOWNGRADE_AFTER = 3;
const UPGRADE_AFTER = 30;
/** Ignore decisions this long after any level change (EMA must settle). */
const SETTLE_SECONDS = 3;
/** An upgrade that falls back within this window counts as a failed upgrade. */
const BOUNCE_WINDOW = 60;
/** After this many failed upgrades from a level, stay there for the session. */
const MAX_FAILED_UPGRADES = 2;
const EMA_ALPHA = 0.05;

/**
 * Adapts render cost to the device. Pure logic: the App feeds it frame times
 * and applies `level` (render scale / freeze-outgoing) when safe.
 *
 * Downgrades quickly (3 s of sustained overrun), upgrades slowly (30 s of
 * headroom) and gives up on upgrading from a level that bounced back twice,
 * so it cannot oscillate on a borderline device.
 */
export class QualityGovernor {
  level = 0;
  emaMs = 16.7;
  changes = 0;

  private overSince: number | null = null;
  private underSince: number | null = null;
  private lastChange = Number.NEGATIVE_INFINITY;
  private upgradedAt: number | null = null;
  private readonly failedUpgrades: number[] = QUALITY_LEVELS.map(() => 0);

  constructor(public enabled: boolean) {}

  get current(): QualityLevel {
    return QUALITY_LEVELS[this.level]!;
  }

  /**
   * Feeds one frame. `eligible` is false for frames that are not
   * representative (shader compile hitch, context loss, boot/recovery fade).
   * Returns true when the level changed.
   */
  sample(dtSeconds: number, now: number, eligible: boolean): boolean {
    if (!eligible || dtSeconds <= 0 || dtSeconds >= 0.1) return false;
    this.emaMs += (dtSeconds * 1000 - this.emaMs) * EMA_ALPHA;
    if (!this.enabled || now - this.lastChange < SETTLE_SECONDS) return false;

    if (this.emaMs > DOWNGRADE_MS) {
      this.underSince = null;
      if (this.overSince === null) this.overSince = now;
      if (now - this.overSince >= DOWNGRADE_AFTER && this.level < QUALITY_LEVELS.length - 1) {
        // Dropping back soon after an upgrade means the upgrade failed.
        if (this.upgradedAt !== null && now - this.upgradedAt < BOUNCE_WINDOW) {
          this.failedUpgrades[this.level + 1]!++;
        }
        this.upgradedAt = null;
        return this.setLevel(this.level + 1, now);
      }
    } else if (this.emaMs < UPGRADE_MS) {
      this.overSince = null;
      if (this.underSince === null) this.underSince = now;
      if (
        now - this.underSince >= UPGRADE_AFTER &&
        this.level > 0 &&
        this.failedUpgrades[this.level]! < MAX_FAILED_UPGRADES
      ) {
        this.upgradedAt = now;
        return this.setLevel(this.level - 1, now);
      }
    } else {
      this.overSince = null;
      this.underSince = null;
    }
    return false;
  }

  /** Debug: force a level (also disables automatic changes). */
  force(level: number, now: number): boolean {
    this.enabled = false;
    const clamped = Math.max(0, Math.min(QUALITY_LEVELS.length - 1, Math.floor(level)));
    return this.setLevel(clamped, now);
  }

  private setLevel(level: number, now: number): boolean {
    this.overSince = null;
    this.underSince = null;
    this.lastChange = now;
    if (level === this.level) return false;
    console.info(
      `[dj] quality L${this.level} -> L${level} (frame EMA ${this.emaMs.toFixed(1)} ms)` +
        (QUALITY_LEVELS[level]!.freezeOutgoing ? ' | freeze-outgoing on' : ''),
    );
    this.level = level;
    this.changes++;
    return true;
  }
}
