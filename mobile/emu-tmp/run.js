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
const login = async () => { await p.locator('textarea').first().fill(SRV); await p.getByRole('button', { name: 'Speichern und verbinden' }).click({ timeout: 60000, noWaitAfter: true }).catch(() => {}); await p.locator('input[type=password]').first().waitFor({ timeout: 90000 }); await p.locator('input[autocomplete=username],input[name=username]').first().fill('max'); await p.locator('input[type=password]').first().fill('demo1234'); await p.locator('button[type=submit]').last().click(); await p.getByText('Dandadan').first().waitFor({ timeout: 25000 }); await wait(2500); };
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
  if (PART === 'scan') {
    const { DatabaseSync } = require('node:sqlite');
    const db = () => { const d = new DatabaseSync('/tmp/emu/data/manga.db', { readOnly: true }); const r = { baende: d.prepare('select count(*) c from volumes').get().c, reihen: d.prepare('select count(*) c from mangas').get().c, A: { ...d.prepare("select status,purchase_date from volumes where isbn='9783551748614'").get() } }; d.close(); return r; };
    const DB = () => { try { return JSON.stringify(db()); } catch (e) { return e.message; } };
    const dlg = () => p.getByRole('dialog', { name: 'Mehrere Bände scannen' });
    const oeffnen = async () => { await p.getByRole('button', { name: /^Mehr/ }).last().click(); await wait(800); await p.getByText('Mehrere Bände scannen', { exact: true }).last().click(); await wait(2500); };
    const kopf = async () => (await dlg().innerText()).replace(/\s+/g, ' ').slice(0, 420);
    const vid = () => p.evaluate(() => { const v = document.querySelector('[role=dialog] video'); return v ? { w: v.videoWidth, h: v.videoHeight, laeuft: !v.paused && v.readyState >= 2 } : null; });
    const pageErr = [];
    await step('installieren und anmelden', async () => { try { adb('uninstall', PKG); } catch {} adb('install', '-r', find('neu')); await start(); p.on('pageerror', (e) => pageErr.push(e.message)); await login(); await p.keyboard.press('Escape').catch(() => {}); return DB(); });
    await step('Mehrfach-Scan öffnen, Kameraerlaubnis', async () => { await oeffnen(); shot('m-1-erlaubnis'); const t = nodes(ui()).map((q) => q.t).join(' · ').slice(0, 300); const e = await tapText(/Bei Nutzung der App|While using the app/i, 4); await wait(12000); shot('m-2-kamera'); return t + ' | ' + e + ' | ' + JSON.stringify(await vid()) + ' | ' + await kopf(); });
    await step('Schließen ohne Bände', async () => { await dlg().getByRole('button', { name: 'Scanner schließen' }).click(); await wait(1000); shot('m-2b-zu'); return DB() + ' offen: ' + await dlg().count(); });
    await step('Barcodes vor die Kamera', async () => {
      await p.evaluate(() => {
        const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011']; const P = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
        const inv = (s) => [...s].map((c) => (c === '0' ? '1' : '0')).join(''); const rev = (s) => [...s].reverse().join('');
        const c = document.createElement('canvas'); c.width = 1280; c.height = 720; const g = c.getContext('2d'); window.__code = '';
        setInterval(() => { g.fillStyle = '#ddd'; g.fillRect(0, 0, 1280, 720); const k = window.__code; if (k) { let b = '101'; for (let i = 1; i < 7; i++) b += P[k[0]][i - 1] === 'L' ? L[k[i]] : rev(inv(L[k[i]])); b += '01010'; for (let i = 7; i < 13; i++) b += inv(L[k[i]]); b += '101'; g.fillStyle = '#fff'; g.fillRect(320, 200, 640, 320); g.fillStyle = '#000'; [...b].forEach((x, i) => { if (x === '1') g.fillRect(355 + i * 6, 230, 6, 260); }); } }, 100);
        navigator.mediaDevices.getUserMedia = async () => c.captureStream(15);
      });
      await oeffnen(); const out = ['Leser: ' + await p.evaluate(async () => { try { const c = document.createElement('canvas'); c.width = 300; c.height = 100; c.getContext('2d').fillRect(0, 0, 300, 100); return typeof BarcodeDetector + ' Formate ' + (await BarcodeDetector.getSupportedFormats()).length + ' Ergebnis ' + JSON.stringify(await new BarcodeDetector({ formats: ['ean_13'] }).detect(c)); } catch (e) { return 'Fehler ' + e.name + ' ' + e.message; } })];
      for (const k of ['9783551748614', '9783551748621', '9783551745811', '9783999999999', '9783551748614']) { const s = Date.now(); await p.evaluate((x) => { window.__code = x; }, k); await p.waitForFunction((x) => { const d = document.querySelector('[role=dialog][aria-label="Mehrere Bände scannen"] [role=status]'); return d && d.innerText.length > 3 && !/Wird gesucht/.test(d.innerText) && window.__last !== d.innerText + x; }, k, { timeout: 15000 }).catch(() => {}); await wait(3500); const t = await p.evaluate((x) => { const d = document.querySelector('[role=dialog][aria-label="Mehrere Bände scannen"] [role=status]'); window.__last = d?.innerText + x; return d?.innerText.replace(/\s+/g, ' '); }, k); out.push(k + ' -> ' + t); await p.evaluate(() => { window.__code = ''; }); await wait(1500); }
      shot('m-3-liste'); return out.join(' || ') + ' | ' + await kopf();
    });
    await step('Noch nichts gespeichert', async () => DB());
    await step('App-Neustart, Liste noch da', async () => { await stop(); await start(); await wait(3000); await oeffnen(); await wait(6000); shot('m-4-neustart'); return await kopf(); });
    await step('Von Hand eintragen mit Tastatur', async () => { await dlg().getByRole('button', { name: /Nicht gefunden/ }).first().click(); await wait(1200); shot('m-5-eintrag'); const d = p.getByRole('dialog').last(); const f = d.locator('input:not([type=checkbox]):not([type=radio]):visible'); const n = await f.count(); const e = f.nth(n - 1); await e.scrollIntoViewIfNeeded(); const b = await e.boundingBox(); const k = await p.evaluate(() => devicePixelRatio); sh(`input tap ${Math.round((b.x + b.width / 2) * k)} ${Math.round((b.y + b.height / 2) * k + 84)}`); await wait(2500); shot('m-6-tastatur'); const r = await p.evaluate(() => { const a = document.activeElement.getBoundingClientRect(); return { feld: document.activeElement.tagName, fenster: innerHeight, unten: Math.round(a.bottom) }; }); sh('input keyevent 4'); await wait(1500); const t = (await d.innerText()).replace(/\s+/g, ' ').slice(0, 200); await p.keyboard.press('Escape'); await wait(800); return n + ' Felder ' + JSON.stringify(r) + ' ' + t; });
    await step('Übersicht', async () => { if (!await dlg().count()) await oeffnen(); await dlg().getByRole('button', { name: 'Fertig' }).click(); await wait(1500); shot('m-7-uebersicht'); return await kopf(); });
    await step('Speichern', async () => { await dlg().getByRole('button', { name: /speichern$/ }).last().click(); await wait(6000); shot('m-8-gespeichert'); return DB() + ' ' + (await txt()).slice(-200); });
    await step('Rückgängig', async () => { await p.getByRole('button', { name: 'Rückgängig' }).last().click(); await wait(5000); shot('m-9-zurueck'); return DB(); });
    console.log('Skriptfehler', JSON.stringify(pageErr)); process.exit(0);
  }
  if (PART === 'kbd') {
    const vis = () => p.evaluate(() => { const e = document.activeElement; const r = e.getBoundingClientRect(); const bar = [...document.querySelectorAll('nav')].map((n) => n.getBoundingClientRect()).filter((b) => b.height && b.bottom > innerHeight - 40).length; return { feld: e.placeholder || e.name || e.type || e.tagName, fenster: innerHeight, sichtbar: Math.round(visualViewport.height), oben: Math.round(r.top), unten: Math.round(r.bottom), leisteUnten: bar, ueberlauf: document.documentElement.scrollWidth - innerWidth }; });
    const ime = () => /mInputShown=true/.test(sh('dumpsys input_method | grep mInputShown || true'));
    const top = () => Number(/frame=\[0,0\]\[\d+,(\d+)\]/.exec(sh('dumpsys window | grep "type=statusBars" || true'))?.[1] || 0);
    const tapEl = async (l) => { await l.scrollIntoViewIfNeeded(); const b = await l.boundingBox(); const k = await p.evaluate(() => devicePixelRatio); sh(`input tap ${Math.round((b.x + b.width / 3) * k)} ${Math.round((b.y + b.height / 2) * k + top())}`); await wait(3000); };
    const R = async (n) => { shot(n); return JSON.stringify({ tastatur: ime(), ...(await vis()) }); };
    const zu = async () => { if (ime()) { sh('input keyevent 4'); await wait(1500); } };
    console.log('Statusleiste', top());
    for (const v of ['before', 'neu']) {
      await step(v + ' installieren', async () => { try { adb('uninstall', PKG); } catch {} adb('install', '-r', find(v)); await start(); return 'ok'; });
      await step(v + ' Serveradresse', async () => { await tapEl(p.locator('textarea').first()); const r = await R(v + '-1-server'); await zu(); return r + ' danach ' + JSON.stringify(await vis()); });
      await step(v + ' Anmeldung Passwort', async () => { await p.locator('textarea').first().fill(SRV); await p.getByRole('button', { name: 'Speichern und verbinden' }).click({ timeout: 60000, noWaitAfter: true }).catch(() => {}); await p.locator('input[type=password]').first().waitFor({ timeout: 90000 }); await wait(1500); await tapEl(p.locator('input[type=password]').first()); const r = await R(v + '-2-passwort'); sh('input text demo1234'); await wait(800); const l = await p.locator('input[type=password]').first().inputValue(); await zu(); return r + ' Passwortzeichen ' + l.length; });
      await step(v + ' anmelden', async () => { await p.locator('input[autocomplete=username],input[name=username]').first().fill('max'); await p.locator('input[type=password]').first().fill('demo1234'); await p.locator('button[type=submit]').last().click(); await p.getByText('Dandadan').first().waitFor({ timeout: 25000 }); await wait(2500); await p.keyboard.press('Escape').catch(() => {}); return R(v + '-3-start'); });
      await step(v + ' Suche', async () => { await tapEl(p.locator('input[placeholder^="Titel"]').first()); const r = await R(v + '-4-suche'); await zu(); await p.goto('https://localhost/'); await wait(4000); return r; });
      await step(v + ' Neuer Manga, unterstes Feld', async () => { await p.getByRole('button', { name: /^Mehr/ }).last().click(); await wait(800); await p.getByText('Neuer Manga', { exact: true }).last().click(); await wait(2000); const d = p.getByRole('dialog').last(); shot(v + '-5a-dialog'); const o = await d.getByRole('button', { name: /von Hand|ohne Suche|manuell/i }).all(); if (o.length) { await o[0].click(); await wait(1500); } const f = d.locator('input:not([type=checkbox]):not([type=radio]):not([type=file]):visible,textarea:visible'); const n = await f.count(); await tapEl(f.nth(n - 1)); const r = await R(v + '-5-dialog'); await zu(); return n + ' Felder ' + r; });
      await step(v + ' Reihe, unterstes Feld', async () => { await p.goto('https://localhost/'); await wait(4000); await p.getByText('Dandadan').first().click(); await wait(3500); const f = p.locator('input:not([type=checkbox]):not([type=radio]):not([type=file]):visible,textarea:visible'); const n = await f.count(); if (!n) return 'kein Feld'; await tapEl(f.nth(n - 1)); const r = await R(v + '-6-reihe'); await zu(); shot(v + '-6b-zu'); return n + ' Felder ' + r + ' danach ' + JSON.stringify(await vis()); });
      await step(v + ' quer mit Tastatur', async () => { await p.goto('https://localhost/'); await wait(3500); sh('settings put system accelerometer_rotation 0'); sh('settings put system user_rotation 1'); await wait(3000); const i = p.locator('input[placeholder^="Titel"]:visible').first(); await i.focus(); await tapEl(i); const r = await R(v + '-7-quer'); await zu(); sh('settings put system user_rotation 0'); await wait(2500); return r + ' danach ' + await R(v + '-8-hoch'); });
    }
    process.exit(0);
  }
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
  const vis = () => p.evaluate(() => { const e = document.activeElement; const r = e.getBoundingClientRect(); return { feld: e.placeholder || e.type, fenster: innerHeight, sichtbar: Math.round(visualViewport.height), unten: Math.round(r.bottom - visualViewport.offsetTop), wert: e.type === 'password' ? e.value.length : e.value }; });
  const tapEl = async (l) => { const b = await l.boundingBox(); const k = await p.evaluate(() => devicePixelRatio); const top = Number(/statusBars.*?frame=\[0,0\]\[\d+,(\d+)\]/.exec(sh('dumpsys window | grep -m1 "type=statusBars"'))?.[1] || 180); sh(`input tap ${Math.round((b.x + b.width / 3) * k)} ${Math.round((b.y + b.height / 2) * k + top)}`); await wait(2500); };
  await step('Tastatur Suche', async () => { await p.goto('https://localhost/'); await wait(4000); await tapEl(p.locator('input[placeholder^="Titel"]').first()); sh('input text blue'); await wait(6000); shot('k-suche'); const r = JSON.stringify(await vis()); sh('input keyevent 4'); await wait(1500); return r; });
  await step('Abmelden', async () => { await p.goto('https://localhost/'); await wait(3000); await p.getByRole('button', { name: /^Mehr/ }).last().click(); await wait(800); await p.getByText('Abmelden', { exact: true }).last().click(); await wait(3000); shot('t-abgemeldet'); return p.url() + ' ' + (await txt()).slice(0, 120); });
  await step('Tastatur Anmeldung', async () => { await tapEl(p.locator('input[type=password]').first()); sh('input text demo1234'); await wait(1500); shot('k-anmelden'); const r = JSON.stringify(await vis()); sh('input keyevent 4'); return r; });
  console.log('Skriptfehler', JSON.stringify(pageErr)); await dev.close(); process.exit(0);
})().catch((e) => { console.log('ABBRUCH', e.stack); process.exit(1); });
