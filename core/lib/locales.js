// Language settings of a user (PUT /auth/profile on the server and in the device core).
const { badRequest, msg } = require('../errors');
const { isLanguageCode } = require('./language');

// UI languages (contract I18N-C); the frontend offers those that have a catalog
const UI_LOCALES = ['de', 'en', 'fr', 'es', 'it', 'pt-BR', 'nl', 'pl', 'ja', 'ko', 'zh-Hans', 'ru', 'tr'];

// after how many days a lent copy is listed in "Zu erledigen" (users.lent_reminder_days, migration 59)
const LENT_REMINDER_CHOICES = [14, 30, 60, 90, 180, 365];
const DEFAULT_LENT_REMINDER_DAYS = 90;
// the last app version whose "Was ist neu" the account has seen (users.whats_new_seen, migration 63)
const VERSION_PATTERN = /^\d{1,4}\.\d{1,4}\.\d{1,6}(?:-beta\.\d{1,4})?$/;

/** Canonical spelling of a supported UI locale ('EN' -> 'en', 'pt-br' -> 'pt-BR'), else null. */
function uiLocale(value) {
    if (typeof value !== 'string') return null;
    const wanted = value.trim().replace(/_/g, '-').toLowerCase();
    return UI_LOCALES.find((code) => code.toLowerCase() === wanted) || null;
}

/**
 * The changed fields of a profile body: locale (supported code, or null = follow the device) and
 * default_language (ISO 639-1). Throws 400 LOCALE_INVALID / LANGUAGE_INVALID / BAD_REQUEST.
 */
function parseProfileBody(body) {
    const out = {};
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('Ungültige Anfrage');
    if (Object.prototype.hasOwnProperty.call(body, 'locale')) {
        const raw = body.locale;
        if (raw === null || raw === '') out.locale = null;
        else {
            const locale = uiLocale(raw);
            if (!locale) throw badRequest('Unbekannte Sprache', 'LOCALE_INVALID');
            out.locale = locale;
        }
    }
    if (Object.prototype.hasOwnProperty.call(body, 'default_language')) {
        const raw = typeof body.default_language === 'string' ? body.default_language.trim().toLowerCase() : '';
        if (!isLanguageCode(raw)) throw badRequest('Ungültiger Sprachcode (zwei Buchstaben, z. B. de)', 'LANGUAGE_INVALID');
        out.default_language = raw;
    }
    if (Object.prototype.hasOwnProperty.call(body, 'default_anime_visibility')) {
        if (!['public', 'anonymous', 'private'].includes(body.default_anime_visibility)) throw badRequest('Ungültige Sichtbarkeit (public, anonymous oder private)', 'BAD_REQUEST');
        out.default_anime_visibility = body.default_anime_visibility;
    }
    if (Object.prototype.hasOwnProperty.call(body, 'share_anime_activity')) {
        if (typeof body.share_anime_activity !== 'boolean') throw badRequest('Ungültige Angabe zum Teilen der Anime-Liste (true oder false)', 'BAD_REQUEST');
        out.share_anime_activity = body.share_anime_activity ? 1 : 0;
    }
    if (Object.prototype.hasOwnProperty.call(body, 'show_todo')) {
        if (typeof body.show_todo !== 'boolean') throw badRequest('Ungültige Angabe zu „Zu erledigen“ (true oder false)', 'BAD_REQUEST');
        out.show_todo = body.show_todo ? 1 : 0;
    }
    if (Object.prototype.hasOwnProperty.call(body, 'show_new_volumes')) {
        if (typeof body.show_new_volumes !== 'boolean') throw badRequest('Ungültige Angabe zum Hinweis „Neue Bände“ (true oder false)', 'BAD_REQUEST');
        out.show_new_volumes = body.show_new_volumes ? 1 : 0;
    }
    if (Object.prototype.hasOwnProperty.call(body, 'shop_special_editions')) {
        if (typeof body.shop_special_editions !== 'boolean') throw badRequest('Ungültige Angabe zu Sonderausgaben auf der Einkaufsliste (true oder false)', 'BAD_REQUEST');
        out.shop_special_editions = body.shop_special_editions ? 1 : 0;
    }
    if (Object.prototype.hasOwnProperty.call(body, 'lent_reminder_days')) {
        if (!LENT_REMINDER_CHOICES.includes(body.lent_reminder_days)) {
            throw badRequest(msg('Ungültige Ausleihfrist (erlaubt: {allowed} Tage)', { allowed: LENT_REMINDER_CHOICES.join(', ') }), 'BAD_REQUEST');
        }
        out.lent_reminder_days = body.lent_reminder_days;
    }
    if (Object.prototype.hasOwnProperty.call(body, 'whats_new_seen')) {
        if (typeof body.whats_new_seen !== 'string' || !VERSION_PATTERN.test(body.whats_new_seen)) {
            throw badRequest('Ungültige Version für „Was ist neu“ (z. B. 4.3.0)', 'BAD_REQUEST');
        }
        out.whats_new_seen = body.whats_new_seen;
    }
    if (!Object.keys(out).length) throw badRequest('Keine Änderung angegeben');
    return out;
}

/** Writes the parsed fields to the users row; returns { locale, default_language } as stored. */
function saveProfile(db, userId, fields) {
    const sets = Object.keys(fields).map((key) => `${key} = ?`);
    db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...Object.values(fields), userId);
    return readProfile(db, userId);
}

/** { locale, default_language } of a user; defaults when the row is missing. */
function readProfile(db, userId) {
    const row = db.prepare('SELECT locale, default_language, default_anime_visibility, share_anime_activity, show_todo, show_new_volumes, shop_special_editions, lent_reminder_days, whats_new_seen FROM users WHERE id = ?').get(userId);
    return {
        locale: row ? row.locale ?? null : null,
        default_language: (row && row.default_language) || 'de',
        default_anime_visibility: (row && row.default_anime_visibility) || 'public',
        share_anime_activity: !row || row.share_anime_activity !== 0,
        show_todo: !row || row.show_todo !== 0,
        show_new_volumes: !row || row.show_new_volumes !== 0,
        // special editions on the own shopping list (migration 72); off: under "Nicht kaufen" and no gaps
        shop_special_editions: !row || row.shop_special_editions !== 0,
        lent_reminder_days: row && LENT_REMINDER_CHOICES.includes(row.lent_reminder_days) ? row.lent_reminder_days : DEFAULT_LENT_REMINDER_DAYS,
        whats_new_seen: row && typeof row.whats_new_seen === 'string' && VERSION_PATTERN.test(row.whats_new_seen) ? row.whats_new_seen : null
    };
}

module.exports = { UI_LOCALES, LENT_REMINDER_CHOICES, DEFAULT_LENT_REMINDER_DAYS, uiLocale, parseProfileBody, saveProfile, readProfile };
