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
const start = async () => { try { await dev.close(); } catch {} [dev] = await _android.devices(); sh(`am start -W -n ${PKG}/.MainActivity`); const w = await dev.webView({ pkg: PKG }, { timeout: 40000 }); p = await w.page(); p.setDefaultTimeout(12000); await wait(2500); };
const stop = async () => { sh(`am force-stop ${PKG}`); await wait(1200); };
const txt = async () => (await p.locator('body').innerText()).replace(/\s+/g, ' ');
const state = async () => ({ meldung: /nicht erreichbar/i.test(await txt()), ...(await p.evaluate(() => { const i = [...document.images].filter((x) => { const r = x.getBoundingClientRect(); return r.top < innerHeight * 1.5 && r.bottom > -200; }); return { bilder: i.length, geladen: i.filter((x) => x.complete && x.naturalWidth > 0).length, eigene: [...document.images].filter((x) => decodeURIComponent(x.src).includes('/uploads/')).map((x) => x.complete && x.naturalWidth > 0), weg: [...new Set(i.map((x) => (x.src.includes('_capacitor_http') ? 'nativ' : x.src.split('/').slice(0, 3).join('/'))))] }; })) });
const S = async (n) => { shot(n); return JSON.stringify(await state()); };
const login = async () => { await p.locator('textarea').first().fill(SRV); await p.getByRole('button', { name: 'Speichern und verbinden' }).click(); await p.locator('input[type=password]').first().waitFor(); await p.locator('input[autocomplete=username],input[name=username]').first().fill('max'); await p.locator('input[type=password]').first().fill('demo1234'); await p.locator('button[type=submit]').last().click(); await p.getByText('Dandadan').first().waitFor({ timeout: 25000 }); await wait(2500); };
const open = async () => { await p.getByText('Dandadan').first().click(); await wait(3000); };
const local = async () => {
  await step('Ohne Server nutzen', async () => { await p.getByRole('button', { name: 'Ohne Server nutzen' }).first().click(); await wait(9000); shot('l-start'); return (await txt()).slice(0, 400); });
  await step('Reihe online suchen', async () => { await p.getByRole('button', { name: /Neuer Manga|Manga hinzufügen|Ersten Manga/ }).first().click(); await wait(1500); const d = p.getByRole('dialog'); await d.locator('input[type=text],input:not([type])').first().fill('Blue Period'); await p.keyboard.press('Enter'); await d.getByText('Manga Cult').first().click({ timeout: 25000 }); await wait(3000); shot('l-neu'); for (let i = 0; i < 3; i++) { const b = d.getByRole('button', { name: /^(Weiter|Anlegen|Manga anlegen|Reihe anlegen|Speichern)/ }).last(); if (!await b.count()) break; await b.click(); await wait(4000); if (!await d.count()) break; } shot('l-angelegt'); return p.url() + ' ' + (await txt()).slice(0, 250); });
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
  for (const [n, u] of [['einkauf', '/?view=shopping'], ['radar', '/?view=radar'], ['anime', '/?view=anime'], ['statistik', '/statistik/ueberblick'], ['finanzen', '/statistik/finanzen'], ['verlauf', '/statistik/verlauf'], ['server', '/server']]) await step('Seite ' + n, async () => { await p.goto('https://localhost' + u); await wait(3000); return 'Überlauf ' + await over() + ' ' + await S('s-' + n); });
  await step('Band als gelesen und zurück', async () => { await p.goto('https://localhost/'); await p.getByText('Dandadan').first().waitFor(); await open(); const b = p.getByRole('button', { name: /^Ungelesen – Band/ }).first(); const n = await b.getAttribute('aria-label'); const g = () => p.getByRole('button', { name: /^Ungelesen – Band/ }).count(); const a = await g(); await b.click(); await wait(1500); const c = await g(); shot('s-gelesen'); await p.getByRole('button', { name: /Rückgängig/ }).first().click(); await wait(1500); return `${n}: ungelesen ${a} -> ${c} -> ${await g()}`; });
  await step('App neu starten', async () => { await stop(); await start(); await wait(3000); return S('s-neustart'); });
  await step('Flugmodus an', async () => { sh('cmd connectivity airplane-mode enable'); await wait(3000); await stop(); await start(); await wait(8000); const t = await txt(); return (/[^.]{0,60}(offline|nicht erreichbar)[^.]{0,80}/i.exec(t) || ['keine Meldung'])[0] + ' ' + await S('s-offline'); });
  await step('offline Reihe öffnen', async () => { await open(); return S('s-offline-reihe'); });
  await step('Flugmodus aus', async () => { sh('cmd connectivity airplane-mode disable'); await wait(9000); sh('input keyevent 4'); await wait(5000); return S('s-wieder-online'); });
  await step('Drehen', async () => { sh('settings put system accelerometer_rotation 0'); sh('settings put system user_rotation 1'); await wait(3000); const r = 'Überlauf ' + await over() + ' ' + await S('s-quer'); sh('settings put system user_rotation 0'); await wait(2000); return r; });
  await step('Tastatur', async () => { await p.goto('https://localhost/'); await wait(2500); const el = p.locator('input[placeholder^="Titel"]').first(); const b = await el.boundingBox(); const k = await p.evaluate(() => devicePixelRatio); const top = await p.evaluate(() => screen.height - innerHeight); console.log('   Leisten', top, 'dpr', k); await tapText(/^Titel, Autor/); await wait(2500); sh('input text blue'); await wait(3500); shot('s-tastatur'); const v = await p.evaluate(() => ({ fenster: innerHeight, sichtbar: visualViewport.height, wert: document.activeElement?.value })); sh('input keyevent 4'); await wait(1000); return JSON.stringify(v); });
  await step('Kamera', async () => { await p.goto('https://localhost/'); await wait(2500); await p.getByRole('button', { name: /Scannen/ }).last().click(); await wait(4000); shot('s-kamera-1'); const t = nodes(ui()).map((n) => n.t).filter((x) => /Kamera|camera|Foto|Bild|erlauben|allow|while/i.test(x)); let r = t.join(' / '); try { r += ' -> ' + await tapText(/While using|Bei Nutzung|Während der Nutzung|Nur während/i, 2); } catch {} await wait(5000); shot('s-kamera-2'); sh('input keyevent 4'); await wait(1500); return r + ' | danach ' + p.url(); });
  await step('App-Update prüfen', async () => { await p.goto('https://localhost/'); await wait(2500); await p.getByRole('button', { name: /^Mehr/ }).last().click(); await wait(800); shot('s-mehr'); await p.getByText('Einstellungen', { exact: true }).last().click(); await wait(1200); const b = p.getByRole('button', { name: 'Jetzt prüfen' }); await b.scrollIntoViewIfNeeded(); await b.click(); await wait(5000); shot('s-update'); return (/App-Updates.{0,400}/.exec(await txt()) || [''])[0]; });
  console.log('Skriptfehler', JSON.stringify(pageErr)); await dev.close(); process.exit(0);
})().catch((e) => { console.log('ABBRUCH', e.stack); process.exit(1); });
