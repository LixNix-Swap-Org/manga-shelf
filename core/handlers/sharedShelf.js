// A shelf shared by link: GET /shelves/shared?token=…[&q=…] (no session; routes/system.js issues the token, table
// shelf_share_links since migration 64). A read-only page for people without an account: the shelf's series with cover,
// title, author, publisher, status and how many volumes are there, and per series its volumes as "vorhanden", "bestellt",
// "erscheint bald" or "fehlt". Nothing personal: no prices, notes, condition, owners, reading marks, lendings, wishes or
// member names. Wished series without an owned volume are left out (they are the wishlist). The page has no script and
// no form that writes: the only form is the search, a GET to the same address.
const { sha256Hex } = require('../ical');
const { qstr } = require('../lib/query');
const { regularNumberedSql, ownedSoleVolumeSql, volumeOrderSql } = require('../lib/volumeNumber');
const { sharedPage, PAGE_HEADERS, html, safeCover } = require('./wishlist');

const SHARE_TOKEN = /^[A-Za-z0-9_-]{32,128}$/;
const USED_WRITE_GAP_MS = 60 * 60 * 1000;
const MAX_QUERY = 100;

/** The share row of a token: { shelf_id, token_hash, last_used_at }, else null. */
function shareFor(ctx, token) {
    if (typeof token !== 'string' || !SHARE_TOKEN.test(token)) return null;
    return ctx.db.prepare('SELECT shelf_id, token_hash, last_used_at FROM shelf_share_links WHERE token_hash = ?').get(sha256Hex(token)) || null;
}

const SERIES_SQL = `
    SELECT m.id, m.title, m.author, m.publisher, m.status, m.cover_image, m.total_volumes,
           COALESCE(SUM(CASE WHEN ${regularNumberedSql('v')} AND v.status = 'Vorhanden' THEN 1 ELSE 0 END), 0) + ${ownedSoleVolumeSql('m', 'v')} AS owned,
           COALESCE(SUM(CASE WHEN ${regularNumberedSql('v')} THEN 1 ELSE 0 END), 0) AS regular,
           COALESCE(SUM(CASE WHEN v.status = 'Vorhanden' THEN 1 ELSE 0 END), 0) AS any_owned
    FROM mangas m
    LEFT JOIN volumes v ON v.manga_id = m.id
    WHERE m.shelf_id = ? {SEARCH}
    GROUP BY m.id
    HAVING NOT (m.wish_priority IS NOT NULL AND any_owned = 0)
    ORDER BY m.title COLLATE NOCASE ASC, m.id ASC`;

const VOLUMES_SQL = `
    SELECT v.manga_id, v.volume_number, v.type, v.status
    FROM volumes v JOIN mangas m ON m.id = v.manga_id
    WHERE m.shelf_id = ?
    ORDER BY v.manga_id, ${volumeOrderSql('v')}`;

const STATE = {
    Vorhanden: ['vorhanden', 'have'],
    Vorbestellt: ['bestellt', 'ordered'],
    Bestellt: ['bestellt', 'ordered'],
    'Erscheint bald': ['erscheint bald', 'soon']
};
const stateOf = (status) => STATE[status] || ['fehlt', 'missing'];

function volumeLabel(v) {
    const raw = String(v.volume_number || '').trim();
    const numeric = /^\d+(?:[.,]\d+)?$/.test(raw);
    if (v.type === 'schuber') return /schuber/i.test(raw) ? raw : `Schuber ${raw}`.trim();
    if (v.type === 'special_edition') return numeric ? `Band ${raw} (Special Edition)` : raw;
    if (v.type === 'special') return numeric ? `Sonderband ${raw}` : raw;
    return numeric ? `Band ${raw}` : raw;
}

const count = (n, one, many) => (n === 1 ? `1 ${one}` : `${n.toLocaleString('de-DE')} ${many}`);

const SHELF_CSS = `
    h1 .dot { width: 12px; height: 12px; border-radius: 999px; flex-shrink: 0; }
    form { display: flex; gap: 8px; margin: 0 0 20px; }
    input[type=search] { flex: 1; min-width: 0; height: 44px; border-radius: 12px; border: 1px solid #334155; background: #020617; color: #f1f5f9; padding: 0 12px; font: inherit; font-size: .9rem; }
    button { height: 44px; border: 0; border-radius: 12px; background: #0284c7; color: #fff; font: inherit; font-weight: 700; padding: 0 16px; }
    ul.series { grid-template-columns: 1fr; gap: 10px; }
    ul.series > li { display: block; padding: 0; border-color: #1e293b; }
    details > summary { display: flex; gap: 12px; padding: 12px; cursor: pointer; list-style: none; }
    details > summary::-webkit-details-marker { display: none; }
    details[open] > summary { border-bottom: 1px solid #1e293b; }
    .count { display: inline-block; font-size: .7rem; font-weight: 700; color: #e2e8f0; }
    .status { display: inline-block; font-size: .65rem; font-weight: 700; padding: 2px 6px; border-radius: 8px; border: 1px solid #334155; color: #cbd5e1; margin-left: 6px; }
    ol { list-style: none; margin: 0; padding: 10px 12px 12px; display: grid; gap: 6px; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); }
    ol li { display: flex; justify-content: space-between; gap: 8px; padding: 6px 10px; border-radius: 10px; background: #0f172a; border: 1px solid #1e293b; font-size: .75rem; }
    .have { color: #6ee7b7; } .ordered { color: #93c5fd; } .soon { color: #fcd34d; } .missing { color: #94a3b8; }
`;

function sharedShelf(ctx, { query }) {
    const share = shareFor(ctx, qstr(query.token));
    const shelf = share && ctx.db.prepare('SELECT id, name, color FROM shelves WHERE id = ?').get(share.shelf_id);
    if (!shelf) {
        return {
            status: 404,
            body: sharedPage('Regal nicht gefunden', `<h1>Regal nicht gefunden</h1>
<p class="lead">Dieser Link gilt nicht mehr: das Regal wird nicht mehr geteilt oder es gibt einen neuen Link.</p>`, SHELF_CSS),
            headers: PAGE_HEADERS
        };
    }
    const nowMs = ctx.now().getTime();
    if (!(share.last_used_at > nowMs - USED_WRITE_GAP_MS)) {
        ctx.db.prepare('UPDATE shelf_share_links SET last_used_at = ? WHERE token_hash = ?').run(nowMs, share.token_hash);
    }
    const q = String(qstr(query.q) || '').trim().slice(0, MAX_QUERY);
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const search = q ? "AND (m.title LIKE ? ESCAPE '\\' OR m.alt_title LIKE ? ESCAPE '\\' OR m.author LIKE ? ESCAPE '\\' OR m.publisher LIKE ? ESCAPE '\\')" : '';
    const series = ctx.db.prepare(SERIES_SQL.replace('{SEARCH}', search)).all(shelf.id, ...(q ? [like, like, like, like] : []));
    const volumes = new Map();
    for (const v of ctx.db.prepare(VOLUMES_SQL).all(shelf.id)) {
        if (!volumes.has(v.manga_id)) volumes.set(v.manga_id, []);
        volumes.get(v.manga_id).push(v);
    }
    const totals = ctx.db.prepare(`
        SELECT count(DISTINCT m.id) AS series, COALESCE(SUM(CASE WHEN v.status = 'Vorhanden' THEN 1 ELSE 0 END), 0) AS volumes
        FROM mangas m LEFT JOIN volumes v ON v.manga_id = m.id WHERE m.shelf_id = ?
          AND NOT (m.wish_priority IS NOT NULL AND NOT EXISTS (SELECT 1 FROM volumes o WHERE o.manga_id = m.id AND o.status = 'Vorhanden'))
    `).get(shelf.id);

    const items = series.map((m) => {
        const cover = safeCover(m.cover_image);
        const total = Math.max(Number(m.total_volumes) || 0, m.regular);
        const own = total > 0 ? `${m.owned} von ${total}` : count(m.any_owned, 'Band', 'Bände');
        const list = (volumes.get(m.id) || []).map((v) => {
            const [text, cls] = stateOf(v.status);
            return `<li><span>${html(volumeLabel(v))}</span><span class="${cls}">${text}</span></li>`;
        }).join('');
        return `<li><details><summary>${cover ? `<img class="cover" src="${html(cover)}" alt="" loading="lazy">` : '<div class="cover" aria-hidden="true"></div>'}
<div><p class="title">${html(m.title)}</p>${m.author || m.publisher ? `<p class="meta">${html([m.author, m.publisher].filter(Boolean).join(' · '))}</p>` : ''}
<span class="count">${html(own)}</span>${m.status ? `<span class="status">${html(m.status)}</span>` : ''}</div></summary>
${list ? `<ol>${list}</ol>` : '<p class="empty">Noch keine Bände eingetragen.</p>'}</details></li>`;
    }).join('\n');

    const heading = `Regal „${shelf.name}“`;
    const color = /^#[0-9a-fA-F]{6}$/.test(shelf.color || '') ? shelf.color : '#6366f1';
    const body = sharedPage(heading, `<h1><span class="dot" style="background:${color}" aria-hidden="true"></span>${html(heading)}</h1>
<p class="lead">${count(totals.series, 'Reihe', 'Reihen')} · ${count(totals.volumes, 'Band', 'Bände')} · nur zum Ansehen, aus Manga Shelf</p>
<form method="get" action="/api/shelves/shared" role="search"><input type="hidden" name="token" value="${html(qstr(query.token))}">
<label for="q" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">In diesem Regal suchen</label>
<input id="q" type="search" name="q" value="${html(q)}" placeholder="In diesem Regal suchen …" maxlength="${MAX_QUERY}"><button type="submit">Suchen</button></form>
${series.length ? `<ul class="series">${items}</ul>` : `<p class="empty">${q ? 'Keine Reihe passt zu dieser Suche.' : 'In diesem Regal steht noch nichts.'}</p>`}
<footer>Wer den Link hat, kann dieses Regal sehen. Ändern lässt es sich nur in Manga Shelf.</footer>`, SHELF_CSS);
    return { body, headers: PAGE_HEADERS };
}

module.exports = { sharedShelf, shareFor, SHARE_TOKEN };
