// Documentation checks: .env.example, README.md and docs/*.md stay consistent with the code.
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');
const { ENTRIES, MIN_SETUP_TOKEN_LENGTH } = require('../utils/config');
const { DEFAULT_TRUST_PROXY } = require('../utils/trustProxy');

const CONFIG_NAMES = new Set(ENTRIES.flatMap((e) => [e.name, ...(e.aliases || [])]));
const DOCUMENTED = ENTRIES.filter((e) => e.doc !== false).map((e) => e.name);

function sourceFiles(dir) {
    const out = [];
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
        const rel = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name !== 'node_modules') out.push(...sourceFiles(rel));
        } else if (entry.name.endsWith('.js')) {
            out.push(rel);
        }
    }
    return out;
}

// Code that reads environment variables outside utils/config.js (anime gateway, API keys, remote and browser scripts)
const CODE = ['index.js', 'healthcheck.js', ...['core', 'routes', 'services', 'middleware', 'utils', 'scripts', 'test/browser'].flatMap(sourceFiles)]
    .map(read).join('\n');

const slug = (heading) => heading.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');

describe('.env.example', () => {
    const example = read('.env.example');
    const names = [...example.matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]);

    test('every variable it names is read by the server or a script', () => {
        assert.ok(names.length > 20);
        const unknown = names.filter((name) => !CONFIG_NAMES.has(name) && !new RegExp(`\\b${name}\\b`).test(CODE));
        assert.deepEqual(unknown, [], `.env.example names variables nobody reads: ${unknown.join(', ')}`);
    });

    test('the commented example values are accepted by utils/config.js', () => {
        const { readConfig } = require('../utils/config');
        const values = Object.fromEntries([...example.matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=(\S.*?)\s*(?:#.*)?$/gm)]
            .filter((m) => CONFIG_NAMES.has(m[1]))
            .map((m) => [m[1], m[2]]));
        assert.ok(Object.keys(values).length > 10);
        const { warnings, errors } = readConfig(values);
        assert.deepEqual([...errors, ...warnings], []);
    });
});

// Text from the first line that starts with `heading` up to the next heading of the same or a higher level.
function section(readme, heading) {
    const level = /^#+/.exec(heading)[0].length;
    const start = readme.split('\n').findIndex((line) => line.startsWith(heading));
    assert.ok(start >= 0, `README heading "${heading}" missing`);
    const lines = readme.split('\n').slice(start);
    const next = lines.findIndex((line, i) => i > 0 && new RegExp(`^#{1,${level}} `).test(line));
    return (next < 0 ? lines : lines.slice(0, next)).join('\n');
}

// README.md is the short overview; the details live in docs/*.md. Released servers link to the README headings
// "Updating" and "HTTPS and reverse proxy" (routes/system.js, the system page, the dashboard footer), so those stay.
const DOC_FILES = fs.readdirSync(path.join(root, 'docs')).filter((f) => f.endsWith('.md')).sort().map((f) => `docs/${f}`);
const doc = (rel) => read(rel);
const ALL_DOCS = ['README.md', ...DOC_FILES];
const anchorsOf = (text) => new Set([...text.replace(/^```[\s\S]*?^```$/gm, '').matchAll(/^#{1,4} (.+)$/gm)].map((m) => slug(m[1])));

describe('README.md and docs/', () => {
    const readme = read('README.md');
    const anchors = anchorsOf(readme);
    const installation = doc('docs/installation.md');
    const configuration = doc('docs/configuration.md');
    const apps = doc('docs/apps.md');
    const development = doc('docs/development.md');
    const everything = ALL_DOCS.map(read).join('\n');

    test('links only to the current repository', () => {
        assert.ok(!everything.toLowerCase().includes('github.com/moltreshd'), 'the docs link to the old repository');
        assert.ok(readme.includes('](https://github.com/LixNix-Swap-Org/manga-shelf)'), 'README misses the repository link');
    });

    test('the README stays a short overview that links to every page of docs/', () => {
        assert.ok(DOC_FILES.length >= 6, DOC_FILES.join(', '));
        assert.ok(readme.split('\n').length < 150, `README has ${readme.split('\n').length} lines`);
        for (const file of DOC_FILES) assert.ok(readme.includes(`](${file})`), `README does not link to ${file}`);
    });

    test('every link to a heading or a local file points at something that exists', () => {
        const broken = [];
        for (const file of ALL_DOCS) {
            const text = read(file);
            for (const [, target] of text.matchAll(/\]\(((?!https?:|mailto:)[^)\s]+)\)/g)) {
                const [rel, anchor] = target.split('#');
                const resolved = rel ? path.posix.normalize(path.posix.join(path.posix.dirname(file), rel)) : file;
                if (!fs.existsSync(path.join(root, resolved))) { broken.push(`${file}: ${target}`); continue; }
                if (anchor && (!resolved.endsWith('.md') || !anchorsOf(read(resolved)).has(anchor))) broken.push(`${file}: ${target}`);
            }
        }
        assert.deepEqual(broken, []);
    });

    test('keeps the README headings that released servers link to', () => {
        const footer = read('frontend/src/components/dashboard/DashboardFooter.jsx');
        const url = /HTTPS_GUIDE_URL = '([^']+)'/.exec(footer)[1];
        assert.ok(url.startsWith('https://github.com/LixNix-Swap-Org/manga-shelf#'), url);
        assert.ok(anchors.has(url.split('#')[1]), `README has no heading for ${url}`);
        assert.match(section(readme, '## HTTPS and reverse proxy'), /TRUST_PROXY/);
        assert.match(section(installation, '## HTTPS and reverse proxy'), /TRUST_PROXY/);
        assert.match(read('routes/system.js'), /#updating`/);
        assert.match(read('frontend/src/components/system/updateModel.js'), /#updating`/);
        assert.ok(anchors.has('updating'));
        assert.match(section(readme, '## Updating'), /\]\(docs\/updating\.md/);
    });

    test('the variable table lists every variable of utils/config.js and only real ones', () => {
        const config = section(configuration, '## Environment variables');
        const missing = DOCUMENTED.filter((name) => !config.includes(`\`${name}\``));
        assert.deepEqual(missing, [], `missing from the variable table: ${missing.join(', ')}`);
        const rows = config.split('\n').filter((line) => /^\| `[A-Z]/.test(line));
        const named = rows.flatMap((line) => [...line.split('|')[1].matchAll(/`([A-Z][A-Z0-9_]+)`/g)].map((m) => m[1]));
        const unknown = named.filter((name) => !CONFIG_NAMES.has(name) && !new RegExp(`\\b${name}\\b`).test(CODE));
        assert.deepEqual(unknown, []);
    });

    test('states the TRUST_PROXY default and the SETUP_TOKEN minimum of the code', () => {
        assert.match(configuration, new RegExp(`\\| \`TRUST_PROXY\` \\| \`${DEFAULT_TRUST_PROXY}\` \\|`));
        assert.match(installation, new RegExp(`at least ${MIN_SETUP_TOKEN_LENGTH} characters`));
        assert.doesNotMatch(everything, new RegExp(`at least (?!${MIN_SETUP_TOKEN_LENGTH}\\b|32\\b)\\d+ characters`));
    });

    test('the manual ZIP names what package.js ships', () => {
        const { PACKAGE_FILES, FRONTEND_DIST } = require('../package');
        const pterodactyl = section(installation, '## Pterodactyl');
        const manual = pterodactyl.slice(pterodactyl.indexOf('If `npm run package` fails'));
        assert.ok(manual.length > 100, 'manual ZIP instructions missing');
        for (const file of [...PACKAGE_FILES, FRONTEND_DIST]) assert.ok(manual.includes(`\`${file}`), `${file} missing from the ZIP instructions`);
        assert.match(manual, /"files"/);
        const shipped = JSON.parse(read('package.json')).files;
        for (const file of shipped) assert.ok(manual.includes(`\`${file}\``), `${file} from package.json "files" missing from the ZIP instructions`);
    });

    test('gives the same Pterodactyl update instruction as the release text', () => {
        const { PTERODACTYL_UPDATE, releaseNotes } = require('../scripts/release/notes');
        assert.ok(section(installation, '## Pterodactyl').includes(`**Update:** ${PTERODACTYL_UPDATE}`));
        assert.ok(releaseNotes('v1.2.3', {}).includes(PTERODACTYL_UPDATE));
        assert.doesNotMatch(everything + PTERODACTYL_UPDATE, /delete (the )?old files except `data\/`/i);
    });

    test('runs console commands in Docker as node and explains docker attach', () => {
        const execs = [...everything.matchAll(/docker exec [^`]*scripts\/admin\.js/g)].map((m) => m[0]);
        assert.ok(execs.length >= 1);
        assert.deepEqual(execs.filter((cmd) => !/ -u node /.test(cmd)), []);
        assert.match(installation, /`docker attach`[^\n]*`stdin_open: true`[^\n]*`tty: true`/);
        const compose = read('docker-compose.yml');
        assert.match(compose, /^\s*# stdin_open: true$/m);
        assert.match(compose, /^\s*# tty: true$/m);
        assert.doesNotMatch(read('.env.example'), /\(Pterodactyl, docker attach\)/);
    });

    test('the console command table lists every command of services/console.js', () => {
        const { COMMANDS } = require('../services/console');
        const table = section(installation, '## First start');
        const missing = COMMANDS.map((c) => c.usage.split(' ')[0]).filter((name) => !table.includes(`| \`${name}`));
        assert.deepEqual(missing, []);
    });

    test('the headless self-build installs the root dependencies before build-sea.js', () => {
        const line = installation.split('\n').find((l) => l.includes('node scripts/server-bin/build-sea.js') && l.startsWith('Build it yourself'));
        assert.ok(line, 'self-build line of the headless server missing');
        const command = /`([^`]*build-sea\.js)`/.exec(line)[1];
        assert.match(command, /^npm ci && /);
    });

    test('names the headless defaults of scripts/server-bin/cli.js', () => {
        const { defaultDataDir } = require('../scripts/server-bin/cli');
        const headless = section(installation, '## Headless server binary');
        assert.ok(headless.includes(`\`${defaultDataDir('linux', {}, '~')}\``));
        assert.ok(headless.includes(`\`${defaultDataDir('darwin', {}, '~')}\``));
        assert.ok(headless.includes('`%LOCALAPPDATA%\\manga-shelf\\data`'));
    });

    test('the desktop command line names exactly the flags of desktop/modes.js', () => {
        const source = read('desktop/modes.js');
        const parser = source.slice(source.indexOf('function parseArgs('), source.indexOf('const isLoopback'));
        const handled = new Set([...parser.matchAll(/name === '([a-z-]+)'/g)].map((m) => m[1]));
        assert.ok(handled.size >= 7);
        const line = section(apps, '## Desktop app').split('\n').find((l) => l.includes('Command line: `--'));
        assert.ok(line, 'desktop command line missing');
        const named = new Set([...line.matchAll(/`--([a-z-]+)/g)].map((m) => m[1]));
        assert.deepEqual([...named].sort(), [...handled].sort());
    });

    test('puts the headless command line above the environment', () => {
        assert.match(section(configuration, '## Environment variables'), /order of priority: the command line of the headless server[^\n]*, the environment/);
    });

    test('has the section for use away from home', () => {
        const away = section(apps, '## Away from home');
        assert.match(away, /offline copy/);
        assert.match(away, /Tailscale/);
        assert.match(away, /\]\(installation\.md#https-and-reverse-proxy\)/);
    });

    test('the npm script table names only scripts of package.json', () => {
        const scripts = JSON.parse(read('package.json')).scripts;
        const rows = section(development, '## npm scripts').split('\n').filter((line) => line.startsWith('| `npm '));
        assert.ok(rows.length >= 10);
        const names = rows.map((line) => /^\| `npm (?:run )?([\w:-]+)`/.exec(line)[1]);
        assert.deepEqual(names.filter((name) => !scripts[name]), []);
        for (const name of ['dev', 'test', 'test:frontend', 'lint', 'package', 'build:server', 'test:e2e']) assert.ok(names.includes(name), name);
    });

    test('the signing table names exactly the secrets the release workflow passes on', () => {
        const workflow = read('.github/workflows/release.yml');
        const passed = new Set([...workflow.matchAll(/secrets\.([A-Z][A-Z0-9_]+)/g)].map((m) => m[1]));
        passed.delete('RELEASE_TOKEN');
        const rows = section(development, '## Signing').split('\n').filter((line) => /^\| `[A-Z]/.test(line));
        const named = new Set(rows.flatMap((line) => [...line.split('|')[1].matchAll(/`([A-Z][A-Z0-9_]+)`/g)].map((m) => m[1])));
        assert.deepEqual([...named].sort(), [...passed].sort());
        assert.match(section(development, '## Release workflow'), /`RELEASE_TOKEN`/);
    });

    test('the workflows it names exist and the release workflow is called Release', () => {
        assert.match(read('.github/workflows/release.yml'), /^name: Release$/m);
        assert.match(development, /Actions → \*\*Release\*\* → \*\*Run workflow\*\*/);
    });

    test('the languages section lists every UI language of core/lib/locales.js', () => {
        const { UI_LOCALES } = require('../core/lib/locales');
        const languages = section(doc('docs/features.md'), '## Languages');
        assert.match(languages, new RegExp(`\\b${UI_LOCALES.length} languages\\b`));
        assert.deepEqual(UI_LOCALES.filter((code) => !languages.includes(`(\`${code}\`)`)), []);
        assert.match(languages, /Gotcha 38/);
        assert.match(readme, new RegExp(`\\b${UI_LOCALES.length} languages\\b`));
    });

    test('the example files it names exist', () => {
        const names = new Set([...everything.matchAll(/`([\w.-]+\.(?:example|ya?ml))`/g)].map((m) => m[1]));
        const places = ['', '.github/workflows'];
        const missing = [...names].filter((name) => !places.some((dir) => fs.existsSync(path.join(root, dir, name))));
        assert.deepEqual(missing, []);
    });
});

describe('CHANGELOG.md', () => {
    const changelog = read('CHANGELOG.md');

    test('names the migrations up to LATEST_SCHEMA_VERSION and no fixed branch hash as its state', () => {
        const { LATEST_SCHEMA_VERSION } = require('../core/schema');
        const range = /\*\*Database migrations 12–(\d+)\*\*/.exec(changelog);
        assert.ok(range, 'migration line missing');
        assert.equal(Number(range[1]), LATEST_SCHEMA_VERSION);
        const state = changelog.split('\n').find((line) => line.startsWith('State:'));
        assert.match(state, /see `git log`/);
        assert.deepEqual([...state.matchAll(/`([0-9a-f]{7,40})`/g)].map((m) => m[1]), ['f0c2a64']);
    });

    test('says the console passwort-reset ends the calendar feed, as services/console.js does', () => {
        assert.match(read('services/console.js'), /revokeFeedTokens\(db, user\.id\)/);
        const line = changelog.split('\n').find((l) => l.startsWith('- **Calendar feed** ends'));
        assert.match(line, /console command `passwort-reset`/);
        assert.doesNotMatch(line, /not yet/);
    });
});

describe('device backups in docs/', () => {
    const apps = read('docs/apps.md');

    test('the apps section and the standalone section say iOS backs up the app data and Android does not', () => {
        const phones = section(apps, '## Android and iPhone');
        const standalone = section(apps, '## Use without a server');
        for (const part of [phones, standalone]) {
            assert.match(part, /iCloud/);
            assert.match(part, /Android/);
            assert.match(part, /ZIP/);
        }
        const rules = read('mobile/android/app/src/main/res/xml/backup_rules.xml');
        assert.match(rules, /manga\.db/);
    });

    test('the backup section explains that accounts from an app backup need a password reset', () => {
        const backups = section(read('docs/configuration.md'), '## Backups and restore');
        assert.match(backups, /Backup from the app/);
        assert.match(backups, /password reset/);
        assert.match(backups, /`passwort-reset <name>`/);
    });
});

describe('deploy examples', () => {
    test('the egg variables and the compose environment are variables of utils/config.js', () => {
        const egg = JSON.parse(read('egg-manga-shelf.json'));
        // BEHIND_PROXY exists only in the egg: its startup command turns it into TRUST_PROXY
        for (const v of egg.variables.filter((x) => x.env_variable !== 'BEHIND_PROXY')) assert.ok(CONFIG_NAMES.has(v.env_variable), v.env_variable);
        const compose = read('docker-compose.yml');
        const env = [...compose.matchAll(/^\s*#?\s*- ([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]).filter((n) => n !== 'NODE_ENV');
        assert.ok(env.length >= 3);
        for (const name of env) assert.ok(CONFIG_NAMES.has(name), name);
    });
});

describe('nginx.conf.example', () => {
    const conf = read('nginx.conf.example');
    const active = conf.split('\n').map((line) => line.replace(/#.*$/, '').trim()).filter(Boolean);
    let tmp;

    before(() => {
        tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-docs-'));
        process.env.DATA_DIR = tmp;
        process.env.LOG_LEVEL = 'silent';
    });
    after(() => {
        if (require.cache[require.resolve('../db')]) require('../db').closeDb();
        fs.rmSync(tmp, { recursive: true, force: true });
    });

    test('is structurally valid: balanced blocks, every directive ends with a semicolon', () => {
        let depth = 0;
        for (const line of active) {
            depth += (line.match(/\{/g) || []).length - (line.match(/\}/g) || []).length;
            assert.ok(depth >= 0, `unbalanced at "${line}"`);
            assert.match(line, /[;{}]$/, `"${line}" does not end with ; { or }`);
        }
        assert.equal(depth, 0);
    });

    test('starts before certbot: no ssl listener without a certificate, no http2 directive older nginx rejects', () => {
        const sslListen = active.some((line) => /^listen\b.*\bssl\b/.test(line));
        const cert = active.some((line) => /^ssl_certificate\s/.test(line));
        assert.ok(!sslListen || cert, 'listen ... ssl needs an ssl_certificate');
        assert.ok(!active.some((line) => /^http2\s+on\b/.test(line)), '"http2 on" needs nginx 1.25.1+');
    });

    test('the body limit is above the backup upload limit of the app', () => {
        const m = /^client_max_body_size\s+(\d+)([kKmMgG]?);$/m.exec(active.join('\n'));
        assert.ok(m, 'client_max_body_size missing');
        const unit = { '': 1, k: 1024, m: 1024 ** 2, g: 1024 ** 3 }[m[2].toLowerCase()];
        const { uploadBackup } = require('../middleware/upload');
        assert.ok(Number(m[1]) * unit > uploadBackup.limits.fileSize, `${m[1]}${m[2]} <= ${uploadBackup.limits.fileSize}`);
    });

    test('overwrites X-Forwarded-For and forwards the real scheme', () => {
        assert.ok(active.includes('proxy_set_header X-Forwarded-For $remote_addr;'));
        assert.ok(active.includes('proxy_set_header X-Forwarded-Proto $scheme;'));
        assert.ok(!active.some((line) => line.includes('$proxy_add_x_forwarded_for')));
    });
});
