/**
 * Input bindings. Uses `keyCode`, because Chromium < 51 (old webOS) lacks
 * KeyboardEvent.key. Listeners go on `window`, never on the canvas, because the
 * canvas element can be replaced after an unrecoverable context loss.
 *
 * M2 binds HUD + debug context-loss keys; skip/pause/fullscreen land in M4.
 */
export const KEY = {
  H: 72,
  K: 75,
  L: 76,
  // LG Magic Remote color buttons (webOS keyCodes).
  RED: 403,
  GREEN: 404,
  YELLOW: 405,
  BLUE: 406,
} as const;

export interface ControlActions {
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
    let handled = true;

    if ((code === KEY.H && !e.shiftKey) || code === KEY.GREEN) {
      this.actions.toggleHud();
    } else if (this.debug && ((code === KEY.L && e.shiftKey) || code === KEY.BLUE)) {
      this.actions.simulateLoss();
    } else if (this.debug && code === KEY.K && e.shiftKey) {
      this.actions.simulateLossNoRestore();
    } else {
      handled = false;
    }
    if (handled) e.preventDefault();
  };
}
