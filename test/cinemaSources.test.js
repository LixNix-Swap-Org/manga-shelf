// services/cinemaSources.js: which files of <DATA_DIR>/cinema-sources are loaded as code.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cinema-sources-'));
const { loadSources } = require('../services/cinemaSources');

const code = (id) => `module.exports = { id: ${JSON.stringify(id)}, cinemas: [{ id: 1, name: 'Kino ${id}', city: 'Beispielstadt' }], async program() { return []; } };`;

test('cinema sources: no folder, no source', () => {
    assert.deepEqual(loadSources(fs.mkdtempSync(path.join(os.tmpdir(), 'cinema-none-'))), []);
});

test('cinema sources: only complete files with their own id count, a broken one stops nothing', () => {
    const data = fs.mkdtempSync(path.join(os.tmpdir(), 'cinema-files-'));
    const dir = path.join(data, 'cinema-sources');
    fs.mkdirSync(dir, { mode: 0o755 });
    const write = (name, text) => fs.writeFileSync(path.join(dir, name), text, { mode: 0o644 });
    write('a-gut.js', code('beispiel'));
    write('b-doppelt.js', code('beispiel'));
    write('c-kaputt.js', 'module.exports = {');
    write('d-reserviert.js', code('cinestar'));
    write('e-leer.js', '');
    write('f-zweites.js', code('zweites'));
    write('notiz.txt', code('text'));
    write('.versteckt.js', code('versteckt'));
    assert.deepEqual(loadSources(data).map((s) => s.id), ['beispiel', 'zweites']);
});

test('cinema sources: links and places others may write to are refused', { skip: process.platform === 'win32' }, () => {
    const data = fs.mkdtempSync(path.join(os.tmpdir(), 'cinema-rights-'));
    const dir = path.join(data, 'cinema-sources');
    fs.mkdirSync(dir, { mode: 0o755 });
    const outside = path.join(data, 'anderswo.js');
    fs.writeFileSync(outside, code('link'));
    fs.symlinkSync(outside, path.join(dir, 'link.js'));
    fs.writeFileSync(path.join(dir, 'offen.js'), code('offen'));
    fs.chmodSync(path.join(dir, 'offen.js'), 0o666);
    fs.writeFileSync(path.join(dir, 'gut.js'), code('gut'), { mode: 0o644 });
    fs.chmodSync(path.join(dir, 'gut.js'), 0o644);
    assert.deepEqual(loadSources(data).map((s) => s.id), ['gut']);
    fs.chmodSync(dir, 0o777);
    assert.deepEqual(loadSources(data), []);
});
