// The module "Anime": the anime tab, its radar part and its background work (AniList list sync, new seasons). The list
// engine under /anime/* stays core, because "Filme & Serien" (core/modules/films) keeps its films and shows in the same
// animes rows; switching this module off hides the anime parts of the interface and pauses the anime-only jobs.
module.exports = { id: 'anime', name: 'Anime', beta: false, defaultOn: true, routes: [] };
