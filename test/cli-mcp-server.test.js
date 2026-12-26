import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { handleRequest } from "../src/mcp.js";
import { serveStudio } from "../src/server.js";

const exec = promisify(execFile);
const cli = new URL("../bin/bx5.js", import.meta.url).pathname;

test("CLI demo runs and prints a result", async () => {
  const { stdout } = await exec(process.execPath, [cli, "demo"]);
  assert.match(stdout, /regions: north, south/);
  assert.match(stdout, /"total":170/);
});

test("CLI run with --input and --json", async () => {
  const stdout = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      cli, "run", "-", "--input", '{"a":20,"b":22}', "--json",
    ]);
    let out = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(`exit ${code}: ${out}`))));
    child.stdin.end("input.a + input.b");
  });
  const payload = JSON.parse(stdout);
  assert.equal(payload.ok, true);
  assert.equal(payload.result.value, 42);
});

test("CLI audit exits non-zero on the suspicious example", async () => {
  const example = new URL("../examples/suspicious.js", import.meta.url).pathname;
  await assert.rejects(
    exec(process.execPath, [cli, "audit", example]),
    (error) => {
      assert.match(error.stdout, /refuse-in-strict-mode/);
      assert.match(error.stdout, /host-access/);
      return true;
    },
  );
});

test("CLI batch runs every snippet in a directory", async () => {
  const dir = new URL("../examples", import.meta.url).pathname;
  await assert.rejects(
    exec(process.execPath, [cli, "batch", dir, "--input", "@" + dir + "/sales.json"]),
    (error) => {
      // sales-summary passes; text-cleanup needs different input and
      // suspicious.js fails inside the box — batch reports all three.
      assert.match(error.stdout, /sales-summary\.js: ok/);
      assert.match(error.stdout, /1\/3 snippets ok/);
      return true;
    },
  );
});

test("MCP initialize, tools/list and run_code", async () => {
  const init = await handleRequest({ id: 1, method: "initialize" });
  assert.equal(init.result.serverInfo.name, "bx5");
  const list = await handleRequest({ id: 2, method: "tools/list" });
  assert.deepEqual(list.result.tools.map((t) => t.name), ["run_code", "audit_code", "list_tools"]);
  const call = await handleRequest({
    id: 3,
    method: "tools/call",
    params: { name: "run_code", arguments: { code: "tools.median(input)", input: [5, 1, 3] } },
  });
  const payload = JSON.parse(call.result.content[0].text);
  assert.equal(payload.ok, true);
  assert.equal(payload.result.value, 3);
});

test("MCP unknown tool is a JSON-RPC error", async () => {
  const res = await handleRequest({ id: 9, method: "tools/call", params: { name: "nope" } });
  assert.equal(res.error.code, -32602);
});

let server;
let base;
before(async () => {
  server = await serveStudio(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.closeAllConnections?.();
  server.close();
});

test("studio serves the page and runs snippets over HTTP", async () => {
  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /BX-5 studio/);

  const res = await fetch(`${base}/api/run`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: "input.x * 2", input: { x: 21 } }),
  });
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.result.value, 42);
});

test("studio audit endpoint and bad requests", async () => {
  const audit = await fetch(`${base}/api/audit`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: "process.env" }),
  });
  assert.equal((await audit.json()).verdict, "refuse-in-strict-mode");

  const bad = await fetch(`${base}/api/run`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: "  " }),
  });
  assert.equal(bad.status, 400);

  const missing = await fetch(`${base}/nope`);
  assert.equal(missing.status, 404);
});
