# Pagelog Lookup: your personal bookshop lookup service

Google Books and Open Library miss many Romanian editions. Romanian bookshops and publishers do list them, with page count, publisher, year, translator and cover. A web app can't read other websites from your phone, because browsers block cross-site reads. This small Cloudflare Worker reads those pages for Pagelog.

**What it does**
- `GET /isbn/9786064029348`: searches Romanian bookshops whose search accepts ISBNs (Libris and BookZone, checked by hand), and finds other pages that show the ISBN, such as publishers' own pages, through Bing (its RSS feed) and DuckDuckGo. It only accepts a page if the exact ISBN appears on it, then combines what up to three pages say.
- `GET /page?url=…`: reads a single book page. This powers **Share → Pagelog** in Chrome and **Import from a link**.
- `GET /debug?isbn=…`: shows what every shop and search engine answered. Open it in a browser when something stops working.

**Cost:** free. The Cloudflare free plan allows 100,000 requests a day and doesn't ask for a card. The worker only ever receives an ISBN or a page address you chose to share.

## Set it up (about 10 minutes, easiest on a computer)

1. Create a free account at **dash.cloudflare.com**.
2. Open **Workers & Pages → Create**. Start from the **Hello World** worker, name it `pagelog-lookup`, and press **Deploy**.
3. Press **Edit code** and delete everything in the editor. Paste the whole of [`pagelog-lookup.js`](pagelog-lookup.js) (the copy button is at the top right of the file view on GitHub), then press **Deploy** again.
4. Copy the worker's address. It looks like `https://pagelog-lookup.YOURNAME.workers.dev`.
5. In Pagelog, open **Settings → Romanian bookshops**, paste the address and tap **Test**. It should report *Spy the Lie* (ISBN 9786064029348).

If you host Pagelog somewhere other than `https://dadvilfed.github.io`, add that address to `ALLOWED_ORIGINS` at the top of the code.

## Updating

When the code here changes, Pagelog's **Settings → Romanian bookshops → Test** tells you an update is available. Open the worker in Cloudflare, choose **Edit code**, replace everything with the latest [`pagelog-lookup.js`](pagelog-lookup.js) and press **Deploy**.

## When a shop changes its website

Shops occasionally redesign. Open `https://pagelog-lookup.YOURNAME.workers.dev/debug?isbn=9786064029348` in a browser: it lists every shop's search status and which pages confirmed the ISBN. The shop list (`STORES`) and its search addresses are at the top of the code. A shop that fails is simply skipped, and the search-engine route usually still finds the book elsewhere.
