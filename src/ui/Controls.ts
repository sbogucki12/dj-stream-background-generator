/**
 * Input bindings for keyboard and LG Magic Remote. Uses `keyCode`, because
 * Chromium < 51 (old webOS) lacks KeyboardEvent.key. Listeners go on
 * window/document, never on the canvas, because the canvas element can be
 * replaced after an unrecoverable context loss.
 */
export const KEY = {
  ENTER: 13, // Magic Remote OK (when the pointer is hidden)
  SPACE: 32,
  LEFT: 37,
  RIGHT: 39,
  C: 67,
  F: 70,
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
  newPalette(): void;
  toggleHud(): void;
  /** Called from a user gesture (required by the Fullscreen API). */
  toggleFullscreen(): void;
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
    // Mouse / Magic Remote pointer click anywhere toggles fullscreen.
    document.addEventListener('click', this.onClick, false);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown, false);
    document.removeEventListener('click', this.onClick, false);
  }

  private readonly onClick = (e: MouseEvent): void => {
    if (e.button !== 0) return;
    this.actions.toggleFullscreen();
  };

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
    } else if (code === KEY.C || code === KEY.YELLOW) {
      a.newPalette();
    } else if (code === KEY.H || code === KEY.GREEN) {
      a.toggleHud();
    } else if (code === KEY.F || code === KEY.ENTER) {
      a.toggleFullscreen();
    } else if (this.debug && code === KEY.BLUE) {
      a.simulateLoss();
    } else {
      handled = false;
    }
    if (handled) e.preventDefault();
  };
}
