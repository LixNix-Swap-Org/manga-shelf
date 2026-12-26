// Helpers of the module "Kinoprogramm": addresses and local times. A showing starts at "YYYY-MM-DDTHH:MM" on the clock of the cinema.
const CINEMA_ZONE = 'Europe/Berlin';
// the versions a showing can carry
const TAGS = ['OV', 'OmU', 'OmeU', '3D'];
const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** "YYYY-MM-DDTHH:MM" on the clock of `timeZone` at the moment `ms`. */
function localAt(ms, timeZone = CINEMA_ZONE) {
    const parts = {};
    for (const { type, value } of new Intl.DateTimeFormat('en-CA', {
        timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
    }).formatToParts(new Date(ms))) parts[type] = value;
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

const asUtc = (local) => {
    const m = LOCAL.exec(local);
    return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])) : NaN;
};

/** The moment (ms) of a local time, or NaN. In the hour a clock change skips or repeats one of the two moments is taken. */
function msOf(local, timeZone = CINEMA_ZONE) {
    const wall = asUtc(local);
    if (!Number.isFinite(wall)) return NaN;
    let ms = wall;
    // the offset at the guess is the offset at the result except around a clock change: a second round settles that
    for (let i = 0; i < 2; i++) ms = wall - (asUtc(localAt(ms, timeZone)) - ms);
    return ms;
}

/** The day `count` days after "YYYY-MM-DD". */
function addDays(day, count) {
    const [y, m, d] = day.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + count)).toISOString().slice(0, 10);
}

/** URL or null; URL.parse() is missing in the older WebViews of the app. */
function parseUrl(value, base) {
    try {
        return new URL(value, base);
    } catch (_) {
        return null;
    }
}

module.exports = { CINEMA_ZONE, TAGS, localAt, msOf, addDays, parseUrl };
