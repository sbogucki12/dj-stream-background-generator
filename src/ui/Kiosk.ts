/**
 * Kiosk behaviour for an unattended TV: fullscreen toggle, screen wake lock and
 * an auto-hiding cursor (the Magic Remote pointer). Every API is feature-
 * detected; on old webOS Chromium anything missing is a silent no-op.
 */

interface LegacyDocument {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => void;
}

interface LegacyElement {
  webkitRequestFullscreen?: () => void;
}

interface WakeLockSentinelLike {
  released?: boolean;
  release(): Promise<void>;
  addEventListener(type: 'release', listener: () => void): void;
}

interface WakeLockNavigator {
  wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> };
}

/** Ignore a second toggle this soon (Magic Remote OK can fire click + keydown). */
const TOGGLE_DEBOUNCE_MS = 400;
const CURSOR_HIDE_MS = 3000;

export class Kiosk {
  private lastToggle = 0;
  private cursorTimer: number | null = null;
  private wakeLock: WakeLockSentinelLike | null = null;
  private wakeLockState: 'unsupported' | 'idle' | 'active' | 'error' = 'unsupported';
  /** A request is in flight; prevents a second concurrent request on a quick visibility flip. */
  private wakeLockPending = false;
  private disposed = false;

  constructor() {
    document.addEventListener('mousemove', this.onPointerActivity, false);
    document.addEventListener('mousedown', this.onPointerActivity, false);
    document.addEventListener('visibilitychange', this.onVisibility, false);
    if ((navigator as WakeLockNavigator).wakeLock) {
      this.wakeLockState = 'idle';
      this.requestWakeLock();
    }
    this.scheduleCursorHide();
  }

  get wakeLockStatus(): string {
    return this.wakeLockState;
  }

  get fullscreenSupported(): boolean {
    const el = document.documentElement as HTMLElement & LegacyElement;
    return typeof el.requestFullscreen === 'function' || typeof el.webkitRequestFullscreen === 'function';
  }

  isFullscreen(): boolean {
    const doc = document as Document & LegacyDocument;
    return !!(doc.fullscreenElement || doc.webkitFullscreenElement);
  }

  /** Must be called from a user gesture (click / keydown). */
  toggleFullscreen(): void {
    const now = Date.now();
    if (now - this.lastToggle < TOGGLE_DEBOUNCE_MS) return;
    this.lastToggle = now;
    try {
      if (this.isFullscreen()) this.exitFullscreen();
      else this.enterFullscreen();
    } catch (err) {
      console.warn('[dj] fullscreen toggle failed', err);
    }
  }

  dispose(): void {
    this.disposed = true;
    document.removeEventListener('mousemove', this.onPointerActivity, false);
    document.removeEventListener('mousedown', this.onPointerActivity, false);
    document.removeEventListener('visibilitychange', this.onVisibility, false);
    if (this.cursorTimer !== null) window.clearTimeout(this.cursorTimer);
    document.body.classList.remove('hide-cursor');
    if (this.wakeLock) {
      this.wakeLock.release().catch(() => undefined);
      this.wakeLock = null;
    }
  }

  private enterFullscreen(): void {
    const el = document.documentElement as HTMLElement & LegacyElement;
    if (typeof el.requestFullscreen === 'function') {
      const p = el.requestFullscreen() as Promise<void> | undefined;
      if (p && typeof p.catch === 'function') p.catch((err) => console.warn('[dj] fullscreen refused', err));
    } else if (typeof el.webkitRequestFullscreen === 'function') {
      el.webkitRequestFullscreen();
    } else {
      console.info('[dj] Fullscreen API unavailable; use the TV browser\'s own full-screen mode');
    }
  }

  private exitFullscreen(): void {
    const doc = document as Document & LegacyDocument;
    if (typeof doc.exitFullscreen === 'function') {
      const p = doc.exitFullscreen() as Promise<void> | undefined;
      if (p && typeof p.catch === 'function') p.catch(() => undefined);
    } else if (typeof doc.webkitExitFullscreen === 'function') {
      doc.webkitExitFullscreen();
    }
  }

  private requestWakeLock(): void {
    const wl = (navigator as WakeLockNavigator).wakeLock;
    if (!wl || this.disposed || this.wakeLockPending || document.visibilityState !== 'visible') return;
    if (this.wakeLock && !this.wakeLock.released) return;
    this.wakeLockPending = true;
    let request: Promise<WakeLockSentinelLike>;
    try {
      request = wl.request('screen');
    } catch (err) {
      // Some implementations throw synchronously instead of rejecting.
      this.wakeLockPending = false;
      this.wakeLockState = 'error';
      console.info('[dj] wake lock not granted', err);
      return;
    }
    request.then(
      (sentinel) => {
        this.wakeLockPending = false;
        if (this.disposed) {
          // The app was torn down while the request was in flight.
          sentinel.release().catch(() => undefined);
          return;
        }
        this.wakeLock = sentinel;
        this.wakeLockState = 'active';
        sentinel.addEventListener('release', () => {
          this.wakeLockState = 'idle';
        });
      },
      (err: unknown) => {
        this.wakeLockPending = false;
        this.wakeLockState = 'error';
        console.info('[dj] wake lock not granted', err);
      },
    );
  }

  private readonly onVisibility = (): void => {
    // Wake locks are released whenever the page is hidden; re-acquire on return.
    if (document.visibilityState === 'visible') this.requestWakeLock();
  };

  private readonly onPointerActivity = (): void => {
    document.body.classList.remove('hide-cursor');
    this.scheduleCursorHide();
  };

  private scheduleCursorHide(): void {
    if (this.cursorTimer !== null) window.clearTimeout(this.cursorTimer);
    this.cursorTimer = window.setTimeout(() => {
      this.cursorTimer = null;
      document.body.classList.add('hide-cursor');
    }, CURSOR_HIDE_MS);
  }
}
