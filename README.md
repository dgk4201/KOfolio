# KOfolio

A lightweight, browser-based e-book reader inspired by [KOReader](https://koreader.rocks/), built for iPhone, iPad, and desktop browsers—with no App Store install, jailbreaking, or sideloading required.

## Launch KOfolio

**Open the live app:** `https://dgk4201.github.io/kofolio/` *(replace with your GitHub Pages URL after enabling Pages in Settings)*

## Why KOfolio?

KOReader is a favorite among e-ink readers, but there is no official native app for iOS or iPadOS. KOfolio brings a clean, KOReader-style reading experience straight to mobile Safari and modern web browsers.

## Features

* **Runs in the browser:** Open it directly in Safari on iPhone or iPad, or on any desktop browser.
* **Works like an app (PWA):** Tap **Share → Add to Home Screen** in Safari to launch KOfolio full-screen from your home screen.
* **100% client-side:** Your books, reading progress, and preferences stay locally in your browser—no accounts, servers, or tracking.

## Quick Start (iPhone & iPad)

1. Open the live KOfolio URL in **Safari**.
2. Tap the **Share** button at the bottom of the screen.
3. Select **Add to Home Screen** and tap **Add**.
4. Launch KOfolio from your home screen and load your book files.

## Hosting or Running Your Own Copy

Because KOfolio is a static web app, you can host or run it yourself in a couple of minutes:

* **GitHub Pages / Cloudflare Pages:** Fork this repository and enable **GitHub Pages** in **Settings → Pages** (deploy from the `main` branch), or connect it to **Cloudflare Pages**.
* **Run locally:** Download the repository, open a terminal in the folder, and run a local web server (for example, `python3 -m http.server 8000`), then open `http://localhost:8000`. *(Opening `index.html` directly as a `file://` URL won't load ES modules or the offline service worker.)*

## Support & Status

KOfolio is a personal passion project shared freely **"as-is"** with **no active customer support**.

* Bug fixes and improvements via **Pull Requests** are welcome.
* Feature requests and support tickets are not actively monitored.
* You are encouraged to fork the repository and customize it for your own reading setup.

## License

Released under the [MIT License](https://opensource.org/licenses/MIT).`) — MIT License
- **WordNet / CMUdict / IPA-dict** (`assets/dictionary/`) — See individual license files in `assets/dictionary/`
- **Newsreader & DM Sans** (`assets/`) — SIL Open Font License (see `assets/newsreader-LICENSE` and `assets/dm-sans-LICENSE`)
