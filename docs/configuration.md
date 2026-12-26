# Configuration, data and security

## Environment variables

Every variable is optional. Sources in order of priority: the command line of the headless server (`--port`, `--host`, `--data-dir`), the environment (Pterodactyl startup tab, Docker `environment`), a `.env` in the working directory (headless server: in the data folder; `scripts/admin.js`: next to `index.js`). `.env.example` comments every value. An unusable value logs a warning at startup and the default applies; only an invalid port, an invalid `TRUST_PROXY`, an unreadable `secret.key`, a pre-update backup that cannot be written, a database written by a newer version (exit code 78) and, for the headless server, a `.env` others may change stop the start.

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | Port of the server. `SERVER_PORT` (set by Pterodactyl) wins. |
| `DATA_DIR` | `data/` in the app folder (Docker `/app/data`) | Database, images, backups, `secret.key`. |
| `TRUST_PROXY` | `loopback` | Whose `X-Forwarded-For` counts: `false`, `loopback`, addresses or subnets such as `loopback, 172.18.0.1`, a hop count or `true` ([HTTPS and reverse proxy](installation.md#https-and-reverse-proxy)). |
| `RATE_LIMIT_UMBRELLA` | `1200` | General request limit per client and minute for `/api` (web app files 2.5 times, covers under `/uploads` 20 times as many; 0 to 100000); above it 429 with `Retry-After`; `0` switches it off. The login, setup and lookup limits stay. |
| `JWT_SECRET` | random in `<DATA_DIR>/secret.key` | Signs sessions and encrypts stored API keys; at least 32 characters (shorter values and placeholders such as `changeme` are ignored with a warning). Changing it signs everyone out and voids stored keys. |
| `SETUP_TOKEN` | generated at startup | Fixed setup code for the first admin, at least 12 characters (spaces, hyphens and case do not count); shorter values are ignored. |
| `COOKIE_SECURE` | `false` | Force the secure cookie and HSTS (only behind a TLS proxy without `X-Forwarded-Proto`; plain HTTP sign-in then fails). |
| `SSL_KEY_PATH`, `SSL_CERT_PATH` | `ssl/privkey.pem`, `ssl/fullchain.pem` (else `ssl/cert.pem`) in the app folder; headless server in the data folder | Native HTTPS on the same port once both files exist. |
| `CORS_ORIGIN` | empty | Extra web origins with cookie access (comma-separated); the bundled frontend does not need it. |
| `APP_ORIGINS` | `capacitor://localhost`, `https://localhost`, `ionic://localhost`, `app://manga-shelf` | Origins of the phone and desktop apps (bearer token, no cookie); `none` turns them off. |
| `FRONTEND_DIR` | `frontend/dist`, then `dist/` | Folder of the built frontend. |
| `APP_TIMEZONE` | `Europe/Berlin` | What "today" is for the radar, calendar and anime dates. |
| `BACKUP_HOUR`, `BACKUP_TIMEZONE` | `3`, `Europe/Berlin` | Time of the daily snapshot. |
| `BACKUP_KEEP_DAILY`, `BACKUP_KEEP_MANUAL`, `BACKUP_KEEP_PRE_RESTORE`, `BACKUP_KEEP_PRE_UPDATE` | `7`, `10`, `3`, `3` | Snapshots kept per kind (1 to 1000). |
| `BACKUP_COPY_DIR` | – | Second backup location: every verified snapshot is copied into this existing folder on another disk (same retention). Set, it locks the field in the Backups dialog. |
| `MIGRATE_WITHOUT_SNAPSHOT` | `false` | `1` migrates even when the pre-update backup cannot be written (set once, deliberately). |
| `RESTORE_MAX_DB_BYTES`, `RESTORE_MAX_UPLOADS_BYTES`, `RESTORE_MAX_ENTRIES` | 2 GiB, 4 GiB, `100000` | Limits when unpacking a backup. |
| `ADMIN_CONSOLE` | `true` | Console commands on stdin. |
| `UPDATE_CHECK` | `true` | The system page asks GitHub for the published releases (list cached for an hour), only while an admin has it open. `false` removes the update card and every connection to GitHub. |
| `UPDATE_INSTALL` | `true` | Install updates from the system page (Pterodactyl, headless binary in your own folder). `false` keeps the list and the manual instructions but refuses downloading and installing (403 `UPDATE_INSTALL_OFF`). |
| `UPDATE_DOWNGRADE` | `true` | Offer going back to the version before the last update on the system page ("Zurück zu v…"). `false` hides it and refuses `prepare` with `downgrade: true` (409 `DOWNGRADE_NOT_AVAILABLE`, reason `disabled`). |
| `LOG_LEVEL`, `LOG_FORMAT` | `info`, `text` | `debug`/`info`/`warn`/`error`/`silent`; `json` for log tools. |
| `ANIME_ANILIST_RPM`, `ANIME_JIKAN_RPM`, `ANIME_TMDB_RPM` | `30`, `60`, `120` | Requests per minute of the shared AniList and Jikan access and of the TMDB instance key (1 to 600). |
| `ANIME_SOURCES` | `anilist,jikan,tmdb` | Active anime sources (`jikan` or `mal` stands for MyAnimeList, `tmdb` for films and TV shows, which also need a key); a list that does not name `tmdb` keeps TMDB off; unknown names are ignored with a warning. Without `anilist` the Crunchyroll history adds no shows by itself. |
| `MAL_CLIENT_ID`, `GOOGLE_BOOKS_KEY`, `TMDB_API_KEY` | empty | Instance API keys; win over keys stored in the interface. |
| `OMDB_API_KEY` | empty | OMDb key for the IMDb, Rotten Tomatoes and Metacritic ratings of the module "Filme & Serien" (beta). Can also be stored under Verwaltung → System → Quellen; the variable wins. |
| `MANGA_SHELF_CACHE_DIR` | system cache | Headless server only: where the web portal is unpacked. |

Not read by the server: `REMOTE_URL`, `REMOTE_HOST`, `REMOTE_PORT`, `REMOTE_USER`, `REMOTE_PASS`, `REMOTE_ALLOW_HTTP` for `scripts/check-remote.js`, `seed-remote.js` and `verify-remote.js`; `CHROME_BIN` or `PUPPETEER_EXECUTABLE_PATH` for the browser tests.

## Ports

| Port | Used by |
|---|---|
| `3000` | the server (`PORT`), the Docker image, the headless binary, the desktop app in server mode |
| Pterodactyl allocation | the server via `SERVER_PORT`, which wins over `PORT` |
| `37210` | the desktop app in "only this device" mode, bound to `127.0.0.1` |
| `5173` | the Vite dev server of `npm run dev` (proxies `/api` and `/uploads` to 3000) |

## Data folder

`DATA_DIR` holds `manga.db` (SQLite, WAL), `manga.db.v<version>-<time>` (a database that a rollback or "Zurück zu v…" replaced, kept for you to delete), `uploads/` (images), `backups/` (snapshots), `cinema-sources/` (only if you made it, see [More cinemas](#more-cinemas)), `secret.key`, `cache/` (release list and Sigstore trust root of the updater, `cache/covers` with the covers the server fetched for the app; safe to delete), `temp/` (staging; during an update `temp/update/`), the journal `update-state.json` of the last in-app update and, for the headless server, `.env`, `ssl/` and `logs/`. Copying the whole folder while the server is stopped moves everything, the secret included.

## More cinemas

The area "Kinoprogramm" knows every CineStar cinema. A programmer can connect others with a JavaScript file in `<DATA_DIR>/cinema-sources/` (Docker `/app/data/cinema-sources/`); restart the server afterwards. The cinemas then stand under "Kinos wählen" for every account of this server.

```js
module.exports = {
  id: 'beispiel',                                        // a-z, 0-9, "-"
  cinemas: [{ id: 1, name: 'Kino Beispiel', city: 'Beispielstadt' }],
  async program({ cinema, today, fetch, userAgent }) {   // asked at most every three hours
    return [{ title: 'Film', genre: 'Drama', fsk: 12, minutes: 120, poster: 'https://…',
      shows: [{ id: 'A1', at: '2027-01-02T20:15', tags: ['OmU', '3D'], url: 'https://…' }] }];
  }
};
```

Such a file runs with all rights of the server, so only use one you wrote or read yourself. The app never creates or changes it, and it is in no backup; an update leaves it in place. On Linux and macOS the folder and the file must not be writable for others (755 and 644). The log says why a file was not used.

## Backups and restore

As an admin under **Backups**:

* **Automatic:** every day at `BACKUP_HOUR` (default 3, time zone `BACKUP_TIMEZONE`) a verified snapshot in `data/backups/`. Kept per kind: 7 daily, 10 manual, 3 before an update (`BACKUP_KEEP_*`; the backup an update still needs is never removed before the update is confirmed, the one "Zurück zu v…" would restore stays out of the cleanup until the next update, and the backup a going back writes is never cleaned up automatically).
* **Create a snapshot** (or `backup` in the console) and **download a ZIP** directly: `manga.db` plus every image from `uploads/`. A backup holds every shelf, also those the admin is not a member of. The answers cached from AniList, MyAnimeList, TMDB, the ISBN catalogues and Manga Passion stay out of it; they are fetched again when needed.
* **Restore** from a snapshot or an uploaded ZIP (up to 6 GB by default, matching the restore limits `RESTORE_MAX_DB_BYTES` + `RESTORE_MAX_UPLOADS_BYTES`; the UI uploads archives above 16 MB in 16 MB chunks so reverse proxies and slow connections complete reliably). The server checks the archive first and shows its content; it swaps only after confirmation, which asks for your current password because a restore replaces every account and its password (a wrong entry counts toward the sign-in lock; scripts send it as `current_password`). A `vor-wiederherstellung-*` snapshot is taken before, so the restore can be undone. Every other session ends.
* **Second backup location:** Backups → "Zweiter Speicherort" takes a folder on another disk, a USB drive or a NAS share the server reaches (or `BACKUP_COPY_DIR`, which locks the field). Every checked backup is copied there in the background with the same retention, and the list marks copied ones "kopiert". A missing folder (drive not plugged in, share not mounted) is never created; the dialog shows why the last copy failed. Folders inside the data folder or the folders the server delivers are refused. Without a second location and without a downloaded ZIP in the last 30 days, the dialog and the system page warn that all backups are on the same disk as the database.
* **Secret:** `secret.key` is in no backup. Stored API keys are encrypted with it, so after restoring on another server they have to be entered again.
* **Backup from the app:** a server collection fetched into the app, or imported there from a server ZIP, holds no passwords any more. When that app ZIP is restored on a server, the check names the accounts without a password; they need a password reset: another admin sets one in the user management, or the console command `passwort-reset <name>` does. Your own password cannot be changed without its current one, so if your account is among them and nobody else can sign in, only the console helps. Into a server with a collection of its own, use "Merge" (CSV) instead of a restore.
* Deleted something after the last backup? Look in the trash first (30 days).
* Going back to an older version: see "Going back" in [Updating](updating.md).

## Security model

* **Sessions:** a JWT in the `httpOnly` cookie `token` (browser) or as a bearer token (apps), valid 30 days from the last use (a token older than a day is renewed on the next request: a new cookie, or the header `X-Session-Token` for apps), checked against the database on every request; a device unused for 30 days is signed out. Logout blocks the token; a password change, a password reset, "End all sessions" and a restore end sessions. The signing key is `JWT_SECRET` or `<DATA_DIR>/secret.key` (0600).
* **First setup** only with the setup code; afterwards it has no effect.
* **Origin check:** writing API requests a browser sends from another origin are rejected; CORS only for `CORS_ORIGIN` and the app origins. Security headers include a CSP, Permissions-Policy, COOP and HSTS over HTTPS.
* **Rate limits** per address and per account (brute-force protection without locking out the admin) and per-account limits for external lookups. They depend on correct client addresses, hence `TRUST_PROXY`. A general limit per client in front of every route (`RATE_LIMIT_UMBRELLA`, default 1200 API, 3000 web app and 24000 cover requests per minute) is a flood guard; it is set high enough that clients sharing one address behind a proxy, or an app taking over a large collection, do not reach it.
* **Uploads:** images up to 15 MB, checked by magic bytes, EXIF/GPS stripped, random file names, a CSP of their own under `/uploads`; image downloads from URLs are SSRF-safe.
* **Updates:** only admins, and the install asks for the current password again (cookie and bearer alike; wrong entries count toward the sign-in lock of the account). Nothing is installed that is not signed by this repository's release workflow ([Updating](updating.md)); one update at a time, writes are refused while it runs. Restoring a backup, changing your own account and creating or promoting an admin in the user management ask for your current password as well (scripts send it as `current_password`).
* **Headless server:** refuses a `.env` others can change; Linux data folder 0750 and `UMask=0027`, Windows service as LOCAL SERVICE with a protected ACL.
* **Apps:** tokens and API keys in the system keychain or keystore; plain `http://` only to home-network addresses.
* **Desktop app, Crunchyroll history:** the login is kept in its own encrypted file (`watch-secret.json`, separate from `secure-store.json`, mode 0600 where the system has file modes), and its cookie never reaches the page. On macOS, Windows and Linux the encryption protects against other OS users and against reading the disk offline. On Windows and Linux it does not protect against other processes of the same user. Linux needs GNOME Keyring or KWallet ([Crunchyroll history](apps.md#crunchyroll-history-experimental)).
