# Pagelog — your personal book tracker

A private, mobile-first book tracker that installs on your Android home screen. There are no accounts, friends, reviews or recommendations. Your data stays on your phone.

## What it does

- **Exact-edition lookup.** Scan the barcode, type a 10- or 13-digit ISBN, or search by title or author. Pagelog checks **Google Books** and **Open Library** at the same time and merges them on ISBN-13, so you get the specific printing, not just the "work". When the two catalogues disagree on page count, it shows you both.
- **Editions browser.** From any search result, tap **"editions ›"** to see every printing, translation and format of a work. You can filter by language (Romanian, English…), by format, or by "has ISBN". You can also swap a book already in your library to another edition without losing your tracking.
- **Barcode scanner.** Uses Chrome's built-in barcode detector on Android, with a ZXing fallback, a torch toggle and haptic feedback.
- **Shelf scan.** Scan a stack of books one after another, review them, and add them all at once, for example as *Read before Pagelog*.
- **Statuses:** To read / Reading / Finished. Re-reads are supported and each read is kept in the book's history.
- **"Read before Pagelog" toggle.** For books you read before using the app. These need no dates; a rough year is optional. They count toward books, pages, categories, ratings and series, but are left out of reading-time stats.
- **Page progress.** Update by page or %, use quick +5/+10/+25/+50 buttons, and see your pace and an estimate of days left.
- **Custom lists**, plain or **ordered** (numbered reading orders you rearrange by dragging; books keep their place whatever their status), **series** (numbered, with book and page progress, and gaps for volumes you don't own) and **categories** (24 presets plus your own).
- **Universes** group series set in one world (prequels, sequels, spin-offs, or series an author later joined, like Asimov's Robot, Empire and Foundation), plus standalone books, in your own reading order, with combined book and page progress.
- **Half-star ratings out of 5.** Tap or drag.
- **Stats:**
  - books and pages read, by year and by month
  - average and median days per book, pages per day
  - fastest and slowest reads
  - category pie chart, rating histogram, book lengths
  - most-read authors, languages and formats, publication decades
  - series finished
  - reading-activity heatmap and streaks
  - optional yearly goal
- **Backup and restore** (.json) and a spreadsheet export (.csv). Works offline once installed.

## Put it on your phone

1. This repo is served by **GitHub Pages** (Settings → Pages → Deploy from branch → `main` / root). The app lives at `https://dadvilfed.github.io/pagelog/`.
2. Open that link in **Chrome on Android** → menu **⋮** → **Add to Home screen** / **Install app**.
3. Allow camera access the first time you scan.

### Optional: your own Google Books key

Google Books works without a key, but its free quota is shared by everyone and sometimes runs out (Open Library still answers when it does). A personal key avoids that:

1. Go to console.cloud.google.com → create a project → **APIs & Services → Library** → enable **Books API**.
2. **Credentials → Create credentials → API key**. Leave **"Authenticate API calls through a service account"** unticked, so it's a standard key starting with `AIza`. Keys bound to a service account (they start with `AQ.`) are refused by Google Books with "Permission denied on the service".
3. Optional: under **Website restrictions** add `https://dadvilfed.github.io/*` (a path such as `https://dadvilfed.github.io/pagelog/*` also works), and under **API restrictions** pick **Books API**.
4. Paste it into **Settings → Book data** and tap **Test**. The app shows Google's exact reason if the key is refused (website restriction, Books API not enabled, invalid key, quota). The key is stored only on your phone, not in this repo.

If your key is refused, the app falls back to Google's shared keyless quota and tells you why.

### Optional: Romanian bookshops (recommended for Romanian books)

Many Romanian editions aren't in Google Books or Open Library. A small, free lookup service you run on Cloudflare lets Pagelog read Romanian bookshop and publisher pages. It also enables **Share → Pagelog** from any book page in Chrome. Setup takes about 10 minutes; see [`worker/README.md`](worker/README.md). Then paste its address into **Settings → Romanian bookshops**.

When a book can't be found anywhere, Pagelog offers a web search for the ISBN, import from a link, or a quick manual entry with a photo of the cover taken with your camera.

## Your data

Everything is stored in the browser's storage on your phone, including cover photos you take. Backups include the photos. Export a backup from Settings now and then, and before switching phones: **Settings → Backup**, then **Restore** on the new phone.

## Tech

Plain HTML, CSS and ES modules. No build step, no framework, no tracking. Fonts (Fraunces, Figtree) and the ZXing barcode library are bundled, so nothing loads from third-party CDNs. The service worker caches the app itself; book data and covers always come live from the catalogues.

```
index.html  css/app.css  js/app.js (router)  js/store.js (state)  js/api.js (Google Books + Open Library)
js/scanner.js  js/stats.js  js/charts.js  js/views/*  sw.js  manifest.webmanifest
```

Credits: book data from [Google Books](https://books.google.com) and [Open Library](https://openlibrary.org). Icons are [Lucide](https://lucide.dev) (ISC). Barcode fallback is [ZXing-js](https://github.com/zxing-js/library) (Apache-2.0). Fonts are Fraunces and Figtree (SIL OFL).
