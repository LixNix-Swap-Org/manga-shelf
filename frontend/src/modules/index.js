// The frontend side of the built-in modules ("Bereiche", core/modules/index.js): one manifest per module in
// modules/<id>/index.js. The dashboard asks this list which module owns a main view, so it never names a module to
// hide its views; whether a module is on comes from the server (hooks/useModules.js).
import anime from './anime/index.js';
import boardgames from './boardgames/index.js';
import cards from './cards/index.js';
import cinema from './cinema/index.js';
import films from './films/index.js';
import budget from './budget/index.js';
import related from './related/index.js';

export const FRONTEND_MODULES = Object.freeze([anime, films, budget, related, cards, boardgames, cinema]);

const byView = new Map(FRONTEND_MODULES.flatMap((m) => m.views.map((view) => [view, m.id])));

/** Every main view a module brings. */
export const MODULE_VIEWS = Object.freeze(FRONTEND_MODULES.flatMap((m) => m.views));

/** The id of the module a main view belongs to, or null for a view of the core (shelf, shopping list, radar). */
export const moduleOfView = (view) => byView.get(view) ?? null;

/** The manifest of a module id, or null. */
export const moduleById = (id) => FRONTEND_MODULES.find((m) => m.id === id) ?? null;
