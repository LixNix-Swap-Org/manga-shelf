// every second series (and the volumes of Dandadan) gets its covers as own uploads on the server, the rest stays on the web
const { DatabaseSync } = require('node:sqlite'); const fs = require('fs');
(async () => {
  const d = new DatabaseSync('/tmp/emu/data/manga.db'); fs.mkdirSync('/tmp/emu/data/uploads', { recursive: true });
  const get = async (url, name) => { const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status); const f = name + '.' + (/\.(\w+)$/.exec(url)?.[1] || 'jpg'); fs.writeFileSync('/tmp/emu/data/uploads/' + f, Buffer.from(await r.arrayBuffer())); return '/uploads/' + f; };
  let n = 0; const rows = d.prepare("select id,title,cover_image c from mangas where cover_image like 'https:%' order by id").all();
  for (const [i, m] of rows.entries()) if (i % 2 === 0 || m.title === 'Dandadan') try { d.prepare('update mangas set cover_image=? where id=?').run(await get(m.c, 'reihe-' + m.id), m.id); n++; } catch (e) { console.log(e.message); }
  for (const v of d.prepare("select v.id,v.cover_image c from volumes v join mangas m on m.id=v.manga_id where m.title='Dandadan' and v.cover_image like 'https:%'").all()) try { d.prepare('update volumes set cover_image=? where id=?').run(await get(v.c, 'band-' + v.id), v.id); n++; } catch (e) { console.log(e.message); }
  console.log('eigene Cover:', n, 'von', rows.length, 'Reihen'); d.close();
})();
