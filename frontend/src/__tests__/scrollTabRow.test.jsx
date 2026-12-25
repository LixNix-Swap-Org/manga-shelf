// ScrollTabRow: the arrow for more tabs on phones, and the chosen tab brought into view.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import ScrollTabRow from '../components/common/ScrollTabRow';

const sizes = { scrollWidth: 900, clientWidth: 300 };
const saved = {};
beforeEach(() => {
  for (const key of Object.keys(sizes)) {
    saved[key] = Object.getOwnPropertyDescriptor(Element.prototype, key);
    Object.defineProperty(Element.prototype, key, { configurable: true, get: () => sizes[key] });
  }
  Element.prototype.scrollBy = vi.fn();
});
afterEach(() => {
  for (const key of Object.keys(sizes)) Object.defineProperty(Element.prototype, key, saved[key]);
  delete Element.prototype.scrollBy;
  sizes.scrollWidth = 900;
});

const row = (active) => (
  <ScrollTabRow active={active} aria-label="Bereiche">
    {['a', 'b', 'c'].map((id) => <button key={id} type="button" aria-pressed={id === active}>{id}</button>)}
  </ScrollTabRow>
);

describe('ScrollTabRow', () => {
  it('shows the arrow while tabs follow on the right; it moves the row on and leaves at the end', () => {
    render(row('a'));
    const group = screen.getByRole('group', { name: 'Bereiche' });
    const arrow = screen.getByTestId('more-tabs');
    // for fingers only: keyboard and screen reader reach every tab anyway
    expect(arrow.getAttribute('aria-hidden')).toBe('true');
    expect(arrow.className).toContain('sm:hidden');
    expect(arrow.querySelector('button').tabIndex).toBe(-1);
    fireEvent.click(arrow.querySelector('button'));
    expect(group.scrollBy).toHaveBeenCalledWith(expect.objectContaining({ left: 210 }));
    group.scrollLeft = 600;
    fireEvent.scroll(group);
    expect(screen.queryByTestId('more-tabs')).toBeNull();
  });

  it('brings the chosen tab into view and has no arrow when every tab fits', () => {
    const offset = vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockReturnValue(500);
    const { rerender } = render(row('a'));
    expect(screen.getByRole('group').scrollLeft).toBe(350);
    offset.mockReturnValue(700);
    rerender(row('c'));
    expect(screen.getByRole('group').scrollLeft).toBe(550);
    offset.mockRestore();
    sizes.scrollWidth = 300;
    rerender(row('b'));
    expect(screen.queryByTestId('more-tabs')).toBeNull();
  });
});
