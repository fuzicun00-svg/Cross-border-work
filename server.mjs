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

function normalizeSorftimeUrl(input, endpointName, domain = 1) {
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
  return new URL(`${defaultSorftimeEndpoint}/${endpointName}?domain=${encodeURIComponent(domain)}`);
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

async function callSorftime({ endpoint, accountSK, endpointName, params, domain = 1 }) {
  const key = String(accountSK || "").trim();
  if (!/^[!-~]+$/.test(key)) {
    throw new SorftimeError("config", "请填写有效的 Sorftime Account-SK，不能包含空格或换行。");
  }

  const url = normalizeSorftimeUrl(endpoint, endpointName, domain);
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

function unwrapSorftimeData(payload) {
  return payload?.Data ?? payload?.data ?? payload;
}

function listProducts(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.Products)) return data.Products;
  if (Array.isArray(data?.products)) return data.products;
  if (Array.isArray(data?.Data)) return data.Data;
  if (data && (data.ASIN || data.Asin || data.asin)) return [data];
  return [];
}

function numberValue(...values) {
  for (const value of values) {
    const number = Number(value);
    if (Number.isFinite(number)) return number;
  }
  return null;
}

function moneyValue(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number / 100 : null;
}

function normalizeEvidenceProduct(product) {
  const price = moneyValue(product.SalesPrice ?? product.salesPrice ?? product.Price ?? product.price);
  const sales = numberValue(
    product.ListingSalesVolumeOfMonth,
    product.listingSalesVolumeOfMonth,
    product.monthlySales
  );
  return {
    asin: String(product.ASIN ?? product.Asin ?? product.asin ?? "").trim() || null,
    title: String(product.Title ?? product.title ?? "").trim() || null,
    brand: String(product.Brand ?? product.brand ?? "").trim() || null,
    seller: String(product.BuyboxSeller ?? product.buyboxSeller ?? product.StoreName ?? product.storeName ?? "").trim() || null,
    sellerCountry: product.BuyboxSellerAddress ?? product.buyboxSellerAddress ?? null,
    price,
    sales,
    salesAmount: moneyValue(product.ListingSalesOfMonth ?? product.listingSalesOfMonth),
    profit: moneyValue(product.Profit ?? product.profit),
    grossMargin: numberValue(product.ProfitRate, product.profitRate),
    fbaFee: moneyValue(product.FbaFee ?? product.fbaFee),
    platformFee: moneyValue(product.PlatformFee ?? product.platformFee),
    reviews: numberValue(product.RatingsCount, product.ratingsCount, product.ReviewsCount, product.reviewsCount),
    rating: numberValue(product.Ratings, product.ratings),
    onlineDays: numberValue(product.OnlineDays, product.onlineDays),
    onlineDate: product.OnlineDate ?? product.onlineDate ?? null,
    sellerCount: numberValue(product.SellerCount, product.sellerCount),
    category: product.Category ?? product.category ?? null,
    raw: product
  };
}

function parseTrend(data) {
  const values = Array.isArray(data) ? data : [];
  const points = [];
  for (let index = 0; index + 1 < values.length; index += 2) {
    const period = String(values[index]);
    const value = Number(values[index + 1]);
    if (/^\d{6,8}$/.test(period) && Number.isFinite(value)) points.push({ period, value });
  }
  return points;
}

function sumSales(products) {
  return products.reduce((total, product) => total + (Number.isFinite(product.sales) && product.sales > 0 ? product.sales : 0), 0);
}

function concentration(products, field, top = 3) {
  const totals = new Map();
  for (const product of products) {
    const key = product[field] || "未标注";
    totals.set(key, (totals.get(key) || 0) + (product.sales || 0));
  }
  const total = [...totals.values()].reduce((sum, value) => sum + value, 0);
  if (!total) return null;
  const topValue = [...totals.values()].sort((a, b) => b - a).slice(0, top).reduce((sum, value) => sum + value, 0);
  return Math.round((topValue / total) * 1000) / 10;
}

function makeStage(status, source, detail, data = null) {
  return { status, source, detail, data };
}

async function callSelectionEndpoint({ endpoint, accountSK, endpointName, params, domain = 1 }) {
  try {
    const payload = await callSorftime({ endpoint, accountSK, endpointName, params, domain });
    return { payload, error: null };
  } catch (error) {
    if (error instanceof SorftimeError && ["auth", "permission", "quota", "network", "rate"].includes(error.reason)) {
      throw error;
    }
    return { payload: null, error: error instanceof Error ? error.message : String(error) };
  }
}

function deriveKeywords(category) {
  const base = String(category || "").trim();
  return [...new Set([
    base,
    `${base} organizer`,
    `${base} storage`,
    `${base} portable`,
    `${base} replacement`
  ].map((keyword) => keyword.trim()).filter(Boolean))].slice(0, 5);
}

function assessPatentRisk(patentPayload) {
  const records = listProducts(unwrapSorftimeData(patentPayload));
  if (!patentPayload) return { status: "missing", level: null, records: 0, detail: "专利检索未完成，不能放行。" };
  if (!records.length) return { status: "complete", level: "low", records: 0, detail: "关键词检索未返回专利记录；这不是法律意见，仍需上架前复核。" };
  return {
    status: "complete",
    level: records.length >= 10 ? "high" : records.length >= 3 ? "medium" : "low",
    records: records.length,
    detail: `Sorftime 返回 ${records.length} 条关键词专利记录，需结合产品结构和公告号逐条复核。`
  };
}

function buildSelectionEvidence({ inputs, nodeId, categoryResult, reportResult, trendResults, keywordResults, detailResults, supplyResult, patentResult, reviewResult, keywords }) {
  const categoryProducts = listProducts(unwrapSorftimeData(categoryResult));
  const report = unwrapSorftimeData(reportResult);
  const salesTrend = parseTrend(unwrapSorftimeData(trendResults?.sales));
  const priceTrend = parseTrend(unwrapSorftimeData(trendResults?.price));
  const newShareTrend = parseTrend(unwrapSorftimeData(trendResults?.newShare));
  const listingShareTrend = parseTrend(unwrapSorftimeData(trendResults?.listingShare));
  const brandShareTrend = parseTrend(unwrapSorftimeData(trendResults?.brandShare));
  const sellerShareTrend = parseTrend(unwrapSorftimeData(trendResults?.sellerShare));
  const rawKeywordProducts = keywordResults.flatMap((entry) => listProducts(unwrapSorftimeData(entry.payload)));
  const pool = [...new Map(
    [...categoryProducts, ...rawKeywordProducts]
      .map((product) => normalizeEvidenceProduct(product))
      .filter((product) => product.asin)
      .map((product) => [product.asin, product])
  ).values()];
  const detailed = detailResults.flatMap((entry) => listProducts(unwrapSorftimeData(entry.payload))).map(normalizeEvidenceProduct);
  const merged = [...new Map([...pool, ...detailed].filter((product) => product.asin).map((product) => [product.asin, product])).values()];
  const excluded = [];
  const accessoryPattern = /\b(replacement|case|cover|strap|adapter|accessory|parts|refill|filter)\b/i;
  const realCompetitors = merged
    .filter((product) => {
      if (!product.price || product.price <= 0) {
        excluded.push({ asin: product.asin, reason: "缺少有效售价" });
        return false;
      }
      if (accessoryPattern.test(product.title || "")) {
        excluded.push({ asin: product.asin, reason: "标题疑似配件或替换件" });
        return false;
      }
      return true;
    })
    .sort((left, right) => (right.sales || 0) - (left.sales || 0))
    .slice(0, 20);
  const trendValues = salesTrend.map((point) => point.value).filter((value) => value >= 0);
  const latest = trendValues.at(-1);
  const previousYear = trendValues.length >= 13 ? trendValues.at(-13) : null;
  const yoy = latest != null && previousYear > 0 ? ((latest - previousYear) / previousYear) * 100 : null;
  const monthValues = new Map();
  for (const point of salesTrend) {
    const month = point.period.slice(-2);
    const values = monthValues.get(month) || [];
    values.push(point.value);
    monthValues.set(month, values);
  }
  const seasonalAverages = [...monthValues.entries()]
    .map(([month, values]) => ({ month, value: values.reduce((sum, value) => sum + value, 0) / values.length }))
    .sort((left, right) => right.value - left.value);
  const peak = seasonalAverages[0] || null;
  const trough = seasonalAverages.at(-1) || null;
  const seasonality = peak && trough && trough.value > 0
    ? {
      peakMonths: seasonalAverages.filter((item) => item.value >= peak.value * 0.9).map((item) => item.month),
      troughMonths: seasonalAverages.filter((item) => item.value <= trough.value * 1.1).map((item) => item.month),
      peakTroughRatio: Math.round((peak.value / trough.value) * 100) / 100
    }
    : null;
  const currentMonth = String(new Date().getMonth() + 1).padStart(2, "0");
  const nextPeakMonth = seasonality?.peakMonths?.find((month) => month >= currentMonth) || seasonality?.peakMonths?.[0] || null;
  const monthsToPeak = nextPeakMonth == null ? null : (Number(nextPeakMonth) - Number(currentMonth) + 12) % 12;
  const daysToPeak = monthsToPeak == null ? null : monthsToPeak * 30;
  const reportSales = numberValue(report?.MonthlySalesVolume, report?.monthlySalesVolume);
  const marketSales = reportSales ?? sumSales(pool);
  const reportCount = numberValue(report?.ProductCount, report?.productCount);
  const newListings = numberValue(report?.NewListings6M, report?.newListings6M);
  const newProductRate = reportCount > 0 && newListings != null
    ? (newListings / reportCount) * 100
    : numberValue(newShareTrend.at(-1)?.value);
  const priceBands = [
    ["$0-$10", 0, 10],
    ["$10-$20", 10, 20],
    ["$20-$30", 20, 30],
    ["$30-$50", 30, 50],
    ["$50+", 50, Infinity]
  ].map(([label, min, max]) => {
    const items = pool.filter((product) => product.price != null && product.price >= min && product.price < max);
    const sales = sumSales(items);
    return {
      label,
      asinCount: items.length,
      sales,
      asinShare: pool.length ? Math.round((items.length / pool.length) * 1000) / 10 : null,
      salesShare: sumSales(pool) ? Math.round((sales / sumSales(pool)) * 1000) / 10 : null
    };
  });
  const newProductSurvivalRate = pool.length
    ? Math.round((pool.filter((product) => product.reviews != null && product.reviews < 100).length / pool.length) * 1000) / 10
    : null;
  const categoryStage = categoryProducts.length
    ? makeStage("complete", "CategoryRequest", `${categoryProducts.length} 条类目榜单记录`, { count: categoryProducts.length })
    : makeStage("blocked", "CategoryRequest", "未返回类目榜单");
  const trendStage = salesTrend.length >= 6
    ? makeStage("complete", "CategoryTrend", `${salesTrend.length} 个销量趋势点`, {
      points: salesTrend,
      seasonality,
      daysToPeak
    })
    : makeStage("missing", "CategoryTrend", "趋势点不足，无法判断 24 个月增长和季节性", { points: salesTrend });
  const keywordStage = pool.length >= 100
    ? makeStage("complete", "KeywordSearchResults", `5 个关键词合并去重后 ${pool.length} 个 ASIN`, { keywords, count: pool.length })
    : makeStage("blocked", "KeywordSearchResults", `5 个关键词合并去重后仅 ${pool.length} 个 ASIN，未达到 100+ 样本`, { keywords, count: pool.length });
  const competitorStage = realCompetitors.length >= 10
    ? makeStage("complete", "ProductRequest", `保留 ${realCompetitors.length} 个真实竞品，排除 ${excluded.length} 个`, { competitors: realCompetitors, excluded })
    : makeStage("blocked", "ProductRequest", `真实竞品仅 ${realCompetitors.length} 个，未达到 10-20 个要求`, { competitors: realCompetitors, excluded });
  const supplyData = unwrapSorftimeData(supplyResult);
  const supplyItems = listProducts(supplyData);
  const supplyWithPrice = supplyItems.filter((item) => Number.isFinite(Number(item.Price ?? item.price)) || item.WholesalePriceRange);
  const supplyStage = supplyResult && supplyWithPrice.length
    ? makeStage("complete", "ProductSearchFromName@601", `1688 返回 ${supplyWithPrice.length} 条带报价货源记录`, {
      count: supplyWithPrice.length,
      items: supplyWithPrice.slice(0, 20).map((item) => ({
        title: item.Title ?? item.title ?? null,
        price: item.Price ?? item.price ?? null,
        wholesalePriceRange: item.WholesalePriceRange ?? item.wholesalePriceRange ?? null,
        minOrderQuantity: item.MinOrderQuantity ?? item.minOrderQuantity ?? null,
        shippingTime: item.ShippingTime ?? item.shippingTime ?? null
      }))
    })
    : makeStage("missing", "ProductSearchFromName@601", "未取得可核验的 1688 采购报价、MOQ 或交期", { count: supplyItems.length });
  const patent = assessPatentRisk(patentResult);
  const patentStage = makeStage(patent.status, "PatentSearchFromKeyword", patent.detail, patent);
  const customerSay = unwrapSorftimeData(reviewResult)?.CustomerSay ?? unwrapSorftimeData(reviewResult)?.customerSay;
  const differentiationStage = customerSay
    ? makeStage("complete", "ProductCustomersSay", "已取得候选 ASIN 的 Amazon CustomerSay 摘要", { text: String(customerSay).slice(0, 2000) })
    : makeStage("missing", "ProductCustomersSay", "未取得竞品差评摘要，不能形成可核验的差异化评分");
  const candidate = [...realCompetitors].sort((left, right) => {
    const leftScore = (left.sales || 0) * 0.55 + (left.grossMargin || 0) * 40 + Math.min(left.rating || 0, 5) * 10;
    const rightScore = (right.sales || 0) * 0.55 + (right.grossMargin || 0) * 40 + Math.min(right.rating || 0, 5) * 10;
    return rightScore - leftScore;
  })[0] || merged[0] || null;
  const stages = {
    category: categoryStage,
    marketReport: reportResult ? makeStage("complete", "CategoryProductsReport", "类目市场快照已返回", report) : makeStage("missing", "CategoryProductsReport", "类目市场快照缺失"),
    trend: trendStage,
    competitorPool: keywordStage,
    competitors: competitorStage,
    supplyChain: supplyStage,
    patent: patentStage,
    differentiation: differentiationStage
  };
  const requiredStages = Object.values(stages);
  const evidenceCoverage = Math.round((requiredStages.filter((stage) => stage.status === "complete").length / requiredStages.length) * 100);
  const hardRedlines = [];
  if ((candidate?.grossMargin ?? 0) < 15) hardRedlines.push("Sorftime 毛利率低于 15%，且未取得全费用净利率证据。");
  if (patent.level === "high") hardRedlines.push("关键词专利结果达到高风险阈值。");
  const topBrandShare = numberValue(brandShareTrend.at(-1)?.value) ?? concentration(realCompetitors, "brand");
  if (topBrandShare != null && topBrandShare > 60) hardRedlines.push(`Top 3 品牌销量集中度 ${topBrandShare.toFixed(1)}% 超过 60%。`);
  if (newProductRate != null && newProductRate < 10) hardRedlines.push(`新品占比 ${newProductRate.toFixed(1)}% 低于 10%。`);
  if (inputs.sellerType === "新手" && /electronics|clothing|beauty|toys|supplements|电子|服装|美容|玩具|补充剂/i.test(inputs.category)) {
    hardRedlines.push("新手卖家禁入该类目。");
  }
  const blockingStages = requiredStages.filter((stage) => stage.status !== "complete").map((stage) => stage.source);
  const scores = {
    market: marketSales > 5000 ? 5 : marketSales >= 1000 ? 3 : marketSales > 0 ? 1 : null,
    growth: yoy == null ? null : yoy > 10 ? 5 : yoy >= 0 ? 3 : 1,
    competition: newProductSurvivalRate == null ? null : newProductSurvivalRate > 20 ? 5 : newProductSurvivalRate >= 10 ? 3 : 1,
    margin: null,
    differentiation: customerSay ? 3 : null,
    supply: supplyWithPrice.length ? 3 : null,
    timing: daysToPeak == null ? null : daysToPeak > 60 ? 5 : daysToPeak >= 30 ? 3 : 1
  };
  const weights = { market: 0.15, growth: 0.15, competition: 0.2, margin: 0.2, differentiation: 0.15, supply: 0.1, timing: 0.05 };
  const weightedValues = Object.entries(weights)
    .filter(([key]) => Number.isFinite(scores[key]))
    .map(([key, weight]) => scores[key] * weight);
  const weightedScore = weightedValues.length === Object.keys(weights).length
    ? Math.round(weightedValues.reduce((sum, value) => sum + value, 0) * 100) / 100
    : null;
  if (!Number.isFinite(candidate?.grossMargin)) hardRedlines.push("候选 ASIN 未返回 Sorftime 毛利率。");
  if (weightedScore == null) hardRedlines.push("7 维评分矩阵存在缺失维度，不能输出完整加权总分。");
  if (!supplyWithPrice.length) hardRedlines.push("未取得可核验采购报价、MOQ 与交期，不能完成全费用净利率和首单资金测算。");
  if (!customerSay) hardRedlines.push("未取得竞品差评摘要，不能完成差异化空间判断。");
  const topListingShare = numberValue(listingShareTrend.at(-1)?.value) ?? null;
  const topSellerShare = numberValue(sellerShareTrend.at(-1)?.value) ?? concentration(realCompetitors, "seller");
  const profitModel = {
    status: "blocked",
    sellingPrice: candidate?.price ?? null,
    sorftimeGrossMargin: candidate?.grossMargin ?? null,
    supplierPrice: supplyWithPrice[0]?.Price ?? supplyWithPrice[0]?.price ?? null,
    supplierCurrency: "CNY",
    costs: {
      fba: candidate?.fbaFee ?? null,
      platform: candidate?.platformFee ?? null,
      headFreight: null,
      ads: null,
      returns: null,
      other: null
    },
    netMargin: null,
    sensitivity: null,
    missing: ["头程运费", "广告预留", "退货成本", "其他运营成本", "可比汇率"]
  };
  hardRedlines.push("全费用净利率和敏感性分析未完成，Sorftime 毛利率不能替代净利率。");
  const gateDecision = blockingStages.length || hardRedlines.length ? "NO-GO" : "GO";
  return {
    timeAnchor: new Date().toISOString(),
    inputs: { category: inputs.category, sellerType: inputs.sellerType, budget: inputs.budget, currency: inputs.currency },
    nodeId,
    keywords,
    stages,
    evidenceCoverage,
    gateDecision,
    blockingStages,
    hardRedlines,
    metrics: {
      marketSales,
      yoy,
      avgPrice: numberValue(report?.AvgPrice, report?.avgPrice, priceTrend.at(-1)?.value == null ? null : priceTrend.at(-1).value / 100),
      newProductRate,
      topBrandShare,
      topSellerShare,
      topListingShare,
      newProductSurvivalRate,
      priceBands,
      seasonality,
      daysToPeak,
      poolSize: pool.length,
      competitorCount: realCompetitors.length,
      trendPoints: salesTrend.length,
      weightedScore,
      netMargin: null,
      firstOrderFunding: null
    },
    profitModel,
    candidate,
    competitors: realCompetitors,
    scores,
    raw: {
      category: categoryResult,
      report: reportResult,
      trend: trendResults,
      keywords: keywordResults.map((entry) => entry.payload),
      details: detailResults.map((entry) => entry.payload),
      supply: supplyResult,
      patent: patentResult
    }
  };
}

async function runSelectionOrchestration(body) {
  const category = String(body.category || "").trim();
  const accountSK = body.accountSK;
  const endpoint = body.endpoint;
  if (!category) throw new SorftimeError("config", "缺少选品类目。");
  let nodeId = String(body.nodeId || "").trim();
  let categoryLookup = null;
  if (!/^\d+$/.test(nodeId)) {
    const lookup = await callSelectionEndpoint({
      endpoint, accountSK, endpointName: "CategorySearchFromName", params: { name: category }
    });
    categoryLookup = lookup.payload;
    const matches = listProducts(unwrapSorftimeData(categoryLookup));
    const match = matches.find((item) => /^\d+$/.test(String(item.NodeId ?? item.nodeId ?? "")));
    nodeId = String(match?.NodeId ?? match?.nodeId ?? "");
  }
  if (!/^\d+$/.test(nodeId)) {
    throw new SorftimeError("data", "Sorftime 未返回可用于分析的真实 Amazon NodeId。请改用更具体的类目名称。");
  }
  const categoryCall = await callSelectionEndpoint({
    endpoint, accountSK, endpointName: "CategoryRequest", params: { nodeId: nodeId }
  });
  const reportCall = await callSelectionEndpoint({
    endpoint, accountSK, endpointName: "CategoryProductsReport", params: { NodeId: nodeId, RankRange: 6 }
  });
  const trendResults = {};
  for (const [key, trendIndex] of Object.entries({
    sales: 0,
    price: 3,
    newShare: 6,
    listingShare: 28,
    brandShare: 32,
    sellerShare: 36
  })) {
    const trendCall = await callSelectionEndpoint({
      endpoint, accountSK, endpointName: "CategoryTrend", params: { nodeId, trendIndex }
    });
    trendResults[key] = trendCall.payload;
  }
  const keywords = deriveKeywords(category);
  const keywordResults = [];
  for (const keyword of keywords) {
    for (let pageIndex = 1; pageIndex <= 5; pageIndex += 1) {
      const result = await callSelectionEndpoint({
        endpoint, accountSK, endpointName: "KeywordSearchResults",
        params: { keyword, pageIndex, pageSize: 20 }
      });
      keywordResults.push({ keyword, pageIndex, ...result });
      const count = listProducts(unwrapSorftimeData(result.payload)).length;
      if (count < 20) break;
    }
  }
  const pool = [...new Map(keywordResults.flatMap((entry) => listProducts(unwrapSorftimeData(entry.payload)))
    .map((product) => normalizeEvidenceProduct(product))
    .filter((product) => product.asin)
    .map((product) => [product.asin, product])).values()];
  const detailResults = [];
  for (let index = 0; index < Math.min(pool.length, 100); index += 10) {
    const asins = pool.slice(index, index + 10).map((product) => product.asin).join(",");
    detailResults.push(await callSelectionEndpoint({
      endpoint, accountSK, endpointName: "ProductRequest", params: { asin: asins, trend: 1 }
    }));
  }
  const preliminary = [...pool].sort((left, right) => (right.sales || 0) - (left.sales || 0))[0];
  const reviewCall = preliminary?.asin
    ? await callSelectionEndpoint({
      endpoint, accountSK, endpointName: "ProductCustomersSay", params: { asin: preliminary.asin }
    })
    : { payload: null };
  const supplyCall = await callSelectionEndpoint({
    endpoint, accountSK, endpointName: "ProductSearchFromName", domain: 601,
    params: { Name: category, Page: 1 }
  });
  const patentCall = await callSelectionEndpoint({
    endpoint, accountSK, endpointName: "PatentSearchFromKeyword",
    params: { keyword: category, pageIndex: 1, pageSize: 30 }
  });
  const evidence = buildSelectionEvidence({
    inputs: body,
    nodeId,
    categoryResult: categoryCall.payload,
    reportResult: reportCall.payload,
    trendResults,
    keywordResults,
    detailResults,
    supplyResult: supplyCall.payload,
    patentResult: patentCall.payload,
    reviewResult: reviewCall.payload,
    keywords
  });
  if (categoryLookup) evidence.categoryLookup = categoryLookup;
  return evidence;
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

  if (pathname === "/api/sorftime/selection") {
    const evidence = await runSelectionOrchestration(body);
    sendJson(response, 200, { ok: true, ...evidence });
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
