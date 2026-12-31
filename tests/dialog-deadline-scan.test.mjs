import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

// #4376: a timed player-facing prompt must carry the deadline its countdown shows. A new timeout in one of these files with no
// `deadline` in its function fails here with the file and line, so a prompt cannot go back to counting down silently.
const FILES = ["scripts/player-reactions.mjs", "scripts/roll-for-actor.mjs", "scripts/player-choice.mjs", "scripts/item-destruction-dialog.mjs"];
const TIMER_CALL = /(?<![\w.:])(?:deps\.)?(?:setTimeout|setT)\(/;
const DEFAULT_DEP = /^\s*(?:setTimeout|clearTimeout)\s*:/;
const FUNCTION_START = /^(?:export\s+)?(?:async\s+)?function\b/;

/** `file:line` of every timer call that is not a dependency default, not marked `// not-timed:`, and has no `deadline` in its function. */
export function timersWithoutDeadline(text, file = "x") {
  const lines = text.split("\n");
  const bad = [];
  lines.forEach((line, i) => {
    if (/^\s*(\/\/|\*)/.test(line) || DEFAULT_DEP.test(line) || !TIMER_CALL.test(line) || line.includes("// not-timed:")) return;
    let start = i;
    while (start > 0 && !FUNCTION_START.test(lines[start])) start--;
    if (!lines.slice(start, i + 1).some((l) => /\bdeadline\b/.test(l))) bad.push(`${file}:${i + 1}`);
  });
  return bad;
}

describe("timed prompts carry their deadline (#4376)", () => {
  for (const file of FILES) {
    it(`${file}: every prompt timer is armed from a deadline`, () => {
      expect(timersWithoutDeadline(readFileSync(file, "utf8"), file)).toEqual([]);
    });
  }
  it("the scan itself flags a timer with no deadline and accepts one with it", () => {
    expect(timersWithoutDeadline("function a() {\n  setTimeout(() => x(), 5);\n}", "f")).toEqual(["f:2"]);
    expect(timersWithoutDeadline("function a() {\n  const deadline = 1;\n  setTimeout(() => x(), deadline);\n}", "f")).toEqual([]);
    expect(timersWithoutDeadline("function a() {\n  setT(() => x(), 5);\n}", "f")).toEqual(["f:2"]);
    expect(timersWithoutDeadline("function a() {\n  deps.setTimeout(() => x(), 5);\n}", "f")).toEqual(["f:2"]);
    expect(timersWithoutDeadline("function a() {\n  setT(() => start(), 0); // not-timed: defer\n}", "f")).toEqual([]);
    expect(timersWithoutDeadline("  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),", "f")).toEqual([]);
  });
  it("every file the scan lists exists and has at least one timer or default (the list cannot rot to nothing)", () => {
    for (const file of FILES) expect(readFileSync(file, "utf8")).toMatch(/setTimeout|setT\b/);
  });
  it("dialog-deadline.mjs is a leaf: no import lines", () => {
    expect(readFileSync("scripts/dialog-deadline.mjs", "utf8").split("\n").filter((l) => /^\s*import\b/.test(l))).toEqual([]);
  });
});
