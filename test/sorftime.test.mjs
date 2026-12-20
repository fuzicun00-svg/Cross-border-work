import assert from "node:assert/strict";
import { once } from "node:events";
import { after, before, test } from "node:test";
import { gzipSync } from "node:zlib";
import { server } from "../server.mjs";

// Exercise the real local HTTP routes, replacing only the outbound Sorftime call.
const localFetch = globalThis.fetch;
const accountSK = "test-only-account";
let base;

before(async () => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${server.address().port}/api/sorftime`;
});

after(() => {
  server.close();
  server.closeAllConnections();
});

async function post(path = "health", options = {}) {
  const response = await localFetch(`${base}/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accountSK, ...options })
  });
  return { status: response.status, body: await response.json() };
}

test("CoinQuery uses only the official HTTPS gateway and accepts compressed data", async (t) => {
  const compressed = gzipSync(JSON.stringify({ Code: 0, Data: { Coin: 40 } })).toString("base64");
  const upstream = t.mock.method(globalThis, "fetch", async () => new Response(compressed));
  const result = await post("health", { endpoint: "https://open.sorftime.com/" });
  assert.deepEqual(result, { status: 200, body: { ok: true, code: 0, credits: 40, quotaOk: true } });
  assert.equal(upstream.mock.callCount(), 1);
  const [url, options] = upstream.mock.calls[0].arguments;
  assert.equal(url.href, "https://cli.sorftime.com/api/CoinQuery?domain=1");
  assert.equal(options.method, "POST");
  assert.equal(options.body, "{}");
  assert.equal(options.headers.Authorization, `BasicAuth ${accountSK}`);
  assert.equal(options.headers.Browser, "Cli");
  assert.equal(options.redirect, "manual");
});

for (const credits of [0, -2]) {
  test(`balance ${credits} authenticates but cannot start analysis`, async (t) => {
    t.mock.method(globalThis, "fetch", async () =>
      Response.json({ Code: 0, RequestLeft: 0, Data: { Coin: credits } }));
    assert.deepEqual(await post(), {
      status: 200, body: { ok: true, code: 0, credits, quotaOk: false }
    });
  });
}

for (const [status, payload, reason] of [
  [401, "unauthorized", "auth"],
  [403, {}, "permission"],
  [200, { Code: 401 }, "permission"],
  [200, { code: 4 }, "quota"],
  [429, {}, "rate"],
  [503, "unavailable", "upstream"],
  [302, "", "upstream"],
  [200, "<html>not JSON</html>", "invalid"],
  [200, { Data: { Coin: 100 } }, "invalid"],
  [200, { Code: 0, Data: { Coin: "" } }, "invalid"],
  [200, { Code: 0 }, "invalid"]
]) {
  test(`HTTP ${status} ${JSON.stringify(payload)} is classified as ${reason}`, async (t) => {
    t.mock.method(globalThis, "fetch", async () =>
      new Response(typeof payload === "string" ? payload : JSON.stringify(payload), { status }));
    const result = await post();
    assert.equal(result.status, 502);
    assert.equal(result.body.ok, false);
    assert.equal(result.body.reason, reason);
    assert.ok(!result.body.message.includes(accountSK));
  });
}

test("category quota errors are recognized even with HTTP 200", async (t) => {
  const upstream = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ code: 694, message: "Insufficient request quota" }));
  const { body } = await post("category", { nodeId: "home-garden" });
  assert.equal(body.reason, "quota");
  assert.match(body.message, /CategoryRequest.*694/);
  assert.equal(upstream.mock.callCount(), 1);
});

for (const [cause, hint] of [
  [{ code: "EACCES" }, /禁止.*联网/],
  [{ errors: [{ code: "EPERM" }] }, /禁止.*联网/],
  [{ code: "ENOTFOUND" }, /DNS/],
  [{ code: "UND_ERR_CONNECT_TIMEOUT" }, /超时/],
  [{ code: "CERT_HAS_EXPIRED" }, /证书/]
]) {
  test(`network failure ${JSON.stringify(cause)} explains the cause without leaking details`, async (t) => {
    t.mock.method(globalThis, "fetch", async () => {
      throw new TypeError(`fetch failed: ${accountSK}`, { cause });
    });
    const { body } = await post();
    assert.equal(body.reason, "network");
    assert.match(body.message, hint);
    assert.doesNotMatch(body.message, /fetch failed|test-only-account/);
  });
}

test("invalid addresses and invalid keys never reach the network", async (t) => {
  const upstream = t.mock.method(globalThis, "fetch", async () => Response.json({}));
  for (const options of [
    { endpoint: "https://example.org/api" },
    { endpoint: "http://cli.sorftime.com/api" },
    { endpoint: "https://cli.sorftime.com:9000/api" },
    { accountSK: "not a key" }
  ]) {
    assert.equal((await post("health", options)).body.reason, "config");
  }
  assert.equal(upstream.mock.callCount(), 0);
});

test("selection orchestration builds a 100+ ASIN evidence chain and preserves the hard gate", async (t) => {
  const products = Array.from({ length: 100 }, (_, index) => ({
    ASIN: `B0TEST${String(index).padStart(4, "0")}`,
    Title: `Reusable ${index % 2 ? "storage" : "organizer"} product ${index}`,
    Brand: `Brand ${index % 8}`,
    BuyboxSeller: `Seller ${index % 12}`,
    SalesPrice: 2999 + (index % 5) * 100,
    ListingSalesVolumeOfMonth: 400 - index,
    ProfitRate: 22,
    RatingsCount: 220 + index,
    Ratings: 4.4,
    OnlineDays: 200 + index,
    OnlineDate: "2026-01-01"
  }));
  const upstream = t.mock.method(globalThis, "fetch", async (url, options) => {
    const endpoint = new URL(url).pathname.split("/").at(-1);
    const body = JSON.parse(options.body || "{}");
    if (endpoint === "CategoryRequest") {
      return Response.json({ Code: 0, Data: { Products: products.slice(0, 12) } });
    }
    if (endpoint === "CategoryProductsReport") {
      return Response.json({
        Code: 0,
        Data: {
          ProductCount: 240,
          MonthlySalesVolume: 32000,
          AvgPrice: 2999,
          NewListings6M: 60
        }
      });
    }
    if (endpoint === "CategoryTrend") {
      return Response.json({ Code: 0, Data: [202501, 10000, 202502, 10200, 202503, 10400, 202504, 10600, 202505, 10800, 202506, 11000, 202507, 11200, 202508, 11400, 202509, 11600, 202510, 11800, 202511, 12000, 202512, 12200, 202601, 12400] });
    }
    if (endpoint === "KeywordSearchResults") {
      const pageIndex = Number(body.pageIndex || body.PageIndex || 1);
      const offset = (["kitchen", "kitchen organizer", "kitchen storage", "kitchen portable", "kitchen replacement"].indexOf(body.keyword) * 20);
      return Response.json({ Code: 0, Data: { Products: pageIndex === 1 ? products.slice(offset, offset + 20) : [] } });
    }
    if (endpoint === "ProductRequest") {
      const asins = String(body.asin || "").split(",").filter(Boolean);
      return Response.json({ Code: 0, Data: { Products: products.filter((product) => asins.includes(product.ASIN)) } });
    }
    if (endpoint === "ProductSearchFromName") {
      return Response.json({ Code: 0, Data: [{ Title: "supplier", Price: 1.2, WholesalePriceRange: [{ price: 1.2, purchaseQuantity: ">= 100" }], MinOrderQuantity: 100, ShippingTime: "48 hours" }] });
    }
    if (endpoint === "PatentSearchFromKeyword") {
      return Response.json({ Code: 0, Data: [] });
    }
    if (endpoint === "ProductCustomersSay") {
      return Response.json({ Code: 0, Data: { CustomerSay: "用户反馈摘要：收纳方便，但拉链耐久性和尺寸标注仍有改进空间。" } });
    }
    throw new Error(`unexpected endpoint ${endpoint}`);
  });

  const response = await post("selection", {
    endpoint: "https://cli.sorftime.com/api",
    category: "kitchen",
    nodeId: "7073960011",
    sellerType: "经验",
    budget: 50000,
    currency: "USD"
  });
  assert.equal(response.status, 200);
  assert.equal(response.body.ok, true);
  assert.equal(response.body.nodeId, "7073960011");
  assert.equal(response.body.metrics.poolSize, 100);
  assert.equal(response.body.metrics.competitorCount, 20);
  assert.equal(response.body.evidenceCoverage, 100);
  assert.equal(response.body.gateDecision, "NO-GO");
  assert.ok(response.body.hardRedlines.some((item) => item.includes("7 维评分矩阵")));
  const domains = upstream.mock.calls.map((call) => new URL(call.arguments[0]).searchParams.get("domain"));
  assert.ok(domains.includes("601"));
});
