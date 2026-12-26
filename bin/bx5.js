#!/usr/bin/env node
// BX-5 command line: run / audit / batch / bench / demo / serve / mcp.

import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { runSnippet, benchSnippet, loadState, saveState, BUILTIN_TOOLS } from "../src/sandbox.js";
import { auditCode } from "../src/audit.js";
import { serveStudio } from "../src/server.js";
import { serveMcp } from "../src/mcp.js";

const HELP = `BX-5 — run AI-written JavaScript in a box with hard limits.

Usage:
  bx5 run <file.js|-> [--input <json|@file>] [--state <file>] [--timeout <ms>]
                       [--memory <mb>] [--seed <n>] [--now <iso-date>] [--strict] [--json]
  bx5 audit <file.js|-> [--json]
  bx5 batch <dir> [--input <json|@file>] [--timeout <ms>] [--strict]
  bx5 bench <file.js> [--runs <n>] [--input <json|@file>]
  bx5 demo
  bx5 tools
  bx5 serve [--port <n>]     local studio on 127.0.0.1 (default 4175)
  bx5 mcp                    MCP-style stdio server (run_code, audit_code, list_tools)

Inside the box a snippet sees only: input, state, print(...), output and
pure tools.* helpers. No filesystem, network, environment or host objects.
The last expression, an assigned \`output\`, or a top-level \`return\` is
the result. See docs/security.md for the honest limits of the box.
`;

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      if (["strict", "json"].includes(key)) flags[key] = true;
      else flags[key] = argv[++i];
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

async function readCode(path) {
  if (path === "-") {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    return Buffer.concat(chunks).toString("utf8");
  }
  return readFile(path, "utf8");
}

async function readInput(raw) {
  if (raw === undefined) return null;
  const text = raw.startsWith("@") ? await readFile(raw.slice(1), "utf8") : raw;
  return JSON.parse(text);
}

function runOptions(flags) {
  return {
    timeoutMs: flags.timeout ? Number(flags.timeout) : undefined,
    memoryMb: flags.memory ? Number(flags.memory) : undefined,
    seed: flags.seed ? Number(flags.seed) : undefined,
    now: flags.now ? Date.parse(flags.now) : undefined,
    strict: flags.strict === true,
  };
}

function printResult(result, asJson) {
  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  for (const line of result.print) console.log(line);
  if (result.ok) {
    console.log(`=> ${result.result.kind === "undefined" ? "undefined" : JSON.stringify(result.result.value)}`);
    console.log(`(${result.durationMs} ms, audit ${result.audit.score}/100 ${result.audit.verdict})`);
  } else {
    console.error(`error: ${result.error.name}: ${result.error.message}`);
    for (const f of result.audit.findings) {
      console.error(`  audit line ${f.line} [${f.severity}] ${f.rule}: ${f.message}`);
    }
  }
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const { positional, flags } = parseArgs(rest);

  if (!command || command === "help" || command === "--help") {
    console.log(HELP);
    return;
  }

  if (command === "tools") {
    console.log(BUILTIN_TOOLS.join("\n"));
    return;
  }

  if (command === "demo") {
    const code = `
      const rows = input.sales;
      const byRegion = tools.groupBy(rows, "region");
      print("regions:", Object.keys(byRegion).join(", "));
      state.runs = (state.runs ?? 0) + 1;
      output = Object.fromEntries(Object.entries(byRegion).map(([region, items]) => [
        region,
        { orders: items.length, total: tools.round(tools.sum(items.map((i) => i.amount))) },
      ]));
    `;
    const input = {
      sales: [
        { region: "north", amount: 120.5 }, { region: "south", amount: 80 },
        { region: "north", amount: 49.5 }, { region: "south", amount: 210 },
      ],
    };
    printResult(await runSnippet(code, { input }), flags.json);
    return;
  }

  if (command === "run") {
    const [file] = positional;
    if (!file) throw new Error("usage: bx5 run <file.js|->");
    const code = await readCode(file);
    const state = flags.state ? await loadState(flags.state) : {};
    const result = await runSnippet(code, {
      ...runOptions(flags),
      input: await readInput(flags.input),
      state,
    });
    if (flags.state && result.ok) await saveState(flags.state, result.state);
    printResult(result, flags.json);
    if (!result.ok) process.exitCode = 1;
    return;
  }

  if (command === "audit") {
    const [file] = positional;
    if (!file) throw new Error("usage: bx5 audit <file.js|->");
    const report = auditCode(await readCode(file));
    if (flags.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`score ${report.score}/100 — ${report.verdict} (${report.lines} lines, ${report.bytes} bytes)`);
      for (const f of report.findings) {
        console.log(`  line ${f.line} [${f.severity}] ${f.rule} (${f.match}): ${f.message}`);
      }
      if (!report.findings.length) console.log("  no findings");
    }
    if (report.verdict === "refuse-in-strict-mode") process.exitCode = 1;
    return;
  }

  if (command === "batch") {
    const [dir] = positional;
    if (!dir) throw new Error("usage: bx5 batch <dir>");
    const input = await readInput(flags.input);
    const files = (await readdir(dir)).filter((f) => f.endsWith(".js")).sort();
    let failed = 0;
    for (const file of files) {
      const result = await runSnippet(await readFile(join(dir, file), "utf8"), {
        ...runOptions(flags),
        input,
      });
      const summary = result.ok
        ? `ok ${JSON.stringify(result.result.value)} (${result.durationMs} ms)`
        : `FAIL ${result.error.name}: ${result.error.message}`;
      console.log(`${file}: ${summary}`);
      if (!result.ok) failed += 1;
    }
    console.log(`${files.length - failed}/${files.length} snippets ok`);
    if (failed) process.exitCode = 1;
    return;
  }

  if (command === "bench") {
    const [file] = positional;
    if (!file) throw new Error("usage: bx5 bench <file.js>");
    const report = await benchSnippet(await readCode(file), {
      runs: flags.runs ? Number(flags.runs) : 10,
      input: await readInput(flags.input),
      ...runOptions(flags),
    });
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
    return;
  }

  if (command === "serve") {
    const port = flags.port ? Number(flags.port) : 4175;
    await serveStudio(port);
    console.log(`BX-5 studio at http://127.0.0.1:${port} (local only)`);
    return;
  }

  if (command === "mcp") {
    serveMcp();
    return;
  }

  console.error(`unknown command: ${command}\n\n${HELP}`);
  process.exitCode = 2;
}

main().catch((error) => {
  console.error(`error: ${error.message}`);
  process.exitCode = 1;
});
