#!/usr/bin/env node
// node scripts/release/notes.js vX.Y.Z  → release text (downloads, checksums, signing state from the secrets
// in the environment); GitHub appends the generated change list.
const fs = require('fs');
const path = require('path');
const { detectSigning, notes } = require('./signing');
const { SUMS_NAME, BUNDLE_NAME, markerName, OIDC_ISSUER, SIGNER_IDENTITY } = require('../../services/update/constants');

const PTERODACTYL_UPDATE = 'upload the new `pterodactyl-manga-shelf.zip` in the File Manager, unpack it and overwrite the existing files (delete nothing beforehand; `data/`, `.env` and `ssl/` stay), then restart the server.';
const SYSTEM_PAGE_UPDATE = '**Update from the system page:** servers from v3.1.0 on install this release under System → Updates (Pterodactyl and self-installed headless binaries; signature checked). Docker, packages, the desktop app and older servers update as below.';
const BEFORE_UPDATING = '### Before updating';
const LOCALIZED_HEADING = /^### Before updating \([a-z]{2,3}(?:-[A-Za-z0-9]{2,4})?\)$/;
const CHANGELOG = path.join(__dirname, '..', '..', 'CHANGELOG.md');

function readChangelog(file = CHANGELOG) {
    try {
        return fs.readFileSync(file, 'utf8');
    } catch (e) {
        if (e.code === 'ENOENT') return '';
        throw e;
    }
}

/** The lines of the CHANGELOG section `## X.Y.Z` (without its heading), [] when there is none. */
function versionSection(changelog, version) {
    const lines = String(changelog || '').split(/\r?\n/);
    const heading = new RegExp(`^## v?${String(version).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`);
    const start = lines.findIndex(line => heading.test(line));
    if (start < 0) return [];
    const next = lines.findIndex((line, i) => i > start && /^#{1,2} /.test(line));
    return lines.slice(start + 1, next < 0 ? lines.length : next);
}

/** Body of the block under `heading` in a version section (trimmed), '' when there is none. */
function blockOf(section, heading) {
    const from = section.findIndex(line => line.trim() === heading);
    if (from < 0) return '';
    const to = section.findIndex((line, i) => i > from && /^#{1,3} /.test(line));
    return section.slice(from + 1, to < 0 ? section.length : to).join('\n').trim();
}

/** Body of the `### Before updating` block in the CHANGELOG section `## X.Y.Z` (trimmed), '' when there is none. */
function beforeUpdating(changelog, version) {
    return blockOf(versionSection(changelog, version), BEFORE_UPDATING);
}

/**
 * The `### Before updating` block and its translations (`### Before updating (de)`, …) of the CHANGELOG section `## X.Y.Z`,
 * English first, as [{ heading, text }]. The updater shows the block of the admin's UI language; servers before 4.4.0
 * read only the English one.
 */
function beforeUpdatingBlocks(changelog, version) {
    const section = versionSection(changelog, version);
    const headings = [BEFORE_UPDATING, ...new Set(section.map(line => line.trim()).filter(line => LOCALIZED_HEADING.test(line)))];
    return headings.map(heading => ({ heading, text: blockOf(section, heading) })).filter(block => block.text);
}

function verifyCommand() {
    return `cosign verify-blob ${SUMS_NAME} --bundle ${BUNDLE_NAME} --certificate-identity ${SIGNER_IDENTITY} --certificate-oidc-issuer ${OIDC_ISSUER}`;
}

function releaseNotes(tag, env = process.env, repository = env.GITHUB_REPOSITORY || 'LixNix-Swap-Org/manga-shelf', changelog = readChangelog()) {
    const version = tag.replace(/^v/, '');
    const image = `ghcr.io/${repository.toLowerCase()}`;
    const adminNotes = beforeUpdatingBlocks(changelog, version);
    return [
        ...adminNotes.flatMap(block => [block.heading, block.text, '']),
        '### Downloads',
        `- ${SYSTEM_PAGE_UPDATE}`,
        `- **Pterodactyl:** ${PTERODACTYL_UPDATE}`,
        `- **Docker:** \`docker compose pull && docker compose up -d\` (image \`${image}:${version}\`, also \`latest\`).`,
        '- **Headless server:** `manga-shelf-server-linux-x64`, `-linux-arm64`, `-windows-x64.exe`, `-macos-universal`; for Debian/Ubuntu and Fedora/RHEL the packages `manga-shelf-server_*.deb` / `manga-shelf-server-*.rpm` (systemd service).',
        '- **Desktop app:** Windows installer (`*-setup*.exe`) or portable `.exe`, macOS `.dmg`, Linux AppImage, `.deb`, `.rpm`.',
        '- **Phone:** Android APK, iPhone IPA.',
        '',
        `Checksums: \`${SUMS_NAME}\` (\`sha256sum -c ${SUMS_NAME} --ignore-missing\`), signed keyless with Sigstore by this repository's release workflow: bundle \`${BUNDLE_NAME}\`, version marker \`${markerName(version)}\`. Check the signature first (cosign v3):`,
        '',
        '```sh',
        verifyCommand(),
        '```',
        '',
        notes(detectSigning(env), env),
        ''
    ].join('\n');
}

if (require.main === module) {
    const tag = process.argv[2];
    if (!/^v\d+\.\d+\.\d+$/.test(tag || '')) {
        process.stderr.write('Aufruf: node scripts/release/notes.js vX.Y.Z\n');
        process.exit(2);
    }
    process.stdout.write(releaseNotes(tag));
}

module.exports = { releaseNotes, beforeUpdating, beforeUpdatingBlocks, verifyCommand, PTERODACTYL_UPDATE, SYSTEM_PAGE_UPDATE, BEFORE_UPDATING };
