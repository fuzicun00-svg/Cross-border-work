import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, inflateRawSync, inflateSync } from "node:zlib";

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 4173);
const defaultSorftimeEndpoint = "https://cli.sorftime.com/api";
const maxBodyBytes = 6 * 1024 * 1024;

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon"
};

function sendJson(response, status, payload) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(payload));
}

function safePath(requestPath) {
  const decoded = decodeURIComponent(requestPath.split("?")[0]);
  const requested = decoded === "/" ? "/index.html" : decoded;
  const resolved = path.resolve(rootDir, `.${requested}`);
  return resolved === rootDir || resolved.startsWith(`${rootDir}${path.sep}`) ? resolved : null;
}

async function readJsonBody(request) {
  const chunks = [];
  let size = 0;

  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBodyBytes) {
      throw new Error("请求内容过大，已停止处理。");
    }
    chunks.push(chunk);
  }

  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new Error("请求不是有效的 JSON。");
  }
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function decodeSorftimeResponse(text) {
  const direct = parseJson(text);
  if (direct) return direct;

  const encoded = String(text || "").trim();
  if (!encoded) return null;

  let buffer;
  try {
    buffer = Buffer.from(encoded, "base64");
  } catch {
    return text;
  }

  const decompressors = [gunzipSync, inflateSync, inflateRawSync];
  for (const decompress of decompressors) {
    try {
      const decoded = decompress(buffer).toString("utf8");
      const parsed = parseJson(decoded);
      if (parsed) return parsed;
    } catch {
      // Sorftime may return plain JSON, gzip+base64, zlib+base64, or raw-deflate+base64.
    }
  }

  const decodedJson = parseJson(buffer.toString("utf8"));
  return decodedJson || text;
}

function normalizeSorftimeUrl(input, endpointName) {
  let url;
  try {
    url = new URL(String(input || defaultSorftimeEndpoint).trim() || defaultSorftimeEndpoint);
  } catch {
    throw new Error("Sorftime 地址不是有效的 URL。");
  }

  const host = url.hostname.toLowerCase();
  const pathName = url.pathname.replace(/\/+$/, "");
  const isSorftimeHome = host === "sorftime.com" || host === "www.sorftime.com";
  const isApiRoot = pathName === "" || pathName.toLowerCase() === "/api";

  if (isSorftimeHome || isApiRoot) {
    url = new URL(defaultSorftimeEndpoint);
  }

  if (url.pathname.replace(/\/+$/, "").toLowerCase() === "/api") {
    url.pathname = `/api/${endpointName}`;
  } else if (url.pathname === "/" || !url.pathname) {
    url.pathname = `/api/${endpointName}`;
  }

  url.searchParams.set("domain", "1");
  return url;
}

async function callSorftime({ endpoint, accountSK, endpointName, params }) {
  if (!String(accountSK || "").trim()) {
    throw new Error("缺少 Sorftime Account-SK。");
  }

  const url = normalizeSorftimeUrl(endpoint, endpointName);
  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `BasicAuth ${String(accountSK).trim()}`,
        Browser: "Cli"
      },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(45_000)
    });
  } catch (error) {
    throw new Error(`无法连接 Sorftime API：${error instanceof Error ? error.message : String(error)}`);
  }

  const text = await response.text();
  const payload = decodeSorftimeResponse(text);
  if (!response.ok) {
    const message = payload?.Message || payload?.message || text.slice(0, 180);
    throw new Error(`Sorftime API HTTP ${response.status}：${message}`);
  }
  return payload;
}

function sorftimeCode(payload) {
  return Number(payload?.Code ?? payload?.code ?? 0);
}

function sorftimeMessage(payload) {
  return payload?.Message || payload?.message || `Sorftime 返回 Code=${sorftimeCode(payload)}。`;
}

function normalizeModelUrl(input, provider, model) {
  let url;
  try {
    url = new URL(String(input || "").trim());
  } catch {
    throw new Error("AI 模型 API 地址不是有效的 URL。");
  }

  const pathName = url.pathname.replace(/\/+$/, "");
  if (provider === "anthropic" && (!pathName || pathName === "/v1")) {
    url.pathname = "/v1/messages";
  } else if (provider === "google" && (!pathName || pathName === "/v1beta")) {
    url.pathname = `/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  } else if (provider === "openai-compatible" && (!pathName || pathName === "/v1")) {
    url.pathname = `${pathName || "/v1"}/chat/completions`.replace("//", "/");
  }
  return url;
}

function extractModelText(payload, provider) {
  if (provider === "anthropic") {
    return payload?.content?.map((part) => part?.text || "").join("") || "";
  }
  if (provider === "google") {
    return payload?.candidates?.[0]?.content?.parts?.map((part) => part?.text || "").join("") || "";
  }
  const content = payload?.choices?.[0]?.message?.content;
  if (Array.isArray(content)) {
    return content.map((part) => part?.text || "").join("");
  }
  return content || payload?.output_text || "";
}

async function callModel({ endpoint, apiKey, provider, model, messages }) {
  if (!String(apiKey || "").trim()) {
    throw new Error("缺少 AI 模型 API Key。");
  }
  if (!String(model || "").trim()) {
    throw new Error("缺少 AI 模型名称。");
  }

  const selectedProvider = provider || "openai-compatible";
  const url = normalizeModelUrl(endpoint, selectedProvider, model);
  let headers = { "Content-Type": "application/json" };
  let body;

  if (selectedProvider === "anthropic") {
    headers = {
      ...headers,
      "x-api-key": String(apiKey).trim(),
      "anthropic-version": "2023-06-01"
    };
    const system = messages.find((message) => message.role === "system")?.content;
    body = {
      model,
      max_tokens: 1400,
      temperature: 0.1,
      ...(system ? { system } : {}),
      messages: messages.filter((message) => message.role !== "system")
    };
  } else if (selectedProvider === "google") {
    url.searchParams.set("key", String(apiKey).trim());
    body = {
      contents: [
        {
          role: "user",
          parts: [{ text: messages.map((message) => `${message.role}: ${message.content}`).join("\n\n") }]
        }
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: "application/json"
      }
    };
  } else {
    headers = { ...headers, Authorization: `Bearer ${String(apiKey).trim()}` };
    body = { model, temperature: 0.1, messages };
  }

  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000)
    });
  } catch (error) {
    throw new Error(`无法连接 AI 模型 API：${error instanceof Error ? error.message : String(error)}`);
  }

  const text = await response.text();
  const payload = parseJson(text);
  if (!response.ok) {
    const message = payload?.error?.message || payload?.message || text.slice(0, 240);
    throw new Error(`AI 模型 API HTTP ${response.status}：${message}`);
  }

  const output = extractModelText(payload, selectedProvider);
  if (!output) {
    throw new Error("AI 模型没有返回可解析的文本结果。");
  }
  return { text: output, provider: selectedProvider };
}

async function handleApi(request, response) {
  const pathname = new URL(request.url || "/", "http://127.0.0.1").pathname;
  const body = await readJsonBody(request);

  if (pathname === "/api/sorftime/health") {
    const payload = await callSorftime({
      endpoint: body.endpoint,
      accountSK: body.accountSK,
      endpointName: "CoinQuery",
      params: {}
    });
    const code = sorftimeCode(payload);
    if (code !== 0) throw new Error(sorftimeMessage(payload));
    sendJson(response, 200, {
      ok: true,
      code,
      message: sorftimeMessage(payload),
      credits: payload?.Data?.Coin ?? payload?.data?.coin ?? payload?.RequestLeft ?? null
    });
    return;
  }

  if (pathname === "/api/sorftime/category") {
    const category = String(body.category || "").trim();
    const nodeId = String(body.nodeId || "").trim();
    const customDirection = !nodeId || body.categoryType === "custom";
    const endpointName = customDirection ? "ProductSearchFromName" : "CategoryRequest";
    const params = customDirection ? { name: category, pageIndex: 1 } : { nodeId };
    const payload = await callSorftime({
      endpoint: body.endpoint,
      accountSK: body.accountSK,
      endpointName,
      params
    });
    const code = sorftimeCode(payload);
    if (code !== 0) {
      throw new Error(`${sorftimeMessage(payload)}（节点：${nodeId || category}）`);
    }
    sendJson(response, 200, payload);
    return;
  }

  if (pathname === "/api/model") {
    const result = await callModel(body);
    sendJson(response, 200, result);
    return;
  }

  sendJson(response, 404, { ok: false, message: "接口不存在。" });
}

const server = http.createServer(async (request, response) => {
  const pathname = new URL(request.url || "/", "http://127.0.0.1").pathname;

  if (pathname === "/api/health" && request.method === "GET") {
    sendJson(response, 200, {
      ok: true,
      service: "decision-cockpit",
      timestamp: new Date().toISOString()
    });
    return;
  }

  if (pathname.startsWith("/api/")) {
    if (request.method !== "POST") {
      sendJson(response, 405, { ok: false, message: "该接口只接受 POST 请求。" });
      return;
    }
    try {
      await handleApi(request, response);
    } catch (error) {
      sendJson(response, 502, {
        ok: false,
        message: error instanceof Error ? error.message : String(error)
      });
    }
    return;
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    sendJson(response, 405, { ok: false, message: "预览服务器只提供本地 UI 和分析代理。" });
    return;
  }

  const filePath = safePath(request.url || "/");
  if (!filePath) {
    sendJson(response, 403, { ok: false, message: "Forbidden" });
    return;
  }

  try {
    const file = await fs.readFile(filePath);
    const extension = path.extname(filePath).toLowerCase();
    response.writeHead(200, {
      "Content-Type": contentTypes[extension] || "application/octet-stream",
      "Cache-Control": "no-store"
    });
    if (request.method === "HEAD") {
      response.end();
    } else {
      response.end(file);
    }
  } catch {
    sendJson(response, 404, { ok: false, message: "Not found" });
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Decision cockpit preview: http://127.0.0.1:${port}`);
});
