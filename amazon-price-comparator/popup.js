const statusEl = document.getElementById("status");
const productEl = document.getElementById("product");
const retailersEl = document.getElementById("retailers");
const resultsEl = document.getElementById("results");
const compareButton = document.getElementById("compare-button");
let currentProduct = null;
let lastResults = [];

const stores = {
  flipkart: { name: "Flipkart", url: q => `https://www.flipkart.com/search?q=${encodeURIComponent(q)}` },
  croma: { name: "Croma", url: q => `https://www.croma.com/searchB?q=${encodeURIComponent(q)}%3Arelevance` },
  // Reliance Digital's old /search?q= route currently returns a 404 for some queries.
  // Use a site-restricted search as a reliable discovery fallback until its native route is confirmed.
  reliance: { name: "Reliance Digital", url: q => `https://www.google.com/search?q=${encodeURIComponent(`site:reliancedigital.in/product/ ${q}`)}`, externalSearch: true }
};

function showError(message) {
  statusEl.textContent = message;
  statusEl.classList.remove("hidden");
  productEl.classList.add("hidden");
  retailersEl.classList.add("hidden");
}

function waitForTabComplete(tabId, timeoutMs = 18000) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { chrome.tabs.onUpdated.removeListener(listener); reject(new Error("Timed out loading retailer page")); }, timeoutMs);
    const listener = (id, changeInfo) => {
      if (id === tabId && changeInfo.status === "complete") {
        clearTimeout(timeout);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId).then(tab => {
      if (tab.status === "complete") {
        clearTimeout(timeout);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    }).catch(() => {});
  });
}

async function scanStore(key, query) {
  const store = stores[key];
  if (store.externalSearch) {
    return { key, name: store.name, candidates: [], error: "Opened a site-restricted search because Reliance Digital's current native search URL is returning 404. Review the results manually; automatic price extraction is not enabled for this fallback." };
  }
  let tab;
  try {
    tab = await chrome.tabs.create({ url: store.url(query), active: false });
    await waitForTabComplete(tab.id);
    // Some retailer pages render product cards after the document load event.
    await new Promise(resolve => setTimeout(resolve, 2500));
    const response = await chrome.tabs.sendMessage(tab.id, { type: "SCAN_RETAILER_RESULTS", query });
    return { key, name: store.name, candidates: response?.candidates || [], error: null };
  } catch (error) {
    return { key, name: store.name, candidates: [], error: error.message || "Could not read this retailer page" };
  }
}

function renderResults(allResults) {
  resultsEl.replaceChildren();
  const candidates = allResults.flatMap(result => result.candidates.map(item => ({ ...item, store: result.name })));
  candidates.sort((a, b) => a.price - b.price);
  const cheapest = candidates[0];

  for (const result of allResults) {
    const section = document.createElement("section");
    section.className = "retailer-result";
    const heading = document.createElement("div");
    heading.className = "result-heading";
    heading.textContent = result.name;
    section.appendChild(heading);
    if (result.error) {
      const message = document.createElement("p"); message.className = "result-note"; message.textContent = result.error; section.appendChild(message);
    } else if (!result.candidates.length) {
      const message = document.createElement("p"); message.className = "result-note"; message.textContent = "No likely product listing with a readable price was detected."; section.appendChild(message);
    } else {
      for (const item of result.candidates.slice(0, 3)) {
        const link = document.createElement("a"); link.className = "candidate"; link.href = item.url; link.target = "_blank"; link.rel = "noopener noreferrer";
        const title = document.createElement("span"); title.className = "candidate-title"; title.textContent = item.title;
        const price = document.createElement("strong"); price.className = "candidate-price"; price.textContent = item.priceText;
        if (cheapest && item.url === cheapest.url && item.price === cheapest.price) price.textContent += " · lowest found";
        link.append(title, price); section.appendChild(link);
      }
    }
    resultsEl.appendChild(section);
  }
  if (candidates.length) {
    const note = document.createElement("p"); note.className = "comparison-note";
    note.textContent = `Lowest detected listing: ${cheapest.store} at ${cheapest.priceText}. This is a text-based candidate match, not a verified exact-variant match.`;
    resultsEl.prepend(note);
  }
}

async function runComparison() {
  if (!currentProduct) return;
  compareButton.disabled = true;
  compareButton.textContent = "Searching retailers…";
  resultsEl.textContent = "Checking Flipkart, Croma and Reliance Digital. This may take 10–20 seconds.";
  const query = currentProduct.title;
  const allResults = await Promise.all(Object.keys(stores).map(key => scanStore(key, query)));
  lastResults = allResults;
  renderResults(allResults);
  compareButton.disabled = false;
  compareButton.textContent = "Compare prices again";
}

async function loadProduct() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !/^https?:\/\/(www\.)?amazon\.in\//i.test(tab.url || "")) {
    showError("Open an Amazon.in product page, then click the extension icon."); return;
  }
  try {
    const product = await chrome.tabs.sendMessage(tab.id, { type: "GET_AMAZON_PRODUCT" });
    if (!product?.title) { showError("Couldn't detect a product. Refresh the Amazon product page and try again."); return; }
    currentProduct = product;
    statusEl.classList.add("hidden"); productEl.classList.remove("hidden"); retailersEl.classList.remove("hidden");
    document.getElementById("product-title").textContent = product.title;
    document.getElementById("amazon-price").textContent = product.price || "Amazon price unavailable";
    document.getElementById("asin").textContent = product.asin ? `ASIN: ${product.asin}` : "";
  } catch (_error) { showError("The product reader wasn't ready. Refresh the Amazon page and try again."); }
}

compareButton.addEventListener("click", runComparison);
document.querySelectorAll("[data-store]").forEach(button => button.addEventListener("click", async () => {
  if (!currentProduct) return;
  await chrome.tabs.create({ url: stores[button.dataset.store].url(currentProduct.title), active: true });
}));
loadProduct();


// AI lab wiring
const providerSelect = document.getElementById("ai-provider");
const geminiKeyInput = document.getElementById("gemini-key");
const claudeKeyInput = document.getElementById("claude-key");
const streamEl = document.getElementById("ai-stream");
const validationEl = document.getElementById("ai-validation");
const aiRunButton = document.getElementById("ai-run");
const baselineButton = document.getElementById("baseline-run");
const baselineBody = document.getElementById("baseline-results");

async function loadAiKeys() {
  const saved = await chrome.storage.local.get(["geminiApiKey", "claudeApiKey"]);
  geminiKeyInput.value = saved.geminiApiKey || "";
  claudeKeyInput.value = saved.claudeApiKey || "";
  if (saved.lastAiBenchmark?.length) {
    baselineBody.replaceChildren();
    for (const r of saved.lastAiBenchmark) {
      const row = document.createElement("tr");
      for (const value of [AI_MODELS[r.provider]?.label || r.provider, `${Math.round(r.successRate * 100)}%`,
        `${Math.round(r.validRate * 100)}%`, `${r.avgLatency} ms`, `$${Number(r.cost).toFixed(6)}`]) {
        const td = document.createElement("td"); td.textContent = value; row.appendChild(td);
      }
      baselineBody.appendChild(row);
    }
  }
}
function keyFor(provider) {
  return provider === "gemini" ? geminiKeyInput.value.trim() : claudeKeyInput.value.trim();
}
function productEvidence() {
  return {
    amazonProduct: currentProduct,
    retailerResults: lastResults.map(r => ({
      store: r.name, error: r.error || null,
      candidates: (r.candidates || []).map(c => ({
        title: c.title, price: c.price, currency: "INR", url: c.url, relevanceScore: c.score
      }))
    }))
  };
}
document.getElementById("save-keys").addEventListener("click", async () => {
  await chrome.storage.local.set({
    geminiApiKey: geminiKeyInput.value.trim(),
    claudeApiKey: claudeKeyInput.value.trim()
  });
  validationEl.textContent = "API keys saved in this browser profile.";
});
aiRunButton.addEventListener("click", async () => {
  const provider = providerSelect.value, apiKey = keyFor(provider);
  if (!apiKey) { validationEl.textContent = `Enter the ${provider === "gemini" ? "Gemini" : "Anthropic"} API key first.`; return; }
  if (!currentProduct) { validationEl.textContent = "Open an Amazon.in product page first."; return; }
  aiRunButton.disabled = true; aiRunButton.textContent = "Streaming…";
  validationEl.textContent = ""; streamEl.textContent = "";
  try {
    const task = {
      instruction: document.getElementById("ai-task").value,
      evidence: productEvidence()
    };
    const result = await runStructuredTask(provider, apiKey, task, (text, retry) => {
      streamEl.textContent = retry
        ? "Retrying after schema/JSON validation failure…\\n" + text
        : text;
    });
    validationEl.textContent = result.validJson
      ? `Valid schema JSON · retries: ${result.retries} · ${result.latencyMs} ms · ${result.inputTokens + result.outputTokens} tokens · est. $${result.costUsd.toFixed(6)}`
      : `Validation failed after one retry: ${result.validationErrors.join(" ")}`;
    if (result.validJson) streamEl.textContent = JSON.stringify(result.parsed, null, 2);
  } catch (error) { validationEl.textContent = error.message || "AI request failed."; }
  finally { aiRunButton.disabled = false; aiRunButton.textContent = "Run AI comparison (stream)"; }
});

const baselineTasks = [
  {
    name: "Title normalization",
    instruction: "Normalize the product title into a concise product identity. Do not infer missing specifications. Identify whether the two titles refer to the same product.",
    evidence: {
      amazon: "Samsung Galaxy S24 5G (Onyx Black, 8GB RAM, 256GB Storage)",
      retailer: "Samsung Galaxy S24 5G Smartphone 8/256 GB - Black"
    }
  },
  {
    name: "Exact-variant matching",
    instruction: "Determine which retailer candidates are likely exact-variant matches. Treat different RAM/storage as not exact. Explain uncertainty.",
    evidence: {
      amazon: { title: "OnePlus 13, 16GB RAM, 512GB Storage, Black Eclipse", price: 69999 },
      candidates: [
        { store: "Flipkart", title: "OnePlus 13 16GB 512GB Black Eclipse", price: 68999, url: "https://www.flipkart.com/" },
        { store: "Croma", title: "OnePlus 13 12GB 256GB Arctic Dawn", price: 62999, url: "https://www.croma.com/" },
        { store: "Reliance Digital", title: "OnePlus 13 16GB 512GB", price: null, url: "https://www.reliancedigital.in/" }
      ]
    }
  },
  {
    name: "Lowest-price selection",
    instruction: "Select the lowest price only among likely exact matches. Do not select a candidate with a different variant or missing price. State the selected store or that no reliable winner exists.",
    evidence: {
      amazon: { title: "Apple iPhone 16 128GB Black", price: 69900 },
      candidates: [
        { store: "Flipkart", title: "Apple iPhone 16 128GB Black", price: 67900, url: "https://www.flipkart.com/" },
        { store: "Croma", title: "Apple iPhone 16 256GB Black", price: 74900, url: "https://www.croma.com/" },
        { store: "Reliance Digital", title: "Apple iPhone 16 128GB Black", price: 68900, url: "https://www.reliancedigital.in/" }
      ]
    }
  }
];

baselineButton.addEventListener("click", async () => {
  const providers = ["gemini", "claude"];
  const missing = providers.filter(p => !keyFor(p));
  if (missing.length) {
    validationEl.textContent = `Add both API keys to run the two-model benchmark. Missing: ${missing.join(", ")}.`;
    return;
  }
  baselineButton.disabled = true; baselineButton.textContent = "Benchmarking…";
  baselineBody.replaceChildren();
  for (const provider of providers) {
    const row = document.createElement("tr");
    row.innerHTML = `<td>${AI_MODELS[provider].label}</td><td>Running…</td><td>Running…</td><td>—</td><td>—</td>`;
    baselineBody.appendChild(row);
  }
  try {
    const results = await Promise.all(providers.map(async provider => {
      const taskResults = [];
      for (const task of baselineTasks) {
        const result = await runStructuredTask(provider, keyFor(provider), task, () => {});
        taskResults.push({ task: task.name, ...result });
      }
      const successRate = taskResults.filter(r => r.validJson && r.parsed?.success === true).length / taskResults.length;
      const validRate = taskResults.filter(r => r.validJson).length / taskResults.length;
      return {
        provider, taskResults, successRate, validRate,
        avgLatency: Math.round(taskResults.reduce((n, r) => n + r.latencyMs, 0) / taskResults.length),
        cost: taskResults.reduce((n, r) => n + r.costUsd, 0)
      };
    }));
    baselineBody.replaceChildren();
    for (const r of results) {
      const row = document.createElement("tr");
      for (const value of [
        AI_MODELS[r.provider].label,
        `${Math.round(r.successRate * 100)}%`,
        `${Math.round(r.validRate * 100)}%`,
        `${r.avgLatency} ms`,
        `$${r.cost.toFixed(6)}`
      ]) { const td = document.createElement("td"); td.textContent = value; row.appendChild(td); }
      baselineBody.appendChild(row);
    }
    for (const r of results) {
      const detail = document.createElement("tr");
      const td = document.createElement("td"); td.colSpan = 5;
      td.textContent = `${AI_MODELS[r.provider].label} task details: ` + r.taskResults.map(t =>
        `${t.task}: ${t.validJson ? (t.parsed.success ? "success" : "valid JSON, task unsuccessful") : "invalid JSON/schema"}; ${t.latencyMs}ms; retries=${t.retries}`
      ).join(" | ");
      detail.appendChild(td); baselineBody.appendChild(detail);
    }
    await chrome.storage.local.set({ lastAiBenchmark: results.map(r => ({
      provider: r.provider, successRate: r.successRate, validRate: r.validRate,
      avgLatency: r.avgLatency, cost: r.cost, runAt: new Date().toISOString()
    })) });
    validationEl.textContent = "Benchmark complete. Results are saved in this browser profile.";
  } catch (error) { validationEl.textContent = error.message || "Benchmark failed."; }
  finally { baselineButton.disabled = false; baselineButton.textContent = "Run both models"; }
});
loadAiKeys().catch(() => {});
