import { useEffect } from 'react';

const SCROLL_IDLE_MS = 140;

/**
 * Passive scroll-performance helper.
 * Never intercepts wheel events (keeps native 120fps GPU compositor scrolling).
 * Marks <html> with data-scrolling="true" during active scrolling so heavy SVG
 * refraction filters and hover hit-testing step down cleanly until scroll stops.
 */
export function SmoothScroll() {
  useEffect(() => {
    let idleTimer: number | null = null;
    let scrolling = false;

    const markScrolling = () => {
      if (!scrolling) {
        scrolling = true;
        document.documentElement.dataset.scrolling = 'true';
      }
      if (idleTimer !== null) {
        window.clearTimeout(idleTimer);
      }
      idleTimer = window.setTimeout(() => {
        scrolling = false;
        delete document.documentElement.dataset.scrolling;
        idleTimer = null;
      }, SCROLL_IDLE_MS);
    };

    window.addEventListener('scroll', markScrolling, { capture: true, passive: true });
    return () => {
      window.removeEventListener('scroll', markScrolling, { capture: true });
      if (idleTimer !== null) window.clearTimeout(idleTimer);
      delete document.documentElement.dataset.scrolling;
    };
  }, []);

  return null;
}
