// Host side of the box: spawns one worker per run with hard limits.
//
// Every run is a fresh worker thread with its own vm context (see
// worker.js). The host enforces the limits a snippet cannot argue with:
// wall-clock timeout (worker.terminate), a V8 heap cap
// (resourceLimits), code-size and output caps, and an optional strict
// mode that refuses to run code the audit flags as high severity.

import { Worker } from "node:worker_threads";
import { readFile, writeFile } from "node:fs/promises";
import { auditCode } from "./audit.js";

export const DEFAULTS = Object.freeze({
  timeoutMs: 2000,
  memoryMb: 64,
  maxCodeBytes: 64 * 1024,
  maxOutputLines: 200,
  maxOutputChars: 16 * 1024,
  seed: 42,
  now: null,
  strict: false,
});

export const BUILTIN_TOOLS = [
  "tools.sum(xs)", "tools.mean(xs)", "tools.median(xs)", "tools.stdev(xs)",
  "tools.min(xs)", "tools.max(xs)", "tools.clamp(x, lo, hi)",
  "tools.round(x, places)", "tools.groupBy(rows, key)",
  "tools.sortBy(rows, key, dir)", "tools.unique(xs)",
  "tools.slugify(text)", "tools.wordCount(text)",
  "print(...args)", "input", "state", "output",
];

/**
 * Run one snippet. Never throws for snippet errors — they come back as
 * { ok: false, error }. Throws only for invalid host-side arguments.
 *
 * options: { input, state, timeoutMs, memoryMb, seed, now, strict,
 *            maxCodeBytes, maxOutputLines, maxOutputChars }
 * Returns { ok, result, print, state, durationMs, audit, error? }.
 * `result` is { kind, value } so undefined/bigint/functions survive.
 */
export async function runSnippet(code, options = {}) {
  if (typeof code !== "string" || !code.trim()) {
    throw new TypeError("code must be a non-empty string");
  }
  const opts = { ...DEFAULTS };
  for (const [key, value] of Object.entries(options)) {
    if (value !== undefined) opts[key] = value;
  }
  const audit = auditCode(code);
  if (Buffer.byteLength(code, "utf8") > opts.maxCodeBytes) {
    return failure("CodeTooLarge", `snippet exceeds ${opts.maxCodeBytes} bytes`, audit);
  }
  if (opts.strict && audit.findings.some((f) => f.severity === "high")) {
    return failure("StrictModeRefusal", "audit flagged high-severity patterns; not run", audit);
  }
  // Input/state must be plain JSON data — that is the whole boundary.
  const inputJson = JSON.stringify(opts.input ?? null);
  const stateJson = JSON.stringify(opts.state ?? {});
  if (inputJson === undefined || stateJson === undefined) {
    throw new TypeError("input and state must be JSON-serializable");
  }

  const worker = new Worker(new URL("./worker.js", import.meta.url), {
    workerData: {
      code,
      inputJson,
      stateJson,
      seed: opts.seed,
      now: opts.now,
      maxOutputLines: opts.maxOutputLines,
      maxOutputChars: opts.maxOutputChars,
    },
    resourceLimits: { maxOldGenerationSizeMb: opts.memoryMb },
    stdout: false,
    stderr: false,
  });

  return await new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate().catch(() => {});
      resolve({ audit, ...value });
    };
    const timer = setTimeout(() => {
      finish({
        ok: false,
        error: { name: "Timeout", message: `snippet exceeded ${opts.timeoutMs} ms and was terminated` },
        print: [],
        state: opts.state ?? {},
      });
    }, opts.timeoutMs);

    worker.once("message", (message) => {
      if (message.ok) {
        let state = opts.state ?? {};
        try { state = JSON.parse(message.stateJson); } catch { /* keep prior state */ }
        finish({
          ok: true,
          result: message.result,
          print: message.print,
          state,
          durationMs: message.durationMs,
        });
      } else {
        finish({ ok: false, error: message.error, print: message.print ?? [], state: opts.state ?? {} });
      }
    });
    worker.once("error", (error) => {
      const memory = /memory|heap|allocation/i.test(error.message);
      finish({
        ok: false,
        error: {
          name: memory ? "MemoryLimit" : "WorkerError",
          message: memory
            ? `snippet exceeded the ${opts.memoryMb} MB heap cap`
            : String(error.message).slice(0, 500),
        },
        print: [],
        state: opts.state ?? {},
      });
    });
    worker.once("exit", (exitCode) => {
      if (exitCode !== 0) {
        finish({
          ok: false,
          error: { name: "WorkerExit", message: `worker exited with code ${exitCode}` },
          print: [],
          state: opts.state ?? {},
        });
      }
    });
  });
}

function failure(name, message, audit) {
  return { ok: false, error: { name, message }, print: [], state: {}, audit };
}

/** Run the same snippet N times and report timing spread. */
export async function benchSnippet(code, { runs = 10, ...options } = {}) {
  const times = [];
  let last = null;
  for (let i = 0; i < runs; i += 1) {
    const started = performance.now();
    last = await runSnippet(code, options);
    times.push(performance.now() - started);
    if (!last.ok) break;
  }
  times.sort((a, b) => a - b);
  const pick = (q) => Math.round(times[Math.min(times.length - 1, Math.floor(q * times.length))] * 100) / 100;
  return {
    ok: last?.ok ?? false,
    runs: times.length,
    minMs: pick(0),
    medianMs: pick(0.5),
    p95Ms: pick(0.95),
    maxMs: Math.round(times[times.length - 1] * 100) / 100,
    result: last?.result ?? null,
    error: last?.error ?? null,
  };
}

/** Load/save the JSON session state file used by the CLI. */
export async function loadState(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw new Error(`cannot read state file ${path}: ${error.message}`);
  }
}

export async function saveState(path, state) {
  await writeFile(path, `${JSON.stringify(state, null, 2)}\n`, "utf8");
}
