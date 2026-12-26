# Security model — and its honest limits

BX-5 exists to run code a model just wrote: short data-crunching
snippets against JSON input. It is built so that the dangerous things
**do not exist** inside the box, rather than existing behind a
permission check.

## What a snippet cannot reach

- **No host objects.** Each run is a fresh worker thread with a `vm`
  context created from an empty object. `process`, `require`, `Buffer`,
  `fetch`, timers and the filesystem are simply not defined; referencing
  them is a `ReferenceError`.
- **No host values cross the boundary.** `input` and `state` travel as
  JSON text and are parsed *inside* the context. The `tools.*` helpers
  and `print` are defined from source inside the context, so their
  `.constructor` is the context's own `Function`, not the host's.
- **No dynamic code generation.** The context is created with
  `codeGeneration: { strings: false, wasm: false }`, so `eval`,
  `new Function(...)` and WebAssembly compilation throw `EvalError` —
  including the classic `this.constructor.constructor(...)` escape.
- **Hard resource limits.** The host enforces a wall-clock timeout
  (default 2 s, worker is terminated), a V8 heap cap (default 64 MB),
  a code-size cap (64 KB) and print-output caps. A snippet cannot argue
  with any of these.
- **Audit before run.** `bx5 audit` flags host-access, dynamic-code,
  network, prototype-trick, timer, randomness, clock and unbounded-loop
  patterns with line numbers. `--strict` refuses to run anything with a
  high-severity finding. The audit is a lint pass, not a proof: it
  makes suspicious code visible, it does not certify clean code safe.

## What this is not

Node.js documents `node:vm` as **not a security mechanism**, and BX-5
does not pretend otherwise. The worker boundary, memory cap and
timeout contain accidents, runaway loops and casual escape attempts
from model-written code — the realistic threat model for Code Mode
snippets. They are not a defence against a determined attacker who
controls the snippet and is hunting for a V8 or Node.js sandbox escape.

For genuinely hostile code, run it in a container, a microVM, or a
hosted sandbox with OS-level isolation, and treat BX-5 (if you use it
at all) as the inner layer, not the only one.

## Other notes

- The studio server binds to `127.0.0.1` only, because it executes
  snippets. Do not expose it to a network.
- `state` is plain JSON you own. BX-5 never writes it anywhere except
  the file you name with `--state`, and only after a successful run.
- Snippets get seeded `Math.random` and an optionally frozen clock, so
  a run is reproducible — but that also means snippets cannot use
  randomness or time as a source of secrets. They should not need to:
  there is nothing inside the box worth keeping secret.
