import { test } from "node:test";
import assert from "node:assert/strict";
import { runSnippet, benchSnippet } from "../src/sandbox.js";
import { auditCode } from "../src/audit.js";

test("last expression is the result, print is captured", async () => {
  const r = await runSnippet('print("hello", input.name); input.a + input.b', {
    input: { name: "box", a: 2, b: 3 },
  });
  assert.equal(r.ok, true);
  assert.deepEqual(r.result, { kind: "number", value: 5 });
  assert.deepEqual(r.print, ["hello box"]);
});

test("assigned output wins over the last expression", async () => {
  const r = await runSnippet("output = { total: 9 }; 1");
  assert.deepEqual(r.result.value, { total: 9 });
});

test("top-level return and await work", async () => {
  const r = await runSnippet("const v = await Promise.resolve(21); return v * 2;");
  assert.equal(r.ok, true);
  assert.equal(r.result.value, 42);
});

test("state mutations come back to the host", async () => {
  const r = await runSnippet("state.count = (state.count ?? 0) + 1; state.count", {
    state: { count: 4 },
  });
  assert.equal(r.result.value, 5);
  assert.deepEqual(r.state, { count: 5 });
});

test("host objects do not exist inside the box", async () => {
  for (const code of ["process.env", "require('node:fs')", "fetch('https://example.com')", "Buffer.from('x')"]) {
    const r = await runSnippet(code);
    assert.equal(r.ok, false, code);
    assert.equal(r.error.name, "ReferenceError", code);
  }
});

test("dynamic code generation is disabled", async () => {
  for (const code of ['eval("1+1")', 'new Function("return 1")()', 'this.constructor.constructor("return process")()']) {
    const r = await runSnippet(code);
    assert.equal(r.ok, false, code);
    assert.equal(r.error.name, "EvalError", code);
  }
});

test("tools helpers are pure and correct", async () => {
  const r = await runSnippet(`({
    mean: tools.mean([1, 2, 3, 4]),
    median: tools.median([3, 1, 2]),
    slug: tools.slugify("Hello, Wörld!"),
    grouped: Object.keys(tools.groupBy([{ r: "a" }, { r: "b" }, { r: "a" }], "r")),
    sorted: tools.sortBy([{ n: 2 }, { n: 1 }], "n").map((x) => x.n),
  })`);
  assert.equal(r.ok, true);
  assert.deepEqual(r.result.value, {
    mean: 2.5, median: 2, slug: "hello-world", grouped: ["a", "b"], sorted: [1, 2],
  });
});

test("seeded Math.random is reproducible", async () => {
  const a = await runSnippet("[Math.random(), Math.random()]", { seed: 7 });
  const b = await runSnippet("[Math.random(), Math.random()]", { seed: 7 });
  const c = await runSnippet("[Math.random(), Math.random()]", { seed: 8 });
  assert.deepEqual(a.result.value, b.result.value);
  assert.notDeepEqual(a.result.value, c.result.value);
});

test("frozen clock with now", async () => {
  const now = Date.parse("2026-01-15T10:00:00Z");
  const r = await runSnippet("({ now: Date.now(), iso: new Date().toISOString() })", { now });
  assert.deepEqual(r.result.value, { now, iso: "2026-01-15T10:00:00.000Z" });
});

test("infinite loop is terminated by the timeout", async () => {
  const r = await runSnippet("while (true) {}", { timeoutMs: 300 });
  assert.equal(r.ok, false);
  assert.equal(r.error.name, "Timeout");
});

test("strict mode refuses high-severity audit findings without running", async () => {
  const r = await runSnippet("process.exit(1)", { strict: true });
  assert.equal(r.ok, false);
  assert.equal(r.error.name, "StrictModeRefusal");
  assert.equal(r.audit.verdict, "refuse-in-strict-mode");
});

test("oversized code is refused before running", async () => {
  const r = await runSnippet(`1; // ${"x".repeat(200)}`, { maxCodeBytes: 50 });
  assert.equal(r.ok, false);
  assert.equal(r.error.name, "CodeTooLarge");
});

test("print output is capped", async () => {
  const r = await runSnippet('for (let i = 0; i < 50; i++) print("line", i); "done"', {
    maxOutputLines: 5,
  });
  assert.equal(r.ok, true);
  assert.equal(r.print.length, 5);
});

test("snippet errors keep their name, message and earlier prints", async () => {
  const r = await runSnippet('print("before"); throw new RangeError("too far")');
  assert.equal(r.ok, false);
  assert.equal(r.error.name, "RangeError");
  assert.equal(r.error.message, "too far");
  assert.deepEqual(r.print, ["before"]);
});

test("undefined, bigint and circular results serialize safely", async () => {
  assert.deepEqual((await runSnippet("undefined")).result, { kind: "undefined", value: null });
  assert.deepEqual((await runSnippet("10n + 5n")).result, { kind: "bigint", value: "15" });
  const circular = await runSnippet("const o = {}; o.self = o; o");
  assert.equal(circular.ok, true);
  assert.equal(circular.result.kind, "unserializable");
});

test("input is a copy: mutating it does not touch the host object", async () => {
  const input = { items: [1, 2] };
  const r = await runSnippet("input.items.push(3); input.items.length", { input });
  assert.equal(r.result.value, 3);
  assert.deepEqual(input, { items: [1, 2] });
});

test("bench reports timing spread and the result", async () => {
  const report = await benchSnippet("tools.sum([1, 2, 3])", { runs: 3 });
  assert.equal(report.ok, true);
  assert.equal(report.runs, 3);
  assert.equal(report.result.value, 6);
  assert.ok(report.medianMs >= report.minMs);
});

test("audit flags host access with line numbers, ignores strings/comments", () => {
  const report = auditCode([
    'const label = "process and fetch are just words here";',
    "// require('node:fs') in a comment",
    "const env = process.env;",
    "eval(code);",
  ].join("\n"));
  assert.equal(report.verdict, "refuse-in-strict-mode");
  assert.deepEqual(report.findings.map((f) => f.line), [3, 4]);
  assert.ok(report.score < 50);
});

test("audit scores clean code 100", () => {
  const report = auditCode("tools.mean(input.values)");
  assert.equal(report.score, 100);
  assert.equal(report.verdict, "clean");
  assert.deepEqual(report.findings, []);
});
