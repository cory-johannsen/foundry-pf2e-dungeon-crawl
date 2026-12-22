import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import Ajv from "ajv";
import { validateGrabSaveTable, grabSaveEntryFor, grabSaveTargets, describeGrabSaveOffer, ABILITIES } from "../scripts/npc-grab-save.mjs";
import { applyGrabSave } from "../scripts/npc-grab-save-apply.mjs";
import { PERSISTENT_SIPHON_ABILITY, siphonMatches, siphonProblems, siphonTargets, applyPersistentSiphon, woundThiefEffectSource } from "../scripts/persistent-siphon.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #3600: the Bloodlash Bush's Blood Siphon (fall-of-plaguestone) and the Hārakasura's Wound Thief (pathfinder-monster-core-2) as reviewed grab-save-table entries.
// The real items from the pack; targets in the live shape (a persistent-damage condition item with system.persistent.damageType; traits as a Set on actor.traits).
const data = checkPf2eDataDir();
if (!data.ok) throw new Error(data.reason);
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-grab-save-abilities.json");
const schema = load("data/schema/npc-grab-save-abilities.schema.json");
const { entries, problems } = validateGrabSaveTable(raw);
const pack = (file, name) => structuredClone(JSON.parse(readFileSync(`${data.packsDir}/${file}`, "utf8")).items.find((i) => i.name === name));
const bushItem = () => pack("fall-of-plaguestone/bloodlash-bush.json", "Blood Siphon");
const thiefItem = () => pack("pathfinder-monster-core-2/hārakasura.json", "Wound Thief");
const ENTRY = (kind) => entries.find((e) => e.ability === PERSISTENT_SIPHON_ABILITY && e.siphonKind === kind);
const bleed = (type = "bleed") => ({ id: "pd", slug: "persistent-damage", type: "condition", system: { slug: "persistent-damage", persistent: { damageType: type, formula: "1d6" } } });
const victim = (id = "v1", { persistent = "bleed", defeated = false } = {}) => ({ id, name: id, isDefeated: defeated, actor: { id, name: id, itemTypes: { condition: persistent ? [bleed(persistent)] : [] }, system: { attributes: { hp: { value: 20, max: 20 } } } } });
const user = (traits = ["unholy"], hp = { value: 10, max: 30 }) => ({ id: "u", name: "Harakasura", actor: { traits: new Set(traits), system: { attributes: { hp }, traits: { value: traits } } } });

describe("the entries", () => {
  it("are in the shipped table: valid against the schema and the validator, pinned to the pack texts' hashes", () => {
    expect(ABILITIES).toContain(PERSISTENT_SIPHON_ABILITY);
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(descriptionHash(bushItem().system.description.value)).toBe("10b2c0522f9ca7");
    expect(descriptionHash(thiefItem().system.description.value)).toBe("03615945d45510");
    expect(ENTRY("bloodSiphon")).toMatchObject({ dc: 17, save: "reflex", rangeFeet: 20, healMultiplier: 2, persistentType: "bleed", variant: { cost: 2 } });
    expect(ENTRY("woundThief")).toMatchObject({ userTrait: "unholy", persistentType: "bleed", variant: { cost: 1 } });
    expect(grabSaveEntryFor(bushItem(), entries)).toBe(ENTRY("bloodSiphon"));
    expect(grabSaveEntryFor(thiefItem(), entries)).toBe(ENTRY("woundThief"));
  });
  it("a changed text, DC, cost or name drops it (fails closed); the vampiric mist's Blood Siphon is not matched", () => {
    const item = bushItem();
    const text = item.system.description.value;
    const swap = (it, t) => ({ ...it, system: { ...it.system, description: { value: t } } });
    expect(grabSaveEntryFor(swap(item, text.replace("dc:17", "dc:18")), entries)).toBeNull();
    expect(grabSaveEntryFor(swap(item, text.replace("|basic", "")), entries)).toBeNull();
    expect(grabSaveEntryFor({ ...item, system: { ...item.system, actions: { value: 1 } } }, entries)).toBeNull();
    expect(grabSaveEntryFor({ ...item, name: "Blood Sip" }, entries)).toBeNull();
    expect(siphonMatches(item, ENTRY("bloodSiphon"))).toBe(true);
    expect(siphonMatches(item, ENTRY("woundThief"))).toBe(false); // a Check where Wound Thief has none
    expect(siphonMatches(swap(thiefItem(), "<p>x @Check[reflex|dc:17|basic]</p>"), ENTRY("woundThief"))).toBe(false);
    expect(siphonMatches(swap(item, `${text} @Damage[1d6[bleed]]`), ENTRY("bloodSiphon"))).toBe(false);
    expect(siphonMatches(swap(item, text.replace("dc:17", "dc:18")), ENTRY("bloodSiphon"))).toBe(false);
    expect(siphonMatches(swap(item, text.replace("|basic", "")), ENTRY("bloodSiphon"))).toBe(false);
    expect(siphonMatches(swap(item, text.replace("reflex", "fortitude")), ENTRY("bloodSiphon"))).toBe(false);
    expect(siphonMatches(swap(item, `${text} @Check[will|dc:17|basic]`), ENTRY("bloodSiphon"))).toBe(false);
    expect(siphonMatches({ ...item, system: { ...item.system, actions: { value: 1 } } }, ENTRY("bloodSiphon"))).toBe(false);
    expect(siphonMatches(null, ENTRY("bloodSiphon"))).toBe(false);
    expect(siphonMatches(item, null)).toBe(false);
    expect(siphonMatches(thiefItem(), ENTRY("woundThief"))).toBe(true);
    const mist = pack("pathfinder-bestiary-2/vampiric-mist.json", "Blood Siphon");
    expect(grabSaveEntryFor(mist, entries)).toBeNull();
  });
  it("the validator rejects malformed entries", () => {
    const good = ENTRY("bloodSiphon");
    expect(siphonProblems(good)).toEqual([]);
    expect(siphonProblems(null)).toHaveLength(1);
    expect(siphonProblems({ ...good, siphonKind: "x" }).join()).toMatch(/siphonKind/);
    expect(siphonProblems({ ...good, save: "will" }).join()).toMatch(/reflex/);
    expect(siphonProblems({ ...good, dc: 0 }).join()).toMatch(/dc/);
    expect(siphonProblems({ ...good, rangeFeet: undefined }).join()).toMatch(/rangeFeet/);
    expect(siphonProblems({ ...good, healMultiplier: undefined }).join()).toMatch(/healMultiplier/);
    expect(siphonProblems({ ...good, userTrait: "unholy" }).join()).toMatch(/userTrait/);
    expect(siphonProblems({ ...good, extra: 1 }).join()).toMatch(/unknown field/);
    expect(siphonProblems({ ...good, descriptionHash: "zz" }).join()).toMatch(/descriptionHash/);
    expect(siphonProblems({ ...good, variant: { cost: 5 } }).join()).toMatch(/variant/);
    expect(siphonProblems({ ...good, fixture: { name: "x", descriptionHash: good.descriptionHash } }).join()).toMatch(/fixture/);
    const thief = ENTRY("woundThief");
    expect(siphonProblems(thief)).toEqual([]);
    expect(siphonProblems({ ...thief, userTrait: undefined }).join()).toMatch(/userTrait/);
    expect(siphonProblems({ ...thief, dc: 17 }).join()).toMatch(/no dc/);
  });
});

describe("targets", () => {
  const deps = (over = {}) => ({ withinFeet: () => true, lineOfSight: () => true, adjacent: () => true, ...over });
  const targets = (kind, pool, over = {}, u = user()) => siphonTargets({ combatant: u, entry: ENTRY(kind), pool, deps: deps(over) }).map((t) => t.id);
  it("Blood Siphon: a bleeding creature within 20 feet in line of sight", () => {
    expect(targets("bloodSiphon", [victim("a"), victim("b", { persistent: null }), victim("c", { persistent: "fire" }), victim("d", { defeated: true })])).toEqual(["a"]);
    const withinFeet = vi.fn(() => true);
    targets("bloodSiphon", [victim("a")], { withinFeet });
    expect(withinFeet.mock.calls[0][2]).toBe(20);
    expect(targets("bloodSiphon", [victim("a")], { withinFeet: () => false })).toEqual([]);
    expect(targets("bloodSiphon", [victim("a")], { lineOfSight: () => false })).toEqual([]);
    expect(targets("bloodSiphon", [victim("a")], { lineOfSight: () => { throw new Error("x"); } })).toEqual([]);
    expect(targets("bloodSiphon", [victim("a")], { withinFeet: undefined })).toEqual([]);
  });
  it("Wound Thief: an ADJACENT bleeding creature, and only for a user with the unholy trait", () => {
    expect(targets("woundThief", [victim("a")])).toEqual(["a"]);
    expect(targets("woundThief", [victim("a")], { adjacent: () => false })).toEqual([]);
    expect(targets("woundThief", [victim("a")], {}, user(["holy"]))).toEqual([]);
    expect(targets("woundThief", [victim("a")], {}, { id: "u", actor: { system: { traits: { value: ["unholy"] } } } })).toEqual(["a"]); // the compendium shape
    expect(targets("woundThief", [victim("a")], {}, { id: "u", actor: null })).toEqual([]);
  });
  it("a user is never its own target; bad inputs offer nothing", () => {
    const self = { ...victim("u") };
    expect(targets("woundThief", [self])).toEqual([]);
    expect(siphonTargets({ combatant: user(), entry: null, pool: [victim()], deps: deps() })).toEqual([]);
    expect(siphonTargets({ combatant: user(), entry: ENTRY("woundThief"), pool: null, deps: deps() })).toEqual([]);
  });
  it("dispatches through grabSaveTargets and describeGrabSaveOffer", () => {
    expect(grabSaveTargets({ combatant: user(), entry: ENTRY("woundThief"), pool: [victim("a")], deps: deps() }).map((t) => t.id)).toEqual(["a"]);
    expect(describeGrabSaveOffer(ENTRY("bloodSiphon"), "v1")).toMatch(/basic Reflex DC 17.*2 times the damage dealt/);
    expect(describeGrabSaveOffer(ENTRY("woundThief"), "v1")).toMatch(/adjacent.*temporary Hit Points until the start of its next turn/);
  });
});

describe("Blood Siphon, executed", () => {
  const run = (outcome, { amount = 6, taken = null, hp = { value: 10, max: 30 }, over = {}, t = victim("v1") } = {}) => {
    const d = {
      persistentAmount: vi.fn(() => amount),
      rollSave: vi.fn(async () => (outcome ? { outcome } : null)),
      applyPersistentAmount: vi.fn(async (_v, { amount: a, multiplier }) => ({ taken: taken ?? a * multiplier })),
      heal: vi.fn(async (n) => ({ performed: true, healed: n })),
      ...over,
    };
    return applyGrabSave({ combatant: user([], hp), item: { name: "Blood Siphon", system: { traits: { value: [] } } }, entry: ENTRY("bloodSiphon"), target: t }, d).then((r) => ({ r, d }));
  };
  it.each([["criticalFailure", 12, 24], ["failure", 6, 12], ["success", 3, 6]])("%s: the victim takes %i, the bush regains double (%i)", async (outcome, dealt, healed) => {
    const { r, d } = await run(outcome, { hp: { value: 1, max: 100 } });
    expect(d.applyPersistentAmount).toHaveBeenCalledWith(expect.anything(), { type: "bleed", amount: 6, multiplier: dealt / 6 });
    expect(d.heal).toHaveBeenCalledWith(healed);
    expect(r).toMatchObject({ performed: true, tone: "success" });
    expect(d.rollSave).toHaveBeenCalledWith(17, expect.objectContaining({ save: "reflex" }));
  });
  it("a critical success takes and heals nothing", async () => {
    const { r, d } = await run("criticalSuccess");
    expect(d.applyPersistentAmount).not.toHaveBeenCalled();
    expect(d.heal).not.toHaveBeenCalled();
    expect(r.performed).toBe(true);
  });
  it("healing is capped at the bush's missing Hit Points; none missing heals nothing", async () => {
    expect((await run("failure", { hp: { value: 25, max: 30 } })).d.heal).toHaveBeenCalledWith(5);
    expect((await run("failure", { hp: { value: 30, max: 30 } })).d.heal).not.toHaveBeenCalled();
  });
  it("a creature that no longer bleeds, a zero amount or an unrolled save is not performed", async () => {
    expect((await run("failure", { t: victim("v1", { persistent: null }) })).r.performed).toBe(false);
    expect((await run("failure", { amount: 0 })).r.performed).toBe(false);
    expect((await run(null)).r.performed).toBe(false);
  });
  it("resistance: the bush regains double what was DEALT, not what was rolled; zero dealt heals nothing", async () => {
    const { d } = await run("failure", { taken: 2 });
    expect(d.heal).toHaveBeenCalledWith(4);
    expect((await run("failure", { taken: 0 })).d.heal).not.toHaveBeenCalled();
  });
  it("failures become GM notes, never a throw", async () => {
    const dmg = await run("failure", { over: { applyPersistentAmount: vi.fn(async () => { throw new Error("boom"); }) } });
    expect(dmg.r.gmNote).toMatch(/could not be applied.*by hand/);
    expect(dmg.d.heal).not.toHaveBeenCalled();
    const heal = await run("failure", { over: { heal: vi.fn(async () => { throw new Error("nope"); }) } });
    expect(heal.r.gmNote).toMatch(/healing failed/);
    const noHeal = await run("failure", { over: { heal: vi.fn(async () => ({ performed: false })) } });
    expect(noHeal.r.gmNote).toMatch(/could not apply/);
    const unread = await run("failure", { over: { applyPersistentAmount: vi.fn(async () => ({})) } });
    expect(unread.r.gmNote).toMatch(/could not be read/);
    const noHp = await run("failure", { hp: {} });
    expect(noHp.r.gmNote).toMatch(/HP could not be read/);
    const outer = await run("failure", { over: { persistentAmount: () => { throw new Error("x"); } } });
    expect(outer.r.gmNote).toMatch(/failed/);
  });
});

describe("Wound Thief, executed", () => {
  const run = ({ now = { ticks: [{ type: "bleed", formula: "1d6", taken: 5 }], total: 5 }, over = {}, u = user() } = {}) => {
    const d = { applyPersistentNow: vi.fn(async () => now), createEffect: vi.fn(async () => []), grantTempHp: vi.fn(async () => {}), ...over };
    return applyGrabSave({ combatant: u, item: { name: "Wound Thief" }, entry: ENTRY("woundThief"), target: victim("v1") }, d).then((r) => ({ r, d }));
  };
  it("the target takes its persistent bleed now and the hārakasura gains temporary Hit Points equal to the damage taken until the start of its next turn", async () => {
    const { r, d } = await run({ now: { ticks: [{ type: "bleed", formula: "2d6", taken: 7 }], total: 7 } });
    expect(d.applyPersistentNow).toHaveBeenCalledWith(expect.anything(), { types: ["bleed"] });
    expect(d.grantTempHp).toHaveBeenCalledWith(7);
    const [, source] = d.createEffect.mock.calls[0];
    expect(source.system.rules).toEqual([{ key: "TempHP", value: 7 }]);
    expect(source.system.duration).toMatchObject({ unit: "rounds", expiry: "turn-start" });
    expect(source.flags["pf2e-dungeon-crawl"]).toMatchObject({ agentSelfEffect: true, endsWithCombat: true }); // a round-counted effect is swept at combat end (#2878)
    expect(r).toMatchObject({ performed: true, tone: "success" });
    expect(r.gmNote).toBeUndefined();
  });
  it("damage resisted to nothing gives no temporary Hit Points; a non-unholy user does nothing; a creature that stopped bleeding does nothing", async () => {
    const none = await run({ now: { ticks: [{ type: "bleed", formula: "1d6", taken: 0 }], total: 0 } });
    expect(none.d.grantTempHp).not.toHaveBeenCalled();
    const holy = await run({ u: user(["holy"]) });
    expect(holy.r.performed).toBe(false);
    expect(holy.d.applyPersistentNow).not.toHaveBeenCalled();
    const gone = await applyGrabSave({ combatant: user(), item: { name: "Wound Thief" }, entry: ENTRY("woundThief"), target: victim("v1", { persistent: null }) }, { applyPersistentNow: vi.fn() });
    expect(gone.performed).toBe(false);
  });
  it("failures become GM notes, never a throw", async () => {
    const tick = await run({ over: { applyPersistentNow: vi.fn(async () => { throw new Error("boom"); }) } });
    expect(tick.r.gmNote).toMatch(/could not be applied/);
    expect(tick.d.grantTempHp).not.toHaveBeenCalled();
    const empty = await run({ now: { ticks: [], total: 0 } });
    expect(empty.r.gmNote).toMatch(/could not be applied/);
    const eff = await run({ over: { createEffect: vi.fn(async () => { throw new Error("x"); }) } });
    expect(eff.r.gmNote).toMatch(/will not end on their own/);
    expect(eff.d.grantTempHp).toHaveBeenCalledWith(5);
    const temp = await run({ over: { grantTempHp: vi.fn(async () => { throw new Error("x"); }) } });
    expect(temp.r.gmNote).toMatch(/could not apply 5 temporary Hit Points/);
  });
  it("a defeated or missing target is not performed; the effect source carries the system's TempHP rule", async () => {
    expect(await applyPersistentSiphon({ target: null, entry: ENTRY("woundThief") }, {})).toEqual({ performed: false });
    expect(await applyPersistentSiphon({ target: { ...victim("v1"), isDefeated: true }, entry: ENTRY("woundThief") }, {})).toEqual({ performed: false });
    expect(woundThiefEffectSource({ name: "H", abilityName: "Wound Thief", amount: 7 }).system.rules[0]).toEqual({ key: "TempHP", value: 7 });
  });
});
