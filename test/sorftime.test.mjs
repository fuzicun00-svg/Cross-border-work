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
