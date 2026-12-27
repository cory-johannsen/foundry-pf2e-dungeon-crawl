// #2288: finishDamageBy sits on every module Strike's damage path (reached from rollAndApplyStrikeMarked, the variant Strike and
// applyBasicSaveDamage). Fake Out's damage memory hooks in there, so the helper must keep its old timing: it starts the own-event
// emission synchronously (as before the change, it is a plain arrow returning finishOwnDamage's promise, not an async function that
// awaits something first), every caller awaits it inside an async function, and a reaction reading the target's HP when the
// own-event fires still sees the post-damage HP, with and without a Fake Out memory write in the way.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { rollAndApplyStrike, setOwnEventDeps } from "../scripts/dungeon-combat.mjs";
import { setTriggerTable, validateTriggerTable, clearDamageSources } from "../scripts/npc-trigger-abilities.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

describe("every finishDamageBy caller awaits it inside an async function (source guard)", () => {
  const files = ["scripts/dungeon-combat.mjs", "scripts/combat-leaves.mjs", "scripts/combat-leaves-2.mjs", "scripts/combat-leaves-3.mjs",
    "scripts/combat-leaves-4.mjs", "scripts/combat-primitives.mjs", "scripts/module.mjs", "scripts/gunslinger-ally-reactions.mjs",
    "scripts/combat-spell-executors.mjs", // #2728 PR 5: two of the three call sites and the declaration moved here
    "scripts/combat-strike-executors.mjs"]; // #2728 PR 8: the third call site moved here from dungeon-combat.mjs
  const calls = [];
  for (const f of files) {
    const lines = read(f).split("\n");
    lines.forEach((line, i) => {
      if (!/\bfinishDamageBy\(/.test(line) || /^\s*(\/\/|\*)/.test(line) || /^const finishDamageBy\b/.test(line)) return;
      if (/^\s*\*|\bfrom\b/.test(line) && !/await|return/.test(line)) return;
      let encl = null;
      for (let j = i; j >= 0; j--) {
        if (/^(export )?(async )?function \w+/.test(lines[j])) { encl = lines[j]; break; }
      }
      calls.push({ f, n: i + 1, line: line.trim(), encl });
    });
  }
  it("finds the three real call sites", () => {
    expect(calls.map((c) => c.f)).toEqual(["scripts/combat-spell-executors.mjs", "scripts/combat-spell-executors.mjs", "scripts/combat-strike-executors.mjs"]);
  });
  it("each call is awaited", () => {
    for (const c of calls) expect(c.line, `${c.f}:${c.n}`).toMatch(/\bawait finishDamageBy\(/);
  });
  it("each enclosing function is async", () => {
    for (const c of calls) expect(c.encl, `${c.f}:${c.n}`).toMatch(/\basync function\b/);
  });
  it("no test calls it un-awaited either (it is not exported, so tests reach it only through the real Strike)", () => {
    expect(/export[^\n]*finishDamageBy/.test(read("scripts/dungeon-combat.mjs"))).toBe(false);
  });
});

describe("finishDamageBy keeps its synchronous start", () => {
  it("the declaration is a plain arrow function, not an async one that awaits before finishOwnDamage", () => {
    const decl = read("scripts/combat-spell-executors.mjs").split("\n").find((l) => /^const finishDamageBy\b/.test(l));
    expect(decl).toBeTruthy();
    expect(decl).not.toMatch(/=\s*async\b/);
    expect(decl).toMatch(/finishOwnDamage\(/);
  });
});

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-trigger-slice.json");
const tableEntries = validateTriggerTable(load("data/npc-trigger-abilities.json")).entries;
const freeItem = (name) => structuredClone(slice.entries.find((e) => e.name === name).item);

function creature({ id, gx, gy, disposition, items = [], hp = 40 }) {
  const c = makeCombatant({ id, gx, gy, disposition });
  const a = c.actor;
  a.items = items;
  a.conditions = [{ slug: "off-guard" }];
  a.system.attributes.hp = { value: hp, max: 100, temp: 0 };
  a.system.details = { level: { value: 10 } };
  a.applyDamage = vi.fn(async ({ damage }) => { a.system.attributes.hp.value = Math.max(0, a.system.attributes.hp.value - (damage.total ?? 0)); });
  c.toggleDefeated = vi.fn(async () => { c.isDefeated = !c.isDefeated; });
  return c;
}

let seenHp;
beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class {} };
  globalThis.foundry.utils.escapeHTML = (s) => s;
  setTriggerTable(tableEntries);
  clearDamageSources();
  seenHp = [];
});
afterEach(() => { setTriggerTable(null); clearDamageSources(); setOwnEventDeps?.(null); });

async function strikeOnce({ fakeOut }) {
  const items = [freeItem("Numbing Strike")];
  if (fakeOut) items.push({ type: "feat", name: "Fake Out", slug: "fake-out" });
  const a = creature({ id: "lograsi", gx: 1, gy: 1, disposition: -1, items });
  const t = creature({ id: "foe", gx: 2, gy: 1, disposition: 1 });
  const flags = {};
  if (fakeOut) {
    a.actor.setFlag = vi.fn(async (_m, k, v) => { await new Promise((r) => setTimeout(r, 5)); flags[k] = v; });
    a.actor.getFlag = (_m, k) => flags[k];
  }
  setOwnEventDeps({ execute: async (_c, chosen) => { seenHp.push(t.actor.system.attributes.hp.value); return {}; } });
  const combat = makeCombat(a, [t], { picks: {} });
  for (const c of [a, t]) c.parent = c.combat = combat;
  const s = makeStrike(makeWeapon({ id: "w1", slug: "claw" }));
  for (const v of s.variants) v.roll = vi.fn(async () => { game.messages.contents.push({ flags: { pf2e: { context: { outcome: "success" } } }, rolls: [{ total: 25, dice: [{ faces: 20, results: [{ result: 12, active: true }] }] }] }); });
  const roll = { total: 7, instances: [{ type: "slashing" }], alter: async () => roll };
  s.damage = vi.fn(async () => roll);
  s.critical = vi.fn(async () => roll);
  a.actor.system.actions = [s];
  await rollAndApplyStrike(combat, a, t);
  return { a, t, flags };
}

describe("a reaction reading HP when the own-event fires sees the post-damage HP", () => {
  it("without a Fake Out memory write", async () => {
    const { t } = await strikeOnce({ fakeOut: false });
    expect(seenHp).toEqual([33]);
    expect(t.actor.system.attributes.hp.value).toBe(33);
  });
  it("with a Fake Out memory write that takes time (the actor flag write is awaited, never lost)", async () => {
    const { a, t, flags } = await strikeOnce({ fakeOut: true });
    expect(seenHp).toEqual([33]);
    expect(t.actor.system.attributes.hp.value).toBe(33);
    expect(a.actor.setFlag).toHaveBeenCalledTimes(1);
    expect(Object.keys(flags)).toHaveLength(1); // the slow write finished before the Strike resolved
  });
});
