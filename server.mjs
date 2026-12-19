import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 4173);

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
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(payload));
}

function safePath(requestPath) {
  const decoded = decodeURIComponent(requestPath.split("?")[0]);
  const requested = decoded === "/" ? "/index.html" : decoded;
  const resolved = path.resolve(rootDir, `.${requested}`);
  return resolved.startsWith(rootDir) ? resolved : null;
}

const server = http.createServer(async (request, response) => {
  if (request.url === "/api/health") {
    sendJson(response, 200, { ok: true, service: "decision-cockpit", timestamp: new Date().toISOString() });
    return;
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    sendJson(response, 405, { ok: false, message: "This preview server only serves the local UI." });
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
