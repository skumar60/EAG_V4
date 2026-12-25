// AI provider client: streaming + schema validation + one corrective retry.
const AI_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["task", "success", "summary", "matchConfidence", "candidates", "caveats"],
  properties: {
    task: { type: "string" },
    success: { type: "boolean" },
    summary: { type: "string" },
    matchConfidence: { type: "number", minimum: 0, maximum: 1 },
    candidates: {
      type: "array",
      items: {
        type: "object", additionalProperties: false,
        required: ["store", "title", "price", "currency", "url", "isLikelyMatch"],
        properties: {
          store: { type: "string" }, title: { type: "string" },
          price: { type: ["number", "null"] }, currency: { type: "string" },
          url: { type: "string" }, isLikelyMatch: { type: "boolean" }
        }
      }
    },
    caveats: { type: "array", items: { type: "string" } }
  }
};

const AI_MODELS = {
  gemini: {
    label: "Gemini 2.5 Flash", model: "gemini-2.5-flash",
    // USD per 1M tokens; estimates based on published standard input/output rates.
    inputUsdPerMillion: 0.30, outputUsdPerMillion: 2.50
  },
  claude: {
    label: "Claude Haiku 4.5", model: "claude-haiku-4-5",
    inputUsdPerMillion: 1.00, outputUsdPerMillion: 5.00
  }
};

function geminiSchema(schema) {
  const copy = JSON.parse(JSON.stringify(schema));
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    // Gemini's responseSchema accepts a restricted Schema subset and rejects
    // JSON Schema's additionalProperties keyword (including nested occurrences).
    delete node.additionalProperties;
    if (Array.isArray(node.type)) { node.nullable = node.type.includes("null"); node.type = node.type.find(t => t !== "null") || "string"; }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === "object") walk(value);
    }
  };
  walk(copy); return copy;
}

// Anthropic structured outputs accept a constrained JSON Schema subset.
// Keep range enforcement in validateAiResult(), but omit unsupported numeric
// bounds from the provider schema sent to Claude.
function claudeSchema(schema) {
  const copy = JSON.parse(JSON.stringify(schema));
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    delete node.minimum;
    delete node.maximum;
    // Anthropic requires additionalProperties:false on every object schema.
    if (node.type === "object") node.additionalProperties = false;
    if (Array.isArray(node.type)) {
      // Anthropic structured outputs use a narrower type subset.
      node.type = node.type.includes("null") ? ["number", "null"] : node.type[0];
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === "object") walk(value);
    }
  };
  walk(copy);
  return copy;
}

function validateAiResult(value) {
  const errors = [];
  const required = AI_SCHEMA.required;
  if (!value || typeof value !== "object" || Array.isArray(value)) return ["Response must be a JSON object."];
  for (const key of required) if (!(key in value)) errors.push(`Missing required field: ${key}`);
  if (Object.keys(value).some(k => !AI_SCHEMA.properties[k])) errors.push("Unexpected top-level field found.");
  if (typeof value.task !== "string") errors.push("task must be a string.");
  if (typeof value.success !== "boolean") errors.push("success must be a boolean.");
  if (typeof value.summary !== "string") errors.push("summary must be a string.");
  if (typeof value.matchConfidence !== "number" || value.matchConfidence < 0 || value.matchConfidence > 1)
    errors.push("matchConfidence must be a number from 0 to 1.");
  if (!Array.isArray(value.candidates)) errors.push("candidates must be an array.");
  else value.candidates.forEach((item, i) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) { errors.push(`candidates[${i}] must be an object.`); return; }
    for (const k of ["store","title","currency","url"]) if (typeof item[k] !== "string") errors.push(`candidates[${i}].${k} must be a string.`);
    if (typeof item.price !== "number" && item.price !== null) errors.push(`candidates[${i}].price must be a number or null.`);
    if (typeof item.isLikelyMatch !== "boolean") errors.push(`candidates[${i}].isLikelyMatch must be a boolean.`);
    if (Object.keys(item).some(k => !["store","title","price","currency","url","isLikelyMatch"].includes(k))) errors.push(`candidates[${i}] has an unexpected field.`);
  });
  if (!Array.isArray(value.caveats) || value.caveats.some(x => typeof x !== "string"))
    errors.push("caveats must be an array of strings.");
  return errors;
}

function parseJsonText(text) {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  return JSON.parse(trimmed);
}

async function readSse(response, onText, provider) {
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`${provider} API ${response.status}: ${body.slice(0, 700)}`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "", text = "", usage = { input: 0, output: 0 };
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/); buffer = lines.pop() || "";
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      let event; try { event = JSON.parse(payload); } catch { continue; }
      let delta = "";
      if (provider === "gemini") {
        delta = event.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("") || "";
        const u = event.usageMetadata;
        if (u) { usage.input = u.promptTokenCount || usage.input; usage.output = u.candidatesTokenCount || usage.output; }
      } else {
        if (event.type === "content_block_delta" && event.delta?.type === "text_delta") delta = event.delta.text || "";
        if (event.type === "message_start" && event.message?.usage) usage.input = event.message.usage.input_tokens || 0;
        if (event.type === "message_delta" && event.usage) usage.output = event.usage.output_tokens || 0;
      }
      if (delta) { text += delta; onText(text); }
    }
  }
  return { text, usage };
}

async function callGemini(apiKey, prompt, onText) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${AI_MODELS.gemini.model}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;
  const response = await fetch(url, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: "application/json", responseSchema: geminiSchema(AI_SCHEMA), temperature: 0.1 }
    })
  });
  return readSse(response, onText, "gemini");
}

async function callClaude(apiKey, prompt, onText) {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json", "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
      "anthropic-beta": "structured-outputs-2025-11-13"
    },
    body: JSON.stringify({
      model: AI_MODELS.claude.model, max_tokens: 1200, stream: true,
      output_config: { format: { type: "json_schema", schema: claudeSchema(AI_SCHEMA) } },
      messages: [{ role: "user", content: prompt }]
    })
  });
  return readSse(response, onText, "claude");
}

async function runStructuredTask(provider, apiKey, task, onText = () => {}) {
  const call = provider === "gemini" ? callGemini : callClaude;
  const basePrompt = `You are the product comparison assistant in a Chrome extension. Return ONLY JSON matching the supplied schema. Do not invent prices, URLs, stores, or specifications. Use only the supplied evidence. Set success true only if you can complete the task reliably; otherwise false and explain why in caveats. Task: ${task.instruction}\nEvidence JSON:\n${JSON.stringify(task.evidence)}`;
  const started = performance.now();
  let prompt = basePrompt, retries = 0, totalInput = 0, totalOutput = 0, finalText = "";
  let parsed = null, validationErrors = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await call(apiKey, prompt, attempt === 0 ? onText : (s) => onText(s, true));
    finalText = result.text;
    totalInput += result.usage.input || 0; totalOutput += result.usage.output || 0;
    try { parsed = parseJsonText(finalText); validationErrors = validateAiResult(parsed); }
    catch (error) { validationErrors = [`Invalid JSON: ${error.message}`]; }
    if (!validationErrors.length) break;
    if (attempt === 0) {
      retries = 1;
      prompt = `${basePrompt}\n\nYour previous response failed validation. Correct it and retry exactly once. Validation error(s): ${validationErrors.join(" ")}`;
    }
  }
  const model = AI_MODELS[provider];
  const costUsd = (totalInput * model.inputUsdPerMillion + totalOutput * model.outputUsdPerMillion) / 1e6;
  return {
    parsed, validJson: validationErrors.length === 0, validationErrors, retries,
    latencyMs: Math.round(performance.now() - started), inputTokens: totalInput,
    outputTokens: totalOutput, costUsd, raw: finalText
  };
}
