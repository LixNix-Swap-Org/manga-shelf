// Source files for the module "Kinoprogramm": <DATA_DIR>/cinema-sources/*.js, one per provider, put there by the server's
// owner (contract: core/modules/cinema/extra.js). They are code and run with the rights of the server, so only files a
// person placed on the server count: nothing in the app writes there (a restore only unpacks the database and flat image
// files), and a link or a folder or file that others on the machine may write to is refused. An update leaves DATA_DIR alone.
// Loaded once, when the module asks first; a new or changed file needs a restart.
const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');
const log = require('../utils/logger').child('cinema-sources');
const { sourceProblem } = require('../core/modules/cinema/extra');

const FOLDER = 'cinema-sources';
const FILE = /^[A-Za-z0-9][A-Za-z0-9_-]*\.js$/;

/** Why `target` is not taken as code of the server's owner, or null. Windows has no such mode bits. */
function placeProblem(target, wanted) {
    const st = fs.lstatSync(target);
    if (st.isSymbolicLink() || !(wanted === 'dir' ? st.isDirectory() : st.isFile())) return wanted === 'dir' ? 'kein echter Ordner' : 'keine echte Datei';
    if (process.platform !== 'win32' && (st.mode & 0o022)) return 'auch andere dürfen hineinschreiben (Rechte: 755 für den Ordner, 644 für die Datei)';
    return null;
}

/** The usable sources of `dataDir`; a file with a problem is named in the log and left out. */
function loadSources(dataDir) {
    const dir = path.join(dataDir, FOLDER);
    if (!fs.existsSync(dir)) return [];
    const problem = placeProblem(dir, 'dir');
    if (problem) {
        log.warn(`${FOLDER} wird nicht gelesen: ${problem}`);
        return [];
    }
    const sources = [];
    for (const name of fs.readdirSync(dir).filter((n) => FILE.test(n)).sort()) {
        const file = path.join(dir, name);
        try {
            const refused = placeProblem(file, 'file');
            const source = refused ? null : createRequire(file)(file);
            const wrong = refused || sourceProblem(source) || (sources.some((s) => s.id === source.id) ? 'id gibt es schon' : null);
            if (wrong) log.warn(`${name} wird nicht verwendet: ${wrong}`);
            else sources.push(source);
        } catch (err) {
            log.warn(`${name} lässt sich nicht laden: ${err && err.message}`);
        }
    }
    if (sources.length) log.info(`Quelldateien geladen: ${sources.length}`);
    return sources;
}

let loaded = null;
/** The sources of this server, read once. */
function cinemaSources(dataDir) {
    if (!loaded) loaded = loadSources(dataDir);
    return loaded;
}

module.exports = { cinemaSources, loadSources };
