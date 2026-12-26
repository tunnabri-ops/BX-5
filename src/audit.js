// Static audit for AI-written snippets, run before execution.
//
// This is a lint-style pass, not a proof of safety: it flags identifiers
// and patterns that have no business in a data-crunching snippet (host
// access, dynamic code generation, prototype tricks) with line numbers,
// so a human or an agent can decide whether the snippet should run at
// all. The sandbox itself never injects these names; the audit exists so
// suspicious code is visible instead of silently failing inside the box.

const RULES = [
  { id: "host-access", severity: "high", pattern: /\b(require|process|globalThis|global|Buffer|module|exports|__dirname|__filename|Deno|Bun)\b/, message: "references a host runtime object that does not exist inside the box" },
  { id: "dynamic-code", severity: "high", pattern: /\b(eval|Function|importScripts)\b|\bimport\s*\(/, message: "generates or loads code dynamically" },
  { id: "network", severity: "high", pattern: /\b(fetch|XMLHttpRequest|WebSocket|EventSource|navigator)\b/, message: "attempts network or browser-host access" },
  { id: "prototype-trick", severity: "high", pattern: /(__proto__|constructor\s*\[|\.constructor\b|prototype\s*\[)/, message: "reaches for prototype/constructor chains" },
  { id: "timers", severity: "medium", pattern: /\b(setTimeout|setInterval|setImmediate|queueMicrotask)\b/, message: "schedules work outside the snippet's own control flow" },
  { id: "randomness", severity: "low", pattern: /Math\.random\s*\(/, message: "uses Math.random (seeded inside the box, but worth knowing)" },
  { id: "clock", severity: "low", pattern: /\b(Date\.now|new\s+Date)\s*\(/, message: "reads the clock (freezable with --now for reproducibility)" },
  { id: "while-true", severity: "medium", pattern: /while\s*\(\s*(true|1)\s*\)|for\s*\(\s*;\s*;\s*\)/, message: "unbounded loop; the run will rely on the timeout" },
];

const SEVERITY_POINTS = { high: 34, medium: 15, low: 4 };

/**
 * Audit a snippet. Returns { score, verdict, findings } where score is
 * 0-100 (100 = nothing flagged) and findings carry 1-based line numbers.
 * Comments and string literals are blanked first so a word inside a
 * string does not raise a false alarm.
 */
export function auditCode(code) {
  if (typeof code !== "string") throw new TypeError("code must be a string");
  const masked = maskCommentsAndStrings(code);
  const lines = masked.split("\n");
  const findings = [];
  for (const rule of RULES) {
    lines.forEach((line, index) => {
      const match = line.match(rule.pattern);
      if (match) {
        findings.push({
          rule: rule.id,
          severity: rule.severity,
          line: index + 1,
          match: match[0].trim(),
          message: rule.message,
        });
      }
    });
  }
  findings.sort((a, b) => a.line - b.line || a.rule.localeCompare(b.rule));
  const penalty = findings.reduce((sum, f) => sum + SEVERITY_POINTS[f.severity], 0);
  const score = Math.max(0, 100 - penalty);
  const hasHigh = findings.some((f) => f.severity === "high");
  const verdict = hasHigh ? "refuse-in-strict-mode" : findings.length ? "run-with-notes" : "clean";
  return { score, verdict, findings, lines: lines.length, bytes: Buffer.byteLength(code, "utf8") };
}

export function maskCommentsAndStrings(code) {
  let out = "";
  let i = 0;
  while (i < code.length) {
    const two = code.slice(i, i + 2);
    if (two === "//") {
      while (i < code.length && code[i] !== "\n") { out += " "; i += 1; }
    } else if (two === "/*") {
      while (i < code.length && code.slice(i, i + 2) !== "*/") {
        out += code[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      out += "  ";
      i += 2;
    } else if (code[i] === '"' || code[i] === "'" || code[i] === "`") {
      const quote = code[i];
      out += " ";
      i += 1;
      while (i < code.length && code[i] !== quote) {
        if (code[i] === "\\") { out += "  "; i += 2; continue; }
        out += code[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      out += " ";
      i += 1;
    } else {
      out += code[i];
      i += 1;
    }
  }
  return out;
}
