// The reflection on each glass panel leans toward the pointer, like light on a pane.
export function trackSheen(selector = ".glass") {
  if (!matchMedia("(hover: hover) and (prefers-reduced-motion: no-preference)").matches) return;
  let queued = false;
  let x = 0, y = 0;
  addEventListener("pointermove", (event) => {
    x = event.clientX;
    y = event.clientY;
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      for (const panel of document.querySelectorAll<HTMLElement>(selector)) {
        const box = panel.getBoundingClientRect();
        if (box.bottom < 0 || box.top > innerHeight) continue;
        const dx = (x - (box.left + box.width / 2)) / innerWidth;
        const dy = (y - (box.top + box.height / 2)) / innerHeight;
        panel.style.setProperty("--sheen-x", `${(dx * 60).toFixed(1)}%`);
        panel.style.setProperty("--sheen-y", `${(dy * 40).toFixed(1)}%`);
      }
    });
  }, { passive: true });
}
