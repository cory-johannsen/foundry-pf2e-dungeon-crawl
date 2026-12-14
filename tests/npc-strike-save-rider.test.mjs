import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { rollAndApplyStrike, getReactionUsed } from "../scripts/dungeon-combat.mjs";
import { setStrikeSaveTable, validateStrikeSaveTable } from "../scripts/npc-strike-save.mjs";
import { getNpcAbilityImmunityUntil } from "../scripts/combat-leaves.mjs";
import { setNpcAbilityImmunityUntil } from "../scripts/combat-leaves-2.mjs";
import { parseStrikePlusAbility } from "../scripts/npc-strike-shapes.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

// #2379 Task 3: Frightful Strike (Hamatula) and Exquisite Pain (Eremite), the two Strike-hit triggers, through the real Strike seam
// (rollAndApplyStrike -> finishOwnDamage -> emitOwnEvent) with the REAL pf2e 8.7.2 item text and the shipped table.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-strike-save-slice.json").entries;
const TABLE = validateStrikeSaveTable(load("data/npc-strike-save-abilities.json")).entries;
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];

function itemOf(actor, name) {
  const f = slice.find((e) => e.actor === actor && e.name === name);
  const item = structuredClone(f.item);
  return { ...item, id: `item-${name}`, uuid: `Item.${name}`, slug: null, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}) };
}
function creature({ id, gx, gy, disposition, items = [], saveOutcome = "failure" }) {
  const c = makeCombatant({ id, gx, gy, disposition });
  const a = c.actor;
  a.uuid = `Actor.${id}`;
  a.items = items;
  a.system.attributes.hp = { value: 60, max: 100, temp: 0 };
  a.applyDamage = vi.fn(async ({ damage }) => { a.system.attributes.hp.value -= typeof damage === "number" ? damage : (damage.total ?? 0); });
  a.conditions = [];
  a.getCondition = () => null;
  a.increaseCondition = vi.fn(async () => {});
  const save = { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(saveOutcome) })) };
  a.saves = { fortitude: save, reflex: save, will: save };
  c.toggleDefeated = vi.fn(async () => { c.isDefeated = !c.isDefeated; });
  c.parent = null;
  return c;
}
const dmg = (total) => ({ total, instances: [{ type: "piercing" }], alter: async (m) => dmg(total * m) });
function strike(slug, outcome, damage, { range = null } = {}) {
  const weapon = makeWeapon({ id: `w-${slug}`, slug });
  if (range) weapon.system.range = range;
  const s = makeStrike(weapon);
  for (const v of s.variants) v.roll = vi.fn(async () => { game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [{ total: 25, dice: [{ faces: 20, results: [{ result: 12, active: true }] }] }] }); });
  s.damage = vi.fn(async () => damage);
  s.critical = vi.fn(async () => damage);
  return s;
}
function board({ actor, name, slug, outcome = "success", damage = dmg(7), save = "failure", range = null }) {
  const item = itemOf(actor, name);
  const npc = creature({ id: "npc", gx: 1, gy: 1, disposition: -1, items: [item] });
  const foe = creature({ id: "foe", gx: 2, gy: 1, disposition: 1, saveOutcome: save });
  const combat = makeCombat(npc, [foe], { picks: {} });
  for (const c of [npc, foe]) c.parent = c.combat = combat;
  npc.actor.system.actions = [strike(slug, outcome, damage, { range })];
  return { item, npc, foe, combat };
}
const conds = (foe) => foe.actor.increaseCondition.mock.calls.map(([slug, o]) => [slug, o?.value ?? null]);

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class {} };
  globalThis.foundry.utils.escapeHTML = (s) => s;
  globalThis.game.time = { worldTime: 1000 };
  setStrikeSaveTable(TABLE);
});
afterEach(() => setStrikeSaveTable(null));

describe("Frightful Strike (Hamatula)", () => {
  it.each([["failure", [["frightened", 2]]], ["criticalFailure", [["frightened", 3]]], ["success", []], ["criticalSuccess", []]])(
    "a barb hit that dealt damage: Will DC 27, %s -> %j, and the foe is immune for 24 hours whatever the result",
    async (save, expected) => {
      const b = board({ actor: "Hamatula", name: "Frightful Strike", slug: "barb", save });
      await rollAndApplyStrike(b.combat, b.npc, b.foe);
      expect(b.foe.actor.saves.will.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 27 } }));
      expect(conds(b.foe)).toEqual(expected);
      expect(getNpcAbilityImmunityUntil(b.combat, b.item.id, "foe")).toBe(1000 + 86400);
      expect(b.item.toMessage).toHaveBeenCalledTimes(1);
      expect(getReactionUsed(b.combat, "npc", b.combat.round)).toBeFalsy();
    },
  );
  it("a Strike with another limb does not offer it", async () => {
    const b = board({ actor: "Hamatula", name: "Frightful Strike", slug: "claw" });
    await rollAndApplyStrike(b.combat, b.npc, b.foe);
    expect(b.foe.actor.saves.will.roll).not.toHaveBeenCalled();
  });
  it("a miss does not offer it", async () => {
    const b = board({ actor: "Hamatula", name: "Frightful Strike", slug: "barb", outcome: "failure" });
    await rollAndApplyStrike(b.combat, b.npc, b.foe);
    expect(b.foe.actor.saves.will.roll).not.toHaveBeenCalled();
  });
  it("an immune foe takes the Strike but makes no second save, and the immunity ends after 24 hours", async () => {
    const b = board({ actor: "Hamatula", name: "Frightful Strike", slug: "barb" });
    await setNpcAbilityImmunityUntil(b.combat, b.item.id, "foe", 1000 + 3600);
    await rollAndApplyStrike(b.combat, b.npc, b.foe);
    expect(b.foe.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(b.item.toMessage).not.toHaveBeenCalled();
    globalThis.game.time.worldTime = 1000 + 3601;
    await rollAndApplyStrike(b.combat, b.npc, b.foe);
    expect(b.foe.actor.saves.will.roll).toHaveBeenCalledTimes(1);
  });
  it("KNOWN LIMIT: a hit that dealt no damage is not offered (the ownStrikeHit contract needs damage dealt; the text says on a hit)", async () => {
    const b = board({ actor: "Hamatula", name: "Frightful Strike", slug: "barb", damage: dmg(0) });
    await rollAndApplyStrike(b.combat, b.npc, b.foe);
    expect(b.foe.actor.saves.will.roll).not.toHaveBeenCalled();
  });
  it("a foe that died of the hit makes no save", async () => {
    const b = board({ actor: "Hamatula", name: "Frightful Strike", slug: "barb", damage: dmg(80) });
    b.foe.actor.system.attributes.hp.value = 5;
    await rollAndApplyStrike(b.combat, b.npc, b.foe);
    expect(b.foe.actor.saves.will.roll).not.toHaveBeenCalled();
  });
});

describe("Exquisite Pain (Eremite)", () => {
  it.each([["failure", [["stunned", 2]]], ["criticalFailure", [["stunned", 4]]], ["success", []]])(
    "a melee hit: Fortitude DC 40, %s -> %j",
    async (save, expected) => {
      const b = board({ actor: "Eremite", name: "Exquisite Pain", slug: "fist", save });
      await rollAndApplyStrike(b.combat, b.npc, b.foe);
      expect(b.foe.actor.saves.fortitude.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 40 } }));
      expect(conds(b.foe)).toEqual(expected);
      expect(getReactionUsed(b.combat, "npc", b.combat.round)).toBeFalsy();
    },
  );
  it("only a critical success makes the foe immune for 24 hours", async () => {
    const crit = board({ actor: "Eremite", name: "Exquisite Pain", slug: "fist", save: "criticalSuccess" });
    await rollAndApplyStrike(crit.combat, crit.npc, crit.foe);
    expect(getNpcAbilityImmunityUntil(crit.combat, crit.item.id, "foe")).toBe(1000 + 86400);
    for (const save of ["success", "failure", "criticalFailure"]) {
      const b = board({ actor: "Eremite", name: "Exquisite Pain", slug: "fist", save });
      await rollAndApplyStrike(b.combat, b.npc, b.foe);
      expect(getNpcAbilityImmunityUntil(b.combat, b.item.id, "foe")).toBe(0);
    }
  });
  it("a critically succeeding foe is not saved against again within 24 hours", async () => {
    const b = board({ actor: "Eremite", name: "Exquisite Pain", slug: "fist", save: "criticalSuccess" });
    await rollAndApplyStrike(b.combat, b.npc, b.foe);
    await rollAndApplyStrike(b.combat, b.npc, b.foe);
    expect(b.foe.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
  });
  it("a ranged Strike (a finite range increment) does not offer it", async () => {
    const b = board({ actor: "Eremite", name: "Exquisite Pain", slug: "dart", range: 30 });
    await rollAndApplyStrike(b.combat, b.npc, b.foe);
    expect(b.foe.actor.saves.fortitude.roll).not.toHaveBeenCalled();
  });
});

describe("the two triggers are riders, never offered as active Strike-plus abilities", () => {
  it.each([["Hamatula", "Frightful Strike"], ["Eremite", "Exquisite Pain"]])("%s's %s parses to no Strike-plus shape", (actor, name) => {
    expect(parseStrikePlusAbility(itemOf(actor, name))).toBeNull();
  });
});

describe("executeStrikeSaveRider failure handling", () => {
  const entry = TABLE.find((e) => e.name === "Exquisite Pain");
  const make = (over = {}) => {
    const item = itemOf("Eremite", "Exquisite Pain");
    const reactor = { id: "r", name: "Eremite", isDefeated: false, actor: { system: { attributes: { hp: { value: 5 } } } } };
    const target = { id: "t", name: "Foe", isDefeated: false, actor: { system: { attributes: { hp: { value: 5 } } } } };
    const deps = { rollSave: vi.fn(async () => "failure"), applyDegree: vi.fn(async () => "Stunned 2"), getImmunityUntil: () => 0, worldTime: 0, postUsage: vi.fn(async () => {}), ...over };
    return { args: { combat: {}, reactor, target, item, entry }, deps };
  };
  it("a save that returns nothing is not performed and posts no card", async () => {
    const { executeStrikeSaveRider } = await import("../scripts/npc-trigger-abilities.mjs");
    const { args, deps } = make({ rollSave: vi.fn(async () => null) });
    expect((await executeStrikeSaveRider(args, deps)).performed).toBe(false);
    expect(deps.postUsage).not.toHaveBeenCalled();
  });
  it("a throwing applyDegree is reported to the GM and the save still stands", async () => {
    const { executeStrikeSaveRider } = await import("../scripts/npc-trigger-abilities.mjs");
    const { args, deps } = make({ applyDegree: vi.fn(async () => { throw new Error("boom"); }) });
    const r = await executeStrikeSaveRider(args, deps);
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/apply it by hand/);
    expect(deps.postUsage).toHaveBeenCalledTimes(1);
  });
  it("the card text names the save, the DC and the applied condition", async () => {
    const { executeStrikeSaveRider } = await import("../scripts/npc-trigger-abilities.mjs");
    const { args, deps } = make();
    expect((await executeStrikeSaveRider(args, deps)).text).toBe("Foe fails the fortitude save (DC 40): Stunned 2");
  });
});
