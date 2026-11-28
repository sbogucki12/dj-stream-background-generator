/**
 * Debug HUD + 9:16 crop guide. Styling lives in public/style.css (CSP forbids
 * inline <style>); only CSSOM property writes are used here, which CSP allows.
 * Text is refreshed at a few Hz by the caller, never per frame.
 */
export class Overlay {
  private readonly hud: HTMLPreElement;
  private readonly guide: HTMLDivElement;
  private visible: boolean;

  constructor(visible: boolean) {
    this.visible = visible;
    this.hud = document.createElement('pre');
    this.hud.id = 'hud';
    this.guide = document.createElement('div');
    this.guide.className = 'crop-guide';
    document.body.appendChild(this.guide);
    document.body.appendChild(this.hud);
    this.applyVisibility();
    this.layout();
  }

  get isVisible(): boolean {
    return this.visible;
  }

  toggle(): void {
    this.visible = !this.visible;
    this.applyVisibility();
  }

  setText(text: string): void {
    if (this.visible) this.hud.textContent = text;
  }

  /** Sizes the 9:16 guide to the viewport height (no CSS aspect-ratio on old Chromium). */
  layout(): void {
    const h = window.innerHeight;
    const w = Math.round((h * 9) / 16);
    this.guide.style.width = `${w}px`;
    this.guide.style.marginLeft = `${-Math.round(w / 2)}px`;
  }

  dispose(): void {
    if (this.hud.parentNode) this.hud.parentNode.removeChild(this.hud);
    if (this.guide.parentNode) this.guide.parentNode.removeChild(this.guide);
  }

  private applyVisibility(): void {
    const cls = this.visible ? '' : ' hidden';
    this.hud.className = cls.trim();
    this.guide.className = `crop-guide${cls}`;
  }
}

/** Shows a full-screen message when WebGL is unavailable. */
export function showFallback(message: string): void {
  const el = document.createElement('div');
  el.className = 'fallback';
  el.textContent = message;
  document.body.appendChild(el);
}
