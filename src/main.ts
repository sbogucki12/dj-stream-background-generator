// M1 scaffold entry point. The WebGL1 engine is wired in here in M2
// (see docs/architecture.md). Bootstrap must auto-start with zero interaction.
function bootstrap(): void {
  const canvas = document.getElementById('stage');
  if (!(canvas instanceof HTMLCanvasElement)) {
    return;
  }
  canvas.setAttribute('data-ready', 'scaffold');
}

bootstrap();
