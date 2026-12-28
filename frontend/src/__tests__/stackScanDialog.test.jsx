// "Mehrere Bände scannen" as a person uses it: typed ISBNs (like a hand scanner), the overview, one save, the undo.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import StackScanDialog from '../components/scan/StackScanDialog';
import BarcodeScannerButton from '../components/common/BarcodeScannerButton';
import { subscribe } from '../utils/notify';

const A = '9783551762931';
const B = '9783770457557';
const UNKNOWN = '9783551028457';
const GUESS = '9783833245657';
const manga = { id: 5, title: 'Jujutsu Kaisen', currency: 'EUR' };
const answers = {
  [A]: { found: true, isbn: A, book: {}, matched_manga: manga, matched_volume: { id: 50, volume_number: '9', status: 'Fehlt', price: 7, owned_by_me: false, owners: [] }, matched_candidates: [] },
  [B]: { found: true, isbn: B, book: { title: 'Kaiju No. 8', volume_number: '1', volume_number_known: true, price: 8, publisher: 'Crunchyroll' }, matched_manga: null, matched_volume: null, matched_candidates: [] },
  [UNKNOWN]: { found: false, isbn: UNKNOWN },
  [GUESS]: { found: true, isbn: GUESS, book: { title: 'Lycoris recoil - ganz normale Tage', volume_number: '1', volume_number_known: true }, matched_manga: null, matched_volume: null, matched_candidates: [{ id: 6, title: 'Lycoris Recoil' }] }
};
const json = (body, status = 200) => ({ ok: status < 400, status, headers: new Headers({ 'content-type': 'application/json' }), json: async () => body });

let calls;
let commitAnswer;
let toasts;
let unsubscribe;

beforeEach(() => {
  localStorage.clear();
  calls = [];
  toasts = [];
  unsubscribe = subscribe((event) => { if (event.type === 'show') toasts.push(event.toast); });
  commitAnswer = () => json({ success: true, saved: 2, created: 1, skipped: 0, manga_ids: [], undo_token: 'tok' });
  vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
    const path = String(url);
    calls.push({ path, method: options.method || 'GET', body: options.body ? JSON.parse(options.body) : null });
    if (path.includes('/lookup/isbn')) return json(answers[new URL(path, 'http://x').searchParams.get('isbn')] || { error: 'Das ist keine gültige ISBN' }, answers[new URL(path, 'http://x').searchParams.get('isbn')] ? 200 : 400);
    if (path.includes('/lookup/manga')) return json([]);
    if (path.endsWith('/mangas/5')) return json({ id: 5, volumes: [{ id: 51, volume_number: '10', type: 'volume', status: 'Vorhanden', owned_by_me: true, owners: [{ username: 'max' }] }] });
    if (path.includes('/scans/commit')) return commitAnswer();
    return json({ success: true });
  }));
});
afterEach(() => {
  unsubscribe();
  vi.unstubAllGlobals();
});

const open = (props = {}) => {
  const handlers = { onClose: vi.fn(), onSaved: vi.fn(), onReopen: vi.fn() };
  const view = render(<StackScanDialog user={{ id: 1, role: 'editor' }} people={[]} shelves={[{ id: 1, name: 'Regal', role: 'owner' }]} mangas={[manga]} {...handlers} {...props} />);
  return { ...handlers, ...view };
};
const type = async (isbn) => {
  fireEvent.change(screen.getByLabelText('ISBN eintippen'), { target: { value: isbn } });
  await act(async () => { fireEvent.submit(screen.getByLabelText('ISBN eintippen').closest('form')); });
};
const commits = () => calls.filter((c) => c.path.includes('/scans/commit'));

describe('StackScanDialog', () => {
  it('names the one series a book may belong to and waits for the person', async () => {
    open();
    await type(GUESS);
    expect((await screen.findAllByText('Vielleicht „Lycoris Recoil“, bitte prüfen')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Passt zu mehreren Reihen')).toBeNull();
    expect(screen.getByText(/1 offen/)).toBeTruthy();
  });

  it('collects without saving and stores everything with one button', async () => {
    const { onClose, onSaved } = open();
    await type(A);
    await type(B);
    await screen.findByText('Bereit, fehlte dir noch');
    expect(screen.getAllByText('Neue Reihe, wird mit angelegt').length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { name: 'Eingescannt (2)' })).toBeTruthy();
    expect(calls.filter((c) => c.method !== 'GET')).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: 'Fertig' }));
    expect(screen.getByText('Noch ist nichts gespeichert.')).toBeTruthy();
    expect(screen.getByText('Neu angelegt werden: Kaiju No. 8')).toBeTruthy();
    expect(commits()).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: '2 Bände speichern' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(commits()).toHaveLength(1);
    expect(commits()[0].body.items.map((i) => i.isbn)).toEqual([A, B]);
    expect(commits()[0].body.shelf_id).toBe(1);
    expect(onSaved).toHaveBeenCalled();
    expect(localStorage.getItem('mangashelf_stack_scan')).toBeNull();

    const toast = toasts.at(-1);
    expect(toast.message.replace(/\s/g, ' ')).toBe('2 Bände gespeichert · 15,00 €');
    expect(toast.duration).toBe(30000);
    await act(async () => { await toast.action.onClick(); });
    expect(calls.at(-1)).toMatchObject({ path: expect.stringContaining('/volumes/bulk'), body: { revert: 'tok' } });
  });

  it('names a barcode scanned twice, takes the last one back and drops a misread one', async () => {
    open();
    await type(A);
    await screen.findAllByText('Bereit, fehlte dir noch');
    await type(A);
    expect(screen.getByText('Schon gescannt')).toBeTruthy();
    await type('123');
    await screen.findByText('Das ist keine gültige ISBN');
    expect(screen.getByRole('heading', { name: 'Eingescannt (1)' })).toBeTruthy();
    await type(B);
    await screen.findAllByText('Neue Reihe, wird mit angelegt');
    fireEvent.click(screen.getByRole('button', { name: 'Rückgängig' }));
    expect(screen.getByRole('heading', { name: 'Eingescannt (1)' })).toBeTruthy();
  });

  it('lets a person name an unknown volume; one that is owned already is skipped', async () => {
    open();
    await type(UNKNOWN);
    fireEvent.click(await screen.findByRole('button', { name: /Nicht gefunden/ }));
    const sheet = screen.getByRole('dialog', { name: 'Welcher Band ist das?' });
    fireEvent.change(within(sheet).getByLabelText('Reihe'), { target: { value: 'jujutsu kaisen' } });
    fireEvent.change(within(sheet).getByLabelText('Bandnummer'), { target: { value: '10' } });
    await act(async () => { fireEvent.click(within(sheet).getByRole('button', { name: 'Übernehmen' })); });
    await screen.findAllByText('Hast du schon, wird übersprungen');
    fireEvent.click(screen.getByRole('button', { name: /Jujutsu Kaisen.*Hast du schon/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Als weiteres Exemplar eintragen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Fertig' }));
    fireEvent.click(screen.getByRole('button', { name: '1 Band speichern' }));
    await waitFor(() => expect(commits()).toHaveLength(1));
    expect(commits()[0].body.items).toEqual([{ isbn: UNKNOWN, save_isbn: true, volume_id: 51, copy: true }]);
  });

  it('keeps the list when the server refuses an entry and marks it', async () => {
    commitAnswer = () => json({ error: 'Band nicht gefunden', code: 'NOT_FOUND', index: 0 }, 404);
    const { onClose } = open();
    await type(A);
    await screen.findAllByText('Bereit, fehlte dir noch');
    fireEvent.click(screen.getByRole('button', { name: 'Fertig' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '1 Band speichern' })); });
    expect(screen.getByRole('alert').textContent).toContain('Es wurde nichts gespeichert');
    fireEvent.click(screen.getByRole('button', { name: 'Weiter scannen' }));
    expect(screen.getAllByText('Band nicht gefunden').length).toBeGreaterThan(0);
    expect(onClose).not.toHaveBeenCalled();
    expect(localStorage.getItem('mangashelf_stack_scan')).toContain(A);
  });

  it('keeps an unsaved list when it is closed and brings it back', async () => {
    const first = open();
    await type(A);
    await screen.findAllByText('Bereit, fehlte dir noch');
    fireEvent.click(screen.getByRole('button', { name: 'Scanner schließen' }));
    expect(first.onClose).toHaveBeenCalled();
    expect(toasts.at(-1)).toMatchObject({ message: '1 gescannter Band ist noch nicht gespeichert.', action: { label: 'Weiter scannen' } });
    first.unmount();
    open();
    expect(screen.getByRole('heading', { name: 'Eingescannt (1)' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Fertig' }));
    fireEvent.click(screen.getByRole('button', { name: 'Liste verwerfen' }));
    expect(localStorage.getItem('mangashelf_stack_scan')).toContain(A);
    fireEvent.click(screen.getByRole('button', { name: 'Ja, verwerfen' }));
    expect(localStorage.getItem('mangashelf_stack_scan')).toBeNull();
    expect(commits()).toEqual([]);
  });

  it('checks what was scanned without a connection as soon as it is back', async () => {
    const answer = fetch.getMockImplementation();
    fetch.mockImplementation(async (url, options) => {
      if (String(url).includes('/lookup/isbn')) throw new TypeError('Failed to fetch');
      return answer(url, options);
    });
    open();
    await type(A);
    await screen.findAllByText('Noch nicht geprüft');
    fetch.mockImplementation(answer);
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect((await screen.findAllByText('Bereit, fehlte dir noch')).length).toBeGreaterThan(0);
  });

  it('applies price, buyer and date to the save', async () => {
    open({ user: { id: 1, role: 'admin', username: 'max' }, people: [{ user_id: 1, username: 'max' }, { user_id: 2, username: 'lena' }] });
    await type(A);
    fireEvent.click(await screen.findByRole('button', { name: /Jujutsu Kaisen.*Bereit/ }));
    const price = screen.getByLabelText('Bezahlter Preis (€)');
    fireEvent.change(price, { target: { value: 'abc' } });
    expect(screen.getByRole('button', { name: 'Übernehmen' }).disabled).toBe(true);
    fireEvent.change(price, { target: { value: '5,50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Übernehmen' }));
    fireEvent.click(screen.getByRole('button', { name: /Für mich · gekauft heute/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Für lena' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ohne Datum' }));
    fireEvent.click(screen.getByRole('button', { name: 'Übernehmen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Fertig' }));
    fireEvent.click(screen.getByRole('button', { name: '1 Band speichern' }));
    await waitFor(() => expect(commits()).toHaveLength(1));
    expect(commits()[0].body).toEqual({ items: [{ isbn: A, volume_id: 50, price: 5.5 }], purchase_date: null, owner_user_id: 2 });
  });
});

/** Books of one series the lookup is not sure about, volumes 1 to 5. */
const NOVELS = ['9783833245657', '9783833245664', '9783833245671', '9783833245688', '9783833245695'];
const novel = (number, format = 'novel') => ({
  found: true, isbn: NOVELS[number - 1], matched_manga: null, matched_volume: null, matched_candidates: [{ id: 6, title: 'Lycoris Recoil' }],
  book: { title: `Lycoris Recoil ${number}`, series: 'Lycoris Recoil', volume_number: String(number), volume_number_known: true, publisher: 'Panini', format }
});
const collection = [manga, { id: 6, title: 'Lycoris Recoil', publisher: 'Egmont', shelf_id: 1 }, { id: 7, title: 'Lycoris Recoil Spin-off', publisher: 'Egmont', shelf_id: 1 }];

describe('series of a scanned book', () => {
  beforeEach(() => {
    NOVELS.forEach((isbn, i) => { answers[isbn] = novel(i + 1); });
    const answer = fetch.getMockImplementation();
    fetch.mockImplementation(async (url, options) => {
      if (/\/mangas\/[67]$/.test(String(url))) {
        calls.push({ path: String(url), method: 'GET' });
        return json({ id: 6, volumes: [] });
      }
      return answer(url, options);
    });
  });

  const scanAll = async (...isbns) => {
    for (const isbn of isbns) await type(isbn);
    await waitFor(() => expect(screen.queryByText('Wird gesucht…')).toBeNull());
  };
  const row = (name) => screen.getByRole('button', { name });
  const sheet = () => screen.getByRole('dialog', { name: /Lycoris/ });
  const pick = (name) => fireEvent.click(within(sheet()).getByRole('radio', { name }));
  const apply = () => within(sheet()).getByRole('button', { name: 'Übernehmen' });
  const take = async () => { await act(async () => { fireEvent.click(apply()); }); };
  const save = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Fertig' }));
    fireEvent.click(screen.getByRole('button', { name: /speichern$/ }));
    await waitFor(() => expect(commits()).toHaveLength(1));
    return commits()[0].body;
  };

  it('says what is missing, then what "Übernehmen" does with the choice', async () => {
    open({ mangas: collection });
    await scanAll(NOVELS[0]);
    fireEvent.click(row(/Vielleicht „Lycoris Recoil“/));
    expect(apply().disabled).toBe(true);
    expect(within(sheet()).getByText('Wähle oben aus, zu welcher Reihe der Band gehört.')).toBeTruthy();
    expect(within(sheet()).queryByRole('checkbox')).toBeNull();
    pick(/^Lycoris Recoil/);
    expect(within(sheet()).getByRole('status').textContent).toContain('Kommt zu „Lycoris Recoil“');
    fireEvent.change(within(sheet()).getByLabelText('Bandnummer'), { target: { value: '' } });
    expect(within(sheet()).getByRole('status').textContent).toContain('Bandnummer fehlt');
    expect(apply().disabled).toBe(true);
    fireEvent.change(within(sheet()).getByLabelText('Bandnummer'), { target: { value: '1' } });
    await take();
    expect(screen.getAllByText('Bereit, neu in der Reihe').length).toBeGreaterThan(0);
    expect((await save()).items).toEqual([expect.objectContaining({ manga_id: 6, volume_number: '1', save_isbn: true })]);
  });

  it('a new series needs a name of its own and offers one the catalogue supports', async () => {
    open({ mangas: collection });
    await scanAll(NOVELS[0]);
    fireEvent.click(row(/Vielleicht „Lycoris Recoil“/));
    pick(/^Neue Reihe anlegen/);
    expect(within(sheet()).getByLabelText('Name der neuen Reihe').value).toBe('Lycoris Recoil');
    expect(within(sheet()).getByRole('status').textContent).toContain('Name schon vergeben');
    expect(within(sheet()).getByRole('alert').textContent).toContain('„Lycoris Recoil“ hast du schon in deiner Sammlung. Wie wäre es mit:');
    expect(apply().disabled).toBe(true);
    expect(within(sheet()).getByRole('button', { name: /^Lycoris Recoil \(Panini/ })).toBeTruthy();
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Lycoris Recoil – Light Novel' }));
    expect(within(sheet()).queryByRole('alert')).toBeNull();
    expect(within(sheet()).getByRole('status').textContent).toContain('Neue Reihe, wird mit angelegt');
    await take();
    const body = await save();
    expect(body.series.map((x) => x.title)).toEqual(['Lycoris Recoil – Light Novel']);
    expect(body.items[0]).toMatchObject({ series_key: body.series[0].key, volume_number: '1' });
  });

  it('one answer counts for all open volumes of the series, later ones included', async () => {
    open({ mangas: collection });
    await scanAll(...NOVELS.slice(0, 3));
    fireEvent.click(row(/Lycoris Recoil.*Band 3.*Vielleicht/));
    pick(/^Neue Reihe anlegen/);
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Lycoris Recoil – Light Novel' }));
    expect(within(sheet()).getByRole('checkbox', { name: 'Auch für Band 2 und Band 1 dieser Reihe übernehmen' }).checked).toBe(true);
    await take();
    expect(screen.queryAllByText(/^Vielleicht/)).toEqual([]);
    await scanAll(NOVELS[3]);
    expect(screen.queryAllByText(/^Vielleicht/)).toEqual([]);
    const body = await save();
    expect(body.series).toHaveLength(1);
    expect(body.items.map((x) => [x.isbn, x.volume_number])).toEqual(NOVELS.slice(0, 4).map((isbn, i) => [isbn, String(i + 1)]));
  });

  it('counts the others from four on, and an answer for one volume stays with it', async () => {
    open({ mangas: collection });
    await scanAll(...NOVELS);
    fireEvent.click(row(/Lycoris Recoil.*Band 1.*Vielleicht/));
    pick(/^Lycoris Recoil/);
    fireEvent.click(within(sheet()).getByRole('checkbox', { name: 'Auch für die 4 anderen Bände dieser Reihe übernehmen' }));
    await take();
    expect(screen.getByText(/4 offen/)).toBeTruthy();
    fireEvent.click(row(/Lycoris Recoil.*Band 5.*Vielleicht/));
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Aus der Liste nehmen' }));
    await scanAll(NOVELS[4]);
    expect(screen.getByText(/4 offen/)).toBeTruthy();
  });

  it('the answer can be changed, also to another series of the collection', async () => {
    open({ mangas: collection });
    await scanAll(NOVELS[0]);
    fireEvent.click(row(/Vielleicht „Lycoris Recoil“/));
    pick(/^Lycoris Recoil/);
    await take();
    fireEvent.click(row(/Lycoris Recoil.*Bereit, neu in der Reihe/));
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Reihe oder Band ändern' }));
    expect(within(sheet()).getByRole('radio', { name: /^Lycoris Recoil/ }).checked).toBe(true);
    pick('Andere Reihe aus der Sammlung');
    expect(apply().disabled).toBe(true);
    const field = within(sheet()).getByLabelText('Reihe in der Sammlung suchen');
    fireEvent.change(field, { target: { value: 'gibt es nicht' } });
    expect(within(sheet()).getByText('Keine Reihe mit diesem Titel in deiner Sammlung.')).toBeTruthy();
    fireEvent.change(field, { target: { value: 'spin' } });
    fireEvent.click(within(sheet()).getByRole('button', { name: /Spin-off/ }));
    expect(document.activeElement.textContent).toContain('Lycoris Recoil Spin-off');
    await take();
    fireEvent.click(row(/Spin-off.*Bereit, neu in der Reihe/));
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Reihe oder Band ändern' }));
    // the series of the scan is still on offer
    expect(within(sheet()).getByRole('radio', { name: /^Lycoris Recoil/ }).checked).toBe(false);
    expect(within(sheet()).getByRole('radio', { name: 'Andere Reihe aus der Sammlung' }).checked).toBe(true);
    await take();
    expect((await save()).items[0].manga_id).toBe(7);
  });

  it('keeps the answer when the entry is looked up again after a lost connection', async () => {
    commitAnswer = () => { throw new TypeError('Failed to fetch'); };
    open({ mangas: collection });
    await scanAll(NOVELS[0]);
    fireEvent.click(row(/Vielleicht „Lycoris Recoil“/));
    pick(/^Neue Reihe anlegen/);
    fireEvent.change(within(sheet()).getByLabelText('Name der neuen Reihe'), { target: { value: 'Lycoris Roman' } });
    await take();
    fireEvent.click(screen.getByRole('button', { name: 'Fertig' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /speichern$/ })); });
    await waitFor(() => expect(calls.filter((c) => c.path.includes('/lookup/isbn'))).toHaveLength(2));
    await waitFor(() => expect(screen.getByText('Neu angelegt werden: Lycoris Roman')).toBeTruthy());
  });

  it('a new series cannot be renamed to one that is there already', async () => {
    open({ mangas: collection });
    await type(B);
    fireEvent.click(await screen.findByRole('button', { name: /Kaiju No. 8.*Neue Reihe/ }));
    const dialog = screen.getByRole('dialog', { name: /Kaiju/ });
    fireEvent.change(within(dialog).getByLabelText('Name der neuen Reihe'), { target: { value: 'lycoris recoil' } });
    expect(within(dialog).getByRole('alert').textContent).toBe('„Lycoris Recoil“ hast du schon in deiner Sammlung.');
    expect(within(dialog).getByRole('button', { name: 'Übernehmen' }).disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Name der neuen Reihe'), { target: { value: 'Kaiju Nr. 8' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Übernehmen' }));
    expect((await save()).series[0].title).toBe('Kaiju Nr. 8');
  });

  it('takes an entry out and puts it back to its place', async () => {
    const dismissed = [];
    const stop = subscribe((event) => { if (event.type === 'dismiss') dismissed.push(event.id); });
    const { unmount } = open({ mangas: collection });
    await scanAll(...NOVELS.slice(0, 3));
    const order = () => screen.getAllByRole('listitem').map((x) => x.textContent.match(/Band \d/)?.[0]).filter(Boolean);
    expect(order()).toEqual(['Band 3', 'Band 2', 'Band 1']);
    fireEvent.click(row(/Lycoris Recoil.*Band 2/));
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Aus der Liste nehmen' }));
    expect(order()).toEqual(['Band 3', 'Band 1']);
    const toast = toasts.at(-1);
    expect(toast).toMatchObject({ message: 'Band 2 aus der Liste genommen', duration: 30000 });
    act(() => toast.action.onClick());
    expect(order()).toEqual(['Band 3', 'Band 2', 'Band 1']);
    unmount();
    expect(dismissed).toContain(toast.id);
    stop();
  });
});

describe('Einzeln / Mehrere on the scan button', () => {
  it('opens the scanner chosen last on this device', async () => {
    vi.stubGlobal('isSecureContext', true);
    const getUserMedia = vi.fn(async () => { throw Object.assign(new Error('no'), { name: 'NotFoundError' }); });
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    const onMulti = vi.fn();
    render(<BarcodeScannerButton onDetected={() => {}} onMulti={onMulti} />);
    fireEvent.click(screen.getByRole('button', { name: 'Barcode scannen' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Mehrere' }));
    expect(onMulti).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Barcode scannen' }));
    expect(onMulti).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('dialog')).toBeNull();
    delete navigator.mediaDevices;
  });
});
