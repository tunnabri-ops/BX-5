# BX-5

**Run AI-written JavaScript in a box with hard limits.** No filesystem,
no network, no environment, no host objects — those things do not exist
inside the box. One small program against your JSON data instead of a
round-trip of tool calls, with an audit pass before anything runs.

Zero dependencies. Node.js >= 18.

Inspired by [pydantic/monty](https://github.com/pydantic/monty), the
Rust Python sandbox for AI-written code. BX-5 is an original
JavaScript take on the same idea: Code Mode without a container, for
the snippets models actually write.

## Quick start

```bash
node bin/bx5.js demo
node bin/bx5.js run examples/sales-summary.js --input @examples/sales.json
echo 'tools.median(input)' | node bin/bx5.js run - --input '[5,1,3]'
node bin/bx5.js audit examples/suspicious.js
node bin/bx5.js serve          # local studio at http://127.0.0.1:4175
```

## What a snippet sees

Only these names exist inside the box:

| Name | What it is |
| --- | --- |
| `input` | The JSON you passed in (a copy — mutating it is safe) |
| `state` | A JSON object persisted between runs (`--state file.json`) |
| `print(...)` | Captured output, capped by lines and characters |
| `output` | Assign to set the result |
| `tools.*` | Pure helpers: `sum`, `mean`, `median`, `stdev`, `min`, `max`, `clamp`, `round`, `groupBy`, `sortBy`, `unique`, `slugify`, `wordCount` |

The result is the assigned `output`, a top-level `return`, or the last
expression — whichever the snippet uses. Top-level `await` works.

```js
const byRegion = tools.groupBy(input.sales, "region");
print("regions:", Object.keys(byRegion).join(", "));
output = Object.fromEntries(Object.entries(byRegion).map(([region, items]) => [
  region,
  { orders: items.length, total: tools.round(tools.sum(items.map((i) => i.amount))) },
]));
```

## Hard limits, enforced by the host

- **Timeout** — default 2 s (`--timeout`); the worker is terminated.
- **Memory** — default 64 MB V8 heap cap (`--memory`).
- **Code size** — 64 KB; **print output** — 200 lines / 16 KB.
- **No dynamic code** — `eval`, `new Function(...)` and WebAssembly
  compilation throw inside the context, including constructor-chain
  escapes.
- **No host values cross in** — `input`/`state` arrive as JSON text and
  are parsed inside the context; helpers are defined in-context too.

## Audit before you run

```bash
node bin/bx5.js audit snippet.js
node bin/bx5.js run snippet.js --strict   # refuse high-severity findings
```

The audit scores a snippet 0–100 and flags host-access, dynamic-code,
network, prototype-trick, timer, randomness, clock and unbounded-loop
patterns with line numbers (words inside strings and comments are
ignored). It is a lint pass that makes suspicious code visible — not a
proof that clean-looking code is safe.

## Reproducible runs

`Math.random` is seeded (default 42, `--seed`) and the clock can be
frozen (`--now 2026-01-15T10:00:00Z`), so the same snippet over the
same input produces the same result every time — handy for tests,
caching and debugging agent behaviour.

## CLI

```text
bx5 run <file.js|-> [--input <json|@file>] [--state <file>] [--timeout <ms>]
                     [--memory <mb>] [--seed <n>] [--now <iso-date>] [--strict] [--json]
bx5 audit <file.js|-> [--json]
bx5 batch <dir> [--input <json|@file>] [--timeout <ms>] [--strict]
bx5 bench <file.js> [--runs <n>] [--input <json|@file>]
bx5 demo | bx5 tools
bx5 serve [--port <n>]     local studio on 127.0.0.1 (default 4175)
bx5 mcp                    MCP-style stdio server
```

## Library

```js
import { runSnippet, benchSnippet } from "bx-5";
import { auditCode } from "bx-5/audit";

const report = auditCode(code);
const result = await runSnippet(code, { input, state, timeoutMs: 2000, strict: true });
// result: { ok, result: { kind, value }, print, state, durationMs, audit }
// snippet errors come back as { ok: false, error: { name, message } }
```

## MCP / Code Mode

`bx5 mcp` speaks MCP-style JSON-RPC over stdio with three tools:
`run_code`, `audit_code` and `list_tools`. An agent writes one small
program against `input` and `tools.*` instead of round-tripping many
individual calls — and the program runs under the same limits as the
CLI. See `SKILL.md` for the agent-facing summary.

## Honest limits

Node.js documents `node:vm` as **not a security mechanism**, and BX-5
does not pretend otherwise. The worker boundary, heap cap and timeout
contain accidents, runaway loops and casual escape attempts from
model-written code. They are not a defence against a determined
attacker hunting a V8/Node sandbox escape — for genuinely hostile
code, use a container, a microVM or a hosted sandbox. The full model
is in [docs/security.md](docs/security.md). The studio server binds to
`127.0.0.1` only, because it executes snippets.

Other limits, stated plainly: snippets are JavaScript only (no
TypeScript, no imports, no npm packages inside the box), `input` and
`state` must be JSON data, and each run pays worker-thread startup
(a few milliseconds — `bx5 bench` shows the real numbers).

## Tests

```bash
npm test
```

Covers the runner (results, state, host-access and escape attempts,
timeout, strict mode, caps, seeded randomness, frozen clock), the
audit, the CLI, the MCP server and the studio HTTP API.

## License

MIT — see [LICENSE](LICENSE).
