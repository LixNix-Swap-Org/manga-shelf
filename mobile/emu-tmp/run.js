const { _android } = require('playwright'); const { execFileSync } = require('child_process'); const fs = require('fs');
const OUT = '/tmp/emu/out/'; const PKG = 'de.mangashelf.app'; const SRV = 'http://10.0.2.2:3900'; const API = 'http://127.0.0.1:3900';
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 6e7 }); const sh = (c) => adb('shell', c);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const find = (d) => { const f = fs.readdirSync('/tmp/emu/apk/' + d, { recursive: true }).find((x) => String(x).endsWith('.apk')); return `/tmp/emu/apk/${d}/${f}`; };
const shot = (n) => fs.writeFileSync(OUT + n + '.png', execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 6e7 }));
const ui = () => { sh('uiautomator dump /sdcard/u.xml >/dev/null 2>&1'); return adb('exec-out', 'cat', '/sdcard/u.xml'); };
const nodes = (x) => [...x.matchAll(/<node [^>]*>/g)].map(([n]) => { const g = (k) => (new RegExp(`${k}="([^"]*)"`).exec(n) || [])[1] || ''; const b = g('bounds').match(/\d+/g).map(Number); return { t: (g('text') || g('content-desc')).replace(/&#10;/g, ' '), x: (b[0] + b[2]) >> 1, y: (b[1] + b[3]) >> 1, cls: g('class') }; }).filter((n) => n.t);
const tapText = async (re, tries = 8) => { for (let i = 0; i < tries; i++) { const n = nodes(ui()).filter((q) => re.test(q.t)).pop(); if (n) { sh(`input tap ${n.x} ${n.y}`); return n.t; } await wait(1500); } throw new Error('nicht gefunden: ' + re); };
const step = async (n, f) => { const s = Date.now(); try { const r = await f(); console.log('ok   ', n, '|', r ?? '', `(${Date.now() - s} ms)`); return r; } catch (e) { console.log('FAIL ', n, '|', String(e.message).split('\n').slice(0, 4).join(' ').slice(0, 400)); try { shot('fail-' + n.replace(/\W+/g, '-')); } catch {} } };
let dev, p;
const start = async () => { try { await dev.close(); } catch {} [dev] = await _android.devices(); sh(`am start -W -n ${PKG}/.MainActivity`); for (let i = 0; i < 5; i++) { await wait(3000); const w = await dev.webView({ pkg: PKG }, { timeout: 40000 }); p = await w.page(); p.setDefaultTimeout(12000); await wait(1500); const n = await p.locator('button').count().catch(() => 0); if (n) return; console.log('   Seite leer, neu verbinden', p.url()); try { await dev.close(); } catch {} [dev] = await _android.devices(); } };
const stop = async () => { sh(`am force-stop ${PKG}`); await wait(1200); };
const txt = async () => (await p.locator('body').innerText()).replace(/\s+/g, ' ');
const state = async () => ({ meldung: /nicht erreichbar/i.test(await txt()), ...(await p.evaluate(() => { const i = [...document.images].filter((x) => { const r = x.getBoundingClientRect(); return r.top < innerHeight * 1.5 && r.bottom > -200; }); return { bilder: i.length, geladen: i.filter((x) => x.complete && x.naturalWidth > 0).length, eigene: [...document.images].filter((x) => decodeURIComponent(x.src).includes('/uploads/')).map((x) => x.complete && x.naturalWidth > 0), weg: [...new Set(i.map((x) => (x.src.includes('_capacitor_http') ? 'nativ' : x.src.split('/').slice(0, 3).join('/'))))] }; })) });
const S = async (n) => { shot(n); return JSON.stringify(await state()); };
const login = async () => { await p.locator('textarea').first().fill(SRV); await p.getByRole('button', { name: 'Speichern und verbinden' }).click(); await p.locator('input[type=password]').first().waitFor(); await p.locator('input[autocomplete=username],input[name=username]').first().fill('max'); await p.locator('input[type=password]').first().fill('demo1234'); await p.locator('button[type=submit]').last().click(); await p.getByText('Dandadan').first().waitFor({ timeout: 25000 }); await wait(2500); };
const open = async () => { await p.getByText('Dandadan').first().click(); await wait(3000); };
const local = async () => {
  await step('Ohne Server nutzen', async () => { await p.locator('#btn-start-local').click(); await p.getByPlaceholder('z. B. Felix').fill('Test'); await p.getByRole('button', { name: 'Sammlung anlegen' }).click(); await wait(5000); shot('l-angelegt'); await p.getByRole('button', { name: 'Überspringen' }).click(); await wait(3000); shot('l-start'); return (await txt()).slice(0, 250); });
  await step('Reihe online suchen und anlegen', async () => { await p.getByRole('button', { name: /^Mehr/ }).last().click(); await wait(800); await p.getByText('Neuer Manga', { exact: true }).last().click(); const d = p.getByRole('dialog').last(); await d.locator('input[type=text],input:not([type])').first().fill('Blue Period'); await p.keyboard.press('Enter'); await d.getByText('Manga Cult').first().click({ timeout: 25000 }); await wait(4000); shot('l-neu'); for (let i = 0; i < 4; i++) { const b = d.getByRole('button', { name: /^(Weiter|Manga anlegen|Anlegen)/ }).last(); if (!await b.count()) break; await b.click(); await wait(4000); } shot('l-reihe'); return p.url() + ' ' + (await txt()).slice(0, 200); });
  await step('Neustart ohne Server', async () => { await stop(); await start(); await wait(6000); shot('l-neustart'); return 'Blue Period da: ' + /Blue Period/.test(await txt()) + ' ' + JSON.stringify(await state()); });
};
const selfupdate = async () => {
  const ver = () => /versionName=(\S+)/.exec(sh('dumpsys package ' + PKG))?.[1]; const see = (n) => { shot(n); return nodes(ui()).map((q) => q.t).join(' · ').slice(0, 500); };
  await step('4.4.99 installieren', async () => { adb('install', '-r', find('old')); sh(`am start -W -n ${PKG}/.MainActivity`); await wait(15000); return ver() + ' | ' + see('u-1'); });
  await step('Jetzt aktualisieren', async () => { await tapText(/Jetzt aktualisieren|Update now/); await wait(12000); return see('u-2'); });
  await step('Einstellung öffnen', async () => { const t = await tapText(/Einstellung.*öffnen|Erlauben|Open settings|Allow/, 4); await wait(4000); return t + ' | ' + see('u-3'); });
  await step('Erlauben', async () => { const t = await tapText(/Allow from this source|Aus dieser Quelle|Manga Shelf/, 4); await wait(1500); const r = see('u-4'); sh('input keyevent 4'); await wait(4000); return t + ' | ' + r + ' | danach ' + see('u-5'); });
  await step('Installieren', async () => { let r = ''; if (/Jetzt installieren|Jetzt aktualisieren|Install now/.test(see('u-6'))) { r = await tapText(/Jetzt installieren|Jetzt aktualisieren|Install now/, 2); await wait(20000); } r += ' | ' + see('u-7'); try { r += ' | ' + await tapText(/^(Update|Install|Aktualisieren|Installieren)$/i, 6); } catch (e) { r += ' | ' + e.message; } await wait(15000); return r + ' | ' + see('u-8') + ' | Version ' + ver(); });
  await step('Neue Version startet', async () => { sh(`am start -W -n ${PKG}/.MainActivity`); await wait(9000); return ver() + ' | ' + see('u-9'); });
  await step('beta.3 (veröffentlichte APK) startet', async () => { sh('pm uninstall ' + PKG); adb('install', '-r', '/tmp/emu/apk/beta3.apk'); sh(`am start -W -n ${PKG}/.MainActivity`); await wait(12000); return ver() + ' | ' + see('u-beta3'); });
};
(async () => {
  [dev] = await _android.devices(); console.log(dev.model(), sh('wm size').trim());
  const PART = process.env.PART; if (PART === 'selfupdate') { await selfupdate(); process.exit(0); }
  if (PART === 'local') { adb('install', '-r', find('after')); await start(); await local(); process.exit(0); }
  if (PART === 'app') { adb('install', '-r', find('after')); await start(); await step('anmelden', async () => { await login(); return S('s-start'); }); }
  for (const v of PART === 'bug' ? ['before', 'after'] : []) {
    await step(v + ' installieren', async () => { try { adb('uninstall', PKG); } catch {} return adb('install', '-r', find(v)).trim().split('\n').pop(); });
    await step(v + ' starten', async () => { await start(); shot(v + '-0'); return p.url(); });
    await step(v + ' anmelden', async () => { await login(); await p.keyboard.press('Escape').catch(() => {}); return S(v + '-1-start'); });
    await step(v + ' Reihe', async () => { await open(); return S(v + '-2-reihe'); });
    await step(v + ' zurück (Android-Taste)', async () => { sh('input keyevent 4'); await wait(3000); return p.url() + ' ' + await S(v + '-3-zurueck'); });
    await step(v + ' Reihe noch einmal', async () => { await open(); return S(v + '-4-reihe'); });
    await step(v + ' wieder zurück', async () => { sh('input keyevent 4'); await wait(3000); return S(v + '-5-zurueck'); });
  }
  if (PART === 'bug') process.exit(0);
  const pageErr = []; p.on('pageerror', (e) => pageErr.push(e.message)); const over = () => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  await step('Radar mit Ruhe', async () => { await p.goto('https://localhost/?view=radar'); await wait(9000); return S('t-radar'); });
  await step('Band als gelesen und zurück', async () => { await p.goto('https://localhost/'); const c = p.getByText('Vinland Saga').last(); await c.waitFor(); await c.click(); await wait(3500); const b = p.getByRole('button', { name: /^Ungelesen – Band/ }); const g = () => b.count(); const a = await g(); const nm = await b.first().getAttribute('aria-label'); await b.first().click(); await wait(2000); const c2 = await g(); shot('t-gelesen'); await p.getByRole('button', { name: /Rückgängig/ }).first().click(); await wait(2000); return `${nm}: ungelesen ${a} -> ${c2} -> ${await g()}`; });
  await step('Gekauft und zurück', async () => { await p.goto('https://localhost/?view=shopping'); await wait(4000); const b = p.getByRole('button', { name: /^Gekauft/ }); const a = await b.count(); await b.first().click(); await wait(1500); const c = await b.count(); shot('t-gekauft'); await p.getByRole('button', { name: /Rückgängig/ }).first().click(); await wait(1500); return `${a} -> ${c} -> ${await b.count()}`; });
  await step('Tastatur', async () => { await p.goto('https://localhost/'); await wait(4000); const e = [...ui().matchAll(/<node [^>]*class="android.widget.EditText"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)][0].slice(1).map(Number); sh(`input tap ${(e[0] + e[2]) >> 1} ${(e[1] + e[3]) >> 1}`); await wait(2500); sh('input text blue'); await wait(6000); shot('t-tastatur'); const v = await p.evaluate(() => ({ fenster: innerHeight, sichtbar: visualViewport.height, wert: document.activeElement?.value })); sh('input keyevent 4'); await wait(1500); shot('t-tastatur-zu'); return JSON.stringify(v); });
  await step('Abmelden', async () => { await p.goto('https://localhost/'); await wait(3000); await p.getByRole('button', { name: /^Mehr/ }).last().click(); await wait(800); await p.getByText('Abmelden', { exact: true }).last().click(); await wait(3000); shot('t-abgemeldet'); return p.url() + ' ' + (await txt()).slice(0, 120); });
  await step('Zurück-Taste ganz vorne', async () => { sh('input keyevent 4'); await wait(1500); sh('input keyevent 4'); await wait(1500); return sh('dumpsys activity activities | grep -m1 topResumedActivity').trim(); });
  console.log('Skriptfehler', JSON.stringify(pageErr)); await dev.close(); process.exit(0);
})().catch((e) => { console.log('ABBRUCH', e.stack); process.exit(1); });
