# Development

`AGENTS.md` is the maintainer reference: file map, schema and migrations, every endpoint, task-to-file guide, conventions and pitfalls. Read it before changing code.

```bash
npm ci && (cd frontend && npm ci)
npm run dev      # backend (node --watch) on :3000 and Vite on :5173; demo data in data-dev/, logins in data-dev/seed-users.json
```

## npm scripts

| Script | Does |
|---|---|
| `npm run dev` | backend and Vite together, demo collection in `data-dev/` |
| `npm run dev:api` | backend only |
| `npm start` | production server (`node index.js`) |
| `npm test` | backend tests (`node:test`: `test/`, `test/core/`, `test/anime/`, `test/update/`) |
| `npm run test:frontend` | Vitest component tests in `frontend/` |
| `npm run lint` | ESLint 10 |
| `npm run build:frontend` | `npm ci` and the Vite build of `frontend/` |
| `npm run check:bundle` | bundle budget (`frontend/bundle-budget.json`; `-- --update` after intended growth) |
| `npm run package` | Pterodactyl ZIP |
| `npm run build:server` | headless server binary (`scripts/server-bin/build-sea.js`) |
| `npm run seed` | fill an empty database deterministically (`-- --series 1500 --volumes 45000 --seed 42`) |
| `npm run bench` | endpoint benchmark against a seeded database |
| `npm run release` | local version helper (`release.js`) |
| `npm run test:e2e` | browser suite: login, search, users, backup and restore, volumes, wishlist, bulk edit |
| `npm run test:radar` | browser suite: release radar |
| `npm run test:anime` | browser suite: anime tab without external APIs |
| `npm run test:deep` | browser walkthrough with screenshots (phone, landscape, tablet) |
| `npm run test:perf` | page load, API latency, bundle sizes |

**Gates before a PR:** `npm run lint`, `npm test`, `npm run test:frontend`, the frontend build with `npm run check:bundle`, then the browser suites. `test/docs.test.js` and `test/agentsMd.test.js` keep this README, `.env.example` and `AGENTS.md` in line with the code and run in `npm test`.

**Browser suites** need a built frontend (`npm run build:frontend`) and Chrome, Chromium, Edge or Brave (`CHROME_BIN` or `PUPPETEER_EXECUTABLE_PATH` picks one). Each suite starts its own server on a temporary database with a throwaway admin; never point them at a real instance. They run with `--lang=de-DE`.

**Desktop:** `cd desktop && npm ci && npm run build:desktop` (installers in `desktop/dist/installers/`; unsigned unless signing variables such as `CSC_LINK` or `APPLE_ID` are set), `npm start` for development, `npm test`. For `npm start` with the Crunchyroll card, build the web part with `npm run build -- --mode desktop` (in `frontend/`); `npm run build:desktop` and `build:dir` do this themselves, and the stage stops when the web build has no Crunchyroll card, unless `VITE_WATCH_CRUNCHYROLL=off` is set. `npm run test:electron` runs the gate test of the Crunchyroll transport inside Electron (CI: the Linux smoke job, under `xvfb-run`).

**Android/iPhone:** `cd frontend && npm ci`, then `cd mobile && npm ci && npm run build:android` (JDK 21, Android SDK 35) or `npm run build:ios` (macOS, Xcode 16+, CocoaPods). Output in `mobile/build/out/`. After changing the version by hand run `npm run version:sync` (`release.js` and the Release workflow do it themselves).

## Release workflow

* **Every pull request and every push to `main`** runs `ci.yml` (lint, tests on Node 22.13.0/22/24, frontend build and budget, ZIP install check, Docker build, browser suites) and `build.yml`: artifacts for 14 days (Pterodactyl ZIP with SBOM, server binaries and packages; desktop installers and the phone smoke builds of `mobile.yml`, a debug APK and the simulator app for 7 days, not for Dependabot's pull requests). A branch without a pull request gets no run of its own. Nothing is published. `codeql.yml` is wired for `main`, pull requests and a weekly run, but code scanning only works once the repository is public; while it is private the job is skipped.
* **Build by button:** Actions → **Build** → **Run workflow** on any branch builds every artifact (unsigned, nothing published; the desktop installers can be switched off); Actions → **Mobile** → **Run workflow** builds only the apps (`smoke`: debug APK and simulator app, `build`: APK/AAB and IPA).
* **Publishing only by button:** Actions → **Release** → **Run workflow**, pick the branch and `action`:
  * `build`: build everything (signed when the secrets exist), publish nothing;
  * `release`: bump the version (`bump` = `patch`/`minor`/`major`; `none` takes the version from `package.json`, its tag must not exist), commit and tag `vX.Y.Z` (only when `main` is protected and the environment `release` has required reviewers, otherwise the run stops before anything is committed), build everything including the apps, push the image to GHCR with `X.Y.Z` and `vX.Y.Z`, write the version marker `manga-shelf-release-vX.Y.Z.json` and `SHA256SUMS.txt` and sign the sums and the image keyless with Sigstore (job `sign`, which waits for the approval of the `release` environment; `SHA256SUMS.txt.sigstore.json` is checked with the server's own verifier before anything is published, and the image signature is the last step and does not stop the release), create the GitHub release with all files, the signed sums and generated notes; only then do `X.Y` and `latest` move to that image. A failed run never moves `latest`; a pushed tag alone publishes nothing.
  * `beta`: for a branch whose `package.json` files carry `X.Y.Z-beta.N` (`node release.js 4.6.0-beta.1`, commit, push): tags that commit, builds everything except the macOS and iPhone files, pushes the image as `X.Y.Z-beta.N` and `beta` and creates a GitHub pre-release with `SHA256SUMS.txt`. Nothing is signed, `latest` and `releases/latest` stay on the last release, and no server offers the beta; a server running it is offered `X.Y.Z` later. Database migrations of a beta must reach `main` with the same numbers in the same order. For the next beta raise N.
* **Locally:** `node release.js minor --dry-run` shows the next version, `node release.js minor` (or `patch`, `major`, `X.Y.Z`) needs a clean tree and a free tag and sets it in every `package.json`/`package-lock.json` and the native Android/iOS projects, without commit, tag or push; then commit, push and run the workflow with `bump = none`.
* **Once:** protect `main` with a required review, create the environment `release` with required reviewers and turn on immutable releases ([Updating](updating.md)). A fine-grained PAT with `Contents: Read and write` goes in as the secret `RELEASE_TOKEN`; with a required review on `main` it has to belong to an account allowed to bypass that rule (classic protection: an admin with bypassing allowed; ruleset: the bypass list), because the `tag` job pushes the version commit directly. Set the GHCR package `manga-shelf` to public after the first release. While the repository itself is private, release downloads and the image are reachable only for collaborators, System → Updates gets no data and the `sign` job refuses to run; make the repository public for end users.
* **Recovery:** `release` pushes the version commit and the tag before it builds; if a later job fails, use **Re-run failed jobs** on that run (a fresh run would need the next version). If the `sign` job fails after the tag exists, open the run and use "Re-run failed jobs": `sign` and `publish` run again, nothing was published (the image only has its fixed `X.Y.Z`/`vX.Y.Z` tags, `latest` did not move). The sign job refuses to run for a private repository, because a keyless signature writes the repository name into the public Rekor log. `release` only runs from the default branch; `build` runs from any branch.
* **Update list:** servers from 3.1.0 on read the published releases of `LixNix-Swap-Org/manga-shelf` (tags `vX.Y.Z`, no drafts or pre-releases), older servers read `releases/latest`; never publish a release as a pre-release (only a beta is one).
* **Admin notes:** a `### Before updating` block inside the CHANGELOG section `## X.Y.Z` is copied by `scripts/release/notes.js` to the top of the release text (it ends at the next heading) and shown by System → Updates in the confirm step. The section has to be on `main` before the release is dispatched.

## Signing

Repository secrets; missing groups are built unsigned:

| Secret | Content |
|---|---|
| `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD` | Windows code signing certificate (`.pfx`, base64) and password |
| `MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD` | "Developer ID Application" certificate (`.p12`, base64) and password |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | macOS notarisation |
| `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` | Android release keystore (keep it safe: a lost key means a new app ID in the store) |
| `IOS_CERT_P12_BASE64`, `IOS_CERT_PASSWORD`, `IOS_PROVISIONING_PROFILE_BASE64` | iOS distribution certificate and provisioning profile (with `APPLE_TEAM_ID`) |
| `IOS_SHARE_PROVISIONING_PROFILE_BASE64` | optional: profile of the share extension `de.mangashelf.app.ShareToMangaShelf` (App Group `group.de.mangashelf.app` on both App IDs); without it the signed IPA has no share extension |

The Android keystore is created once with `node scripts/create-android-key.js` in `mobile/` (needs `keytool` from a JDK): it writes `~/manga-shelf-release.keystore` and, next to it, the four `ANDROID_*` values in `….secrets.txt`; enter them as secrets, delete the text file and keep the keystore and its password safe, because only APKs with the same key install over each other. base64 of a file: `base64 -i file.p12 | pbcopy` (macOS) or `base64 -w0 file.p12` (Linux). The repository variable `WATCH_CRUNCHYROLL` = `off` removes the Crunchyroll history from the app and desktop builds.

## Language of tooling output

The interface, the docs, the release text and the workflow names are English or multilingual. Maintainer tooling is still German: console command names and their output (`scripts/admin.js`, the headless binary's subcommands and help), server log and startup messages (such as the setup code line and "TRUST_PROXY ungültig"), the desktop app's menus and dialogs, the comments in `docker-compose.yml`, `Caddyfile.example` and `nginx.conf.example`, and error messages inside the workflow steps. Code comments and `AGENTS.md` are English.
