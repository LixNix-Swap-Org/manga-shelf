// Sign-in with a second factor (migration 74, Einstellungen → Konto): a code app (TOTP, utils/totp.js) plus ten
// single-use recovery codes. The TOTP key is sealed with secret.key (utils/secretBox.js), so a database copy alone does
// not reveal it; after a restore on a server with another secret.key only the recovery codes still work. Recovery codes
// are stored as scrypt hashes with one salt per account, so they survive such a restore.
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const totp = require('../utils/totp');
const secretBox = require('../utils/secretBox');

const PENDING_MS = 15 * 60 * 1000;
const RECOVERY_COUNT = 10;
const RECOVERY_LOW = 2;
const RECOVERY_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const RECOVERY_LENGTH = 10;
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const TICKET_SECONDS = 5 * 60;
const TICKET_TRIES = 5;
const MAX_TICKETS = 5000;
const TICKET_PURPOSE = 'second-factor';
const ISSUER = 'Manga Shelf';

// --- recovery codes ---

const newRecoveryCode = () => {
    const chars = Array.from({ length: RECOVERY_LENGTH }, () => RECOVERY_ALPHABET[crypto.randomInt(RECOVERY_ALPHABET.length)]);
    return `${chars.slice(0, 5).join('')}-${chars.slice(5).join('')}`;
};

/** "k7qm2 xw9tb" → "K7QM2XW9TB"; null when it cannot be a recovery code. */
function cleanRecoveryCode(input) {
    if (typeof input !== 'string') return null;
    const clean = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (clean.length !== RECOVERY_LENGTH) return null;
    return [...clean].every(ch => RECOVERY_ALPHABET.includes(ch)) ? clean : null;
}

const scrypt = (text, salt) => new Promise((resolve, reject) => {
    crypto.scrypt(text, Buffer.from(salt, 'base64'), 32, SCRYPT, (err, key) => (err ? reject(err) : resolve(key.toString('base64'))));
});

/** Ten fresh codes with their hashes (computed before any write, so the caller can write in one synchronous step). */
async function makeRecoveryCodes() {
    const salt = crypto.randomBytes(16).toString('base64');
    const codes = Array.from({ length: RECOVERY_COUNT }, newRecoveryCode);
    const hashes = await Promise.all(codes.map(code => scrypt(cleanRecoveryCode(code), salt)));
    return { salt, codes, hashes };
}

function storeRecoveryCodes(db, userId, { salt, hashes }, now) {
    db.prepare('DELETE FROM user_recovery_codes WHERE user_id = ?').run(userId);
    const insert = db.prepare('INSERT INTO user_recovery_codes (user_id, code_hash, created_at) VALUES (?, ?, ?)');
    for (const hash of hashes) insert.run(userId, hash, now);
    db.prepare('UPDATE user_totp SET recovery_salt = ? WHERE user_id = ?').run(salt, userId);
}

const recoveryLeft = (db, userId) => db.prepare('SELECT count(*) AS n FROM user_recovery_codes WHERE user_id = ? AND used_at IS NULL').get(userId).n;

// --- state ---

const rowOf = (db, userId) => db.prepare('SELECT user_id, secret, enabled_at, pending_at, last_step, recovery_salt FROM user_totp WHERE user_id = ?').get(userId);

function readSecret(row) {
    try {
        return secretBox.openForServer(row.secret);
    } catch (err) {
        if (err instanceof secretBox.SecretBoxError) return null;
        throw err;
    }
}

const isEnabled = (db, userId) => Boolean(db.prepare('SELECT 1 FROM user_totp WHERE user_id = ? AND enabled_at IS NOT NULL').get(userId));

/** Ids of the accounts with the second factor on (user management). */
const enabledUserIds = (db) => new Set(db.prepare('SELECT user_id FROM user_totp WHERE enabled_at IS NOT NULL').all().map(r => r.user_id));

/** GET /auth/two-factor: { enabled, enabled_at, recovery_left, recovery_total, recovery_low, app_code_works }. */
function status(db, userId) {
    const row = rowOf(db, userId);
    if (!row || row.enabled_at === null) {
        return { enabled: false, enabled_at: null, recovery_left: 0, recovery_total: RECOVERY_COUNT, recovery_low: false, app_code_works: false };
    }
    const left = recoveryLeft(db, userId);
    return {
        enabled: true,
        enabled_at: row.enabled_at,
        recovery_left: left,
        recovery_total: RECOVERY_COUNT,
        recovery_low: left <= RECOVERY_LOW,
        app_code_works: readSecret(row) !== null
    };
}

class TwoFactorError extends Error {
    constructor(code) {
        super(code);
        this.name = 'TwoFactorError';
        this.code = code;
    }
}

/** Step 2 of "Einschalten": a new key, kept as pending for 15 minutes; refused while the second factor is on. */
function startSetup(db, user, now = Date.now()) {
    const row = rowOf(db, user.id);
    if (row && row.enabled_at !== null) throw new TwoFactorError('ALREADY_ON');
    const secret = totp.generateSecret();
    db.prepare(`
        INSERT INTO user_totp (user_id, secret, enabled_at, pending_at, last_step, recovery_salt) VALUES (?, ?, NULL, ?, NULL, NULL)
        ON CONFLICT (user_id) DO UPDATE SET secret = excluded.secret, enabled_at = NULL, pending_at = excluded.pending_at,
            last_step = NULL, recovery_salt = NULL
    `).run(user.id, secretBox.sealForServer(secret), now);
    db.prepare('DELETE FROM user_recovery_codes WHERE user_id = ?').run(user.id);
    return { secret, otpauth_url: totp.otpauthUrl({ secret, account: user.username, issuer: ISSUER }), issuer: ISSUER, account: user.username };
}

/**
 * Step 2 → 3: the first code from the app turns the second factor on and makes the recovery codes. `runTransaction`
 * wraps the synchronous write after the hashes are ready. Throws TwoFactorError NO_SETUP, SETUP_EXPIRED or INVALID.
 */
async function confirmSetup(db, runTransaction, userId, code, now = Date.now()) {
    const row = rowOf(db, userId);
    if (!row) throw new TwoFactorError('NO_SETUP');
    if (row.enabled_at !== null) throw new TwoFactorError('ALREADY_ON');
    if (!row.pending_at || now - row.pending_at > PENDING_MS) throw new TwoFactorError('SETUP_EXPIRED');
    const secret = readSecret(row);
    if (secret === null) throw new TwoFactorError('SETUP_EXPIRED');
    const step = totp.matchStep(secret, code, { ms: now });
    if (step === null) throw new TwoFactorError('INVALID');
    const recovery = await makeRecoveryCodes();
    const done = runTransaction(() => {
        const changed = db.prepare('UPDATE user_totp SET enabled_at = ?, pending_at = NULL, last_step = ? WHERE user_id = ? AND secret = ? AND enabled_at IS NULL')
            .run(now, step, userId, row.secret).changes;
        if (!changed) return false;
        storeRecoveryCodes(db, userId, recovery, now);
        return true;
    });
    if (!done) throw new TwoFactorError('SETUP_EXPIRED');
    return { recovery_codes: recovery.codes, enabled_at: now };
}

/**
 * Checks a code of an account with the second factor on: six digits against the app (each 30 s step once), anything
 * else as a recovery code (each once). → { ok: true, method, recovery_left } or { ok: false, reason } with reason
 * 'off' (no second factor), 'unreadable' (the app key was sealed with another secret.key), 'used' or 'invalid'.
 */
async function verifyCode(db, userId, code, now = Date.now()) {
    const row = rowOf(db, userId);
    if (!row || row.enabled_at === null) return { ok: false, reason: 'off' };
    const digits = totp.cleanCode(code);
    if (digits) {
        const secret = readSecret(row);
        if (secret === null) return { ok: false, reason: 'unreadable' };
        const step = totp.matchStep(secret, digits, { ms: now });
        if (step === null) return { ok: false, reason: 'invalid' };
        const taken = db.prepare('UPDATE user_totp SET last_step = ? WHERE user_id = ? AND enabled_at IS NOT NULL AND (last_step IS NULL OR last_step < ?)')
            .run(step, userId, step).changes;
        if (!taken) return { ok: false, reason: 'used' };
        return { ok: true, method: 'app', recovery_left: recoveryLeft(db, userId) };
    }
    const clean = cleanRecoveryCode(typeof code === 'string' ? code : '');
    if (!clean || !row.recovery_salt) return { ok: false, reason: 'invalid' };
    const hash = Buffer.from(await scrypt(clean, row.recovery_salt), 'base64');
    // read again after the await: the codes may have been replaced meanwhile
    const rows = db.prepare('SELECT id, code_hash FROM user_recovery_codes WHERE user_id = ? AND used_at IS NULL').all(userId);
    let match = null;
    for (const r of rows) {
        const stored = Buffer.from(r.code_hash, 'base64');
        if (stored.length === hash.length && crypto.timingSafeEqual(stored, hash) && match === null) match = r.id;
    }
    if (match === null) return { ok: false, reason: 'invalid' };
    if (!db.prepare('UPDATE user_recovery_codes SET used_at = ? WHERE id = ? AND used_at IS NULL').run(now, match).changes) {
        return { ok: false, reason: 'used' };
    }
    return { ok: true, method: 'recovery', recovery_left: recoveryLeft(db, userId) };
}

/** "Neue Codes erzeugen": ten new codes, every old one stops working. */
async function renewRecoveryCodes(db, runTransaction, userId, now = Date.now()) {
    const recovery = await makeRecoveryCodes();
    const done = runTransaction(() => {
        if (!isEnabled(db, userId)) return false;
        storeRecoveryCodes(db, userId, recovery, now);
        return true;
    });
    if (!done) throw new TwoFactorError('OFF');
    return { recovery_codes: recovery.codes };
}

/** Turns it off (own "Ausschalten", the admin reset, the console); true when there was something to remove. */
function disable(db, userId) {
    const removed = db.prepare('DELETE FROM user_totp WHERE user_id = ?').run(userId).changes;
    db.prepare('DELETE FROM user_recovery_codes WHERE user_id = ?').run(userId);
    return removed > 0;
}

// --- the ticket between password and code ---

// Signed with a key of its own (derived from the session secret), so a ticket is never a session token.
let ticketKeyCache = null;
function ticketKey() {
    const secret = require('../middleware/auth').JWT_SECRET;
    if (!ticketKeyCache || ticketKeyCache.secret !== secret) {
        const key = Buffer.from(crypto.hkdfSync('sha256', Buffer.from(secret, 'utf8'), Buffer.alloc(0), 'manga-shelf/second-factor-ticket', 32));
        ticketKeyCache = { secret, key };
    }
    return ticketKeyCache.key;
}

// tries per ticket (jti → { tries, exp }); a used ticket stays in until it expires, so it cannot be taken twice
const tickets = new Map();

function sweepTickets(nowS) {
    for (const [jti, entry] of tickets) if (entry.exp <= nowS) tickets.delete(jti);
    while (tickets.size > MAX_TICKETS) tickets.delete(tickets.keys().next().value);
}

/** The ticket of a sign-in whose password was right; valid 5 minutes, bound to the session version. */
function signTicket(user) {
    return jwt.sign({ id: user.id, username: user.username, pv: user.password_changed_at || 0, purpose: TICKET_PURPOSE }, ticketKey(),
        { expiresIn: TICKET_SECONDS, jwtid: crypto.randomUUID(), algorithm: 'HS256' });
}

/**
 * The decoded ticket when it may take one more try (counted here, before any await), else null: wrong, expired, used,
 * or out of tries.
 */
function takeTicketTry(token, nowMs = Date.now()) {
    if (typeof token !== 'string' || !token || token.length > 2000) return null;
    let decoded;
    try {
        decoded = jwt.verify(token, ticketKey(), { algorithms: ['HS256'] });
    } catch (e) {
        return null;
    }
    if (decoded.purpose !== TICKET_PURPOSE || typeof decoded.jti !== 'string' || typeof decoded.id !== 'number') return null;
    const nowS = Math.floor(nowMs / 1000);
    sweepTickets(nowS);
    const entry = tickets.get(decoded.jti) || { tries: 0, used: false, exp: decoded.exp };
    if (entry.used || entry.tries >= TICKET_TRIES) return null;
    entry.tries += 1;
    tickets.set(decoded.jti, entry);
    return decoded;
}

function useTicket(jti) {
    const entry = tickets.get(jti);
    if (entry) entry.used = true;
}

const triesLeft = (jti) => Math.max(0, TICKET_TRIES - (tickets.get(jti)?.tries || 0));

const resetTickets = () => tickets.clear();

module.exports = {
    status,
    isEnabled,
    enabledUserIds,
    startSetup,
    confirmSetup,
    verifyCode,
    renewRecoveryCodes,
    disable,
    signTicket,
    takeTicketTry,
    useTicket,
    triesLeft,
    resetTickets,
    cleanRecoveryCode,
    TwoFactorError,
    RECOVERY_COUNT,
    RECOVERY_LOW,
    PENDING_MS,
    TICKET_SECONDS,
    TICKET_TRIES
};
