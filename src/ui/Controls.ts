/**
 * Input bindings. Uses `keyCode`, because Chromium < 51 (old webOS) lacks
 * KeyboardEvent.key. Listeners go on `window`, never on the canvas, because the
 * canvas element can be replaced after an unrecoverable context loss.
 *
 * Fullscreen (F / click) lands in M4 with the kiosk module.
 */
export const KEY = {
  SPACE: 32,
  LEFT: 37,
  RIGHT: 39,
  H: 72,
  K: 75,
  L: 76,
  P: 80,
  // LG Magic Remote color buttons (webOS keyCodes).
  RED: 403,
  GREEN: 404,
  YELLOW: 405,
  BLUE: 406,
} as const;

export interface ControlActions {
  next(): void;
  previous(): void;
  togglePause(): void;
  toggleHud(): void;
  /** Debug only: lose the context, restore after 1 s. */
  simulateLoss(): void;
  /** Debug only: lose the context and never restore (exercises the watchdog). */
  simulateLossNoRestore(): void;
}

export class Controls {
  constructor(
    private readonly actions: ControlActions,
    private readonly debug: boolean,
  ) {
    window.addEventListener('keydown', this.onKeyDown, false);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown, false);
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const code = e.keyCode;
    const a = this.actions;
    let handled = true;

    if (e.shiftKey) {
      if (this.debug && code === KEY.L) a.simulateLoss();
      else if (this.debug && code === KEY.K) a.simulateLossNoRestore();
      else handled = false;
    } else if (code === KEY.SPACE || code === KEY.RIGHT) {
      a.next();
    } else if (code === KEY.LEFT) {
      a.previous();
    } else if (code === KEY.P || code === KEY.RED) {
      a.togglePause();
    } else if (code === KEY.H || code === KEY.GREEN) {
      a.toggleHud();
    } else if (this.debug && code === KEY.BLUE) {
      a.simulateLoss();
    } else {
      handled = false;
    }
    if (handled) e.preventDefault();
  };
}
