import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import Ajv from "ajv";
import { validateGrabSaveTable, grabSaveEntryFor, grabSaveTargets, describeGrabSaveOffer, BLOOD_DRAIN_LEFT_OUT } from "../scripts/npc-grab-save.mjs";
import { applyBloodDrain } from "../scripts/npc-blood-drain-apply.mjs";
import { swarmItem, hashOfItem } from "./helpers/swarm-pack.mjs";

// #2799: the Mandragora Swarm's Blood Drain: a reviewed `bloodDrain` entry whose requirement is the swarm's own Swarming Bites (never offered on
// its own; the Swarming Bites executor fires it once per damaged enemy). Pinned against the REAL pf2e 8.7.2 item.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-grab-save-abilities.json");
const schema = load("data/schema/npc-grab-save-abilities.schema.json");
const { entries, problems } = validateGrabSaveTable(raw);
const HASH = "0bdff90c779d95";
const entry = () => entries.find((e) => e.descriptionHash === HASH);
const item = () => swarmItem("Mandragora Swarm", "Blood Drain");

describe("the entry", () => {
  it("validates against the schema and the runtime validator, and is a no-save 9d6 untyped drain with temp HP for demon/fey/sorcerer and Drained 2 until healed", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(hashOfItem(item())).toBe(HASH);
    expect(entry()).toMatchObject({
      ability: "bloodDrain", name: "Blood Drain", requires: "swarmingBites", damage: { formula: "9d6", type: "untyped" },
      tempHp: { when: "targetTraits", traits: ["demon", "fey", "sorcerer"] }, untilHealed: { conditionSlug: "drained", value: 2 },
    });
    expect(entry()).not.toHaveProperty("save");
    expect(entry()).not.toHaveProperty("dc");
    expect(entry().fixture).toEqual({ name: "Blood Drain", descriptionHash: HASH });
  });
  it("matches the real item through the real matcher; a changed die, a changed word or a Fortitude check drops it", () => {
    expect(grabSaveEntryFor(item(), entries)?.descriptionHash).toBe(HASH);
    const text = item().system.description.value;
    const withText = (t) => ({ ...item(), system: { ...item().system, description: { value: t } } });
    expect(grabSaveEntryFor(withText(text.replace("9d6", "8d6")), entries)).toBeNull();
    expect(grabSaveEntryFor(withText(text.replace("drains", "drained")), entries)).toBeNull();
  });
  it("is no longer left out, and is never offered on its own: it has no candidate target, whoever is in reach, held or adjacent", () => {
    expect(BLOOD_DRAIN_LEFT_OUT.some((x) => x.hash === HASH)).toBe(false);
    const swarm = { id: "s", actor: {}, token: {} };
    const pool = [{ id: "v", actor: {}, isDefeated: false }];
    const deps = { heldIds: () => ["v"], hasCondition: () => true, inReach: () => true, adjacent: () => true, lastStrikeTarget: () => "v", alreadyDrained: () => false, isLiving: () => true, hasBlood: () => true };
    expect(grabSaveTargets({ combatant: swarm, entry: entry(), pool, deps })).toEqual([]);
  });
  it("its offer line (if ever shown) names the 9d6 and Drained 2 until healed", () => {
    expect(describeGrabSaveOffer(entry(), "Aria")).toMatch(/9d6 untyped/);
    expect(describeGrabSaveOffer(entry(), "Aria")).toMatch(/Drained 2/);
  });
  it("the validator drops a swarmingBites entry that has a save, a lastStrike or an until-healed of 1 (the text has none of them)", () => {
    const good = () => structuredClone(raw.entries.find((e) => e.descriptionHash === HASH));
    for (const [label, patch] of [["a save", { save: "fortitude", dc: 20 }], ["a lastStrike", { lastStrike: { limb: "jaws" } }], ["a quickenedMinute", { quickenedMinute: { restrictTo: ["strike", "stride"], minutes: 1 } }]]) {
      const bad = { ...good(), ...patch };
      expect(validateGrabSaveTable({ version: 1, entries: [bad] }).entries, label).toEqual([]);
    }
  });
});

describe("applying it (the real bloodDrain apply)", () => {
  const run = async ({ dealt = 30, traits = [], cls = null, shape = "set" } = {}) => {
    const calls = { temp: [], until: [] };
    const actor = { type: "npc", class: cls ? { slug: cls } : undefined, system: { attributes: { hp: { value: 50, max: 100, temp: 0 }, immunities: [] }, traits: { value: traits } }, attributes: { immunities: [] } };
    if (shape === "set") actor.traits = new Set(traits);
    const deps = {
      rollDamage: vi.fn(async () => ({ total: dealt })),
      applyDamage: vi.fn(async () => ({ dealt })),
      applyUntilHealed: vi.fn(async (_t, value) => { calls.until.push(value); return "applied"; }),
      targetHasTrait: (a, t) => (a.traits ? a.traits.has(t) : a.system.traits.value.includes(t)) || (t === "sorcerer" && a.class?.slug === "sorcerer"),
      grantTempHp: vi.fn(async (n) => { calls.temp.push(n); }),
      heal: vi.fn(), applyCondition: vi.fn(),
    };
    const result = await applyBloodDrain({ combatant: { name: "Swarm", actor: { system: { attributes: { hp: { value: 1, max: 9 } } } } }, item: { name: "Blood Drain" }, entry: entry(), target: { id: "v", name: "Victim", actor } }, deps);
    return { result, calls, deps };
  };
  it.each([["demon"], ["fey"]])("a %s victim: 9d6 untyped, no save, temp HP equal to the damage dealt, Drained 2 until healed (live Set and compendium Array traits)", async (trait) => {
    for (const shape of ["set", "array"]) {
      const { result, calls, deps } = await run({ dealt: 31, traits: [trait], shape });
      expect(deps.rollDamage).toHaveBeenCalledWith("9d6", "untyped");
      expect(calls.temp).toEqual([31]);
      expect(calls.until).toEqual([2]);
      expect(result.performed).toBe(true);
    }
  });
  it("a sorcerer player character (class slug, not a trait) gets the temp HP too", async () => {
    expect((await run({ dealt: 20, cls: "sorcerer" })).calls.temp).toEqual([20]);
  });
  it("any other victim: no temporary HP, but still Drained 2 until healed", async () => {
    const { calls } = await run({ dealt: 20, traits: ["humanoid"] });
    expect(calls.temp).toEqual([]);
    expect(calls.until).toEqual([2]);
  });
  it("a hit that dealt no damage drains nothing and gives nothing", async () => {
    const { calls } = await run({ dealt: 0, traits: ["demon"] });
    expect(calls.temp).toEqual([]);
    expect(calls.until).toEqual([]);
  });
});
