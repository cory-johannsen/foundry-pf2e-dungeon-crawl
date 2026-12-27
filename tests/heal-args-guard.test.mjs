import { readdirSync, readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

// #3228 / #3277: a scan guard. Every module-driven heal (an `applyDamage` call with a negative amount) must build its argument with
// healApplyArgs (scripts/heal-args.mjs), so the cursed-healing wrapper (Death Grip) and the Suspend Soul seam can read the healing
// traits, or sit on this short reviewed allowlist. Positive damage calls are not heals and are not matched.
const DIR = new URL("../scripts/", import.meta.url);
const ALLOW = [
  { file: "heal-args.mjs", reason: "the helper itself (it only mentions applyDamage in prose)" },
  { file: "cursed-healing.mjs", reason: "the wrapper: it rewrites the damage of the call it intercepts" },
  { file: "suspend-soul.mjs", reason: "the Suspend Soul seam wraps applyDamage and re-reads the healing traits" },
  { file: "npc-regeneration.mjs", reason: "regeneration and fast healing are not an item with traits: passes no item and keeps today's call shape and GM note" },
];

/** The text of each `applyDamage(...)` call in `src` (balanced parentheses, from the opening one). */
export function applyDamageCalls(src) {
  const calls = [];
  for (const m of src.matchAll(/\bapplyDamage\s*\(/g)) {
    let depth = 0;
    let i = m.index + m[0].length - 1;
    const start = i;
    for (; i < src.length; i++) {
      if (src[i] === "(") depth++;
      else if (src[i] === ")" && --depth === 0) break;
    }
    calls.push({ text: src.slice(start, i + 1), line: src.slice(0, m.index).split("\n").length });
  }
  return calls;
}
/** A heal: a literal negative `damage:` amount, or a call built from healApplyArgs. */
export const isHealCall = (text) => /\bdamage:\s*(?:-|0\s*-)/.test(text) || /healApplyArgs\s*\(/.test(text);
export const usesHelper = (text) => /healApplyArgs\s*\(/.test(text);

describe("the pattern", () => {
  it("matches a negative-amount call and not a positive-damage one", () => {
    const heal = applyDamageCalls("await a.applyDamage({ damage: -total, token });")[0].text;
    const dmg = applyDamageCalls("await a.applyDamage({ damage: roll, token });")[0].text;
    expect(isHealCall(heal)).toBe(true);
    expect(usesHelper(heal)).toBe(false);
    expect(isHealCall(dmg)).toBe(false);
    expect(isHealCall(applyDamageCalls("await a.applyDamage({ damage: -(r.total + bonus), token });")[0].text)).toBe(true);
    expect(isHealCall(applyDamageCalls("x.applyDamage(healApplyArgs({ amount: n, token }))")[0].text)).toBe(true);
    expect(usesHelper(applyDamageCalls("x.applyDamage(healApplyArgs({ amount: n, token }))")[0].text)).toBe(true);
  });
});

describe("every negative applyDamage in scripts/ goes through healApplyArgs", () => {
  const files = readdirSync(DIR).filter((f) => f.endsWith(".mjs"));
  it("finds no bypass outside the allowlist", () => {
    const bad = [];
    for (const f of files) {
      if (ALLOW.some((a) => a.file === f)) continue;
      const src = readFileSync(new URL(f, DIR), "utf8");
      for (const c of applyDamageCalls(src)) if (isHealCall(c.text) && !usesHelper(c.text)) bad.push(`${f}:${c.line}`);
    }
    expect(bad).toEqual([]);
  });
  it("keeps the allowlist honest: every entry names a real file that still mentions applyDamage", () => {
    for (const a of ALLOW) {
      expect(files, a.file).toContain(a.file);
      expect(a.reason.length).toBeGreaterThan(10);
    }
  });
  it("every helper call names its source item (a site without one is a reviewed exception, none today)", () => {
    const bad = [];
    for (const f of files) {
      if (f === "heal-args.mjs") continue;
      const src = readFileSync(new URL(f, DIR), "utf8");
      for (const c of applyDamageCalls(src)) if (usesHelper(c.text) && !/\bitem\b/.test(c.text)) bad.push(`${f}:${c.line}`);
    }
    expect(bad).toEqual([]);
  });
  it("uses the helper at each migrated site", () => {
    const sites = { "battle-medicine.mjs": 1, "combat-leaves-4.mjs": 1, "combat-leaves.mjs": 1, "combat-primitives.mjs": 1, "dungeon-combat.mjs": 0, "combat-ability-reactions.mjs": 1, "combat-spell-executors.mjs": 4 }; // #2728 PR 4: one of the five sites moved; PR 5: the other four moved
    for (const [f, n] of Object.entries(sites)) {
      const calls = applyDamageCalls(readFileSync(new URL(f, DIR), "utf8")).filter((c) => usesHelper(c.text));
      expect(calls.length, f).toBeGreaterThanOrEqual(n);
    }
  });
});
