# Changelog

## 1.0.0 — 2026-12-26

- Initial release.
- Boxed snippet runner: fresh worker thread + `vm` context per run, no
  filesystem, network, environment or host objects inside; dynamic code
  generation (`eval`, `Function`, WebAssembly) disabled in the context.
- Hard limits enforced by the host: wall-clock timeout with worker
  termination, V8 heap cap, code-size and print-output caps.
- Static audit (`bx5 audit`) with line-numbered findings and a 0–100
  score; `--strict` refuses to run high-severity snippets.
- Reproducible runs: seeded `Math.random`, freezable clock (`--now`).
- Session `state` persisted as JSON between runs; pure `tools.*`
  helpers (stats, grouping, sorting, slugify, word count) inside the box.
- CLI (`run`, `audit`, `batch`, `bench`, `demo`, `tools`, `serve`,
  `mcp`), local web studio on 127.0.0.1, MCP-style stdio server with
  `run_code` / `audit_code` / `list_tools` for Code Mode agents.
- Zero dependencies; Node.js >= 18.
