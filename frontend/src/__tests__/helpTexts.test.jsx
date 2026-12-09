// "Erklärtexte anzeigen" in the settings (this device only): the explaining sentences of the shopping list and the radar.
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, act, within } from '@testing-library/react';
import { HelpTextsField, SettingsHelp } from '../components/modals/SettingsExtras';
import { HELP_TEXTS_KEY, helpTextsOn, setHelpTexts, useHelpTexts } from '../utils/helpTexts';

function Probe() {
  return useHelpTexts() ? <p>Erklärsatz</p> : null;
}

afterEach(() => localStorage.removeItem(HELP_TEXTS_KEY));

describe('Erklärtexte anzeigen', () => {
  it('is on by default; the switch hides and shows the sentences at once and remembers it on this device', () => {
    expect(helpTextsOn()).toBe(true);
    render(<><HelpTextsField /><Probe /></>);
    const box = screen.getByLabelText('Erklärtexte anzeigen');
    expect(box.checked).toBe(true);
    expect(screen.getByText('Erklärsatz')).toBeTruthy();
    fireEvent.click(box);
    expect(box.checked).toBe(false);
    expect(screen.queryByText('Erklärsatz')).toBeNull();
    expect(localStorage.getItem(HELP_TEXTS_KEY)).toBe('0');
    act(() => setHelpTexts(true));
    expect(screen.getByText('Erklärsatz')).toBeTruthy();
    expect(localStorage.getItem(HELP_TEXTS_KEY)).toBeNull();
  });
});

describe('help sentences of the settings', () => {
  it('show one sentence and the rest behind "Mehr" (phones; wider screens show both by CSS); "Erklärtexte anzeigen" off hides them', () => {
    render(<><HelpTextsField /><div data-testid="probe"><SettingsHelp text="Kurz." more="Der Rest." /></div></>);
    const probe = screen.getByTestId('probe');
    const more = within(probe).getByText('Der Rest.');
    expect(more.className).toContain('hidden sm:inline');
    const toggle = within(probe).getByRole('button', { name: 'Mehr' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(more.className).not.toContain('hidden');
    expect(within(probe).getByRole('button', { name: 'Weniger' }).getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByLabelText('Erklärtexte anzeigen'));
    expect(probe.textContent).toBe('');
    expect(screen.queryByRole('button', { name: 'Mehr' })).toBeNull();
    // the switch stays, so the sentences can come back
    expect(screen.getByLabelText('Erklärtexte anzeigen').checked).toBe(false);
  });
});
