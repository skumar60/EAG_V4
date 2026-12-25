(() => {
  const PRICE_RE = /(?:₹|Rs\.?\s*)([\d,]+(?:\.\d{1,2})?)/i;
  const clean = (value) => (value || "").replace(/\s+/g, " ").trim();
  const visible = (el) => {
    if (!el) return false;
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0;
  };

  function titleScore(title, query) {
    const words = (s) => clean(s).toLowerCase().match(/[a-z0-9]+/g) || [];
    const wanted = [...new Set(words(query).filter(w => w.length > 1))];
    const actual = new Set(words(title));
    if (!wanted.length) return 0;
    const hits = wanted.filter(w => actual.has(w)).length;
    return hits / wanted.length;
  }

  function collectCandidates(query) {
    const anchors = [...document.querySelectorAll('a[href]')].filter(a => visible(a) && clean(a.innerText).length >= 8);
    const candidates = [];
    for (const anchor of anchors) {
      let card = anchor;
      let cardText = clean(anchor.innerText);
      let priceMatch = cardText.match(PRICE_RE);
      for (let depth = 0; depth < 6 && card && !priceMatch; depth++, card = card.parentElement) {
        const text = clean(card?.innerText);
        if (text.length > 1200) break;
        if (text.length >= 12) {
          cardText = text;
          priceMatch = text.match(PRICE_RE);
        }
      }
      if (!priceMatch || !cardText || cardText.length > 1200) continue;
      const title = clean(anchor.innerText).slice(0, 220);
      const score = titleScore(title, query);
      if (score < 0.25) continue;
      const price = Number(priceMatch[1].replace(/,/g, ""));
      if (!Number.isFinite(price) || price < 100 || price > 10000000) continue;
      const url = new URL(anchor.getAttribute("href"), location.href).href;
      if (!url.startsWith("https://")) continue;
      candidates.push({ title, price, priceText: `₹${price.toLocaleString("en-IN")}`, url, score });
    }
    const unique = new Map();
    for (const item of candidates.sort((a, b) => b.score - a.score)) {
      const key = `${item.url.split("?")[0]}|${item.price}`;
      if (!unique.has(key)) unique.set(key, item);
    }
    return [...unique.values()].sort((a, b) => b.score - a.score).slice(0, 5);
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "SCAN_RETAILER_RESULTS") {
      sendResponse({ retailer: location.hostname, url: location.href, candidates: collectCandidates(message.query || "") });
    }
  });
})();
