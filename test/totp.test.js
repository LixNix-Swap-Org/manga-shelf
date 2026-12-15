// utils/totp.js against the RFC 6238 test vectors (SHA-1, cut to 6 digits) and RFC 4648 base32.
const test = require('node:test');
const assert = require('node:assert/strict');
const totp = require('../utils/totp');

const RFC_SECRET = totp.base32Encode(Buffer.from('12345678901234567890'));

test('base32 matches RFC 4648 and reads back what it wrote', () => {
    assert.equal(RFC_SECRET, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    assert.equal(totp.base32Encode(Buffer.from('foobar')), 'MZXW6YTBOI');
    assert.equal(totp.base32Decode('mzxw 6ytb-oi==').toString(), 'foobar');
    assert.throws(() => totp.base32Decode('MZXW1'), /base32/);
    const secret = totp.generateSecret();
    assert.match(secret, /^[A-Z2-7]{32}$/);
    assert.equal(totp.base32Decode(secret).length, 20);
});

test('codes match the RFC 6238 SHA-1 vectors', () => {
    const vectors = [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037']];
    for (const [seconds, code] of vectors) assert.equal(totp.totp(RFC_SECRET, seconds * 1000), code, String(seconds));
});

test('matchStep takes the step before and after (clock drift), nothing further, and only six digits', () => {
    const ms = 1111111111 * 1000;
    const step = totp.stepAt(ms);
    assert.equal(totp.matchStep(RFC_SECRET, '050471', { ms }), step);
    assert.equal(totp.matchStep(RFC_SECRET, '050 471', { ms }), step, 'spaces are fine');
    assert.equal(totp.matchStep(RFC_SECRET, totp.hotp(RFC_SECRET, step - 1), { ms }), step - 1);
    assert.equal(totp.matchStep(RFC_SECRET, totp.hotp(RFC_SECRET, step + 1), { ms }), step + 1);
    assert.equal(totp.matchStep(RFC_SECRET, totp.hotp(RFC_SECRET, step + 2), { ms }), null);
    assert.equal(totp.matchStep(RFC_SECRET, totp.hotp(RFC_SECRET, step - 2), { ms }), null);
    for (const bad of ['', '05047', '0504711', 'abcdef', null, undefined, {}, '050471\n1']) {
        assert.equal(totp.matchStep(RFC_SECRET, bad, { ms }), null, JSON.stringify(bad));
    }
});

test('the otpauth address names issuer and account and carries the parameters', () => {
    const url = totp.otpauthUrl({ secret: 'ABC', account: 'Jörg Müller' });
    assert.match(url, /^otpauth:\/\/totp\/Manga%20Shelf:J%C3%B6rg%20M%C3%BCller\?/);
    const params = new URL(url.replace('otpauth://', 'https://')).searchParams;
    assert.equal(params.get('secret'), 'ABC');
    assert.equal(params.get('issuer'), 'Manga Shelf');
    assert.equal(params.get('digits'), '6');
    assert.equal(params.get('period'), '30');
    assert.equal(params.get('algorithm'), 'SHA1');
});
