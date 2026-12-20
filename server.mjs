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

class SorftimeError extends Error {
  constructor(reason, message) {
    super(message);
    this.reason = reason;
  }
}

function normalizeSorftimeUrl(input, endpointName) {
  let url;
  try {
    url = new URL(String(input || defaultSorftimeEndpoint).trim() || defaultSorftimeEndpoint);
  } catch {
    throw new SorftimeError("config", `Sorftime 地址无效，请使用 ${defaultSorftimeEndpoint}。`);
  }

  // The caller chooses the operation. Never send Account-SK to an arbitrary path or host.
  const hosts = ["cli.sorftime.com", "sorftime.com", "www.sorftime.com", "open.sorftime.com", "open-intl.sorftime.com"];
  if (!hosts.includes(url.hostname) || url.protocol !== "https:" || url.port || url.username || url.password) {
    throw new SorftimeError("config", `仅支持 Sorftime 官方 HTTPS 地址，请使用 ${defaultSorftimeEndpoint}。`);
  }
  return new URL(`${defaultSorftimeEndpoint}/${endpointName}?domain=1`);
}

function sorftimeNetworkError(error) {
  const cause = error?.cause ?? error;
  const code = cause?.code || cause?.errors?.[0]?.code;
  let detail = "网络连接中断，请检查本机后端能否访问 cli.sorftime.com:443。";
  if (code === "EACCES" || code === "EPERM") {
    detail = "系统禁止本地服务联网。请在允许访问外网的终端中重启 npm run dev。";
  } else if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
    detail = "无法解析 cli.sorftime.com，请检查 DNS 设置。";
  } else if (error?.name === "TimeoutError" || code === "ETIMEDOUT" || code === "UND_ERR_CONNECT_TIMEOUT") {
    detail = "连接超时，请检查本地服务的网络或代理设置后重试。";
  } else if (/CERT|TLS|SSL|UNABLE_TO_VERIFY/.test(code)) {
    detail = "HTTPS 证书验证失败，请检查系统时间、代理和受信任证书。";
  }
  return new SorftimeError("network", `无法连接 Sorftime API：${detail}`);
}

function sorftimeNumber(value) {
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) value = Number(value);
  return Number.isSafeInteger(value) ? value : null;
}

function checkSorftimeResponse(status, payload, endpointName) {
  const code = sorftimeNumber(payload?.Code ?? payload?.code);
  const message = payload?.Message ?? payload?.message;
  if (status === 401) {
    throw new SorftimeError("auth", "Sorftime 认证失败（HTTP 401）。请核对 API/CLI 服务的 Account-SK，不要使用 MCP 密钥。");
  }
  if (status === 403 || [400, 401, 402].includes(code)) {
    throw new SorftimeError("permission", `Sorftime 拒绝访问 ${endpointName}（${status === 403 ? "HTTP 403" : `Code=${code}`}）。请核对接口权限和 IP 白名单。`);
  }
  if ([4, 694].includes(code) || /insufficient (request quota|credit)/i.test(message)) {
    throw new SorftimeError("quota", `Sorftime 额度不足或未开通 ${endpointName}（${code == null ? `HTTP ${status}` : `Code=${code}`}）。请核对 API/CLI 积分与接口权限后重新验证。`);
  }
  if (status === 429 || code === 501) {
    throw new SorftimeError("rate", "Sorftime 请求过于频繁，请稍后重试。");
  }
  if (status < 200 || status >= 300) {
    throw new SorftimeError("upstream", `Sorftime 网关返回 HTTP ${status}，请检查服务状态后重试。`);
  }
  if (code == null) {
    throw new SorftimeError("invalid", "Sorftime 未返回有效的接口状态码，请检查网络代理或网关响应。");
  }
  if (code === 11) {
    throw new SorftimeError("data", "Sorftime 未找到对应商品（Code=11），请更换类目或搜索词。");
  }
  if (code !== 0) {
    throw new SorftimeError("upstream", `Sorftime ${endpointName} 请求失败（Code=${code}）。`);
  }
}

async function callSorftime({ endpoint, accountSK, endpointName, params }) {
  const key = String(accountSK || "").trim();
  if (!/^[!-~]+$/.test(key)) {
    throw new SorftimeError("config", "请填写有效的 Sorftime Account-SK，不能包含空格或换行。");
  }

  const url = normalizeSorftimeUrl(endpoint, endpointName);
  let response;
  let text;
  try {
    response = await fetch(url, {
      method: "POST",
      redirect: "manual",
      headers: {
        "Content-Type": "application/json",
        Authorization: `BasicAuth ${key}`,
        Browser: "Cli"
      },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(45_000)
    });
    text = await response.text();
  } catch (error) {
    throw sorftimeNetworkError(error);
  }

  const payload = decodeSorftimeResponse(text);
  checkSorftimeResponse(response.status, payload, endpointName);
  return payload;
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
    const data = payload.Data ?? payload.data;
    const credits = sorftimeNumber(data?.Coin ?? data?.coin ?? payload.RequestLeft ?? payload.requestLeft ?? payload.requestleft);
    if (credits == null) {
      throw new SorftimeError("invalid", "Sorftime 未返回有效的积分余额，无法验证数据源。");
    }
    sendJson(response, 200, {
      ok: true,
      code: 0,
      credits,
      quotaOk: credits > 0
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
    if (payload.Data == null && payload.data == null) {
      throw new SorftimeError("data", "Sorftime 未返回商品数据，请更换类目或搜索词。");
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

export const server = http.createServer(async (request, response) => {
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
        reason: error instanceof SorftimeError ? error.reason : undefined,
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

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  server.listen(port, "127.0.0.1", () => {
    console.log(`Decision cockpit preview: http://127.0.0.1:${port}`);
  });
}
