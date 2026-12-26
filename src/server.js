// Local studio server. Binds to 127.0.0.1 only: it executes snippets,
// so it must never be reachable from the network by default.

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { runSnippet, BUILTIN_TOOLS } from "./sandbox.js";
import { auditCode } from "./audit.js";

const MAX_BODY = 256 * 1024;

export function createStudioServer() {
  return createServer(async (req, res) => {
    const send = (status, body, type = "application/json") => {
      res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
      res.end(type === "application/json" ? JSON.stringify(body) : body);
    };
    try {
      const url = new URL(req.url, "http://127.0.0.1");
      if (req.method === "GET" && url.pathname === "/") {
        const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
        return send(200, html, "text/html; charset=utf-8");
      }
      if (req.method === "GET" && url.pathname === "/api/tools") {
        return send(200, { tools: BUILTIN_TOOLS });
      }
      if (req.method === "POST" && (url.pathname === "/api/run" || url.pathname === "/api/audit")) {
        const body = await readJsonBody(req);
        if (typeof body.code !== "string" || !body.code.trim()) {
          return send(400, { error: "code must be a non-empty string" });
        }
        if (url.pathname === "/api/audit") return send(200, auditCode(body.code));
        const result = await runSnippet(body.code, {
          input: body.input ?? null,
          state: body.state ?? {},
          timeoutMs: clampNumber(body.timeoutMs, 50, 10000, 2000),
          seed: Number.isInteger(body.seed) ? body.seed : 42,
          strict: body.strict === true,
        });
        return send(200, result);
      }
      return send(404, { error: "not found" });
    } catch (error) {
      return send(error.status ?? 500, { error: error.message });
    }
  });
}

function clampNumber(value, lo, hi, fallback) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(hi, Math.max(lo, value))
    : fallback;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        const error = new Error("request body too large");
        error.status = 413;
        reject(error);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch {
        const error = new Error("request body must be JSON");
        error.status = 400;
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

export function serveStudio(port = 4175) {
  const server = createStudioServer();
  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}
