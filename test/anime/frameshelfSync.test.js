// GET/PUT /api/anime/sync with `frameshelf`: status, pause/resume toggle, validation and disconnect.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../helpers');

let ctx;
let admin;
let editor;

test.before(async () => {
    ctx = await startTestServer();
    admin = ctx.client();
    assert.equal((await admin('POST', '/setup', { username: 'admin', password: 'password123' })).status, 200);
    assert.equal((await admin('POST', '/users', { username: 'alice', password: 'password123', role: 'editor' })).status, 200);
    editor = ctx.client();
    assert.equal((await editor('POST', '/auth/login', { username: 'alice', password: 'password123' })).status, 200);
});

test.after(async () => {
    await ctx.close();
});

test('frameshelf sync state starts disconnected and accepts status updates, pause/resume and disconnect', async () => {
    const initial = await editor('GET', '/anime/sync');
    assert.equal(initial.status, 200);
    assert.deepEqual(initial.body.frameshelf, {
        connected: false,
        enabled: false,
        instance_url: null,
        direction: null,
        kind_filter: null,
        last_synced_at: null,
        last_error: null,
        last_report: null
    });

    const nowMs = Date.now();
    const updated = await editor('PUT', '/anime/sync', {
        frameshelf: {
            enabled: true,
            instance_url: 'http://192.168.1.20:3080/',
            direction: 'bidirectional',
            kind_filter: 'all',
            last_synced_at: nowMs,
            last_error: null,
            last_report: { created: 5, updated: 2, pulled: 4, pushed: 1, airings: 1, franchises: 1 }
        }
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.frameshelf.connected, true);
    assert.equal(updated.body.frameshelf.enabled, true);
    assert.equal(updated.body.frameshelf.instance_url, 'http://192.168.1.20:3080');
    assert.equal(updated.body.frameshelf.direction, 'bidirectional');
    assert.equal(updated.body.frameshelf.kind_filter, 'all');
    assert.equal(updated.body.frameshelf.last_synced_at, Math.floor(nowMs));
    assert.deepEqual(updated.body.frameshelf.last_report, {
        created: 5,
        updated: 2,
        pulled: 4,
        pushed: 1,
        airings: 1,
        franchises: 1
    });

    // Partial pause preserves instance URL and report
    const paused = await editor('PUT', '/anime/sync', { frameshelf: { enabled: false } });
    assert.equal(paused.status, 200);
    assert.equal(paused.body.frameshelf.connected, true);
    assert.equal(paused.body.frameshelf.enabled, false);
    assert.equal(paused.body.frameshelf.instance_url, 'http://192.168.1.20:3080');
    assert.equal(paused.body.frameshelf.last_report.created, 5);

    // Invalid URL / direction rejected with 400
    assert.equal((await editor('PUT', '/anime/sync', { frameshelf: { instance_url: 'ftp://bad' } })).status, 400);
    assert.equal((await editor('PUT', '/anime/sync', { frameshelf: { direction: 'invalid' } })).status, 400);
    assert.equal((await editor('PUT', '/anime/sync', { frameshelf: { enabled: 'yes' } })).status, 400);

    // Disconnect clears the row cleanly
    const gone = await editor('PUT', '/anime/sync', { frameshelf: { disconnect: true } });
    assert.equal(gone.status, 200);
    assert.equal(gone.body.frameshelf.connected, false);
    assert.equal(gone.body.frameshelf.instance_url, null);
});
