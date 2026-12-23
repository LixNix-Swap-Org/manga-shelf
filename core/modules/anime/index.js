// The module "Anime": the anime tab, its radar part and its background work (AniList list sync, new seasons). The list
// engine under /anime/* stays core, because "Filme & Serien" (core/modules/films) keeps its films and shows in the same
// animes rows; switching this module off hides the anime parts of the interface and pauses the anime-only jobs.
// `jobs`: the background jobs of services/scheduler.js that pause while the module is off (jobEnabled)
const { entriesOf } = require('../related/entries');

/** "Dazu gehört": the entries of the anime tab; films and shows only while no other module takes them (`kinds`). */
function related(ctx, { animeIds }) {
    const claimed = require('../index').claimedKinds(ctx);
    return entriesOf(ctx, animeIds, (kind) => !claimed.includes(kind));
}

module.exports = { id: 'anime', name: 'Anime', beta: false, defaultOn: true, routes: [], hooks: { related }, jobs: ['animeListSync', 'newSeasons'] };
