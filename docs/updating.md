# Updating

As an admin, open **System → Updates** to see every published release. Where the server can replace itself (Pterodactyl, a headless binary installed under your own user), "Auf vX aktualisieren", or another version plus "Herunterladen und prüfen", downloads and checks the release in the background. You can close the dialog meanwhile, and "Abbrechen" discards the download. "Installieren" asks for your password again, creates a verified database backup and restarts the server. The page reloads by itself once the new version answers; after 3 minutes it shows where to look (panel console, journalctl, launchd log, or the start command). Everywhere else the card shows the exact command or download link for the chosen version.

Only newer versions can be installed with a click (the one exception is "Zurück zu v…", see "Going back" below), and only releases from 3.1.0 on carry the signature the check needs (older ones show "ohne Signatur"). The step from 3.0.0 to 3.1.0 is therefore the last manual one for Pterodactyl servers and self-installed binaries; servers before 3.1.0 have no Updates card. The phone apps and the desktop app are updated separately from the server.

## By install type

* **Pterodactyl** (recognised by the variable `P_SERVER_UUID` that the panel sets; the program folder must be writable): installs `pterodactyl-manga-shelf.zip` by itself. After the switch the server exits with code 75 and Wings starts it again like after a crash; if it stays stopped, press **Start** in the panel. The console shows `[Update] Neustart für Update auf vX (Exit 75 beabsichtigt)` first, and the panel console then shows a crash with exit code 75: that is intended. When a release changes the production dependencies, the start command has to install them (`npm install` or `npm ci`, as the egg does), otherwise the update is refused before anything changes. Only the files the ZIP ships are replaced; files the previous release listed in its `.manga-shelf-release.json` (3.1.0 and newer) and the new one no longer ships are moved aside, and `data/`, `node_modules/`, `.env`, `ssl/`, `uploads/` and files of your own are never touched.
* **Headless binary in a folder of your own** (the file belongs to the account that runs it, is not a link, cannot be changed by others and is not in a system folder such as `/usr/bin`, `/usr/local/bin` or `Program Files`): replaces the file. Started by systemd (`install-service --user`) or launchd (the macOS LaunchAgent) it exits with code 75 and the service manager starts the new file; started by hand (also on Windows) it exits cleanly after the switch and the page shows the command to start it again.
* **Everything else** shows the steps for the version you pick:
  * Linux service made with `sudo … install-service`: `curl -LO <download link> && chmod +x <file> && sudo ./<file> install-service` plus your usual options.
  * Debian/Ubuntu/Fedora packages: `curl -LO <download link> && sudo apt install ./<file>` or `sudo dnf install ./<file>`.
  * Windows task: download `manga-shelf-server-windows-x64.exe` and run `manga-shelf-server-windows-x64.exe install-service` in a command prompt as Administrator, with your usual options.
  * Any other binary you cannot change (system folder, another owner): replace the file as its owner and restart it.
  * Docker: `docker compose pull && docker compose up -d` for the newest release. For another version put the line `image: ghcr.io/lixnix-swap-org/manga-shelf:X.Y.Z` into `docker-compose.yml` and run `docker compose up -d`. Started with `docker run`: `docker pull ghcr.io/lixnix-swap-org/manga-shelf:X.Y.Z`, remove the container and run the same `docker run` command again with that tag.
  * Desktop app (also for a server it hosts): install the new version from the [releases](https://github.com/LixNix-Swap-Org/manga-shelf/releases).
  * From source: unpack `pterodactyl-manga-shelf.zip` of the release over the program files (`data/`, `.env` and `ssl/` stay) and run `npm ci --omit=dev`, or check out the tag (`git fetch --tags && git checkout vX.Y.Z`) and run `npm ci && (cd frontend && npm ci && npm run build)`; then restart.

## Private data folder

Installing from the system page needs a private data folder: `DATA_DIR` must be a real folder (no symbolic link) owned by the user the server runs as and not writable by group or others (for example `chmod 700`; on Windows only the check for a link applies). Otherwise the page refuses with "Dieses Update kann auf diesem Server nicht installiert werden." and the console names the folder and the problem (`symlink`, `foreign_owner` or `shared_writable`). `temp/` and `temp/update/` inside it are created with 0700, and existing ones lose the write permission of group and others automatically.

## What is checked

Before a downloaded file is written into place:

* It comes over HTTPS from `api.github.com`, `github.com`, `objects.githubusercontent.com` or `release-assets.githubusercontent.com` (at most three redirects, all to these hosts; addresses of the local network are refused; size limits apply).
* `SHA256SUMS.txt` carries a keyless Sigstore signature (`SHA256SUMS.txt.sigstore.json`) made by the release workflow `release.yml` on `main` of this repository: the signer identity, the issuer and the certificate's repository, owner, trigger, runner and branch are pinned. The Sigstore trust root comes from `tuf-repo-cdn.sigstore.dev` (cached in `<data folder>/cache/sigstore`).
* The signed sums contain the version marker `manga-shelf-release-vX.Y.Z.json`, which ties them to the chosen version, and the SHA-256 of the downloaded file has to match its line.
* The new files must fit the server: for the ZIP the version, the Node.js range, the syntax of `index.js` and `db.js` and the dependencies, for a binary a test run (`version`, and from 3.1.0 on `db-check` on a copy of the database).

If anything fails, nothing changes and the download is deleted. A successful check stays valid for 15 minutes. By hand (cosign v3), the same as in the release text:

```bash
cosign verify-blob SHA256SUMS.txt --bundle SHA256SUMS.txt.sigstore.json --certificate-identity https://github.com/LixNix-Swap-Org/manga-shelf/.github/workflows/release.yml@refs/heads/main --certificate-oidc-issuer https://token.actions.githubusercontent.com
sha256sum -c SHA256SUMS.txt --ignore-missing
```

A server trusts whatever the release workflow on `main` signs, so protecting `main` and that workflow is the maintainers' job. Before the first release with the updater (3.1.0) the maintainers set up three things: branch protection or a ruleset on `main` with at least one required approving review, the GitHub Environment `release` with required reviewers (Settings → Environments; limit its deployment branches to `main`), and immutable releases (Settings → General → Releases). The job `sign` runs in that environment, so nothing is signed before a reviewer approves the run, and the `version` job refuses `action: release` while `main` is unprotected or the environment has no required reviewers. A compromised maintainer account is outside what the check can catch.

## What “Installieren” does

From the backup until the restart the server refuses every write request (503 `MAINTENANCE`; restoring and deleting backups answer 409 `UPDATE_RUNNING`), reading keeps working and everyone stays signed in:

1. The backup `backups/vor-update-v<old>-auf-v<new>-<time>.zip` (database only, verified, uploads stay) is written. It is protected from deletion until the new version has run for 10 minutes, and from the automatic cleanup for as long as "Zurück zu v…" would restore it (see "Going back"). If the new version still has database migrations to run, it writes its own `vor-update-…` backup with schema numbers at its first start.
2. The new files are put next to the old ones, the old server shuts down, and only then the files are switched (a journal makes a crash in between harmless: the next start completes or undoes the switch).
3. The server restarts as described above and counts the start. Ten minutes after a good start the previous files, the staging and the hold on the backup are removed.

If the new version does not come up, or crashes within 10 minutes of starting, the previous files are put back automatically (Pterodactyl at the first crash, binaries at the second). If the new version had already migrated the database, the backup from before the update is restored too; if it had already started by then, the database it wrote is kept in the data folder as `manga.db.v<version>-<time>` (with its `-wal` file), so changes made in those minutes are not lost. On Pterodactyl the console then says `[Update] vorherige Version wiederhergestellt – Server im Panel starten`: press **Start**. System → Updates shows the result and the name of the backup.

The exit codes of this process: 75 asks Wings, systemd or launchd for a restart (after the switch and after a rollback), 78 stands for a database from a newer version (below), and 74 means that a rollback (or the return after "Zurück zu v…", see "Going back") was started and could not be finished. The console then says `[Update] Zurücksetzen auf vX unterbrochen: … – der nächste Start setzt es fort`, the server stops on purpose, and the next start finishes the rollback before the new version runs. If that line comes back after every start, check the file permissions in the code folder (for a binary: the folder it lies in).

## Going back

The database only migrates forward, so older versions cannot be picked in the list. The one exception is the version that ran before the last in-app update: from 3.3.0 on, System → Updates offers "Zurück zu v…" for it (`UPDATE_DOWNGRADE=false` hides it). What happens depends on how the server was updated.

* **Pterodactyl and a headless binary in a folder of your own** (the install types that update by click) get a button. It downloads the earlier release, checks its signature like an update, asks for your password and restarts. It is offered while the running version is the one the last in-app update installed, the earlier version is 3.1.0 or newer, and its release is signed and has the file for this install; otherwise the card says why ("das Backup von vor dem Update fehlt", "älter als 3.1.0", …).
  * *The update did not change the database schema:* the database stays as it is and nothing is lost.
  * *The update did change it* (the step from 3.2.0 to 3.3.0 does, migration 28): the old version cannot open the migrated database, so going back puts the backup from before the update in its place. **Everything changed since the update is lost**: new series and volumes, reading state, anime progress, shopping list, users and settings (images in `uploads/` stay). The card names the backup and its date and asks you to tick "Ich habe verstanden, dass alle Änderungen seit … verloren gehen." before the password. The current state is saved first as `vor-update-v<current>-auf-v<earlier>-….zip` (never cleaned up automatically) and the live database is also kept in the data folder as `manga.db.v<current>-<time>`. If the newer version starts again on that restored database (for example because you update again), it puts the saved state back by itself before anything migrates and keeps what the older version wrote as `manga.db.v<earlier>-<time>`; if it cannot, the server stops with exit code 74 and the console names the files and the steps. A failed attempt keeps the way back, so you can try again.
* **Everything else** (Docker, `.deb`/`.rpm`, a Linux service or Windows task, the desktop app, source installs, and a Pterodactyl or binary server that was updated by hand) shows the steps for its install type in the same place. The server records the version before each change from 3.3.0 on, so that panel appears after the first update that comes after 3.3.0; for the step from 3.3.0 to 3.2.0 itself use the manual steps below.

The manual steps, which the panel's steps follow as well. The backup from before the update stays in `<data folder>/backups` (upload it in the Backups dialog if it is not listed):

1. Stop the server and install the old version the usual way (old ZIP, image tag or binary), but do not start it yet.
2. With the old version from 3.1.0 on, restore the backup while the server is stopped: `manga-shelf-server restore <backup.zip>` for the binary (plus `--data-dir <folder>` if you use one), `node scripts/admin.js wiederherstellen <backup.zip>` for the ZIP, from source and Docker (`docker compose run --rm manga-shelf node scripts/admin.js wiederherstellen <backup.zip>`). The file name from `backups/` is enough; the current database is saved as `vor-wiederherstellung-….zip` first. Then start the server. (Without a schema change there is no restore: install the old version and start it.)
3. With an old version before 3.1.0 (no offline restore) start it and at once restore the backup as an admin in the Backups dialog; change nothing before.

**Pterodactyl:** a stopped server has no shell, so the offline restore of step 2 cannot be run there. Install the old ZIP with the panel's file manager and, with an old version from 3.1.0 on, add the line `ALLOW_NEWER_SCHEMA=1` to `.env` in the server's folder (`/home/container/.env`) with the file manager. Start the server and restore the `vor-update-…zip` backup in the Backups dialog right away (your password is asked); change nothing before that. Then remove the line again. The desktop app is the same: start the old version once with `ALLOW_NEWER_SCHEMA=1` in its environment, restore the backup in the Backups dialog at once, then start it normally.

## Which backups are protected

A backup an update still needs cannot be deleted while the update runs and during the first 10 minutes of the new version. After that the one "Zurück zu v…" would restore stays out of the automatic cleanup (`BACKUP_KEEP_PRE_UPDATE`) until the next update replaces it; you can still delete it by hand, and the card then says it is missing. The backup that a going back writes (`vor-update-v<newer>-auf-v<older>-….zip`) is never cleaned up automatically.

Never run an old version permanently on the migrated database: what it writes (e.g. the old volume status "Gelesen") is not converted by a later update. Images in `uploads/` survive both directions.

## Database from a newer version

From 3.1.0 on a server refuses to open a database written by a newer version: it logs `SCHEMA_NEWER` with the way out and exits with code 78 (a systemd unit made by `install-service` does not restart after it; the `.deb`/`.rpm` unit and the macOS LaunchAgent keep trying every few seconds until you act). Either install the newer version again, or restore the backup from before the update as above. Only if you know that this version can work with the newer database, start it once with `ALLOW_NEWER_SCHEMA=1` (and remove that afterwards). On Pterodactyl (`P_SERVER_UUID` set) the `SCHEMA_NEWER` message names the panel route instead of the shell commands: `.env` with `ALLOW_NEWER_SCHEMA=1`, then the Backups dialog ("Going back" above). A restore confirmed with "allow newer schema" (the Backups dialog or `--allow-newer-schema`) is remembered and lets the server start.

## Switches and connections

`UPDATE_CHECK=false` hides the card and switches off every connection to GitHub; `UPDATE_INSTALL=false` keeps the list and the instructions but refuses downloading and installing, `UPDATE_DOWNGRADE=false` hides "Zurück zu v…" and refuses it ([section 5](configuration.md)). The server contacts `api.github.com` (the release list), `github.com`, `objects.githubusercontent.com` and `release-assets.githubusercontent.com` (downloads) and `tuf-repo-cdn.sigstore.dev` (Sigstore trust root, only when a release is verified), and only while an admin has System open or an update is being prepared. The release list is cached for an hour in `<data folder>/cache/releases.json`; after a failure "Erneut versuchen" asks again (at most six times in ten minutes), and a GitHub rate limit shows the time of the next try.
