import { useLayoutEffect } from 'react';

/** Space kept free between a clamped panel and the screen edge, in px. */
export const VIEWPORT_MARGIN = 8;

/**
 * Horizontal shift (px) that moves a box from `left` to `right` inside a viewport of `width`, keeping `margin` free on
 * both sides; 0 when it fits. A box wider than the free space starts at the left margin.
 */
export function clampShift(left, right, width, margin = VIEWPORT_MARGIN) {
  if (right > width - margin) {
    const shift = width - margin - right;
    return left + shift < margin ? margin - left : shift;
  }
  return left < margin ? margin - left : 0;
}

/**
 * Keeps an absolutely positioned dropdown panel (`ref`) on screen while `open`: it opens where its classes put it and is
 * moved sideways (CSS `translate`) when it would stick out on the right or left, e.g. a left-aligned panel of a chip at the
 * right edge of a phone screen. Measured again when the window size changes.
 */
export default function useViewportClamp(ref, open) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!open || !el) return undefined;
    const place = () => {
      el.style.translate = '';
      const rect = el.getBoundingClientRect();
      const width = document.documentElement.clientWidth || window.innerWidth;
      const shift = Math.round(clampShift(rect.left, rect.right, width));
      if (shift) el.style.translate = `${shift}px 0`;
    };
    place();
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('resize', place);
      el.style.translate = '';
    };
  }, [ref, open]);
}
