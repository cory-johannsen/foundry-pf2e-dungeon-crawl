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
    out.push({ line: text.slice(0, m.index).split("\n").length, family: marker?.[1] ?? null, reason: marker?.[2]?.trim() ?? null, call, isOffer });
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
    expect(p("await t.actor.applyDamage(args); // dmg-reaction: wired existing seam\n")).toEqual([null]);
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
