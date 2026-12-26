---
name: bx-5
description: Run AI-written JavaScript snippets in a box with hard limits (no filesystem, network or host objects), audit snippets before running them, and use Code Mode — one small program against JSON input instead of many tool calls. Use when an agent needs to compute over data it already has, or when checking whether model-written code is safe to run.
---

# BX-5

Run a snippet instead of round-tripping tool calls:

```bash
node bin/bx5.js run snippet.js --input @data.json --strict
echo 'tools.median(input)' | node bin/bx5.js run - --input '[5,1,3]'
node bin/bx5.js audit snippet.js        # score + line-numbered findings
node bin/bx5.js batch snippets/ --input @data.json
node bin/bx5.js bench snippet.js --runs 20
node bin/bx5.js serve                   # local studio on 127.0.0.1:4175
node bin/bx5.js mcp                     # MCP stdio: run_code, audit_code, list_tools
```

Inside the box a snippet sees only:

- `input` — the JSON you passed in (a copy; mutating it is safe)
- `state` — a JSON object persisted between runs (`--state file.json`)
- `print(...)` — captured output, capped
- `output` — assign to set the result (or use the last expression, or a
  top-level `return`; top-level `await` works)
- `tools.*` — pure helpers: `sum`, `mean`, `median`, `stdev`, `min`,
  `max`, `clamp`, `round`, `groupBy`, `sortBy`, `unique`, `slugify`,
  `wordCount`

There is no filesystem, network, environment, timer or host object
inside, dynamic code generation is disabled, and the host enforces
timeout (default 2 s), heap (64 MB), code-size and output caps.
`Math.random` is seeded and the clock can be frozen (`--now`), so runs
are reproducible.

Rules for agents:

- Audit first (`audit_code` / `bx5 audit`); run with `--strict` when
  the snippet came from a model.
- Pass data as `input`, never interpolate it into the code string.
- Read `docs/security.md` before trusting the box with hostile code —
  it contains accidents and casual escapes, it is not a container.
