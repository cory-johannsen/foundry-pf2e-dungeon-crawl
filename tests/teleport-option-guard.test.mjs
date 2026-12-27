// #3820: Foundry's `teleport` update/operation option is deprecated (removed in v15), and the module warned once per updateToken for each reader. The module
// places tokens through scripts/scripted-move.mjs (a displace move marked `pf2edcScripted`). This guard fails when a script writes `{ teleport: true }` or
// reads `options.teleport` again. Whole-scripts scan; comments are stripped first. NPC-ability data named teleport (`entry.teleport`, `core.teleport`, the
// `teleport` plan kind, `teleportAdjacent`) is not the Foundry option and does not match.
import { readdirSync, readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

const DIR = new URL("../scripts/", import.meta.url);
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
const WRITE = /\bteleport\s*:\s*true\b/;
const READ = /\b(?:options|opts|operation)\??\.teleport\b|\bteleport\s*\}\s*=\s*options\b|\[\s*["']teleport["']\s*\]/;
export const offending = (src) => {
  const code = stripComments(src);
  return code.split("\n").map((line, i) => ({ line: i + 1, text: line.trim() })).filter(({ text }) => WRITE.test(text) || READ.test(text));
};

describe("no script writes or reads the deprecated teleport option (#3820)", () => {
  const files = readdirSync(DIR).filter((f) => f.endsWith(".mjs"));
  it("scans every scripts/ module (not vacuous)", () => {
    expect(files.length).toBeGreaterThan(200);
  });
  it.each(files)("%s", (f) => {
    expect(offending(readFileSync(new URL(f, DIR), "utf8")), `${f} uses the deprecated teleport option; use placeToken (scripts/scripted-move.mjs)`).toEqual([]);
  });
  it("the detector catches a write, a read and a destructured read, and ignores comments and NPC ability data", () => {
    expect(offending("await token.update({ x, y }, { teleport: true });")).toHaveLength(1);
    expect(offending("if (options?.teleport) return;")).toHaveLength(1);
    expect(offending("if (opts.teleport === true) return;")).toHaveLength(1);
    expect(offending("const { teleport } = options;")).toHaveLength(1);
    expect(offending("// the old { teleport: true } write\n/* options.teleport */ const a = 1;")).toEqual([]);
    expect(offending("if (entry?.teleport?.extras) {}\nreturn core.teleport(combat, who);\nconst k = { teleportAdjacent: true };\nplan.kind === \"teleport\";")).toEqual([]);
  });
});
