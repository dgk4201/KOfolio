# KOfolio

**KOfolio** is a lightweight, offline-first, client-side ebook reader designed for iPhone, iPad, and desktop browsers—with zero build steps, zero server-side dependencies, and full local storage.

---

## Features

- **Multi-Format Book Support:** Import and read **EPUB**, **PDF**, and **TXT** files directly in your browser.
- **Offline-First Progressive Web App (PWA):** Includes a Service Worker (`sw.js`) and Web App Manifest (`manifest.webmanifest`) so you can install KOfolio to your iOS/iPadOS Home Screen or desktop and read completely offline.
- **Built-in Classics & One-Click Restore:** Ships ready to read out of the box with two public-domain titles (with a **Restore sample books** button in the library sidebar and menu if you ever remove them):
  - *Alice’s Adventures in Wonderland* — Lewis Carroll
  - *Dr. Jekyll and Mr. Hyde* — Robert Louis Stevenson
- **Offline English Dictionary & Pronunciation:** Select any word while reading to look up WordNet definitions (with automatic inflection resolution) and hear US English speech synthesis pronunciation—backed by sharded local JSON dictionaries (`assets/dictionary/`).
- **Rich Typography & Layout Controls:**
  - **Themes:** Paper, White, Sepia, Night, and System automatic theme switching.
  - **Fonts & Custom Typefaces:** Bundled Newsreader and DM Sans fonts, system serif/sans/mono stacks, plus support for importing your own `.woff`, `.woff2`, `.ttf`, or `.otf` font files.
  - **Paged, Spread & Continuous Flows:** Single-page, two-column spread, and scrollable reading layouts with adjustable measure, margins, line leading, word/letter spacing, paragraph spacing, indentation, hyphenation, RTL/LTR direction, and publisher style toggles.
- **Dedicated PDF Engine:** Powered by a bundled local build of PDF.js (`vendor/pdf/`) with selectable text layers, fixed or reflowed text views, zoom/fit modes, rotation, manual or automatic margin auto-cropping, and Night mode color inversion.
- **Bookmarks, Highlights, Notes & Full-Text Search:** Save bookmarks, highlight passages with custom notes, and search across entire books locally.
- **100% Local & Private:** Books and custom fonts are stored locally in your browser via **IndexedDB**, and reading progress, bookmarks, annotations, and preferences persist in **localStorage**. Nothing is uploaded to any server.

---

## Project Structure

```text
├── index.html                  # App shell and SVG icon definitions
├── style.css                   # Themes, responsive layout, and reader typography
├── app.js                      # Main application state, UI, search, highlights, and navigation
├── formats.js                  # EPUB, PDF, and TXT parsers and sanitizers
├── pagination.js               # Paged and two-column spread layout metrics
├── epub-style.js               # Safe EPUB stylesheet and inline style parser
├── pdf-layout.js               # PDF auto-crop detection and reflow helpers
├── reader-settings.js          # Typography, theme, and PDF preference controls
├── dictionary.js               # Offline sharded dictionary lookup and pronunciation
├── storage.js                  # IndexedDB (books/fonts) and localStorage persistence
├── sw.js                       # Service Worker for full offline caching
├── manifest.webmanifest        # PWA manifest for Home Screen installation
├── offline-pdf.json            # Precache manifest for PDF.js CMap assets
├── assets/
│   ├── classics.json           # Bundled starter library
│   ├── dictionary/             # Sharded A–Z + symbol WordNet dictionary JSON files
│   ├── dm-sans.woff2           # Bundled UI font
│   ├── newsreader.woff2        # Bundled serif reading font
│   └── icon-192.png / 512.png  # App and PWA icons
└── vendor/
    ├── fflate/                 # Client-side ZIP decompression for EPUB files
    └── pdf/                    # Self-hosted PDF.js runtime, worker, CMaps, and standard fonts
```

---

## Deploying to Cloudflare Pages (via GitHub)

KOfolio is a pure static site—no build step, bundler, or Node.js runtime is required.

1. **Push to GitHub:** Extract the contents of this archive into the root of a new GitHub repository and push to `main`.
2. **Create a Cloudflare Pages Project:**
   - Open the [Cloudflare Dashboard](https://dash.cloudflare.com/) and go to **Workers & Pages** → **Create** → **Pages** → **Connect to Git**.
   - Select your GitHub repository.
3. **Configure Build Settings:**
   - **Framework preset:** `None`
   - **Build command:** *(leave blank)*
   - **Build output directory:** `/` (or leave default root)
4. **Deploy:** Click **Save and Deploy**. Cloudflare Pages will serve the static files directly over HTTPS, enabling Service Worker offline caching and iOS/iPadOS Home Screen installation.

---

## Running Locally

Because KOfolio uses ES modules (`type="module"`) and a Service Worker, serve the directory over HTTP rather than opening `index.html` directly via `file://`:

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080` in your browser.

---

## Third-Party Assets & Licenses

- **PDF.js** (`vendor/pdf/`) — Apache License 2.0
- **fflate** (`vendor/fflate/`) — MIT License
- **WordNet / CMUdict / IPA-dict** (`assets/dictionary/`) — See individual license files in `assets/dictionary/`
- **Newsreader & DM Sans** (`assets/`) — SIL Open Font License (see `assets/newsreader-LICENSE` and `assets/dm-sans-LICENSE`)
