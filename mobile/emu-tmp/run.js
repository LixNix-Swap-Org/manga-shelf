const { _android } = require('playwright'); const { execFileSync, spawn } = require('child_process'); const fs = require('fs');
const OUT = '/tmp/emu/out/'; const PKG = 'de.mangashelf.app'; const SRV = 'http://10.0.2.2:3900';
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 6e7 }); const sh = (c) => adb('shell', c);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const png = (n) => fs.writeFileSync(OUT + n + '.png', execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 6e7 }));
const step = async (n, f) => { const s = Date.now(); try { const r = await f(); console.log('ok   ', n, '|', r ?? '', `(${Date.now() - s} ms)`); return r; } catch (e) { console.log('FAIL ', n, '|', String(e.message).split('\n').slice(0, 4).join(' ').slice(0, 400)); try { png('fail-' + n.replace(/\W+/g, '-')); } catch {} } };
let dev, p, server; const marks = {};
const start = async () => { try { await dev.close(); } catch {} [dev] = await _android.devices(); sh(`am start -W -n ${PKG}/.MainActivity`); for (let i = 0; i < 5; i++) { await wait(3000); const w = await dev.webView({ pkg: PKG }, { timeout: 40000 }); p = await w.page(); p.setDefaultTimeout(12000); await wait(1500); if (await p.locator('button').count().catch(() => 0)) return; try { await dev.close(); } catch {} [dev] = await _android.devices(); } };
const stop = async () => { sh(`am force-stop ${PKG}`); await wait(1200); };
const top = () => Number(/frame=\[0,0\]\[\d+,(\d+)\]/.exec(sh('dumpsys window | grep "type=statusBars" || true'))?.[1] || 0);
// what the page shows: message, visible images loaded or not, with their places on the screenshot
const state = async () => p.evaluate(() => {
  const vis = (r) => r.width > 8 && r.height > 8 && r.top < innerHeight && r.bottom > 0 && r.left < innerWidth && r.right > 0; const box = (r) => [r.left, r.top, r.width, r.height].map(Math.round);
  const imgs = [...document.images].filter((x) => vis(x.getBoundingClientRect())); const ok = (x) => x.complete && x.naturalWidth > 0;
  const src = (x) => decodeURIComponent(decodeURIComponent(x.currentSrc || x.src));
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let meld = null; const ph = [];
  while (w.nextNode()) if (/nicht erreichbar/i.test(w.currentNode.data)) { const e = w.currentNode.parentElement; const r = e.getBoundingClientRect(); if (vis(r)) meld = { text: e.innerText.replace(/\s+/g, ' '), box: box((e.closest('[role=status],[role=alert]') || e).getBoundingClientRect()) }; }
  return { url: location.pathname, dpr: devicePixelRatio, meldung: meld, bilder: imgs.length, geladen: imgs.filter(ok).length, eigene: imgs.filter((x) => src(x).includes('/uploads/')).length, eigeneGeladen: imgs.filter((x) => src(x).includes('/uploads/') && ok(x)).length, kaputt: imgs.filter((x) => !ok(x)).map((x) => ({ src: src(x).slice(0, 160), box: box(x.getBoundingClientRect()) })), wege: [...new Set(imgs.map((x) => (x.src.includes('_capacitor_http') ? 'nativ' : x.src.split('/').slice(0, 3).join('/'))))] };
});
const S = async (n) => { png(n); const s = await state(); s.top = top(); marks[n] = s; fs.writeFileSync(OUT + 'marks.json', JSON.stringify(marks, null, 1)); return JSON.stringify({ ...s, kaputt: s.kaputt.length }); };
const serve = async (v) => { if (server) { server.kill('SIGTERM'); await new Promise((r) => { server.once('exit', r); setTimeout(r, 8000); }); server = null; } if (!v) return 'aus'; const log = fs.openSync(OUT + `server-${v}.log`, 'a'); server = spawn('node', ['index.js'], { cwd: '/tmp/emu/server-' + v, env: { ...process.env, DATA_DIR: '/tmp/emu/data', PORT: '3900', HOST: '127.0.0.1' }, stdio: ['ignore', log, log] }); for (let i = 0; i < 60; i++) { try { const r = await fetch('http://127.0.0.1:3900/api/health'); if (r.ok) return v + ' ' + (await r.text()).slice(0, 120); } catch {} await wait(1000); } throw new Error('Server startet nicht'); };
let rec; const film = async (n) => { rec = { n, c: spawn('adb', ['shell', `screenrecord --size 720x1560 --bit-rate 6000000 --time-limit 170 /sdcard/${n}.mp4`]) }; rec.done = new Promise((r) => rec.c.once('exit', r)); await wait(1500); };
const filmEnde = async () => { if (!rec) return; try { sh('pkill -INT screenrecord'); } catch {} await Promise.race([rec.done, wait(8000)]); await wait(1500); adb('pull', `/sdcard/${rec.n}.mp4`, OUT); rec = null; };
const esc = async () => { for (let i = 0; i < 3 && await p.getByRole('dialog').count(); i++) { await p.keyboard.press('Escape'); await wait(900); } };
const login = async () => { await p.locator('textarea').first().fill(SRV); await p.getByRole('button', { name: 'Speichern und verbinden' }).click({ timeout: 60000, noWaitAfter: true }).catch(() => {}); await p.locator('input[type=password]').first().waitFor({ timeout: 90000 }); await p.locator('input[autocomplete=username],input[name=username]').first().fill('max'); await p.locator('input[type=password]').first().fill('demo1234'); await p.locator('button[type=submit]').last().click(); await p.getByText('Dandadan').first().waitFor({ timeout: 25000 }); await wait(4000); };
const back = async () => { sh('input keyevent 4'); await wait(4000); };
const swipe = async (up = true) => { sh(up ? 'input swipe 700 2300 700 900 600' : 'input swipe 700 900 700 2300 600'); await wait(2500); };
const sink = async (n) => { await p.getByText('Dandadan').first().scrollIntoViewIfNeeded(); await p.getByText('Dandadan').first().click(); await wait(4000); return n ? S(n) : ''; };
const ver = () => /versionName=(\S+)/.exec(sh('dumpsys package ' + PKG))?.[1];
const runde = async (k) => {
  adb('logcat', '-c'); await stop();
  await step(k + ' Start', async () => { await film(k); await start(); await wait(5000); await S(k + '-0-roh'); await esc(); return 'App ' + ver() + ' ' + await S(k + '-1-start'); });
  await step(k + ' Sammlung gescrollt', async () => { await swipe(); return S(k + '-2-sammlung'); });
  await step(k + ' Reihe', () => sink(k + '-3-reihe'));
  await step(k + ' Reihe, Bände', async () => { await swipe(); await swipe(); return S(k + '-4-baende'); });
  await step(k + ' zurück', async () => { await back(); return S(k + '-5-zurueck'); });
  await step(k + ' Reihe noch einmal', () => sink(k + '-6-reihe'));
  await step(k + ' wieder zurück', async () => { await back(); const r = await S(k + '-7-zurueck'); await wait(1500); return r; });
  await step(k + ' Film', filmEnde);
  const l = adb('logcat', '-d'); fs.writeFileSync(OUT + k + '-logcat.txt', l);
  console.log(k, 'Mixed Content:', (l.match(/Mixed Content/g) || []).length, '| statusCode-Fehler:', (l.match(/statusCode can't be in the \[300, 399\] range/g) || []).length, '| Beispiel:', (l.split('\n').find((x) => /\[300, 399\]/.test(x)) || '').slice(0, 260), '|', (l.split('\n').find((x) => /Mixed Content/.test(x)) || '').slice(0, 420));
};
(async () => {
  [dev] = await _android.devices(); console.log(dev.model(), sh('wm size').trim());
  await step('Server 4.5.0', () => serve('4.5.0'));
  await step('App 4.5.0 installieren und anmelden', async () => { adb('install', '-r', '/tmp/emu/apk/4.5.0/a.apk'); await start(); await login(); await esc(); return ver(); });
  await runde('A-app450-server450');
  await step('Server 4.6.0 mit denselben Daten', () => serve('4.6.0'));
  await runde('B-app450-server460');
  await step('App 4.6.0 darüber installieren', async () => { await stop(); return adb('install', '-r', '/tmp/emu/apk/4.6.0/a.apk').trim().split('\n').pop() + ' ' + ver(); });
  await runde('C-app460-server460');
  // other screens of the new app: does anything stay broken?
  const k = 'D-app460';
  for (const [n, re] of [['einkauf', /^Einkauf/], ['radar', /^Radar/], ['anime', /^Anime/], ['start', /^Sammlung/]]) await step(k + ' ' + n, async () => { await p.getByRole('button', { name: re }).or(p.getByRole('link', { name: re })).or(p.getByRole('tab', { name: re })).last().click(); await wait(6000); await esc(); return S(`${k}-${n}`); });
  await step(k + ' schnell hin und her (10x)', async () => { let m = 0; for (let i = 0; i < 10; i++) { await p.getByText('Dandadan').first().click(); await wait(1200); if ((await state()).meldung) m++; sh('input keyevent 4'); await wait(1200); if ((await state()).meldung) m++; } return 'Meldung ' + m + ' von 20 Mal'; });
  await step(k + ' Neustart', async () => { await stop(); await start(); await wait(5000); await esc(); return S(k + '-neustart'); });
  await step(k + ' Server wirklich aus', async () => { await serve(null); await sink(); await back(); await wait(5000); return S(k + '-server-aus'); });
  await step(k + ' Server wieder an', async () => { await serve('4.6.0'); await sink(); await back(); await wait(8000); return S(k + '-server-wieder-an'); });
  if (server) server.kill(); process.exit(0);
})().catch((e) => { console.log('ABBRUCH', e.stack); process.exit(1); });
