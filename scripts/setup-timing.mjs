// #1207: per-builder timing for getPendingAgentTurn. Pure (no imports).
// The timer never adds a failure mode: bookkeeping is swallowed on error and
// `fn`'s result or rejection passes through untouched.

const SLOW_SETUP_MS = 2000;
const TOTAL_NAME = "total";

function safeNow(now) {
  try {
    const t = now();
    return Number.isFinite(t) ? t : null;
  } catch {
    return null;
  }
}

/** A timer that runs fn and records nothing (the default). */
export const NOOP_TIMER = Object.freeze({
  time: (_name, fn) => fn(),
  report: () => ({ totalMs: 0, entries: [] }),
});

export function createSetupTimer(now = () => performance.now()) {
  const rows = new Map();
  const record = (name, start) => {
    try {
      const end = safeNow(now);
      if (start === null || end === null) return;
      const row = rows.get(name) ?? { name, ms: 0, count: 0 };
      row.ms += end - start;
      row.count += 1;
      rows.set(name, row);
    } catch {
      /* swallowed */
    }
  };
  return {
    time(name, fn) {
      const start = safeNow(now);
      let result;
      try {
        result = fn();
      } catch (err) {
        record(name, start);
        throw err;
      }
      if (result && typeof result.then === "function") {
        return result.then(
          (v) => {
            record(name, start);
            return v;
          },
          (err) => {
            record(name, start);
            throw err;
          },
        );
      }
      record(name, start);
      return result;
    },
    report() {
      const all = [...rows.values()];
      const total = rows.get(TOTAL_NAME);
      const entries = all
        .filter((r) => r.name !== TOTAL_NAME)
        .map((r) => ({ name: r.name, ms: Math.round(r.ms), ...(r.count > 1 ? { count: r.count } : {}) }))
        .sort((a, b) => b.ms - a.ms);
      const totalMs = total ? Math.round(total.ms) : entries.reduce((sum, e) => sum + e.ms, 0);
      return { totalMs, entries };
    },
  };
}

/** The stored form: `{ totalMs, top: [{name, ms}] }`. */
export function summarizeSetup(report, { top = 5 } = {}) {
  const entries = Array.isArray(report?.entries) ? report.entries : [];
  return {
    totalMs: report?.totalMs ?? 0,
    top: entries.slice(0, top).map((e) => ({ name: e.name, ms: e.ms })),
  };
}

/** The slow-setup console line, or null when setup took 2 s or less. */
export function formatSetupLine(report) {
  if (!(report?.totalMs > SLOW_SETUP_MS)) return null;
  const top = (report.entries ?? []).slice(0, 3).map((e) => `${e.name} ${e.ms}`);
  return `pf2e-dungeon-crawl: agent setup ${report.totalMs} ms (${top.join(", ")})`;
}
