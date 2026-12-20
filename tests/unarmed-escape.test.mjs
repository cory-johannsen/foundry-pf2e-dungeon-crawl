// #2968 (follow-up): Escape "attempt[s] a check using your unarmed attack modifier against the DC", or Acrobatics or Athletics instead
// (pf2e 8.7.2 actions/basic/escape.json). The AI rolls the best of the three. The unarmed Strike is chosen as pf2e's own
// `unarmedStrikeWithHighestModifier` does (pf2e.mjs, escapeCheckContext): for a character a `system.actions` strike whose `weaponTraits`
// include `unarmed`; for an npc a strike whose `item.category` is `unarmed`; the highest `totalModifier`.
// Live shapes read: `actor.system.actions` an Array of strikes ({ type: "strike", slug, label, totalModifier, modifiers[], weaponTraits
// [{ name, label }], item, variants[] with roll() }); an npc's `melee` item has no `category` (MeleePF2e defines none), so it is not
// unarmed here either. Compendium shape: an actor SOURCE has no `system.actions` (they are derived), so it yields no unarmed Strike.
import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { bestUnarmedStrike, rollUnarmedEscape } from "../scripts/unarmed-escape.mjs";
import { executeEscapeMist } from "../scripts/area-move.mjs";
import { mistDeps } from "../scripts/combat-leaves-2.mjs";
import { liveAttachDeps } from "../scripts/attach-rider.mjs";

const strike = (over = {}) => ({ type: "strike", slug: "fist", label: "Fist", totalModifier: 7, modifiers: [], weaponTraits: [{ name: "unarmed", label: "Unarmed" }], item: { category: "unarmed", traits: new Set(["unarmed"]), system: { traits: { value: ["unarmed"] } } }, variants: [{ roll: vi.fn() }], ...over });
const character = (actions) => ({ type: "character", system: { actions } });
const npc = (actions) => ({ type: "npc", system: { actions } });

describe("bestUnarmedStrike (#2968)", () => {
  it("a character: the highest-modifier strike whose weaponTraits include unarmed (objects or plain names)", () => {
    const a = strike({ slug: "fist", totalModifier: 7 });
    const b = strike({ slug: "gauntlet", totalModifier: 11, weaponTraits: ["unarmed", "agile"] });
    const sword = strike({ slug: "sword", totalModifier: 15, weaponTraits: [{ name: "versatile-p" }], item: { category: "martial", traits: new Set(["versatile-p"]) } });
    expect(bestUnarmedStrike(character([a, b, sword]))).toMatchObject({ action: b, modifier: 11 });
  });
  it("an npc: the highest strike whose item.category is unarmed; a melee item without a category is not unarmed (pf2e's own rule)", () => {
    const claw = strike({ slug: "claw", totalModifier: 14, weaponTraits: undefined, item: { category: "unarmed" } });
    const weapon = strike({ slug: "club", totalModifier: 18, weaponTraits: undefined, item: { category: "simple" } });
    const melee = strike({ slug: "jaws", totalModifier: 20, weaponTraits: undefined, item: { type: "melee", system: { traits: { value: ["unarmed"] } } } });
    expect(bestUnarmedStrike(npc([claw, weapon, melee]))).toMatchObject({ action: claw, modifier: 14 });
    expect(bestUnarmedStrike(npc([weapon, melee]))).toBeNull();
  });
  it("reads the modifier from totalModifier, else the sum of the enabled modifiers", () => {
    const s = strike({ totalModifier: undefined, modifiers: [{ modifier: 9, enabled: true }, { modifier: 2, enabled: false }, { modifier: -1, enabled: true }] });
    expect(bestUnarmedStrike(character([s])).modifier).toBe(8);
  });
  it("ignores non-strike actions, and a Collection-like actions list works", () => {
    const area = strike({ type: "action", totalModifier: 30 });
    const real = strike({ totalModifier: 5 });
    expect(bestUnarmedStrike(character([area, real]))).toMatchObject({ modifier: 5 });
    const coll = { [Symbol.iterator]: function* () { yield real; } };
    expect(bestUnarmedStrike({ type: "character", system: { actions: coll } })).toMatchObject({ modifier: 5 });
  });
  it("null for no actions, a null actor, an actor SOURCE (compendium shape) and an unreadable modifier", () => {
    expect(bestUnarmedStrike(null)).toBeNull();
    expect(bestUnarmedStrike({ type: "npc", system: {} })).toBeNull();
    expect(bestUnarmedStrike(npc([]))).toBeNull();
    expect(bestUnarmedStrike(character([strike({ totalModifier: "x", modifiers: undefined })]))).toBeNull();
    const check = checkPf2eDataDir();
    if (!check.ok) throw new Error(check.reason);
    const source = JSON.parse(readFileSync(`${check.packsDir}/pathfinder-monster-core/aapoph-granitescale.json`, "utf8"));
    expect(source.items.some((i) => i.type === "melee")).toBe(true); // real compendium npc: strikes are `melee` items, no derived actions
    expect(bestUnarmedStrike(source)).toBeNull();
  });
});

describe("executeEscapeMist rolls the best of the unarmed Strike, Acrobatics and Athletics (#2968)", () => {
  const run = async (actor, { outcome = "success" } = {}) => {
    const rollSkill = vi.fn(async () => outcome);
    const free = vi.fn(async () => {});
    const c = { id: "c", name: "C", actor };
    const r = await executeEscapeMist(c, { markerOf: () => ({ escapeDC: 20 }), rollSkill, free }, { subject: "x" });
    return { r, rollSkill, free };
  };
  it("the unarmed Strike wins when its modifier is the highest", async () => {
    const { r, rollSkill } = await run({ ...character([strike({ totalModifier: 15 })]), skills: { athletics: { mod: 8 }, acrobatics: { mod: 5 } } });
    expect(rollSkill.mock.calls[0][1]).toBe("unarmed");
    expect(r.text).toContain("unarmed vs DC 20");
  });
  it("a skill wins when it is higher, and a tie goes to the skill", async () => {
    const hi = await run({ ...character([strike({ totalModifier: 6 })]), skills: { athletics: { mod: 8 } } });
    expect(hi.rollSkill.mock.calls[0][1]).toBe("athletics");
    const tie = await run({ ...character([strike({ totalModifier: 8 })]), skills: { athletics: { mod: 8 } } });
    expect(tie.rollSkill.mock.calls[0][1]).toBe("athletics");
  });
  it("an actor with only an unarmed Strike still Escapes; one with nothing is told so", async () => {
    const only = await run(character([strike({ totalModifier: 3 })]));
    expect(only.rollSkill.mock.calls[0][1]).toBe("unarmed");
    const none = await run({ skills: {} });
    expect(none.r).toMatchObject({ performed: true, freed: false });
    expect(none.rollSkill).not.toHaveBeenCalled();
  });
  it("an actor with no system.actions behaves as before", async () => {
    const { rollSkill } = await run({ skills: { athletics: { mod: 8 }, acrobatics: { mod: 9 } } });
    expect(rollSkill.mock.calls[0][1]).toBe("acrobatics");
  });
});

describe("rollUnarmedEscape (#2968)", () => {
  const rolled = (total, natural) => ({ total, dice: [{ faces: 20, results: [{ result: natural, active: true }] }] });
  const withRoll = (r) => { const s = strike(); s.variants[0].roll = vi.fn(async () => r); return { actor: character([s]), s }; };
  it.each([[30, 12, "criticalSuccess"], [22, 12, "success"], [15, 12, "failure"], [5, 12, "criticalFailure"], [18, 20, "success"], [25, 1, "failure"]])("total %i, natural %i -> %s against DC 20", async (total, natural, degree) => {
    const { actor } = withRoll(rolled(total, natural));
    expect(await rollUnarmedEscape({ actor }, 20, [])).toBe(degree);
  });
  it("rolls the best unarmed Strike's first variant with the modifiers, as a chat card", async () => {
    const { actor, s } = withRoll(rolled(22, 12));
    const mods = [{ slug: "multiple-attack-penalty", modifier: -5 }];
    await rollUnarmedEscape({ actor }, 20, mods);
    expect(s.variants[0].roll).toHaveBeenCalledWith({ createMessage: true, skipDialog: true, modifiers: mods });
  });
  it("null when there is no Strike, no roll method or the roll throws", async () => {
    expect(await rollUnarmedEscape({ actor: character([]) }, 20, [])).toBeNull();
    const s = strike(); s.variants = [];
    expect(await rollUnarmedEscape({ actor: character([s]) }, 20, [])).toBeNull();
    const t = strike(); t.variants[0].roll = vi.fn(async () => { throw new Error("x"); });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await rollUnarmedEscape({ actor: character([t]) }, 20, [])).toBeNull();
    err.mockRestore();
  });
});

describe("the live Escape rollers hand unarmed to the Strike roll (#2968)", () => {
  const roll = { total: 30, dice: [{ faces: 20, results: [{ result: 10, active: true }] }] };
  it.each([["mistDeps (mist, rune, web, swallow)", () => mistDeps({})], ["liveAttachDeps (attach)", () => liveAttachDeps({})]])("%s", async (_n, make) => {
    const s = strike(); s.variants[0].roll = vi.fn(async () => roll);
    const athletics = { mod: 1, roll: vi.fn() };
    const c = { id: "c", actor: { ...character([s]), skills: { athletics } } };
    expect(await make().rollSkill(c, "unarmed", 20)).toBe("criticalSuccess");
    expect(s.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(athletics.roll).not.toHaveBeenCalled();
  });
});
