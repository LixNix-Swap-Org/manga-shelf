// The entries a module gives to "Dazu gehört" (module hook `related`): animes rows of its kinds with the caller's own
// progress. Another account's progress never appears here.
const FIELDS = 'a.id, a.kind, a.title, a.title_de, a.cover_image, a.season_year, a.format, a.episodes';

/** The rows of `animeIds` whose kind passes `wants(kind)`, oldest first, each with my_status and my_episodes. */
function entriesOf(ctx, animeIds, wants) {
    if (!animeIds.length) return [];
    return ctx.db.prepare(`
        SELECT ${FIELDS}, p.status AS my_status, p.episodes_watched AS my_episodes
        FROM animes a LEFT JOIN anime_progress p ON p.anime_id = a.id AND p.user_id = ?
        WHERE a.id IN (${animeIds.map(() => '?').join(',')})
        ORDER BY a.season_year IS NULL, a.season_year, a.id
    `).all(ctx.user.id, ...animeIds).filter((row) => wants(row.kind || 'anime'));
}

module.exports = { entriesOf };
