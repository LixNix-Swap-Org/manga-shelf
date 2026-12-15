# Installation

Every release ships the Pterodactyl ZIP, the Docker image, the headless server binaries and packages, the desktop installers and the phone apps, plus `SHA256SUMS.txt` with its Sigstore signature ([Updating](updating.md)). Whatever you pick, the first start works the same way ([First start](#first-start)).

| You want … | Use |
|---|---|
| a server on a NAS, Raspberry Pi or VPS with Docker | [Docker](#docker) |
| a server at a Pterodactyl host or in your own panel | [Pterodactyl](#pterodactyl) |
| a server without Docker (Linux service, `.deb`/`.rpm`, Windows, macOS) | [Headless server](#headless-server-binary) |
| to run it from a checkout | [From source](#from-source) |
| a window on your PC, alone or as the server for your home network | [Desktop app](apps.md#desktop-app) |
| the collection on your phone, with or without a server | [Android and iPhone](apps.md#android-and-iphone) |

## Docker

Image for Linux amd64 and arm64: `ghcr.io/lixnix-swap-org/manga-shelf` with the tags `latest`, `X.Y`, `X.Y.Z` and `vX.Y.Z`.

```bash
docker run -d --name manga-shelf -p 3000:3000 -v ./data:/app/data --restart unless-stopped ghcr.io/lixnix-swap-org/manga-shelf:latest
```

With Compose: take `docker-compose.yml` from the repository (`JWT_SECRET`, `TRUST_PROXY`, `SETUP_TOKEN` are commented examples there) and run `docker compose up -d`. To build instead of pulling, replace the `image:` line with `build: .`.

* **Data:** database, images and backups live in `./data` on the host. The container starts as root, takes over the folder for uid 1000 and then runs the app as the user `node`.
* **Setup code:** `docker logs manga-shelf` (or `docker compose logs manga-shelf`).
* **Update:** `docker compose pull && docker compose up -d`. Without Compose: `docker pull`, remove the container, run the same `docker run` again. A specific version and the way back: [Updating](updating.md).
* **Health:** the image has a `HEALTHCHECK` on `/api/health`; `docker ps` shows `healthy`.
* **Console commands:** `docker exec -it -u node manga-shelf node scripts/admin.js status` (likewise `backup`, `benutzer`, `passwort-reset <name>`, `quellen`). Always pass `-u node`; without it new backups and reset files belong to root.
* **Console via `docker attach`:** only when the container runs with an open stdin: enable the commented lines `stdin_open: true` and `tty: true` in `docker-compose.yml` (or `docker run -it -d …`) and recreate the container. Leave with Ctrl+P, Ctrl+Q; Ctrl+C stops the server.
* **Behind a reverse proxy:** publish the port only locally (`"127.0.0.1:3000:3000"`) and set `TRUST_PROXY`, see [HTTPS and reverse proxy](#https-and-reverse-proxy).
* **Verify the signature** (optional): `cosign verify ghcr.io/lixnix-swap-org/manga-shelf:latest --certificate-identity-regexp 'https://github.com/LixNix-Swap-Org/manga-shelf/.*' --certificate-oidc-issuer https://token.actions.githubusercontent.com`

## Pterodactyl

Requires Node.js 22.13 or newer (the app uses the built-in `node:sqlite`).

1. **Egg:** Admin panel → **Nests** → **Import Egg** → `egg-manga-shelf.json` (a separate file in the [releases](https://github.com/LixNix-Swap-Org/manga-shelf/releases), listed in `SHA256SUMS.txt`, or from the repository). It brings the Node 22 image (`ghcr.io/parkervcp/yolks:nodejs_22`, the default) and the Node 24 (LTS) and Node 26 (Current, not an LTS release) images (`nodejs_24`, `nodejs_26`; CI tests 22 and 24 only, selectable in the server's Docker configuration), the start command and the variable `TRUST_PROXY`. Behind Nginx or another proxy on the host, tick "Behind a reverse proxy" in the startup tab (it adds the Docker gateway to `TRUST_PROXY`; bind the allocation to `127.0.0.1`). The startup tab also offers `APP_TIMEZONE`, `BACKUP_HOUR`, `BACKUP_KEEP_DAILY`, `BACKUP_COPY_DIR`, `LOG_LEVEL`, `UPDATE_INSTALL`, `SETUP_TOKEN` and `TMDB_API_KEY` (section 5). The generic Node.js egg also works.
2. **Server:** create it with the egg "Manga Shelf App", Docker image "Node.js 22" or newer (Node 20/21 do not start). Assign an allocation; Pterodactyl sets `SERVER_PORT` to it. If a reverse proxy goes in front later, bind the allocation to `127.0.0.1`.
3. **Installation:** the egg downloads the latest `pterodactyl-manga-shelf.zip` from the [releases](https://github.com/LixNix-Swap-Org/manga-shelf/releases) and unpacks it into the server folder (the install container needs to reach `github.com`). If the download fails, the installation stops with a message; then upload the ZIP by hand: File Manager → upload the ZIP, right click → **Unarchive**. The same way installs a ZIP you built yourself with `npm install && npm run package` (builds `frontend/dist/` and writes the ZIP to `dist_pack/` and the project folder), or the ZIP with the generic Node.js egg (delete its default files first).
4. **Start.** The egg installs the dependencies at every start (`npm install --omit=dev --ignore-scripts`), creates `data/manga.db` and prints the setup code to the console.

**Update:** upload the new `pterodactyl-manga-shelf.zip` in the File Manager, unpack it and overwrite the existing files (delete nothing beforehand; `data/`, `.env` and `ssl/` stay), then restart the server.

From 3.1.0 on the server installs a new release by itself under System → Updates ([Updating](updating.md)); the manual way above stays valid.

If `npm run package` fails, build the ZIP by hand: run `cd frontend && npm install && npm run build`, then zip with their folder structure `package.json`, `package-lock.json`, `.env.example`, `frontend/dist/` and everything listed under `"files"` in `package.json` (today `index.js`, `db.js`, `core/`, `mangaPassion.js`, `healthcheck.js`, `middleware/`, `routes/`, `scripts/admin.js`, `services/`, `utils/`). Never include `node_modules/` or `data/` (a packed `data/` would overwrite the database on the server when unpacked).

## Headless server binary

A single program with Node.js built in, for a server, NAS, mini PC or a Windows machine as a host:

| System | File |
|---|---|
| Linux x64 / arm64 | `manga-shelf-server-linux-x64` / `manga-shelf-server-linux-arm64` (arm64 needs `libatomic1`: `apt install libatomic1`; the .deb/.rpm declare it) |
| Debian/Ubuntu, Fedora/RHEL (amd64, arm64) | `manga-shelf-server_X.Y.Z-1_amd64.deb` / `manga-shelf-server-X.Y.Z-1.x86_64.rpm` and the arm64/aarch64 builds |
| Windows | `manga-shelf-server-windows-x64.exe` |
| macOS (Apple Silicon and Intel) | `manga-shelf-server-macos-universal` |

```bash
chmod +x manga-shelf-server-linux-x64
./manga-shelf-server-linux-x64 --port 3000 --data-dir ./manga-data
```

Options: `--port`, `--host` (default `0.0.0.0`), `--data-dir`, `--log-file` (also writes `<data folder>/logs/manga-shelf.log`, rotated), `--no-console`, `--version`, `--help`. For a stopped server there are `restore <backup.zip> [--allow-newer-schema]` and `db-check <file>` ([Updating](updating.md)). Without `--data-dir` the data lives in `~/.local/share/manga-shelf` (Linux), `~/Library/Application Support/manga-shelf` (macOS) or `%LOCALAPPDATA%\manga-shelf\data` (Windows). A `.env` in the data folder is read; the environment and the command line win. The server refuses to start when that `.env` is a link, belongs to another user or can be changed by others, and names the fix (`chmod 600 <data folder>/.env`, on Windows an `icacls` line). The web portal is unpacked into a cache folder (`MANGA_SHELF_CACHE_DIR` moves it). Console commands run as subcommands: `manga-shelf-server-linux-x64 passwort-reset Kim --data-dir ./manga-data`.

**As a service** (`uninstall-service` removes it; the data stays):

* **Linux (systemd):** `sudo ./manga-shelf-server-linux-x64 install-service` copies the program to `/usr/local/bin/manga-shelf-server`, creates the user `manga-shelf`, uses `/var/lib/manga-shelf` (0750) and starts `manga-shelf.service`. Logs and setup code: `journalctl -u manga-shelf -n 50`. Without root: `install-service --user` (plus `loginctl enable-linger $USER` to run without a login); that service runs the program file where it lies and can update itself under System → Updates when that folder is yours.
* **Debian/Ubuntu/Fedora:** `sudo apt install ./manga-shelf-server_*_amd64.deb` or `sudo dnf install ./manga-shelf-server-*.rpm` sets up the same service; install a newer package to update (System → Updates shows the command for the version you pick). Removing the package keeps `/var/lib/manga-shelf`.
* **macOS (launchd):** `./manga-shelf-server-macos-universal install-service` creates the LaunchAgent `de.manga-shelf.server` (starts at login, restarts after a crash; the program stays where it is and can update itself under System → Updates when that folder is yours). Logs: `~/Library/Application Support/manga-shelf/logs/manga-shelf.log`.
* **Windows:** in a command prompt **as Administrator** `manga-shelf-server-windows-x64.exe install-service`. The program goes to `C:\Program Files\Manga Shelf Server\` and runs as the scheduled task "Manga Shelf Server" at system start as **LOCAL SERVICE** (`--account NetworkService`, `DOMAIN\name`, `.\name` or a SID for another account), data in `C:\ProgramData\manga-shelf\data` with permissions only for that account, SYSTEM and the Administrators. Installs made with an older version (ran as SYSTEM) run `install-service` once more. Open the port in the Windows Firewall for other devices.

Build it yourself (in the project folder): `npm ci && (cd frontend && npm ci && npm run build) && node scripts/server-bin/build-sea.js` (current system; `--target linux-x64,linux-arm64,windows-x64,macos-universal` for others, `macos-universal` only on a Mac, downloading the official Node per target and checking its checksum; needs Node 25.5 or newer). `node scripts/server-bin/smoke.js <file>` checks a result.

## From source

```bash
npm install && (cd frontend && npm install && npm run build)
npm start
```

Node.js 22.13 or newer. `.env` in the working directory is read ([section 5](configuration.md)); the data goes to `data/`.

## First start

1. Open the server address (e.g. `http://your-ip:3000`). Without an admin account the setup page appears.
2. Enter the **setup code**. The server prints it at startup in the console or log (the line starts with "Ersteinrichtung: Einrichtungscode für das erste Admin-Konto"; Docker `docker logs manga-shelf`, service `journalctl -u manga-shelf`). `SETUP_TOKEN` fixes it in advance: at least 12 characters; spaces, hyphens and upper or lower case do not count. The desktop app sets and shows it by itself.
3. Create the admin account.
4. Optionally "Connect sources (possible later)": add API keys for everyone ([API keys](features.md#api-keys)).

Admins add further accounts under Users: **Editor** (changes the collection), **Guest** (reads and exports), **Admin** (also users, backups, system page).

**Console commands** (Pterodactyl console, the terminal of the headless server, `node scripts/admin.js <command>`, Docker as above; `ADMIN_CONSOLE=false` turns off the stdin console). The command names are German; English aliases work too (`help`, `users`, `reset-password`, `promote`, `rollback-cleanup`, `sources`):

| Command | Effect |
|---|---|
| `hilfe` | list all commands |
| `status` | version, data folder, database, disk space, last backup |
| `backup` | create a snapshot now |
| `benutzer` | list users with their role |
| `passwort-reset <name>` | random new password (shown in the terminal, otherwise written to a file in the data folder); ends the user's sessions and calendar feed address |
| `zweiter-faktor-aus <name>` | turn off the sign-in with a second factor for `<name>` (phone and recovery codes lost); afterwards the password alone signs in |
| `admin <name>` | make `<name>` an admin, only when there is none |
| `rollback-aufraeumen [bestaetigen]` | check `manga.db` and delete a leftover `manga.db.bak` |
| `katalog [log\|aufraeumen]` | figures of the catalog; `log` shows what the merge at the update papered over, `aufraeumen` deletes entries no series shows and nobody has marks on (the daily maintenance does it too) |
| `quellen …` | API keys: state, guide, set, remove ([API keys](features.md#api-keys)) |

Two more commands run only as a one-shot call, not in the console: `node scripts/admin.js wiederherstellen <backup.zip>` restores a backup into a stopped server, and `node scripts/admin.js db-check <file>` tests on a copy whether this version can open and migrate a database (the headless binary has them as the subcommands `restore` and `db-check`; [Updating](updating.md)).

## Upgrading from v2.19.1

Read the admin notes of the 3.0.0 section in [`CHANGELOG.md`](../CHANGELOG.md) first. In short:

* **Database migrations 12–38** run at the first start. Before any pending migration the server writes `data/backups/vor-update-v<old>-auf-v<new>-….zip`; if that fails (disk full, read-only folder) it does not start and changes nothing. `MIGRATE_WITHOUT_SNAPSHOT=1` migrates without it, once and deliberately.
* **Data changes:** migration 22 unifies known publisher spellings (e.g. "Carlsen Verlag GmbH" → "Carlsen Manga"); migration 27 turns series languages into ISO codes ("Deutsch" → `de`), sets the currency `EUR` on every series and sets an unrecognised language to `de`, named in the start log, so check those series afterwards.
* **Everyone signs in again once:** the session key moves to `data/secret.key`.
* **Setup code and `TRUST_PROXY`** are new: a server without an admin needs the code, and behind a proxy `TRUST_PROXY` has to name it ([HTTPS and reverse proxy](#https-and-reverse-proxy)).
* **Pterodactyl:** import the egg again. **Windows service:** run `install-service` again.
* **Scripts against the API:** `GET /api/stats` moved its key figures under `summary`, series languages are ISO codes, money totals add euro only. Details in the changelog.

**Going back from this step.** There is no click for it (the earlier version has no updater); the steps with the `vor-update-…zip` backup are under "Going back" in [Updating](updating.md).

## HTTPS and reverse proxy

Browsers require HTTPS (or `localhost`) for the live camera scanner and for installing the web app with offline support. For an address like `https://manga.example.com` create an A record for the host and put a reverse proxy in front of the app.

**Caddy** (gets and renews certificates itself), `/etc/caddy/Caddyfile` (template `Caddyfile.example`; port: Pterodactyl allocation, otherwise 3000), then `sudo systemctl reload caddy`:

```caddy
manga.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

**nginx + Certbot:** copy `nginx.conf.example` to `/etc/nginx/sites-available/manga-shelf`, adjust `server_name` and the port in `proxy_pass`, link it into `sites-enabled/`, run `sudo nginx -t && sudo systemctl reload nginx`, then `sudo certbot --nginx -d manga.example.com --redirect`. The template is a plain HTTP block (nginx would not start with an SSL listener before the certificate exists) and sets `client_max_body_size 8G` for direct single-request uploads (the web UI also splits uploads above 16 MB into 16 MB chunks so smaller proxy caps such as Cloudflare's 100 MB limit work automatically).

**`TRUST_PROXY`.** Login limits and locks depend on the client address. Behind a proxy the app first sees the proxy; `TRUST_PROXY` says whose `X-Forwarded-For` to believe. The default `loopback` trusts only a proxy on the same machine.

| Setup | `TRUST_PROXY` |
|---|---|
| no proxy | default (or `false`) |
| proxy on the same machine as the headless server or `npm start` | default `loopback` |
| proxy on the host in front of Pterodactyl or Docker | `loopback, 172.18.0.1`: only the gateway address of the Docker network (Pterodactyl `pterodactyl_nw` is `172.18.0.1`; Docker: `docker network inspect <network>` → `Gateway`) |
| proxy container in a Docker network of its own with only the proxy and the app | address of the proxy container or the subnet of that network |
| proxy on another machine | its address, e.g. `loopback, 192.168.1.10` |

Never trust the whole subnet of a network that other containers share (on a Pterodactyl node, other people's servers): they reach the app port directly and could claim any address. The app port must then be reachable **only through the proxy** (Pterodactyl allocation on `127.0.0.1`, Docker `"127.0.0.1:3000:3000"`; published Docker ports bypass ufw/firewalld). A hop count (`TRUST_PROXY=1`) trusts anyone who connects and only makes sense behind a firewall. An invalid value stops the start.

The secure cookie is set automatically when the proxy sends `X-Forwarded-Proto: https` (both templates do). Native HTTPS without a proxy: put `ssl/privkey.pem` and `ssl/fullchain.pem` next to `index.js` (headless server: into `<data folder>/ssl/`), or set `SSL_KEY_PATH`/`SSL_CERT_PATH`.
