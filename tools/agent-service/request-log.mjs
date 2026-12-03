// #1206: pure helpers for the one-line-per-request log. No imports, no I/O.
//
// SECURITY: the only things that may reach a log line are the allowlisted
// scalar fields below. Never pass Authorization headers, request or response
// bodies, prompts, error messages, usage or cost into formatRequestLine --
// and it prints nothing else even if handed extra keys.

const MAX_VALUE = 64;
const MAX_PATH = 80;

/** One token: control chars/whitespace and `=` become `_`, capped at `max`. */
function token(value, max = MAX_VALUE) {
  return String(value)
    .replace(/[\s\u0000-\u001f\u007f=]/g, "_")
    .slice(0, max);
}

function present(value) {
  if (typeof value === "number") return Number.isFinite(value);
  return typeof value === "string" && value !== "";
}

/** `agent-service: <METHOD> <path> status=.. ms=.. [..] outcome=..` */
export function formatRequestLine(fields = {}) {
  const f = fields ?? {};
  const rawPath = typeof f.path === "string" ? f.path.split("?")[0] : "";
  const parts = [
    "agent-service:",
    token(typeof f.method === "string" && f.method ? f.method : "-"),
    token(rawPath || "-", MAX_PATH),
    `status=${present(f.status) ? token(f.status) : "-"}`,
    `ms=${Number.isFinite(f.ms) ? Math.round(f.ms) : 0}`
  ];
  if (Number.isFinite(f.upstreamMs)) parts.push(`upstreamMs=${Math.round(f.upstreamMs)}`);
  for (const key of ["provider", "tier", "model", "upstreamStatus"]) {
    if (present(f[key])) parts.push(`${key}=${token(f[key])}`);
  }
  parts.push(`outcome=${token(present(f.outcome) ? f.outcome : "ok")}`);
  return parts.join(" ");
}

/** Returns ONLY the numeric status (100-599) from "...failed (NNN)...", else null. */
export function parseUpstreamStatus(error) {
  const message = error?.message;
  if (typeof message !== "string") return null;
  const match = /failed \((\d{3})\)/.exec(message);
  if (!match) return null;
  const n = Number(match[1]);
  return n >= 100 && n <= 599 ? n : null;
}

export function classifyOutcome({ status, errName, finished } = {}) {
  if (!finished) return "client-abort";
  if (status === 200 || status === 204) return "ok";
  if (status === 400 || status === 401 || status === 404 || status === 405) return "invalid";
  if (errName === "TimeoutError" || errName === "AbortError") return "upstream-timeout";
  if (status >= 500) return "upstream-error";
  if (status >= 400) return "invalid";
  return "ok";
}
