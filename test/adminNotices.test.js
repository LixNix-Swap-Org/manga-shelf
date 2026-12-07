// What an admin should know without opening the system page (services/adminNotices.js): the backup problems from the
// snapshot list, the second location and the free space, each decided from the values handed in.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let ctx;
let notices;

test.before(async () => {
    ctx = await startTestServer();
    notices = require('../services/adminNotices');
});

test.after(async () => { await ctx.close(); });

const HOUR = 3600 * 1000;
const NOW = Date.parse('2031-05-10T12:00:00Z');
const daily = (hoursAgo, verified = true, error = null) => ({ category: 'daily', time: NOW - hoursAgo * HOUR, verified, verify_error: error });
const problems = (opts) => notices.backupProblems({ now: NOW, uptimeMs: 100 * HOUR, copy: { dir: null }, free: 1e12, needed: 1e6, ...opts }).map((p) => p.kind);

test('backups: a fresh verified daily snapshot is fine; failed, missing, copy and disk problems are named in order', () => {
    assert.deepEqual(problems({ snapshots: [daily(10)] }), []);
    // a newer manual snapshot does not stand in for the daily one
    assert.deepEqual(problems({ snapshots: [{ category: 'manual', time: NOW, verified: true }, daily(50)] }), ['daily_missing']);
    const failed = notices.backupProblems({ now: NOW, uptimeMs: 100 * HOUR, copy: { dir: null }, free: 1e12, needed: 1, snapshots: [daily(2, false, 'kaputt'), daily(26)] });
    assert.deepEqual(failed, [{ kind: 'daily_failed', at: new Date(NOW - 2 * HOUR).toISOString(), detail: 'kaputt' }]);
    assert.deepEqual(problems({ snapshots: [daily(2, false), daily(60)] }), ['daily_failed', 'daily_missing']);
    // none at all: only after 30 hours of running
    assert.deepEqual(problems({ snapshots: [], uptimeMs: 5 * HOUR }), []);
    assert.deepEqual(problems({ snapshots: [], uptimeMs: 31 * HOUR }), ['daily_missing']);
    // the second location: an error after the last success counts, a success after it clears it
    const copy = { dir: '/mnt/nas', ok_at: '2031-05-09T03:00:00.000Z', error: 'Ordner fehlt', error_msg: { key: 'missing' }, error_at: '2031-05-10T03:00:00.000Z' };
    assert.deepEqual(problems({ snapshots: [daily(10)], copy }), ['copy_failed']);
    assert.deepEqual(problems({ snapshots: [daily(10)], copy: { ...copy, ok_at: '2031-05-10T04:00:00.000Z' } }), []);
    assert.deepEqual(problems({ snapshots: [daily(10)], copy: { ...copy, dir: null } }), []);
    // free space below twice what the next snapshot needs
    const low = notices.backupProblems({ now: NOW, uptimeMs: HOUR, copy: { dir: null }, snapshots: [daily(1)], free: 100, needed: 300 });
    assert.deepEqual(low, [{ kind: 'disk_low', free_bytes: 100, needed_bytes: 300 }]);
    assert.deepEqual(problems({ snapshots: [daily(1)], free: null }), [], 'unknown free space says nothing');
});

test('adminNotices: the live server state, update from routes/system.js', () => {
    const state = notices.adminNotices();
    assert.ok(Array.isArray(state.backup));
    assert.equal(state.update, null);
    notices.setUpdateSource(() => ({ latest: '9.0.0', url: null }));
    try {
        assert.deepEqual(notices.adminNotices().update, { latest: '9.0.0', url: null });
        notices.setUpdateSource(() => { throw new Error('x'); });
        assert.equal(notices.adminNotices().update, null);
    } finally {
        notices.setUpdateSource(require('../routes/system').updateNotice);
    }
});
