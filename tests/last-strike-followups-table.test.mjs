import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import Ajv from "ajv";
import { validateGrabSaveTable, grabSaveEntryFor, grabSaveTargets, describeGrabSaveOffer } from "../scripts/npc-grab-save.mjs";
import { lastStrikeTargetId } from "../scripts/blood-target.mjs";
import { targetHasTrait, isLivingActor } from "../scripts/npc-blood-drain-apply.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { lastStrikePackItems } from "./helpers/last-strike-pack.mjs";

// #2792, #2794, #2795: the Blood Draw, Devour and Taste Blood entries of the grab-save table (requires lastStrike, lastStrike { limb, damaged }), pinned per
// item by descriptionHash through the real validator, matcher and offer rule, in the compendium shape (the committed fixture) and the live shape.
// #2793 (Drain Dreams) is not here: the event-history table already runs it (#1688).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-grab-save-abilities.json");
const FIXTURE = load("tests/fixtures/npc-last-strike-followups-8.7.2.json");
const { entries, problems } = validateGrabSaveTable(raw);
const BLOOD_DRAW = "02de3ab5aec4a7", DRAIN_DREAMS = "1e2785f612dddc", DEVOUR = "17cf6b941ccb39", TASTE_BLOOD = "1ea65443a0693e";
const mine = entries.filter((e) => e.ability === "lastStrikeFollowup");
const entryOf = (hash) => mine.find((e) => e.descriptionHash === hash);
const itemOf = (hash) => { const f = FIXTURE.items.find((i) => i.hash === hash); return { type: f.type, name: f.name, system: structuredClone(f.system) }; };
const run = (e) => validateGrabSaveTable({ version: 1, entries: [e] }).problems.join("|");

describe("the three entries", () => {
  it("the table validates against its schema and the runtime validator, and holds exactly Blood Draw, Devour and Taste Blood", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(load("data/schema/npc-grab-save-abilities.schema.json"));
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(mine.map((e) => e.descriptionHash).sort()).toEqual([BLOOD_DRAW, DEVOUR, TASTE_BLOOD].sort());
    for (const e of mine) {
      expect(e.fixture).toEqual({ name: e.name, descriptionHash: e.descriptionHash });
      expect(e.requires).toBe("lastStrike");
      expect(e.limitations.join(" "), e.key).toMatch(/dealtDamage|recorded/);
    }
  });
  it("the committed fixture holds the pack texts at the hashes the plan printed", () => {
    expect(FIXTURE.items.map((i) => [i.name, i.hash])).toEqual([["Blood Draw", BLOOD_DRAW], ["Drain Dreams", DRAIN_DREAMS], ["Devour", DEVOUR], ["Taste Blood", TASTE_BLOOD]]);
  });
  it.each([
    [BLOOD_DRAW, "Blood Draw", { limb: "proboscis", damaged: false }, "bloodDraw"],
    [DEVOUR, "Devour", { limb: "jaws", damaged: false }, "devour"],
    [TASTE_BLOOD, "Taste Blood", { limb: "fangs", damaged: true }, "tasteBlood"],
  ])("%s %s: its real item matches exactly this entry with the right limb and damage rule", (hash, name, lastStrike, kind) => {
    const found = grabSaveEntryFor(itemOf(hash), entries);
    expect(found).toMatchObject({ ability: "lastStrikeFollowup", name, lastStrike, requires: "lastStrike", followup: { kind } });
    expect(found).not.toHaveProperty("save");
    expect(found).not.toHaveProperty("damage");
  });
  it("the numbers: 1d4 (1d6 animal) bleed; 1d6 persistent bleed, +2 for 60 s; Fortitude DC 21, Drained 1, 5 temp HP for 10 minutes, 1-day immunity", () => {
    expect(entryOf(BLOOD_DRAW).followup.damage).toEqual({ formula: "1d4", animalFormula: "1d6", type: "bleed" });
    expect(entryOf(DEVOUR).followup).toMatchObject({ damage: { formula: "1d6", type: "bleed", persistent: true }, bonus: { skill: "intimidation", action: "demoralize", value: 2, seconds: 60 } });
    expect(entryOf(TASTE_BLOOD).followup).toMatchObject({ save: "fortitude", dc: 21, targetTraits: ["humanoid"], livingTarget: true, condition: { slug: "drained", value: 1 }, tempHp: { amount: 5, minutes: 10 }, immuneSeconds: 86400 });
  });
  it("Drain Dreams is not an entry here (the event-history table owns it, so it is not offered twice)", () => {
    expect(mine.map((e) => e.name)).not.toContain("Drain Dreams");
    expect(grabSaveEntryFor(itemOf(DRAIN_DREAMS), entries)).toBeNull();
    const history = load("data/npc-event-history-abilities.json").entries.filter((e) => e.descriptionHash === DRAIN_DREAMS);
    expect(history).toHaveLength(1);
  });
  it("a changed word, a changed number or another name drops the entry (a changed text disables its own row)", () => {
    const change = [
      [BLOOD_DRAW, "1d6[bleed]", "1d8[bleed]"], [BLOOD_DRAW, "last action was", "last two actions were"],
      [DEVOUR, "1d6[persistent,bleed]", "1d8[persistent,bleed]"], [DEVOUR, "for 1 minute", "for 1 hour"],
      [TASTE_BLOOD, "dc:21", "dc:25"], [TASTE_BLOOD, "10 minutes", "1 hour"],
    ];
    for (const [hash, from, to] of change) {
      const item = itemOf(hash);
      const text = item.system.description.value;
      expect(text, `${hash} ${from}`).toContain(from);
      expect(grabSaveEntryFor({ ...item, system: { ...item.system, description: { value: text.replace(from, to) } } }, entries), `${hash} ${from}`).toBeNull();
      expect(grabSaveEntryFor({ ...item, name: "Other" }, entries)).toBeNull();
    }
  });
  it("the matcher also checks the item's own enrichers (a hash-equal entry whose numbers differ from the text is dropped)", () => {
    const tampered = entries.map((e) => (e.descriptionHash === TASTE_BLOOD ? { ...e, followup: { ...e.followup, dc: 22 } } : e));
    expect(grabSaveEntryFor(itemOf(TASTE_BLOOD), tampered)).toBeNull();
    const t2 = entries.map((e) => (e.descriptionHash === BLOOD_DRAW ? { ...e, followup: { ...e.followup, damage: { ...e.followup.damage, animalFormula: "1d8" } } } : e));
    expect(grabSaveEntryFor(itemOf(BLOOD_DRAW), t2)).toBeNull();
  });
  it("the offer lines name the damage, the save, the condition, the temporary HP, the bonus and the immunity", () => {
    expect(describeGrabSaveOffer(entryOf(BLOOD_DRAW), "Hero")).toMatch(/Hero takes 1d4 bleed damage \(1d6 if it is an animal\).*successful proboscis Strike/);
    expect(describeGrabSaveOffer(entryOf(DEVOUR), "Hero")).toMatch(/Hero takes 1d6 persistent bleed damage.*\+2 to Demoralize it for 1 minute.*successful jaws Strike/);
    expect(describeGrabSaveOffer(entryOf(TASTE_BLOOD), "Hero")).toMatch(/Hero.*Fortitude DC 21.*Drained 1.*5 temporary Hit Points for 10 minutes.*immune to Taste Blood for 1 day.*fangs Strike that damaged/);
  });
});

describe("validation", () => {
  const good = (hash) => structuredClone(entryOf(hash));
  it("accepts the shipped shapes", () => { for (const e of mine) expect(run(e)).toBe(""); });
  it.each([
    ["no lastStrike.damaged", BLOOD_DRAW, (e) => { delete e.lastStrike.damaged; }],
    ["damaged not a boolean", BLOOD_DRAW, (e) => { e.lastStrike.damaged = "yes"; }],
    ["an unknown lastStrike field", BLOOD_DRAW, (e) => { e.lastStrike.extra = 1; }],
    ["requires something else", DEVOUR, (e) => { e.requires = "heldGrabbed"; }],
    ["an unknown followup kind", DEVOUR, (e) => { e.followup.kind = "bite"; }],
    ["a Blood Draw with a save", BLOOD_DRAW, (e) => { e.followup.save = "fortitude"; }],
    ["a Blood Draw animalFormula that is not dice", BLOOD_DRAW, (e) => { e.followup.damage.animalFormula = "lots"; }],
    ["a non-persistent Devour", DEVOUR, (e) => { e.followup.damage.persistent = false; }],
    ["a Devour bonus of 3", DEVOUR, (e) => { e.followup.bonus.value = 3; }],
    ["a Devour bonus of another skill", DEVOUR, (e) => { e.followup.bonus.skill = "deception"; }],
    ["a Taste Blood with no humanoid gate", TASTE_BLOOD, (e) => { e.followup.targetTraits = []; }],
    ["a Taste Blood with no living gate", TASTE_BLOOD, (e) => { delete e.followup.livingTarget; }],
    ["a Taste Blood save other than fortitude", TASTE_BLOOD, (e) => { e.followup.save = "will"; }],
    ["a Taste Blood with Drained 2", TASTE_BLOOD, (e) => { e.followup.condition.value = 2; }],
    ["a Taste Blood with no immunity", TASTE_BLOOD, (e) => { delete e.followup.immuneSeconds; }],
    ["a top-level damage", BLOOD_DRAW, (e) => { e.damage = { formula: "1d4", type: "bleed" }; }],
    ["no reviewer", DEVOUR, (e) => { delete e.reviewer; }],
    ["a fixture that differs", DEVOUR, (e) => { e.fixture.name = "Other"; }],
  ])("rejects %s", (_n, hash, mutate) => {
    const e = good(hash);
    mutate(e);
    expect(run(e)).not.toBe("");
  });
  it("damaged is only meaningful with lastStrike: a plain bloodDrain entry may not carry it", () => {
    const old = structuredClone(entries.find((e) => e.ability === "bloodDrain" && e.requires === "lastStrike"));
    expect(run(old)).toBe("");
    old.lastStrike.damaged = true;
    expect(run(old)).not.toBe("");
  });
});

describe("lastStrikeTargetId with the damaged rule", () => {
  const rec = (over = {}) => ({ type: "npcStrike", index: 1, strike: { hit: true, limb: "jaws", dealtDamage: true, damageTypes: ["piercing"], targetId: "pc", ...over } });
  it("returns the target of a hit with the limb; damaged also needs dealtDamage", () => {
    expect(lastStrikeTargetId(rec(), "jaws")).toBe("pc");
    expect(lastStrikeTargetId(rec({ dealtDamage: false }), "jaws")).toBe("pc");
    expect(lastStrikeTargetId(rec({ dealtDamage: false }), "jaws", { damaged: true })).toBeNull();
    expect(lastStrikeTargetId(rec(), "jaws", { damaged: true })).toBe("pc");
    expect(lastStrikeTargetId(rec({ hit: false, dealtDamage: false }), "jaws", { damaged: false })).toBeNull();
    expect(lastStrikeTargetId(rec({ limb: "claw" }), "jaws")).toBeNull();
    expect(lastStrikeTargetId({ type: "npcSelf", strike: null }, "jaws")).toBeNull();
    expect(lastStrikeTargetId(undefined, "jaws")).toBeNull();
  });
});

describe("the offer rule (grabSaveTargets) in the live shape", () => {
  // The live shape: a Set of traits on `actor.traits` (a compendium actor has the Array on system.traits.value only), a null actor, an Array of conditions.
  const live = (id, traits, { dead = false } = {}) => ({ id, isDefeated: dead, actor: { traits: new Set(traits), system: { traits: { value: [...traits] } }, conditions: [] } });
  const compendium = (id, traits) => ({ id, isDefeated: false, actor: { system: { traits: { value: traits } } } });
  const user = { id: "npc", actor: { id: "a" } };
  const deps = (over = {}) => ({ lastStrikeTarget: () => "pc", inReach: () => true, targetHasTrait, isLiving: isLivingActor, isImmune: () => false, ...over });
  const offered = (hash, pool, d = deps(), c = user) => grabSaveTargets({ combatant: c, entry: entryOf(hash), pool, deps: d }).map((t) => t.id);

  it("Blood Draw and Devour: offered only for the target of the last matching Strike", () => {
    for (const hash of [BLOOD_DRAW, DEVOUR]) {
      expect(offered(hash, [live("pc", ["human"]), live("other", ["human"])])).toEqual(["pc"]);
      expect(offered(hash, [live("other", ["human"])])).toEqual([]);
      expect(offered(hash, [live("pc", ["human"])], deps({ lastStrikeTarget: () => null }))).toEqual([]);
      expect(offered(hash, [live("pc", ["human"])], deps({ lastStrikeTarget: () => { throw new Error("x"); } }))).toEqual([]);
      expect(offered(hash, [live("pc", ["human"])], deps({ lastStrikeTarget: undefined }))).toEqual([]);
      expect(offered(hash, [live("pc", ["human"], { dead: true })])).toEqual([]);
      expect(offered(hash, [live("pc", ["human"])], deps({ inReach: () => false }))).toEqual([]);
      expect(offered(hash, [{ id: "pc", isDefeated: false, actor: null }])).toEqual([]);
    }
  });
  it("the Strike reader is asked with the entry (so it can read the right limb and the damage rule)", () => {
    const seen = [];
    offered(TASTE_BLOOD, [live("pc", ["human", "humanoid"])], deps({ lastStrikeTarget: (c, e) => { seen.push([e.lastStrike.limb, e.lastStrike.damaged]); return "pc"; } }));
    expect(seen).toEqual([["fangs", true]]);
  });
  it("Taste Blood needs a living humanoid (Set live shape and Array compendium shape), outside the 1-day immunity", () => {
    expect(offered(TASTE_BLOOD, [live("pc", ["human", "humanoid"])])).toEqual(["pc"]);
    expect(offered(TASTE_BLOOD, [compendium("pc", ["human", "humanoid"])])).toEqual(["pc"]);
    expect(offered(TASTE_BLOOD, [live("pc", ["beast", "animal"])])).toEqual([]); // not a humanoid
    expect(offered(TASTE_BLOOD, [live("pc", ["undead", "humanoid"])])).toEqual([]); // not living
    expect(offered(TASTE_BLOOD, [live("pc", ["construct", "humanoid"])])).toEqual([]);
    expect(offered(TASTE_BLOOD, [{ id: "pc", isDefeated: false, actor: {} }])).toEqual([]); // traits unreadable
    expect(offered(TASTE_BLOOD, [live("pc", ["humanoid"])], deps({ isImmune: () => true }))).toEqual([]);
    expect(offered(TASTE_BLOOD, [live("pc", ["humanoid"])], deps({ isImmune: undefined }))).toEqual([]); // unreadable immunity fails closed
    expect(offered(TASTE_BLOOD, [live("pc", ["humanoid"])], deps({ isImmune: () => { throw new Error("x"); } }))).toEqual([]);
  });
  it("Blood Draw and Devour do not read the traits or the immunity (an animal, a construct, an immune creature is still the target)", () => {
    expect(offered(BLOOD_DRAW, [live("pc", ["construct"])], deps({ isImmune: () => true }))).toEqual(["pc"]);
  });
});

describe("the packs", () => {
  it.skipIf(!checkPf2eDataDir().ok)("the fixture items are the packs' own texts and every pack Blood Draw / Devour / Taste Blood with this text is an entry", () => {
    const real = lastStrikePackItems();
    for (const f of FIXTURE.items) expect(real.find((r) => r.hash === f.hash && r.name === f.name)?.item.system.description.value, f.hash).toBe(f.system.description.value);
    for (const hash of [BLOOD_DRAW, DEVOUR, TASTE_BLOOD]) {
      const r = real.find((x) => x.hash === hash);
      expect(grabSaveEntryFor(r.item, entries)?.descriptionHash, `${r.name} (${r.actors})`).toBe(hash);
    }
    const flytraps = real.filter((r) => r.name === "Devour" && r.hash !== DEVOUR);
    expect(flytraps.length).toBeGreaterThan(0); // the Titanic Flytrap's Devour is a different text and is not an entry
    for (const r of flytraps) expect(grabSaveEntryFor(r.item, entries), `${r.name} (${r.actors})`).toBeNull();
    expect(real.find((r) => r.hash === DRAIN_DREAMS)).toBeTruthy();
  });
});
