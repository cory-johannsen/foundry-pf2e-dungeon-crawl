// #4520: the drift guard. Reads the offer loop's source (computeNpcSelfEntries in combat-self-and-casts.mjs): every guard of the loop that ends in `continue`
// before `parseSelfAbility` must be claimed by exactly one registry row (by a `loopKeys` identifier in the guard's header), and every row's key must occur in a
// guard. A guard added to the loop without a row, or a row whose guard was removed, fails here.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { OWN_OFFER_FAMILIES } from "../scripts/npc-own-offer-families.mjs";

const SRC = readFileSync(new URL("../scripts/combat-self-and-casts.mjs", import.meta.url), "utf8");

/** The loop's top-level guards: `{ header, line }`, the header being the `if (...)` line and the `const x = ...` line just before it when there is one. */
export function loopGuards(src) {
  const lines = src.split("\n");
  const start = lines.findIndex((l) => l.includes("for (const item of actorActionItems(actor)) {"));
  const end = lines.findIndex((l, i) => i > start && l.includes("const descriptor = parseSelfAbility(item);"));
  if (start < 0 || end < 0) throw new Error("the offer loop's start or its parseSelfAbility line moved: update this scan");
  const guards = [];
  let prevConst = "";
  for (let i = start + 1; i < end; i++) {
    const l = lines[i];
    if (/^ {6}const \w+ = /.test(l)) prevConst = l;
    else if (/^ {6}if \(/.test(l)) {
      let block = l;
      if (!/continue;/.test(l)) for (let j = i + 1; j < end && !/^ {6}\}/.test(lines[j]); j++) block += `\n${lines[j]}`;
      if (/continue;/.test(block) || /continue;/.test(lines[i + 1] ?? "")) guards.push({ header: `${prevConst}\n${l}`, line: i + 1 });
      prevConst = "";
    } else if (/^ {6}\S/.test(l) && !/^ {6}\/\//.test(l)) prevConst = "";
  }
  return guards;
}

const guards = loopGuards(SRC);
const IGNORED = (g) => /\bisHazard\b/.test(g.header); // the hazard filter is not a family (areaDegree is its own guard)
const keyed = guards.filter((g) => !IGNORED(g));
const hasKey = (g, key) => new RegExp(`\\b${key}\\b`).test(g.header);

describe("the offer loop and the own-offer registry stay in step", () => {
  it("finds the loop's guards (a sanity floor, so a changed layout cannot pass vacuously)", () => {
    expect(keyed.length).toBeGreaterThanOrEqual(38);
  });
  it("every guard of the loop is claimed by a registry row", () => {
    for (const g of keyed) {
      const owners = OWN_OFFER_FAMILIES.filter((f) => f.loopKeys.some((k) => hasKey(g, k)));
      expect(owners.length, `combat-self-and-casts.mjs:${g.line} has no row in scripts/npc-own-offer-families.mjs (add one with a loopKey from: ${g.header.trim()})`).toBeGreaterThan(0);
    }
  });
  it("every loop key of every row occurs in a guard (a removed guard leaves a stale row)", () => {
    for (const f of OWN_OFFER_FAMILIES) for (const k of f.loopKeys) expect(keyed.some((g) => hasKey(g, k)), `${f.family}: loop key ${k} is in no guard of the loop`).toBe(true);
  });
  it("no guard is claimed by two rows' keys unless the rows are the loop's own pairs", () => {
    for (const g of keyed) {
      const owners = OWN_OFFER_FAMILIES.filter((f) => f.loopKeys.some((k) => hasKey(g, k))).map((f) => f.family);
      expect(owners.length, `${g.line}: ${owners.join(", ")}`).toBeLessThanOrEqual(1);
    }
  });
  it("the hazard filter is the only ignored guard, and the loop's own parse line is still there", () => {
    expect(guards.length - keyed.length).toBe(1);
    expect(SRC).toContain("const descriptor = parseSelfAbility(item);");
  });
  it("mutant: a loop guard with no row is caught", () => {
    const grown = SRC.replace("      const descriptor = parseSelfAbility(item);", "      if (madeUpEntryFor(item)) {\n        continue;\n      }\n      const descriptor = parseSelfAbility(item);");
    const extra = loopGuards(grown).filter((g) => !IGNORED(g)).filter((g) => !OWN_OFFER_FAMILIES.some((f) => f.loopKeys.some((k) => hasKey(g, k))));
    expect(extra).toHaveLength(1);
  });
  it("mutant: a row whose guard was removed is caught", () => {
    const shrunk = SRC.replace(/if \(glideEntryFor\(item, getGlideTable\(\)\)\) \{/, "if (false) {");
    const gs = loopGuards(shrunk).filter((g) => !IGNORED(g));
    expect(gs.some((g) => hasKey(g, "glideEntryFor"))).toBe(false);
  });
});
