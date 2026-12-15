// Setup, login, session and user-management routes.
const express = require('express');
const { foldUsername, findUserByName } = require('../core/lib/usernames');
const router = express.Router();
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const pkg = require('../package.json');
const { db, hasAdmin, runTransaction, getInstanceId, createCtx } = require('../db');
const {
    AUTH_ERRORS,
    signSessionToken,
    bumpSessionVersion,
    endSession,
    tokenFromRequest,
    sameUsername,
    confirmCurrentPassword,
    setAuthCookie,
    clearAuthCookie,
    requireAuth,
    requireAdmin,
    requireEditor
} = require('../middleware/auth');
const { loginLimiter, logoutLimiter, setupLimiter, passwordChangeLimiter, loginGuard, accountKey, clientIp } = require('../middleware/rateLimit');
const log = require('../utils/logger').child('auth');
const { config, normalizeSetupToken } = require('../utils/config');
const { HttpError, msg, badRequest, notFound, sendError } = require('../utils/httpError');
const { addOwner, purchaseDateFromRemainingOwners, syncStatusWithOwners } = require('../utils/owners');
const { revokeFeedTokens } = require('../core/handlers/radar');
const listSync = require('../core/anime/listSync');
const { parseProfileBody, saveProfile, readProfile } = require('../core/lib/locales');
const access = require('../core/lib/access');
const sessions = require('../services/sessions');
const twoFactor = require('../services/twoFactor');

const ROLES = ['admin', 'editor', 'visitor', 'guest'];
const ROLE_ERROR = msg('Ungültige Rolle (erlaubt: {allowed})', { allowed: ROLES.join(', ') });
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 72; // bcrypt ignores everything beyond 72 bytes
const passwordError = (pw) => {
    if (typeof pw !== 'string' || pw.length < MIN_PASSWORD_LENGTH) {
        return msg('Passwort muss mindestens {min} Zeichen lang sein', { min: MIN_PASSWORD_LENGTH });
    }
    if (Buffer.byteLength(pw) > MAX_PASSWORD_LENGTH) {
        return msg('Passwort darf höchstens {max} Bytes lang sein', { max: MAX_PASSWORD_LENGTH });
    }
    return null;
};

// --- SYSTEM & VERSION ---
router.get('/version', (req, res) => {
    res.json({ version: pkg.version });
});

// --- SETUP & AUTH ---
router.get('/setup/status', (req, res) => {
    res.json({ needsSetup: !hasAdmin(), version: pkg.version });
});

const MAX_USERNAME_LENGTH = 64;
// ',' and '|' separate owner names in the CSV exchange
// eslint-disable-next-line no-control-regex
const USERNAME_FORBIDDEN = /[,|\u0000-\u001f\u007f-\u009f]/;
const usernameError = (cleanUsername) => {
    if (cleanUsername.length > MAX_USERNAME_LENGTH) return msg('Benutzername ist zu lang (maximal {max} Zeichen)', { max: MAX_USERNAME_LENGTH });
    if (USERNAME_FORBIDDEN.test(cleanUsername)) return 'Benutzername darf weder Komma, senkrechten Strich (|) noch Steuerzeichen enthalten';
    return null;
};
// First-run code: whoever reaches a fresh public instance first must not become its admin. SETUP_TOKEN (normalised and
// length-checked in utils/config.js) overrides the generated code, which only lives in memory; index.js prints it.
const SETUP_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
let generatedSetupToken = null;

function generateSetupToken() {
    const chars = Array.from({ length: 16 }, () => SETUP_CODE_ALPHABET[crypto.randomInt(SETUP_CODE_ALPHABET.length)]);
    return chars.join('').match(/.{4}/g).join('-');
}

function currentSetupToken() {
    const configured = config.setupToken;
    if (configured) return configured;
    if (!generatedSetupToken) generatedSetupToken = generateSetupToken();
    return generatedSetupToken;
}

function setupTokenMatches(candidate) {
    if (typeof candidate !== 'string') return false;
    const given = normalizeSetupToken(candidate);
    if (!given) return false;
    const digest = (v) => crypto.createHash('sha256').update(v).digest();
    return crypto.timingSafeEqual(digest(given), digest(normalizeSetupToken(currentSetupToken())));
}

/** Startup banner line while no admin exists (null afterwards). */
function setupNotice() {
    if (hasAdmin()) return null;
    if (config.setupToken) return 'Ersteinrichtung: Einrichtungscode ist der Wert von SETUP_TOKEN';
    return `Ersteinrichtung: Einrichtungscode für das erste Admin-Konto: ${currentSetupToken()}`;
}

if (!hasAdmin()) currentSetupToken();

// App clients (X-Client: app, or a request made with a bearer token) also get the session token in the body; the
// cookie is set for every client.
const wantsTokenInBody = (req) => String(req.get('X-Client') || '').trim().toLowerCase() === 'app'
    || req.body?.client === 'app' || req.authScheme === 'bearer';

/** Signs a session for `user`, sets the cookie and returns the body fields ({ token } for app clients). */
function issueSession(req, res, user) {
    const token = signSessionToken(user, req);
    setAuthCookie(req, res, token);
    return wantsTokenInBody(req) ? { token } : {};
}

const SETUP_TOKEN_INVALID = 'Einrichtungscode fehlt oder ist falsch. Er steht in der Server-Konsole beim Start (oder in SETUP_TOKEN).';
const adminExists = (res) => sendError(res, 400, AUTH_ERRORS.ADMIN_EXISTS, 'ADMIN_EXISTS');
const isUniqueViolation = (err) => err && (err.code === 'SQLITE_CONSTRAINT_UNIQUE' || err.errcode === 2067 || /UNIQUE constraint failed/i.test(err.message || ''));

router.post('/setup', setupLimiter, async (req, res) => {
    if (hasAdmin()) return adminExists(res);
    const { username, password, setup_token: setupToken } = req.body || {};
    if (!setupTokenMatches(setupToken)) {
        throw new HttpError(403, SETUP_TOKEN_INVALID, 'SETUP_TOKEN_INVALID');
    }
    if (typeof username !== 'string' || !username.trim() || typeof password !== 'string') {
        throw badRequest('Benutzername und Passwort sind erforderlich');
    }
    const pwErr = passwordError(password);
    if (pwErr) throw badRequest(pwErr);

    const cleanUsername = username.trim().normalize('NFC');
    const nameErr = usernameError(cleanUsername);
    if (nameErr) throw badRequest(nameErr);
    const hash = await bcrypt.hash(password, 10);

    // Re-check right before the (synchronous) insert so two concurrent setups cannot both create an admin
    if (hasAdmin()) return adminExists(res);
    const result = db.prepare('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)').run(cleanUsername, hash, 'admin');
    const newUserId = Number(result.lastInsertRowid);
    generatedSetupToken = null;
    access.ensureMembership(createCtx({ user: { id: newUserId, username: cleanUsername, role: 'admin' } }));

    const session = issueSession(req, res, { id: newUserId, username: cleanUsername, role: 'admin', password_changed_at: null });
    res.json({ success: true, user: { id: newUserId, username: cleanUsername, role: 'admin' }, ...session });
});

// Pre-computed hash so unknown usernames cost the same time as wrong passwords (no user enumeration by timing)
const DUMMY_HASH = bcrypt.hashSync('manga-shelf-dummy-password', 10);

const tooManyLoginFailures = (res, retryAfter) => {
    res.setHeader('Retry-After', retryAfter);
    return sendError(res, 429, 'Zu viele fehlgeschlagene Anmeldeversuche für diesen Benutzer. Bitte in einigen Minuten erneut versuchen.', 'TOO_MANY_ATTEMPTS');
};

router.post('/auth/login', async (req, res) => {
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
        throw badRequest('Bitte Benutzername und Passwort eingeben');
    }
    const account = accountKey(username);
    const ip = clientIp(req);
    const lock = loginGuard.check(account, ip);
    if (lock.locked) return tooManyLoginFailures(res, lock.retryAfter);
    if (loginLimiter.consume(req, res, { exempt: loginGuard.knows(account, ip) })) return;
    // Counted before the await so parallel guesses cannot all pass the check; a success clears it again
    loginGuard.attempt(account, ip);

    // "Max" and "max" are the same account; an exact match wins if old data has both
    // as typed or in NFC (new accounts are stored in NFC; an older one keeps the form it was created with). Written as
    // IN, not as two NOCASE equalities joined by OR: SQLite 3.47 (Node 22.13) turns that OR into a case-sensitive lookup
    // (core/lib/usernames.js: "JÖRG" finds "Jörg" too; COLLATE NOCASE alone folds ASCII only)
    const user = findUserByName(db, username);
    const valid = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
    if (!user || !valid) throw new HttpError(401, 'Ungültige Anmeldedaten', 'INVALID_CREDENTIALS');

    // Second factor on: the password was right, but there is no session yet. The attempt stays counted until the code
    // is right too (POST /auth/login/second-factor). An app too old for this shows the text and stays signed out.
    if (twoFactor.isEnabled(db, user.id)) {
        log.info('Passwort richtig, zweiter Faktor gefragt', { user: user.username, ip });
        return sendError(res, 401, TWO_FACTOR_REQUIRED, 'TWO_FACTOR_REQUIRED', { ticket: twoFactor.signTicket(user), expires_in: twoFactor.TICKET_SECONDS });
    }
    loginGuard.succeeded(account, ip);
    loginLimiter.refund(req);

    // Signed with the session version read together with the hash: a reset during the compare ends this session
    const session = issueSession(req, res, user);
    res.json({ success: true, user: { id: user.id, username: user.username, role: user.role }, ...session });
});

const TWO_FACTOR_REQUIRED = 'Für dieses Konto ist die Anmeldung mit zweitem Faktor eingeschaltet. Diese App-Version kann den Code noch nicht abfragen – bitte die App aktualisieren.';
const TWO_FACTOR_TEXTS = {
    TWO_FACTOR_EXPIRED: 'Die Anmeldung ist abgelaufen. Bitte Benutzername und Passwort noch einmal eingeben.',
    TWO_FACTOR_INVALID: 'Der Code stimmt nicht.',
    TWO_FACTOR_USED: 'Dieser Code wurde schon benutzt. Bitte auf den nächsten Code der App warten.',
    TWO_FACTOR_UNREADABLE: 'Der Code aus der App lässt sich auf diesem Server nicht mehr prüfen (zum Beispiel nach einem Backup von einem anderen Server). Bitte einen Wiederherstellungscode verwenden.',
    TWO_FACTOR_MISSING: 'Bitte den Code eingeben.'
};
const REASON_CODES = { invalid: 'TWO_FACTOR_INVALID', used: 'TWO_FACTOR_USED', unreadable: 'TWO_FACTOR_UNREADABLE', off: 'TWO_FACTOR_INVALID' };
const codeRefused = (reason) => {
    const code = REASON_CODES[reason] || 'TWO_FACTOR_INVALID';
    return { code, error: TWO_FACTOR_TEXTS[code] };
};

// Second step of a sign-in with the second factor on: the ticket of the first step plus a code from the app or a
// recovery code. Wrong codes count toward the same lock as wrong passwords; a ticket takes at most 5 tries.
router.post('/auth/login/second-factor', async (req, res) => {
    const { ticket, code } = req.body || {};
    if (typeof code !== 'string' || !code.trim()) throw badRequest(TWO_FACTOR_TEXTS.TWO_FACTOR_MISSING, 'TWO_FACTOR_MISSING');
    const expired = () => sendError(res, 401, TWO_FACTOR_TEXTS.TWO_FACTOR_EXPIRED, 'TWO_FACTOR_EXPIRED');
    const decoded = twoFactor.takeTicketTry(ticket);
    if (!decoded) return expired();
    const account = accountKey(decoded.username);
    const ip = clientIp(req);
    const lock = loginGuard.check(account, ip);
    if (lock.locked) return tooManyLoginFailures(res, lock.retryAfter);
    loginGuard.attempt(account, ip);

    const current = () => {
        const row = db.prepare('SELECT id, username, role, password_changed_at FROM users WHERE id = ?').get(decoded.id);
        return row && sameUsername(row.username, decoded.username) && (row.password_changed_at || 0) === decoded.pv ? row : null;
    };
    if (!current()) return expired();
    const result = await twoFactor.verifyCode(db, decoded.id, code.trim());
    if (!result.ok) {
        if (result.reason === 'off') return expired();
        const refused = codeRefused(result.reason);
        log.warn('Zweiter Faktor abgelehnt', { user: decoded.username, ip, reason: result.reason });
        return sendError(res, 401, refused.error, refused.code, { tries_left: twoFactor.triesLeft(decoded.jti) });
    }
    // read again after the await: a password change or a restore in between ends this sign-in
    const user = current();
    if (!user) return expired();
    twoFactor.useTicket(decoded.jti);
    loginGuard.succeeded(account, ip);
    loginLimiter.refund(req);
    log.info('Anmeldung mit zweitem Faktor', { user: user.username, ip, method: result.method });
    const session = issueSession(req, res, user);
    res.json({
        success: true,
        user: { id: user.id, username: user.username, role: user.role },
        method: result.method,
        ...(result.method === 'recovery' ? { recovery_left: result.recovery_left } : {}),
        ...session
    });
});

// --- own second factor (Einstellungen → Konto) ---

const TWO_FACTOR_SETUP_TEXTS = {
    ALREADY_ON: 'Der zweite Faktor ist schon eingeschaltet.',
    NO_SETUP: 'Bitte das Einschalten neu beginnen.',
    SETUP_EXPIRED: 'Das Einschalten hat zu lange gedauert. Bitte neu beginnen.',
    INVALID: 'Der Code stimmt nicht. Stimmt die Uhrzeit auf dem Handy?',
    OFF: 'Der zweite Faktor ist nicht eingeschaltet.'
};
const setupError = (err) => {
    if (!(err instanceof twoFactor.TwoFactorError)) return err;
    const status = err.code === 'INVALID' ? 400 : 409;
    return new HttpError(status, TWO_FACTOR_SETUP_TEXTS[err.code], `TWO_FACTOR_${err.code}`);
};

/** A code of the caller under the sign-in lock (wrong codes count like wrong passwords); throws 400/403/429. */
async function confirmOwnCode(req, res, code) {
    if (typeof code !== 'string' || !code.trim()) throw badRequest(TWO_FACTOR_TEXTS.TWO_FACTOR_MISSING, 'TWO_FACTOR_MISSING');
    const account = accountKey(req.user.username);
    const ip = clientIp(req);
    const state = loginGuard.check(account, ip);
    if (state.locked) {
        res.setHeader('Retry-After', state.retryAfter);
        throw new HttpError(429, 'Zu viele fehlgeschlagene Anmeldeversuche für diesen Benutzer. Bitte in einigen Minuten erneut versuchen.', 'TOO_MANY_ATTEMPTS');
    }
    loginGuard.attempt(account, ip);
    const result = await twoFactor.verifyCode(db, req.user.id, code.trim());
    if (!result.ok) {
        if (result.reason === 'off') throw new HttpError(409, TWO_FACTOR_SETUP_TEXTS.OFF, 'TWO_FACTOR_OFF');
        const refused = codeRefused(result.reason);
        throw new HttpError(403, refused.error, refused.code);
    }
    loginGuard.succeeded(account, ip);
    return result;
}

router.get('/auth/two-factor', requireAuth, (req, res) => {
    res.json(twoFactor.status(db, req.user.id));
});

// Step 1 → 2 of "Einschalten": the current password, then a new key for the app (QR code / link / text)
router.post('/auth/two-factor/setup', requireAuth, passwordChangeLimiter, async (req, res) => {
    const user = await confirmCurrentPassword(req, res, req.body?.current_password);
    try {
        res.json(twoFactor.startSetup(db, user));
    } catch (err) {
        throw setupError(err);
    }
});

// Step 2 → 3: the first code turns it on; the answer holds the ten recovery codes, shown only this once
router.post('/auth/two-factor/enable', requireAuth, passwordChangeLimiter, async (req, res) => {
    const { code } = req.body || {};
    if (typeof code !== 'string' || !code.trim()) throw badRequest(TWO_FACTOR_TEXTS.TWO_FACTOR_MISSING, 'TWO_FACTOR_MISSING');
    let result;
    try {
        result = await twoFactor.confirmSetup(db, runTransaction, req.user.id, code.trim());
    } catch (err) {
        throw setupError(err);
    }
    log.info('Zweiter Faktor eingeschaltet', { user: req.user.username, ip: clientIp(req) });
    res.json({ success: true, ...result, recovery_left: result.recovery_codes.length });
});

// "Neue Codes erzeugen": a code from the app (or a recovery code); every old recovery code stops working
router.post('/auth/two-factor/recovery-codes', requireAuth, passwordChangeLimiter, async (req, res) => {
    await confirmOwnCode(req, res, req.body?.code);
    try {
        const result = await twoFactor.renewRecoveryCodes(db, runTransaction, req.user.id);
        log.info('Neue Wiederherstellungscodes erzeugt', { user: req.user.username, ip: clientIp(req) });
        res.json({ success: true, ...result, recovery_left: result.recovery_codes.length });
    } catch (err) {
        throw setupError(err);
    }
});

// "Ausschalten": the current password and a code (app or recovery)
router.post('/auth/two-factor/disable', requireAuth, passwordChangeLimiter, async (req, res) => {
    await confirmCurrentPassword(req, res, req.body?.current_password);
    await confirmOwnCode(req, res, req.body?.code);
    twoFactor.disable(db, req.user.id);
    log.info('Zweiter Faktor ausgeschaltet', { user: req.user.username, ip: clientIp(req) });
    res.json({ success: true, ...twoFactor.status(db, req.user.id) });
});

const PASSWORD_CHANGED_MEANWHILE = 'Das Passwort wurde in der Zwischenzeit geändert. Bitte neu laden und erneut versuchen.';
const authGone = (res) => sendError(res, 401, AUTH_ERRORS.SESSION_INVALID, 'SESSION_INVALID');

// Own password: needs the current one; ends all other sessions and keeps this one logged in with a fresh token.
// Wrong current passwords count toward the same lock as failed logins (whoever guesses here already holds a session).
router.put('/auth/password', requireAuth, passwordChangeLimiter, async (req, res) => {
    const { current_password, new_password } = req.body || {};
    if (typeof current_password !== 'string' || !current_password) {
        throw badRequest('Bitte das aktuelle Passwort eingeben');
    }
    const pwErr = passwordError(new_password);
    if (pwErr) throw badRequest(pwErr);

    const user = await confirmCurrentPassword(req, res, current_password, { lock: 'passwordChange' });
    const hash = await bcrypt.hash(new_password, 10);
    // Only while the row is still this user with the hash just compared: a restore or another change may have
    // happened during the bcrypt awaits
    const outcome = runTransaction(() => {
        const version = bumpSessionVersion(user.id, hash, { username: user.username, passwordHash: user.password_hash });
        if (version !== null) {
            revokeFeedTokens(db, user.id);
            return { version };
        }
        const now = db.prepare('SELECT username FROM users WHERE id = ?').get(user.id);
        return { gone: !now || !sameUsername(now.username, user.username) };
    });
    if (outcome.gone) return authGone(res);
    if (outcome.version === undefined) throw new HttpError(409, PASSWORD_CHANGED_MEANWHILE, 'CHANGED_MEANWHILE');

    res.json({ success: true, ...issueSession(req, res, { ...user, password_changed_at: outcome.version }) });
});

// "Auf anderen Geräten abmelden": a new session version ends every session of the caller, this one continues with a
// fresh token. The password and the calendar feed addresses stay (a calendar is no signed-in device).
router.post('/auth/logout-others', requireAuth, passwordChangeLimiter, (req, res) => {
    const row = runTransaction(() => {
        if (bumpSessionVersion(req.user.id) === null) return null;
        // the other sign-ins stop their push too, like "Abmelden" of one of them (this one's moves to the new token)
        sessions.dropOthersPush(db, { userId: req.user.id, keepJti: req.sessionJti });
        return db.prepare('SELECT id, username, role, password_changed_at FROM users WHERE id = ?').get(req.user.id);
    });
    if (!row) return authGone(res);
    log.info('Andere Sitzungen beendet', { user: row.username, auth_scheme: req.authScheme, ip: clientIp(req) });
    res.json({ success: true, ...issueSession(req, res, row) });
});

// "Wo du angemeldet bist" (Konto → Geräte): the caller's sign-ins with their push subscription or app reminders, and
// push subscriptions of no live sign-in (services/sessions.js)
router.get('/auth/sessions', requireAuth, (req, res) => {
    res.json(sessions.list(db, { userId: req.user.id, currentJti: req.sessionJti }));
});

// "Abmelden" of another sign-in: its token is refused from now on, its push subscription goes. The own one: POST /auth/logout.
router.delete('/auth/sessions/:id', requireAuth, (req, res) => {
    // digits only, like every id route: "0x2" or "2.0" is no sign-in 2
    const id = access.parseId(req.params.id);
    if (!id) throw badRequest('Ungültige Anmeldung', 'SESSION_ID');
    if (!sessions.end(db, { id, userId: req.user.id, currentJti: req.sessionJti })) throw notFound('Anmeldung');
    log.info('Anmeldung auf einem anderen Gerät beendet', { user: req.user.username, ip: clientIp(req) });
    res.json({ success: true });
});

// the app says whether its release-day reminders are on (they are planned on the device; shown with the bell)
router.put('/auth/sessions/current', requireAuth, (req, res) => {
    if (typeof req.body?.reminders !== 'boolean') throw badRequest('Ungültige Auswahl', 'SESSION_REMINDERS');
    res.json({ success: true, stored: sessions.setReminders(db, { jti: req.sessionJti, userId: req.user.id, on: req.body.reminders }) });
});

// Ends this session for good (also copies of the token); works without a valid token and always clears the cookie
router.post('/auth/logout', (req, res) => {
    clearAuthCookie(res);
    if (logoutLimiter.consume(req, res)) return;
    try {
        endSession(tokenFromRequest(req));
    } catch (err) {
        log.warn('Logout: session could not be revoked:', err);
    }
    res.json({ success: true });
});

router.get('/auth/me', requireAuth, (req, res) => {
    res.json({ user: { ...req.user, ...readProfile(db, req.user.id) } });
});

// Own language settings; guests too (only their own row). locale null = follow the device.
router.put('/auth/profile', requireAuth, (req, res) => {
    const fields = parseProfileBody(req.body);
    res.json({ user: { ...req.user, ...saveProfile(db, req.user.id, fields) } });
});

// QR code "Mit App verbinden": the address this browser used plus the instance id the app checks on /api/health
router.get('/auth/connect-info', requireEditor, (req, res) => {
    const url = `${req.protocol}://${req.get('host')}`;
    const instanceId = getInstanceId();
    const params = new URLSearchParams({ url, name: 'Manga Shelf', ...(instanceId ? { id: instanceId } : {}) });
    res.set('Cache-Control', 'no-store');
    res.json({ url, name: 'Manga Shelf', instance_id: instanceId, link: `manga-shelf://connect?${params}` });
});

// --- USER MANAGEMENT (Admin only) ---
const auditFields = (req) => ({ admin: req.user.username, auth_scheme: req.authScheme, ip: clientIp(req) });

/**
 * Whether an account of that name exists, ignoring case in every alphabet ("Ärik" and "ärik", which COLLATE NOCASE and
 * the unique index keep apart) and the Unicode form (NFKC). Accounts are few, so all names are compared here.
 */
function usernameInUse(name) {
    const folded = foldUsername(name);
    return db.prepare('SELECT username FROM users').all().some(u => foldUsername(u.username) === folded);
}

router.get('/users', requireAdmin, (req, res) => {
    const users = db.prepare('SELECT id, username, role, created_at FROM users ORDER BY id ASC').all();
    const withSecondFactor = twoFactor.enabledUserIds(db);
    res.json(users.map(u => ({ ...u, two_factor: withSecondFactor.has(u.id) })));
});

// "Zweiten Faktor zurücksetzen" (user management): another account lost its phone and its recovery codes. Needs the
// admin's current password; the own one goes through Einstellungen → Konto (or the console). Sign-ins stay.
router.post('/users/:id/two-factor/reset', requireAdmin, async (req, res) => {
    const userId = access.parseId(req.params.id);
    if (userId === req.user.id) {
        throw badRequest('Den eigenen zweiten Faktor bitte unter Einstellungen → Konto ausschalten.', 'TWO_FACTOR_OWN');
    }
    const target = db.prepare('SELECT id, username FROM users WHERE id = ?').get(userId);
    if (!target) throw notFound('Benutzer');
    await confirmCurrentPassword(req, res, req.body?.current_password);
    if (!twoFactor.disable(db, userId)) throw new HttpError(409, 'Dieses Konto hat keinen zweiten Faktor eingeschaltet.', 'TWO_FACTOR_OFF');
    log.info('Zweiter Faktor zurückgesetzt', { ...auditFields(req), user: target.username });
    res.json({ success: true, user: { id: target.id, username: target.username, two_factor: false } });
});

router.post('/users', requireAdmin, async (req, res) => {
    const { username, password, role = 'editor', current_password: currentPassword } = req.body || {};
    if (!ROLES.includes(role)) {
        throw badRequest(ROLE_ERROR);
    }
    if (typeof username !== 'string' || !username.trim()) {
        throw badRequest('Benutzername darf nicht leer sein');
    }
    const pwErr = passwordError(password);
    if (pwErr) throw badRequest(pwErr);
    const cleanUsername = username.trim().normalize('NFC');
    const nameErr = usernameError(cleanUsername);
    if (nameErr) throw badRequest(nameErr);
    const cleanRole = role;
    const shelfPlan = access.parseShelfSetup(req.body || {}, cleanRole);

    const usernameTaken = () => sendError(res, 400, 'Dieser Benutzername existiert bereits', 'USERNAME_TAKEN');
    if (usernameInUse(cleanUsername)) return usernameTaken();
    if (cleanRole === 'admin') await confirmCurrentPassword(req, res, currentPassword);

    const hash = await bcrypt.hash(password, 10);
    // Check again after the await, synchronously with the insert: a parallel create of "Max"/"max" may have won.
    // (usernameInUse also folds Umlauts and other letters; COLLATE NOCASE of the index folds ASCII only.) The shelves are set up in the same transaction: a
    // refused shelf choice (400) leaves no account behind.
    let result;
    try {
        result = runTransaction(() => {
            if (usernameInUse(cleanUsername)) return null;
            const inserted = db.prepare('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)').run(cleanUsername, hash, cleanRole);
            const created = { id: Number(inserted.lastInsertRowid), username: cleanUsername, role: cleanRole };
            access.setupUserShelf(createCtx({ user: req.user }), created, shelfPlan);
            return inserted;
        });
    } catch (err) {
        if (isUniqueViolation(err)) return usernameTaken();
        throw err;
    }
    if (!result) return usernameTaken();
    log.info('Benutzer angelegt', { ...auditFields(req), user: cleanUsername, role: cleanRole });

    res.json({
        success: true,
        user: {
            id: Number(result.lastInsertRowid),
            username: cleanUsername,
            role: cleanRole
        }
    });
});

const LAST_ADMIN_DEMOTE = 'Der letzte verbleibende Administrator kann nicht herabgestuft werden';
const USER_CHANGED_MEANWHILE = 'Der Benutzer wurde in der Zwischenzeit geändert. Bitte neu laden und erneut versuchen.';

router.put('/users/:id', requireAdmin, async (req, res) => {
    const userId = access.parseId(req.params.id);
    const { role, password, current_password: currentPassword } = req.body || {};
    const user = db.prepare('SELECT id, username, role, password_hash FROM users WHERE id = ?').get(userId);
    if (!user) throw notFound('Benutzer');

    if (role && !ROLES.includes(role)) {
        throw badRequest(ROLE_ERROR);
    }
    if (password) {
        const pwErr = passwordError(password);
        if (pwErr) throw badRequest(pwErr);
    }
    const needsPassword = userId === req.user.id || (role || user.role) === 'admin';
    if (needsPassword) await confirmCurrentPassword(req, res, currentPassword);
    const hash = password ? await bcrypt.hash(password, 10) : null;

    // Re-read and write in one synchronous step: two admins demoting each other in parallel must not both pass
    // the last-admin check while the other request waits for bcrypt. The id must still name the same person with
    // the same hash (a restore or another reset may have happened during the await).
    const outcome = runTransaction(() => {
        const caller = db.prepare('SELECT username, role FROM users WHERE id = ?').get(req.user.id);
        if (!caller || caller.role !== 'admin' || !sameUsername(caller.username, req.user.username)) return { status: 403 };
        const current = db.prepare('SELECT id, username, role, password_hash, password_changed_at FROM users WHERE id = ?').get(userId);
        if (!current) return { status: 404 };
        if (!sameUsername(current.username, user.username) || (hash && current.password_hash !== user.password_hash)) return { status: 409 };
        const newRole = role || current.role;
        if (newRole === 'admin' && !needsPassword) return { status: 409 };
        if (current.role === 'admin' && newRole !== 'admin') {
            const others = db.prepare("SELECT count(*) AS count FROM users WHERE role = 'admin' AND id != ?").get(userId);
            if (!others || others.count < 1) return { status: 400 };
        }
        const version = hash ? bumpSessionVersion(userId, hash, { username: user.username, passwordHash: user.password_hash }) : current.password_changed_at;
        if (hash && version === null) return { status: 409 };
        if (hash) revokeFeedTokens(db, userId);
        db.prepare('UPDATE users SET role = ? WHERE id = ?').run(newRole, userId);
        // the shelf roles follow the account role; a shelf that would lose its last owner refuses (rolls back) it all
        const blocked = access.reconcileShelfRoles(db, userId, current.role, newRole);
        if (blocked) {
            throw new HttpError(409, msg('Das Regal „{name}“ hätte danach keinen Verwalter mehr. Bitte dort zuerst einen anderen Verwalter bestimmen.', { name: blocked.shelf }), 'SHELF_LAST_OWNER');
        }
        listSync.onRoleChanged(createCtx(), userId, newRole);
        return { status: 200, previousRole: current.role, user: { id: current.id, username: current.username, role: newRole, password_changed_at: version } };
    });
    if (outcome.status === 403) return sendError(res, 403, AUTH_ERRORS.FORBIDDEN, 'FORBIDDEN');
    if (outcome.status === 404) throw notFound('Benutzer');
    if (outcome.status === 409) throw new HttpError(409, USER_CHANGED_MEANWHILE, 'CHANGED_MEANWHILE');
    if (outcome.status === 400) throw badRequest(LAST_ADMIN_DEMOTE);

    const updated = outcome.user;
    if (hash || updated.role !== outcome.previousRole) {
        log.info('Benutzer geändert', {
            ...auditFields(req),
            user: updated.username,
            role: updated.role,
            previous_role: outcome.previousRole,
            password_reset: Boolean(hash)
        });
    }
    let session = {};
    if (hash) {
        loginGuard.clear(accountKey(updated.username));
        // Own password reset here ends the other sessions, not this one
        if (userId === req.user.id) session = issueSession(req, res, updated);
    }
    res.json({ success: true, user: { id: userId, username: updated.username, role: updated.role }, ...session });
});

router.delete('/users/:id', requireAdmin, (req, res) => {
    const userId = access.parseId(req.params.id);
    if (userId === req.user.id) {
        throw badRequest('Du kannst dein eigenes Administratorkonto nicht löschen');
    }
    const user = db.prepare('SELECT id, role FROM users WHERE id = ?').get(userId);
    if (!user) {
        throw notFound('Benutzer');
    }

    // Defensive: the caller is an admin and cannot delete itself, so another admin always remains today
    if (user.role === 'admin') {
        const adminCountRow = db.prepare("SELECT count(*) as count FROM users WHERE role = 'admin'").get();
        if (adminCountRow && adminCountRow.count <= 1) {
            throw badRequest('Der letzte verbleibende Administrator kann nicht gelöscht werden');
        }
    }

    // reading marks and chapter progress go with the user (also by ON DELETE CASCADE); mangas/animes.updated_by are cleared first
    runTransaction(() => {
        // Shelves the user was the last owner of (owners that can act: admin or editor accounts) go to another member
        // who can, else to the deleting admin, otherwise their series would stay behind in a shelf nobody can open.
        // Empty shelves nobody else uses go.
        const orphaned = db.prepare(`
            SELECT s.id, s.is_default,
                   (SELECT count(*) FROM mangas m WHERE m.shelf_id = s.id) AS series,
                   (SELECT count(*) FROM trash t WHERE t.shelf_id = s.id) AS trashed,
                   (SELECT count(*) FROM shelf_members o WHERE o.shelf_id = s.id AND o.user_id != ?) AS others
            FROM shelves s
            JOIN shelf_members me ON me.shelf_id = s.id AND me.user_id = ? AND me.role = 'owner'
            WHERE NOT EXISTS (SELECT 1 FROM shelf_members x JOIN users xu ON xu.id = x.user_id
                              WHERE x.shelf_id = s.id AND x.role = 'owner' AND x.user_id != ? AND xu.role IN ('admin', 'editor'))
        `).all(userId, userId, userId);
        const successor = db.prepare(`
            SELECT m.user_id FROM shelf_members m JOIN users u ON u.id = m.user_id
            WHERE m.shelf_id = ? AND m.user_id != ? AND u.role IN ('admin', 'editor')
            ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END, m.added_at, m.user_id LIMIT 1
        `);
        for (const shelf of orphaned) {
            if (!shelf.is_default && shelf.series === 0 && shelf.trashed === 0 && shelf.others === 0) {
                db.prepare('DELETE FROM shelves WHERE id = ?').run(shelf.id);
                continue;
            }
            const heir = successor.get(shelf.id, userId)?.user_id ?? req.user.id;
            db.prepare(`
                INSERT INTO shelf_members (shelf_id, user_id, role) VALUES (?, ?, 'owner')
                ON CONFLICT (shelf_id, user_id) DO UPDATE SET role = 'owner'
            `).run(shelf.id, heir);
        }
        db.prepare(`
            UPDATE shelves SET owner_user_id = (SELECT o.user_id FROM shelf_members o JOIN users ou ON ou.id = o.user_id
                                                WHERE o.shelf_id = shelves.id AND o.role = 'owner' AND o.user_id != ?
                                                ORDER BY ou.role IN ('admin', 'editor') DESC, o.added_at, o.user_id LIMIT 1)
            WHERE owner_user_id = ?
        `).run(userId, userId);

        const shared = db.prepare(`
            SELECT volume_id FROM volume_owners
            WHERE user_id = ? AND volume_id IN (SELECT volume_id FROM volume_owners WHERE user_id != ?)
        `).all(userId, userId).map(r => r.volume_id);
        db.prepare('DELETE FROM volume_reads WHERE user_id = ?').run(userId);
        db.prepare('DELETE FROM chapter_progress WHERE user_id = ?').run(userId);
        // A volume only this user owned goes to a member of its shelf (an owner first, the deleting admin only as a
        // member), so the collection does not shrink; without anyone left there it becomes "Fehlt"
        const sole = db.prepare(`
            SELECT vo.volume_id, vo.price, vo.purchase_date, vo.condition, m.shelf_id FROM volume_owners vo
            JOIN volumes v ON v.id = vo.volume_id JOIN mangas m ON m.id = v.manga_id
            WHERE vo.user_id = ? AND NOT EXISTS (SELECT 1 FROM volume_owners o WHERE o.volume_id = vo.volume_id AND o.user_id != ?)
        `).all(userId, userId);
        const heirOf = db.prepare(`
            SELECT m.user_id FROM shelf_members m JOIN users u ON u.id = m.user_id
            WHERE m.shelf_id = ? AND m.user_id != ?
            ORDER BY CASE WHEN u.role IN ('visitor', 'guest') THEN 3 WHEN m.role = 'owner' THEN 0 WHEN m.role = 'editor' THEN 1 ELSE 2 END,
                     (m.user_id = ?) DESC, m.user_id
            LIMIT 1
        `);
        const ownerless = [];
        for (const row of sole) {
            const heir = heirOf.get(row.shelf_id, userId, req.user.id);
            if (heir) addOwner(db, row.volume_id, heir.user_id, row);
            else ownerless.push(row.volume_id);
        }
        db.prepare('DELETE FROM volume_copies WHERE owner_user_id = ?').run(userId);
        for (const volumeId of shared) purchaseDateFromRemainingOwners(db, volumeId);
        for (const volumeId of ownerless) syncStatusWithOwners(db, volumeId);
        db.prepare('UPDATE mangas SET updated_by = NULL WHERE updated_by = ?').run(userId);
        db.prepare('UPDATE volumes SET updated_by = NULL WHERE updated_by = ?').run(userId);
        // anime progress and API keys go with the user (ON DELETE CASCADE)
        db.prepare('UPDATE animes SET updated_by = NULL WHERE updated_by = ?').run(userId);
        revokeFeedTokens(db, userId);
        db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    });
    res.json({ success: true });
});

module.exports = router;
module.exports.setupNotice = setupNotice;
module.exports.setupTokenMatches = setupTokenMatches;
