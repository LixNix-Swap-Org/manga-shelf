// Helpers of the sign-in with a second factor (TOTP app or recovery code): the login steps (Login.jsx, the app's
// takeover sign-in) and the account section (TwoFactorSection.jsx). The server checks everything; these only shape input.
import { t } from '../i18n/index.js';

export const APP_CODE_DIGITS = 6;
export const RECOVERY_LOW = 2;

/** The first sign-in step answered "password right, now the code" (401 TWO_FACTOR_REQUIRED with a ticket). */
export const needsSecondFactor = (data) => data?.code === 'TWO_FACTOR_REQUIRED' && typeof data.ticket === 'string' && data.ticket !== '';

/** The second step can only start over with name and password (ticket gone, expired or used up). */
export const secondFactorExpired = (data) => data?.code === 'TWO_FACTOR_EXPIRED';

/** Digits only, at most six: what the app code field keeps of the typed or pasted text ("482 913" → "482913"). */
export const appCodeInput = (value) => String(value ?? '').replace(/\D/g, '').slice(0, APP_CODE_DIGITS);

/** A complete app code: six digits. */
export const isFullAppCode = (value) => new RegExp(`^\\d{${APP_CODE_DIGITS}}$`).test(String(value ?? ''));

/**
 * Recovery code as typed: letters and digits upper-cased, everything else dropped, the dash put back after five
 * characters ("hvuen 8wsxv" → "HVUEN-8WSXV"). The server ignores case and dash too.
 */
export function recoveryCodeInput(value) {
  const plain = String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
  return plain.length > 5 ? `${plain.slice(0, 5)}-${plain.slice(5)}` : plain;
}

/** The key for typing it into an app by hand, in groups of four ("JBSW Y3DP …"). */
export const groupedSecret = (secret) => String(secret ?? '').replace(/\s+/g, '').match(/.{1,4}/g)?.join(' ') ?? '';

/** The ten recovery codes as a text file (one per line), with what they are for. */
export function recoveryCodesText(codes, { username = '', server = '', date = new Date() } = {}) {
  const head = [
    t('Manga Shelf – Wiederherstellungscodes'),
    username ? t('Konto: {username}', { username }) : null,
    server ? t('Server: {server}', { server }) : null,
    t('Erstellt: {date}', { date: date.toISOString().slice(0, 10) }),
    '',
    t('Jeder Code geht genau einmal. Mit einem Code meldest du dich an, wenn die Authenticator-App fehlt.'),
    ''
  ].filter((line) => line !== null);
  return `${[...head, ...codes].join('\n')}\n`;
}

/** File name for the saved codes, with the account in it ("manga-shelf-recovery-codes-max.txt"). */
export function recoveryCodesFileName(username = '') {
  const safe = String(username).normalize('NFKD').replace(/[^\w-]+/g, '').toLowerCase();
  return `manga-shelf-recovery-codes${safe ? `-${safe}` : ''}.txt`;
}

/** Saves the text as a file (the app shells turn the object URL into a download). */
export function saveTextFile(text, filename, doc = globalThis.document) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const a = doc.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  doc.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/**
 * A phone (touch first, small screen): there the QR code cannot be scanned with the same device, so the setup offers
 * the otpauth link that opens the authenticator app instead.
 */
export function isPhoneLike(win = globalThis.window) {
  if (!win?.matchMedia) return false;
  try {
    return win.matchMedia('(pointer: coarse)').matches && win.matchMedia('(max-width: 767px)').matches;
  } catch (_) {
    return false;
  }
}
