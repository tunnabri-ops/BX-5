// Worker entry: one snippet, one fresh vm context, nothing from the host.
//
// The context is built from an empty object. The only names a snippet can
// reach are the ones defined by the prelude below, and every prelude
// function is created *inside* the context (evaluated from source), so
// `tools.mean.constructor` is the context's own Function, not the host's.
// `input` and `state` arrive as JSON text and are parsed inside the
// context for the same reason: no host object ever crosses the boundary.
//
// Honest limit: node:vm is documented by Node.js itself as not a security
// mechanism. Running in a worker thread with a memory cap and a hard
// timeout contains accidents and casual escapes, and the audit pass flags
// suspicious code before it runs — but for genuinely hostile code, use a
// container or a VM. See docs/security.md.

import { parentPort, workerData } from "node:worker_threads";
import vm from "node:vm";

const { code, inputJson, stateJson, seed, now, maxOutputLines, maxOutputChars } = workerData;

const prelude = `
"use strict";
globalThis.output = undefined;
globalThis.input = JSON.parse(${JSON.stringify(inputJson)});
globalThis.state = JSON.parse(${JSON.stringify(stateJson)});

const __lines = [];
let __chars = 0;
globalThis.print = (...args) => {
  if (__lines.length >= ${maxOutputLines}) return;
  let text = args.map((a) => {
    if (typeof a === "string") return a;
    try { return JSON.stringify(a); } catch { return String(a); }
  }).join(" ");
  if (__chars + text.length > ${maxOutputChars}) {
    text = text.slice(0, Math.max(0, ${maxOutputChars} - __chars)) + "…[truncated]";
  }
  __chars += text.length;
  __lines.push(text);
};
globalThis.__takeLines = () => __lines.splice(0, __lines.length);

// Deterministic randomness: same seed, same sequence, every run.
let __seed = ${seed >>> 0} || 1;
Math.random = () => {
  __seed |= 0; __seed = (__seed + 0x6D2B79F5) | 0;
  let t = Math.imul(__seed ^ (__seed >>> 15), 1 | __seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
${now ? `
const __RealDate = Date;
const __frozen = ${now};
globalThis.Date = class extends __RealDate {
  constructor(...args) { super(...(args.length ? args : [__frozen])); }
  static now() { return __frozen; }
};
` : ""}

// Pure helper tools, defined in-context. No I/O, no host access.
const __nums = (xs) => {
  if (!Array.isArray(xs) || xs.some((x) => typeof x !== "number" || Number.isNaN(x))) {
    throw new TypeError("expected an array of numbers");
  }
  return xs;
};
globalThis.tools = Object.freeze({
  sum: (xs) => __nums(xs).reduce((a, b) => a + b, 0),
  mean: (xs) => { const v = __nums(xs); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; },
  median: (xs) => {
    const v = [...__nums(xs)].sort((a, b) => a - b);
    if (!v.length) return null;
    const mid = Math.floor(v.length / 2);
    return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
  },
  stdev: (xs) => {
    const v = __nums(xs);
    if (v.length < 2) return 0;
    const m = v.reduce((a, b) => a + b, 0) / v.length;
    return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1));
  },
  min: (xs) => { const v = __nums(xs); return v.length ? Math.min(...v) : null; },
  max: (xs) => { const v = __nums(xs); return v.length ? Math.max(...v) : null; },
  clamp: (x, lo, hi) => Math.min(hi, Math.max(lo, x)),
  round: (x, places = 2) => {
    const f = 10 ** places;
    return Math.round(x * f) / f;
  },
  groupBy: (rows, key) => {
    const out = {};
    for (const row of rows) {
      const k = String(typeof key === "function" ? key(row) : row[key]);
      (out[k] ??= []).push(row);
    }
    return out;
  },
  sortBy: (rows, key, dir = "asc") => {
    const get = typeof key === "function" ? key : (row) => row[key];
    const sign = dir === "desc" ? -1 : 1;
    return [...rows].sort((a, b) => {
      const x = get(a); const y = get(b);
      return (x < y ? -1 : x > y ? 1 : 0) * sign;
    });
  },
  unique: (xs) => [...new Set(xs)],
  slugify: (text) => String(text).toLowerCase().normalize("NFKD")
    .replace(/[\\u0300-\\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""),
  wordCount: (text) => (String(text).trim().match(/\\S+/g) ?? []).length,
});
`;

function serialize(value) {
  if (value === undefined) return { kind: "undefined", value: null };
  if (typeof value === "bigint") return { kind: "bigint", value: value.toString() };
  if (typeof value === "function") return { kind: "function", value: null };
  try {
    return { kind: Array.isArray(value) ? "array" : typeof value, value: JSON.parse(JSON.stringify(value)) };
  } catch {
    return { kind: "unserializable", value: String(value).slice(0, 500) };
  }
}

let context = null;

async function main() {
  context = vm.createContext(Object.create(null), {
    name: "bx5-box",
    codeGeneration: { strings: false, wasm: false },
  });
  new vm.Script(prelude, { filename: "prelude.js" }).runInContext(context);

  const started = performance.now();
  let completion;
  // Snippets written with top-level `return`/`await` (the shape models
  // often produce) run inside an async wrapper; everything else runs as
  // a script so the last expression is the result.
  const needsWrapper = /^\s*return\b/m.test(code) || /\bawait\b/.test(code);
  if (needsWrapper) {
    const wrapped = new vm.Script(`(async () => {\n${code}\n})()`, { filename: "snippet.js" });
    completion = await wrapped.runInContext(context);
  } else {
    completion = new vm.Script(code, { filename: "snippet.js" }).runInContext(context);
    if (completion && typeof completion.then === "function") completion = await completion;
  }
  const durationMs = performance.now() - started;

  const lines = new vm.Script("__takeLines()").runInContext(context);
  const output = new vm.Script("output").runInContext(context);
  const state = new vm.Script("JSON.stringify(state)").runInContext(context);
  const result = output !== undefined ? output : completion;

  parentPort.postMessage({
    ok: true,
    result: serialize(result),
    print: lines,
    stateJson: state,
    durationMs: Math.round(durationMs * 100) / 100,
  });
}

main().catch((error) => {
  let lines = [];
  try {
    if (context) lines = new vm.Script("__takeLines()").runInContext(context);
  } catch { /* prelude never ran */ }
  parentPort.postMessage({
    ok: false,
    error: {
      name: error?.name ?? "Error",
      message: String(error?.message ?? error).slice(0, 1000),
    },
    print: lines,
  });
});
