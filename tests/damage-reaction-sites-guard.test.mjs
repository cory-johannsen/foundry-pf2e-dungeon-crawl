import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";

// #4236: every real `.applyDamage(` call in scripts/ classifies itself with `// dmg-reaction: <family> <reason>` so a new damage path cannot
// silently skip the enemy damage reactions (Iron Command, Archon's Protection, ...). Families:
//   wired        an enemy creature's ability damage; the call is offerEnemyDamageReactions( (or "existing seam": the Strike/spell seam already
//                runs resolveAllyProtection). Every offerEnemyDamageReactions( call must carry a wired marker too.
//   persistent   a persistent / ongoing damage tick or affliction stage
//   hazard       a trap or hazard
//   environment  falls, the critical deck, landings
//   counter      a reaction's own damage or a rider of a Strike/spell whose own damage already offered reactions (no re-entry, #1030)
//   self         self-inflicted damage
//   heal         a healing path (healApplyArgs, negative damage)
//   helper       the damage funnels themselves (the fallback, the resistance wrappers)
//   dep          an injected `deps.applyDamage(` call; its implementation is classified where it is supplied
// Whole-scripts scan like area-damage-guard (#3385). Comments and definitions are not calls. Reasons carry no parentheses (the scan balances them).
const SCRIPTS = new URL("../scripts/", import.meta.url);
export const FAMILIES = ["wired", "persistent", "hazard", "environment", "counter", "self", "heal", "helper", "dep"];
const MARKER = /\/\/\s*dmg-reaction:\s*(\w+)\s+(\S[^\n]*)/;

/** The balanced `(...)` starting at `i`. */
function balanced(text, i) {
  let depth = 0;
  for (let j = i; j < text.length; j++) {
    if (text[j] === "(") depth++;
    else if (text[j] === ")" && --depth === 0) return text.slice(i, j + 1);
  }
  return text.slice(i);
}

/** Every real call in `text`: { line, family, reason, call } (family null when unmarked). */
export function callsIn(text) {
  const out = [];
  for (const m of text.matchAll(/(?:\.applyDamage|\bofferEnemyDamageReactions)\(/g)) {
    const lineStart = text.lastIndexOf("\n", m.index) + 1;
    const before = text.slice(lineStart, m.index);
    if (/^\s*(\*|\/\/|\/\*)/.test(before) || /\/\/[^\n]*$/.test(before)) continue; // a comment
    if (/\bfunction\s+$/.test(before)) continue; // the helper's own definition
    const isOffer = m[0].startsWith("offer");
    const open = m.index + m[0].length - 1;
    const call = balanced(text, open);
    const endOfLine = text.indexOf("\n", open + call.length);
    const tail = text.slice(open + call.length, endOfLine === -1 ? text.length : endOfLine);
    const marker = MARKER.exec(call) ?? MARKER.exec(tail);
    // #4318: the 40 lines before and 12 after, where an "existing seam" claim must show its resolveAllyProtection( call.
    const lines = text.split("\n");
    const at = text.slice(0, m.index).split("\n").length;
    out.push({ line: at, family: marker?.[1] ?? null, reason: marker?.[2]?.trim() ?? null, call, isOffer, window: lines.slice(Math.max(0, at - 41), at + 12).join("\n") });
  }
  return out;
}

/** A problem string for a call, or null when it is well classified. */
export function problemOf(c) {
  if (!c.family) return "unmarked";
  if (!FAMILIES.includes(c.family)) return `unknown family ${c.family}`;
  if (!c.reason) return "no reason";
  if (c.isOffer && c.family !== "wired") return "an offerEnemyDamageReactions( call must be marked wired";
  if (c.family === "wired" && !c.isOffer && !/^existing seam/.test(c.reason)) return "wired but not offerEnemyDamageReactions(";
  if (c.family === "wired" && !c.isOffer && !/\bresolveAllyProtection\(/.test(c.window ?? "")) return "false existing-seam marker (no resolveAllyProtection( nearby)"; // #4318
  return null;
}

describe("every .applyDamage( call classifies itself (#4236)", () => {
  it("scripts/*.mjs: each real call carries // dmg-reaction: <family> <reason>", () => {
    const bad = [];
    let seen = 0;
    for (const file of readdirSync(SCRIPTS).filter((f) => f.endsWith(".mjs"))) {
      for (const c of callsIn(readFileSync(new URL(file, SCRIPTS), "utf8"))) {
        seen += 1;
        const p = problemOf(c);
        if (p) bad.push(`${file}:${c.line} ${p}`);
      }
      if (readFileSync(new URL(file, SCRIPTS), "utf8").includes("pending-wire-4236")) bad.push(`${file}: a pending-wire-4236 marker is left`);
    }
    expect(seen, "the scan found the calls").toBeGreaterThan(60);
    expect(bad, "add // dmg-reaction: <family> <reason> (families in this file's header)").toEqual([]);
  });

  it("the scan is not vacuous: it fails an unmarked call, an unknown family, a missing reason and a wired call that is not the helper", () => {
    const p = (src) => callsIn(src).map(problemOf);
    expect(p("await t.actor.applyDamage(args);\n")).toEqual(["unmarked"]);
    expect(p("await t.actor.applyDamage(args); // dmg-reaction: bogus because\n")).toEqual(["unknown family bogus"]);
    expect(p("await t.actor.applyDamage(args); // dmg-reaction: counter\n")).toEqual(["unmarked"]);
    expect(p("await t.actor.applyDamage(args); // dmg-reaction: wired a creature's ability\n")).toEqual(["wired but not offerEnemyDamageReactions("]);
    expect(p("await t.actor.applyDamage(args); // dmg-reaction: counter the Iron Command rider\n")).toEqual([null]);
    expect(p("await t.actor.applyDamage(args); // dmg-reaction: wired existing seam\n")).toEqual(["false existing-seam marker (no resolveAllyProtection( nearby)"]); // #4318: the claim needs the seam beside it
    expect(p("const protection = await resolveAllyProtection(combat, a, t, {});\nawait t.actor.applyDamage(args); // dmg-reaction: wired existing seam\n")).toEqual([null]);
    expect(p("await t.actor.applyDamage(args); // dmg-reaction: wired pending-wire-4236\n")).toEqual(["wired but not offerEnemyDamageReactions("]);
    expect(p("await offerEnemyDamageReactions(combat, a, t, args); // dmg-reaction: wired a creature's ability\n")).toEqual([null]);
    expect(p("await offerEnemyDamageReactions(combat, a, t, args); // dmg-reaction: counter a rider\n")).toEqual(["an offerEnemyDamageReactions( call must be marked wired"]);
    expect(p("await offerEnemyDamageReactions(combat, a, t, args);\n")).toEqual(["unmarked"]);
    expect(p("export async function offerEnemyDamageReactions(combat, a, t, args) {\n")).toEqual([]);
    expect(p("await t.actor.applyDamage({ // dmg-reaction: heal a heal\n  damage: -3,\n});\n")).toEqual([null]);
  });

  it("comments are not calls", () => {
    expect(callsIn(" * rolls .applyDamage(x)\n// target.actor.applyDamage(x)\n")).toEqual([]);
  });
});

// #4318: every applyBasicSaveDamage( caller is classified in docs/basic-save-damage-reaction-inventory.md: `wire` (the funnel offers by default) or
// `reactions:false <family>` (the call line carries `reactions: false` and a dmg-reaction marker). Rows are the nth `applyBasicSaveDamage(` / `deps.applyFire(` call of a file.
const INVENTORY = new URL("../docs/basic-save-damage-reaction-inventory.md", import.meta.url);
const CALLER = /\bapplyBasicSaveDamage\(|\bdeps\.applyFire\(/;

/** Real callers in `text`: [{ n, line, text }] (comments, imports/exports and the funnel's own definition are not callers). */
export function basicSaveCallersIn(text) {
  const out = [];
  text.split("\n").forEach((l, i) => {
    const t = l.trim();
    if (/^(\/\/|\*|\/\*)/.test(t) || /^(import|export)\b/.test(t) || /\bfunction\s+applyBasicSaveDamage\b/.test(l)) return;
    if (CALLER.test(l)) out.push({ n: out.length + 1, line: i + 1, text: l });
  });
  return out;
}

/** Rows of the inventory table: [{ file, n, decision }]. */
export function inventoryRows(md) {
  return md.split("\n").filter((l) => /^\|\s*[\w.-]+\.mjs\s*\|/.test(l)).map((l) => {
    const c = l.split("|").map((x) => x.trim());
    return { file: c[1], n: Number(c[2]), decision: c[4] };
  });
}

/** Problems for one file: its callers against its inventory rows. */
export function basicSaveProblems(file, text, rows) {
  const callers = basicSaveCallersIn(text);
  const mine = rows.filter((r) => r.file === file);
  const bad = [];
  if (callers.length !== mine.length) bad.push(`${file}: ${callers.length} callers but ${mine.length} inventory rows`);
  for (const c of callers) {
    const row = mine.find((r) => r.n === c.n);
    if (!row) { bad.push(`${file}:${c.line} unclassified caller (add a row to the inventory)`); continue; }
    const optOut = /reactions:\s*false/.test(c.text);
    const marker = MARKER.exec(c.text);
    if (/^reactions:false\s+\w+/.test(row.decision)) {
      const family = row.decision.split(/\s+/)[1];
      if (!optOut) bad.push(`${file}:${c.line} inventory says reactions:false but the call does not pass it`);
      else if (!marker || marker[1] !== family) bad.push(`${file}:${c.line} reactions: false needs // dmg-reaction: ${family} <reason> on the line`);
      else if (!FAMILIES.includes(family)) bad.push(`${file}:${c.line} unknown family ${family}`);
    } else if (/^wire\b/.test(row.decision)) {
      if (optOut && !/applyFire/.test(c.text)) bad.push(`${file}:${c.line} inventory says wire but the call opts out`);
    } else bad.push(`${file}:${c.line} unknown decision "${row.decision}"`);
  }
  for (const r of mine) if (r.n > callers.length) bad.push(`${file}: stale inventory row ${r.n}`);
  return bad;
}

describe("every applyBasicSaveDamage( caller is classified in the inventory (#4318)", () => {
  const rows = inventoryRows(readFileSync(INVENTORY, "utf8"));
  it("scripts/*.mjs: each caller has a matching row and the decision agrees with the call line", () => {
    const bad = [];
    let seen = 0;
    for (const file of readdirSync(SCRIPTS).filter((f) => f.endsWith(".mjs"))) {
      const text = readFileSync(new URL(file, SCRIPTS), "utf8");
      seen += basicSaveCallersIn(text).length;
      bad.push(...basicSaveProblems(file, text, rows));
    }
    for (const r of rows) if (!readdirSync(SCRIPTS).includes(r.file)) bad.push(`${r.file}: inventory row for a file that is gone`);
    expect(seen, "the scan found the callers").toBeGreaterThan(30);
    expect(bad, "add the caller to docs/basic-save-damage-reaction-inventory.md; an opt-out needs reactions: false and a marker").toEqual([]);
  });

  it("the scan is not vacuous: it fails an unclassified caller, a stale row, a missing opt-out and a missing marker", () => {
    const wire = (n) => ({ file: "x.mjs", n, decision: "wire" });
    const off = (n, f = "counter") => ({ file: "x.mjs", n, decision: `reactions:false ${f}` });
    const src = "await applyBasicSaveDamage(r, o, t, a);\n";
    expect(basicSaveProblems("x.mjs", src, [wire(1)])).toEqual([]);
    expect(basicSaveProblems("x.mjs", src, [])).toHaveLength(2); // count mismatch and the unclassified caller
    expect(basicSaveProblems("x.mjs", src, [wire(1), wire(2)]).join()).toMatch(/stale inventory row 2/);
    expect(basicSaveProblems("x.mjs", src, [off(1)]).join()).toMatch(/does not pass it/);
    expect(basicSaveProblems("x.mjs", "await applyBasicSaveDamage(r, o, t, a, { reactions: false });\n", [off(1)]).join()).toMatch(/needs \/\/ dmg-reaction: counter/);
    expect(basicSaveProblems("x.mjs", "await applyBasicSaveDamage(r, o, t, a, { reactions: false }); // dmg-reaction: counter a rider\n", [off(1)])).toEqual([]);
    expect(basicSaveProblems("x.mjs", "await applyBasicSaveDamage(r, o, t, a, { reactions: false }); // dmg-reaction: counter a rider\n", [wire(1)]).join()).toMatch(/says wire but the call opts out/);
  });

  it("comments, imports and the definition are not callers", () => {
    expect(basicSaveCallersIn("// applyBasicSaveDamage(x)\n * applyBasicSaveDamage(x)\nimport { applyBasicSaveDamage } from 'y';\nexport async function applyBasicSaveDamage(a) {\n")).toEqual([]);
  });
});
