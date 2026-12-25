# Amazon Price Comparator MVP (v0.3.0)

A Chrome Manifest V3 extension for Amazon India. It reads the product title, visible Amazon price and ASIN, then opens background search tabs for Flipkart, Croma and Reliance Digital and makes a best-effort attempt to extract visible product titles and prices from search-result DOM.

## Install / update

1. Extract the ZIP file.
2. Open `chrome://extensions`.
3. Enable Developer mode.
4. If v0.1 is already installed, click its Reload button. If the project folder changed, remove the old unpacked extension and load this folder.
5. Open or refresh an Amazon.in product page and click the extension icon.
6. Click **Compare prices automatically**.

## Files

- `manifest.json`: Manifest V3 permissions and retailer content-script declarations.
- `content.js`: Reads product title, displayed price and ASIN from Amazon.
- `retailer-content.js`: Best-effort extraction of visible result links and INR prices on retailer search pages.
- `popup.html`, `popup.css`, `popup.js`: Popup UI, search orchestration and result rendering.

## Important limitations

This is an experimental DOM-reading prototype, not a guaranteed price API. Retailer pages may change their HTML, render results after a delay, require login, show bot checks, or block automated access. The extractor may miss prices or pair a price with the wrong title. It uses token overlap as a rough relevance filter and does **not** prove exact model/variant equivalence. Always open a candidate and verify model, RAM, storage, colour, seller, delivery charges and availability.

Before public/commercial release, review each retailer's current terms and use authorized APIs, affiliate feeds or written permission where required. Do not bypass CAPTCHAs, access controls or anti-bot protections. Prices should be labelled with retailer and retrieval time in a production version.


## v0.2.1 fixes
- Removes an `Amazon.in:` prefix from the detected product title before retailer searches.
- Keeps Croma's search URL format but sends only the cleaned product name.
- Uses a Google site-restricted search for Reliance Digital because its old `/search?q=` route returned a 404 in testing; results must be reviewed manually.


## v0.3.0 — streaming AI + structured output evaluation

### Providers
- Gemini 2.5 Flash (`gemini-2.5-flash`)
- Claude Haiku 4.5 (`claude-haiku-4-5`)

### Configure
1. Reload the unpacked extension from `chrome://extensions`.
2. Open an Amazon.in product page and open the extension popup.
3. In **AI evaluation lab**, paste your Gemini and/or Anthropic API key.
4. Click **Save keys on this device**. Keys are stored in `chrome.storage.local` in this browser profile; do not share your browser profile or extension directory.
5. Run **AI comparison (stream)** to see the model response as it arrives.
6. To compare providers, save both keys and click **Run both models**.

### JSON contract and retry
Every model response must match the JSON object schema in `ai-client.js`: task, success, summary, matchConfidence, candidates and caveats. Each candidate contains store, title, price, currency, URL and isLikelyMatch. The extension parses and validates every final response. On the first parse/schema failure it sends one corrective retry prompt that includes the validation error. A second failure is reported in the popup.

### Baseline task set
The same three fixed sample tasks are sent to both providers:
1. Product-title normalization.
2. Exact-variant candidate matching (including RAM/storage mismatch and missing price).
3. Lowest-price selection while excluding variant mismatches and unknown prices.

The benchmark table records task success rate (valid response with `success: true`), valid-JSON/schema rate, mean latency across tasks, and estimated total USD cost. Token counts are taken from provider usage metadata. The per-million-token rates are editable constants in `ai-client.js`; update them to the prices on your provider account's current pricing page. The task fixtures are synthetic, not live retailer data. Benchmark results are produced only after you run the benchmark with your own API keys; they are not pre-populated or fabricated.

### Security / limitations
- API keys are stored in local extension storage and sent directly from the popup to the selected provider. For a public release, proxy model calls through a backend you control rather than distributing client-side API keys.
- Direct provider API calls require network access and valid billing/API access. Provider model IDs, API schemas and pricing can change.
- Streaming displays partial text; schema validation occurs on the completed response. The corrective retry is attempted once.
- Cost is an estimate based on provider-reported token usage and the configured price constants. It excludes taxes, discounts, cached-token rates and any account-specific pricing.


### v0.3.2 fix
- Added Anthropic's `anthropic-dangerous-direct-browser-access: true` header for direct browser calls from the extension. Keep API keys private; for production, proxy requests through a secure backend rather than exposing keys in a browser extension.


### v0.3.3 fix
- Claude receives a provider-compatible JSON Schema with unsupported numeric `minimum`/`maximum` keywords removed. The extension still enforces `matchConfidence` between 0 and 1 during client-side validation.
\n\n### v0.3.4 fix\n- Claude structured-output schema now explicitly sets `additionalProperties: false` on every object, including nested candidate objects, as required by Anthropic. Numeric range checks remain in local validation.\n