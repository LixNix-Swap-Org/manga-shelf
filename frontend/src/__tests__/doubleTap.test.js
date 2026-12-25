// The second tap of a double tap: swallowed on the same spot for a moment, everything else passes.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { DOUBLE_TAP_MS, swallowSecondTap } from '../utils/doubleTap';

const click = (x, y, detail = 1) => {
  const heard = vi.fn();
  document.body.addEventListener('click', heard, { once: true });
  document.body.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y, detail }));
  document.body.removeEventListener('click', heard);
  return heard.mock.calls.length === 1;
};

describe('swallowSecondTap', () => {
  afterEach(() => vi.useRealTimers());

  it('swallows one click on the same spot, not the third', () => {
    swallowSecondTap({ detail: 1, clientX: 100, clientY: 100 });
    expect(click(105, 98)).toBe(false);
    expect(click(105, 98)).toBe(true);
  });

  it('lets clicks elsewhere, later ones and those of a keyboard pass', () => {
    vi.useFakeTimers();
    swallowSecondTap({ detail: 1, clientX: 100, clientY: 100 });
    expect(click(100, 180)).toBe(true);
    expect(click(100, 100, 0)).toBe(true);
    vi.advanceTimersByTime(DOUBLE_TAP_MS);
    expect(click(100, 100)).toBe(true);
    swallowSecondTap({ detail: 0, clientX: 0, clientY: 0 });
    expect(click(0, 0)).toBe(true);
  });
});
