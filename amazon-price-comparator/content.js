(() => {
  const firstText = (selectors) => {
    for (const selector of selectors) {
      const element = document.querySelector(selector);
      const value = element?.textContent?.trim();
      if (value) return value.replace(/\s+/g, " ");
    }
    return "";
  };

  const getAsin = () => {
    const match = location.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/i);
    if (match) return match[1].toUpperCase();
    return document.querySelector('input[name="ASIN"]')?.value || "";
  };

  const cleanAmazonTitle = (value) => (value || "")
    .replace(/^\s*Amazon\.in\s*[:|–-]\s*/i, "")
    .replace(/\s*[:|–-]\s*Amazon\.in\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();

  const getProduct = () => {
    const title = firstText([
      "#productTitle",
      "h1[data-automation-id='title']",
      "meta[property='og:title']"
    ]) || document.querySelector('meta[property="og:title"]')?.content || document.title;

    const price = firstText([
      "#corePriceDisplay_desktop_feature_div .a-price .a-offscreen",
      "#corePrice_feature_div .a-price .a-offscreen",
      "#apex_desktop .a-price .a-offscreen",
      "#priceblock_ourprice",
      "#priceblock_dealprice",
      "span.a-price[data-a-size='xl'] .a-offscreen"
    ]);

    return {
      title: cleanAmazonTitle(title),
      price,
      asin: getAsin(),
      url: location.href
    };
  };

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "GET_AMAZON_PRODUCT") {
      sendResponse(getProduct());
    }
  });
})();
