// Time-based one-time passwords (RFC 6238 over RFC 4226 HOTP): HMAC-SHA1, 6 digits, 30 s steps, the parameters every
// authenticator app understands. Base32 (RFC 4648, no padding) for the secret. No dependencies.
const crypto = require('crypto');

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_SECONDS = 30;
const DIGITS = 6;
const SECRET_BYTES = 20;

function base32Encode(buf) {
    let bits = 0;
    let value = 0;
    let out = '';
    for (const byte of buf) {
        value = (value << 8) | byte;
        bits += 8;
        while (bits >= 5) {
            out += BASE32[(value >>> (bits - 5)) & 31];
            bits -= 5;
        }
    }
    if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
    return out;
}

/** Bytes of a base32 text; spaces, dashes and '=' are ignored, case too. Throws on any other character. */
function base32Decode(text) {
    const clean = String(text).toUpperCase().replace(/[\s=-]/g, '');
    let bits = 0;
    let value = 0;
    const out = [];
    for (const ch of clean) {
        const idx = BASE32.indexOf(ch);
        if (idx < 0) throw new Error('base32: ungültiges Zeichen');
        value = (value << 5) | idx;
        bits += 5;
        if (bits >= 8) {
            out.push((value >>> (bits - 8)) & 255);
            bits -= 8;
        }
    }
    return Buffer.from(out);
}

const generateSecret = () => base32Encode(crypto.randomBytes(SECRET_BYTES));

/** The HOTP value of `counter` for a base32 secret, as a zero-padded string of DIGITS digits. */
function hotp(secret, counter) {
    const key = base32Decode(secret);
    const msg = Buffer.alloc(8);
    msg.writeBigUInt64BE(BigInt(counter));
    const mac = crypto.createHmac('sha1', key).update(msg).digest();
    const offset = mac[mac.length - 1] & 0x0f;
    const bin = ((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
    return String(bin % 10 ** DIGITS).padStart(DIGITS, '0');
}

const stepAt = (ms = Date.now()) => Math.floor(ms / 1000 / STEP_SECONDS);

const totp = (secret, ms = Date.now()) => hotp(secret, stepAt(ms));

/** Only digits, as typed with spaces or a dash ("123 456"); null when it is not DIGITS digits. */
function cleanCode(code) {
    if (typeof code !== 'string' && typeof code !== 'number') return null;
    const digits = String(code).replace(/[\s-]/g, '');
    return new RegExp(`^\\d{${DIGITS}}$`).test(digits) ? digits : null;
}

/**
 * The step a code belongs to within ±`window` steps of now (clock drift of the phone), or null. Compared in constant
 * time per candidate. The caller refuses a step that is not newer than the last one used (one use per code).
 */
function matchStep(secret, code, { ms = Date.now(), window = 1 } = {}) {
    const digits = cleanCode(code);
    if (!digits) return null;
    const now = stepAt(ms);
    let found = null;
    for (let delta = -window; delta <= window; delta++) {
        const expected = Buffer.from(hotp(secret, now + delta));
        if (crypto.timingSafeEqual(expected, Buffer.from(digits)) && found === null) found = now + delta;
    }
    return found;
}

/** The address an authenticator app takes (QR code or link): otpauth://totp/<issuer>:<account>?secret=… */
function otpauthUrl({ secret, account, issuer = 'Manga Shelf' }) {
    const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
    const params = new URLSearchParams({ secret, issuer, algorithm: 'SHA1', digits: String(DIGITS), period: String(STEP_SECONDS) });
    return `otpauth://totp/${label}?${params.toString().replace(/\+/g, '%20')}`;
}

module.exports = { base32Encode, base32Decode, generateSecret, hotp, totp, stepAt, cleanCode, matchStep, otpauthUrl, STEP_SECONDS, DIGITS };
