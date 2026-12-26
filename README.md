# Manga Shelf

Self-hosted manga collection for a household. Keep track of series and volumes, who owns and who has read what, find gaps and new releases, shop with a barcode scanner, and follow anime, films and TV shows together with the people you live with. Trading cards, board games and a monthly budget can be switched on when you want them.

It runs as a server (Docker, Pterodactyl, a single binary or from source) that browsers and the apps connect to, or as a standalone app on a PC or phone without any server. It is built around the German market (Manga Passion, German National Library) and its interface speaks 13 languages.

**[Downloads](https://github.com/LixNix-Swap-Org/manga-shelf/releases)** · **[Changelog](CHANGELOG.md)** · **[Documentation](#documentation)** · Repository: [LixNix-Swap-Org/manga-shelf](https://github.com/LixNix-Swap-Org/manga-shelf)

## Highlights

* **One collection, several people.** Ownership, reading state, copies and lending are tracked per person. Everybody shares the household shelf by default; separate shelves keep a collection to their members. Roles: Admin, Editor, Guest.
* **Gaps and new releases** from Manga Passion: missing volumes, prices, a release radar per month and a calendar feed for your phone.
* **Shopping list with shop mode.** Scan barcodes in the store to see what to buy, what you already own and who owns it.
* **Scan a whole stack.** Hold one barcode after the other in front of the camera, check the list, and save everything as bought in one go.
* **A wishlist per person**, visible to the shelf and shareable as a read-only link.
* **Anime, films and TV shows** (AniList, MyAnimeList, TMDB): progress and ratings per person, an episode calendar and an optional Crunchyroll history.
* **More areas, each switched on by the admin (beta):** films and series on disc or digital, Pokémon and other trading cards with rough prices, board games with "Was spielen wir heute?", and "Mein Budget" with a monthly limit only you see.
* **Reminders** in the browser and in the phone apps for release days, new episodes and overdue lendings.
* **Statistics** with spending, reading history, "Mein Manga-Jahr" and what happened in the shelf. Chapters, episodes, lendings and purchases of the year are kept for the look back.
* **Works offline.** The web app and the phone apps keep a readable copy and send queued changes once the server is back.
* **Safe updates and backups.** Signed one-click updates from the system page, a verified backup every day, an optional second backup location. The Android app updates itself from the releases here, without the Play Store.

Everything in detail: [Features](docs/features.md).

## Quick start

With Docker (Linux amd64 and arm64):

```bash
docker run -d --name manga-shelf -p 3000:3000 -v ./data:/app/data --restart unless-stopped ghcr.io/lixnix-swap-org/manga-shelf:latest
```

1. Open `http://your-ip:3000`. Without an admin account the setup page appears.
2. Enter the setup code that the server prints at startup (`docker logs manga-shelf`).
3. Create the admin account. More accounts go under Verwaltung → Benutzer.

Other ways to run it:

| You want … | Read |
|---|---|
| Docker Compose, console commands in the container | [Docker](docs/installation.md#docker) |
| a server at a Pterodactyl host or in your own panel | [Pterodactyl](docs/installation.md#pterodactyl) |
| a server without Docker (Linux service, `.deb`/`.rpm`, Windows, macOS) | [Headless server](docs/installation.md#headless-server-binary) |
| to run it from a checkout | [From source](docs/installation.md#from-source) |
| a window on your PC, alone or as the server for your home network | [Desktop app](docs/apps.md#desktop-app) |
| the collection on your phone, with or without a server | [Android and iPhone](docs/apps.md#android-and-iphone) |

## Updating

Admins open **System → Updates**. Pterodactyl servers and headless binaries in a folder of your own install a signed release with one click: the server makes a backup first and goes back by itself if the new version does not start. Everywhere else the card shows the exact command for the version you pick, for Docker `docker compose pull && docker compose up -d`. Read the "Before updating" notes of the new version in the [changelog](CHANGELOG.md) first.

What is checked, which backups are kept and how to go back to the previous version: [Updating](docs/updating.md), especially [Going back](docs/updating.md#going-back).

## HTTPS and reverse proxy

The live camera scanner, installing the web app and the reminders in the browser need HTTPS (or `localhost`). Put a reverse proxy in front of the app, for example Caddy, which gets the certificate by itself:

```caddy
manga.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

Behind a proxy, `TRUST_PROXY` tells the app whose client address to believe, which the login limits depend on. The default `loopback` fits a proxy on the same machine; in front of Docker or Pterodactyl it is usually `loopback, 172.18.0.1`. The nginx template, the full `TRUST_PROXY` table and HTTPS without a proxy: [HTTPS and reverse proxy](docs/installation.md#https-and-reverse-proxy).

## Apps

The desktop app (Windows, macOS, Linux) and the apps for Android and iPhone are attached to every release. They connect to your server or keep the collection on the device without one; "Connect with app" in the web app shows a QR code that the phone app scans. Details: [Desktop and phone apps](docs/apps.md).

## Documentation

| Page | What is inside |
|---|---|
| [Installation](docs/installation.md) | Docker, Pterodactyl, headless binary and services, from source, first start, console commands, upgrading from 2.19.1, HTTPS |
| [Updating](docs/updating.md) | updates from the system page, what is checked, going back, a database from a newer version |
| [Features](docs/features.md) | what the app does, the areas an admin can switch on, users and shelves, API keys, languages |
| [Desktop and phone apps](docs/apps.md) | desktop app, Android and iPhone, use without a server, away from home, Crunchyroll history |
| [Configuration](docs/configuration.md) | environment variables, ports, data folder, backups, security model |
| [Development](docs/development.md) | local setup, npm scripts, tests, release workflow, signing |
| [`CHANGELOG.md`](CHANGELOG.md) | every version, with the notes for admins |
| [`AGENTS.md`](AGENTS.md) | maintainer reference: code map, database, API, pitfalls |

## Development

```bash
npm ci && (cd frontend && npm ci)
npm run dev      # backend on :3000 and Vite on :5173 with a demo collection
```

Before a pull request: `npm run lint`, `npm test` and `npm run test:frontend`. Read [`AGENTS.md`](AGENTS.md) before changing code; scripts, browser suites and releases are in [Development](docs/development.md).

## Credits and data sources

* **Manga Passion** for German editions, prices and the release calendar.
* **Deutsche Nationalbibliothek**, **K10plus** and **Google Books** for ISBN lookups, **Open Library** for covers.
* **[AniList](https://anilist.co/)** and **[MyAnimeList](https://myanimelist.net/)** (directly or via Jikan) for anime and manga metadata. Their data and covers belong to them and may be used non-commercially only; Manga Shelf stores IDs and a slim excerpt and links back to both.
* **[TMDB](https://www.themoviedb.org/)** for films and TV shows: titles, posters, seasons, ratings and the IMDb ID behind the "IMDb" link. This product uses the TMDB API but is not endorsed or certified by TMDB. The TMDB name and logo belong to TMDB; Manga Shelf shows the mark and this notice only to credit the source (sources panel, Einstellungen → Dienste, the system page and the first setup), at a small size. A free TMDB key is for non-commercial use only; posters stay on TMDB's image server (hotlinked, never copied). The "IMDb" button only links to the title's IMDb page.
* **[TCGdex](https://tcgdex.dev/)** for Pokémon cards: names, pictures and Cardmarket trend prices, asked only while the area "Karten" is on. Manga Shelf is not affiliated with Nintendo, The Pokémon Company or Cardmarket.
* **[CineStar](https://www.cinestar.de/)** for the programme of the cinemas you choose, asked only while the area "Kinoprogramm" is on, from the address its own app uses (no official interface). Manga Shelf is not affiliated with CineStar; programme and posters belong to their owners, and tickets are bought on the cinema's site.
* **[OMDb](https://www.omdbapi.com/)** for the IMDb, Rotten Tomatoes and Metacritic ratings of films and series, only with your own key.
* Started by MoltresHD as manga-shelf; maintained by LixNix and MoltresHD at [LixNix-Swap-Org/manga-shelf](https://github.com/LixNix-Swap-Org/manga-shelf).
