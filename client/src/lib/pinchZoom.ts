/**
 * Two fingers zoom an element, around the point between them. One finger still
 * scrolls. `onStart` lets go of whatever the first finger had picked up.
 * Returns the cleanup.
 */
export function onPinch(el: HTMLElement, zoomBy: (factor: number, clientX: number) => void, onStart?: () => void): () => void {
  let last = 0;
  const spread = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const start = (e: TouchEvent) => {
    if (e.touches.length !== 2) return;
    e.preventDefault();
    last = spread(e.touches);
    onStart?.();
  };
  const move = (e: TouchEvent) => {
    if (e.touches.length !== 2 || !last) return;
    e.preventDefault(); // or the whole page zooms
    const now = spread(e.touches);
    if (now < 1) return;
    zoomBy(now / last, (e.touches[0].clientX + e.touches[1].clientX) / 2);
    last = now;
  };
  const end = (e: TouchEvent) => { if (e.touches.length < 2) last = 0; };
  el.addEventListener('touchstart', start, { passive: false });
  el.addEventListener('touchmove', move, { passive: false });
  el.addEventListener('touchend', end);
  el.addEventListener('touchcancel', end);
  return () => {
    el.removeEventListener('touchstart', start);
    el.removeEventListener('touchmove', move);
    el.removeEventListener('touchend', end);
    el.removeEventListener('touchcancel', end);
  };
}
