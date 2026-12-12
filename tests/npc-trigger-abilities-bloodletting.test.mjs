import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import Ajv from "ajv";
import * as ta from "../scripts/npc-trigger-abilities.mjs";
import { REACTION_DEFS, REACTION_TRIGGERS } from "../scripts/npc-reactions.mjs";
import { ownEventGatesPass } from "../scripts/npc-own-event.mjs";

// #2088 Task 3: Bloodletting (Father Skinsaw). The persistent-damage message fields were confirmed from the pf2e 8.7.2
// system source (ConditionPF2e#onEndTurn posts `damage.clone().toMessage(...)` of a DamageRoll built with
// `evaluatePersistent: true` and the flavor `[persistent,<type>]`; ChatMessagePF2e#renderHTML reads the same pair:
// `rolls[0].options.evaluatePersistent` and `rolls[0].instances.find(i => i.persistent)?.type`).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const FIX = load("tests/fixtures/bloodletting-father-skinsaw.json");
const raw = load("data/npc-trigger-abilities.json");
const { entries, problems } = ta.validateTriggerTable(raw);
const entry = entries.find((e) => e.key === "bloodletting|father-skinsaw");
const MODULE_ID = "pf2e-dungeon-crawl";

/** A persistent-damage tick message as the system posts it: a DamageRoll with evaluatePersistent and typed instances. */
const tick = (instances, { evaluatePersistent = true, speaker = { scene: "s1", token: "tk1", actor: "act1" }, total } = {}) => ({
  speaker,
  rolls: [{ options: evaluatePersistent ? { evaluatePersistent: true } : {}, total: total ?? instances.reduce((s, i) => s + i.total, 0), instances }],
});
const inst = (type, total, persistent = true) => ({ type, total, persistent });

describe("persistentBleedFrom (#2088)", () => {
  it("a persistent bleed tick yields the damaged creature and the amount", () => {
    expect(ta.persistentBleedFrom(tick([inst("bleed", 4)]))).toEqual({ targetActorId: "act1", targetTokenId: "tk1", sceneId: "s1", amount: 4 });
  });
  it("persistent fire is not bleed", () => {
    expect(ta.persistentBleedFrom(tick([inst("fire", 4)]))).toBeNull();
  });
  it("a direct bleed hit (the roll is not an end-of-turn tick) is not persistent damage", () => {
    expect(ta.persistentBleedFrom(tick([inst("bleed", 4)], { evaluatePersistent: false }))).toBeNull();
  });
  it("a bleed instance that is not persistent, a zero total and an unrelated message are null", () => {
    expect(ta.persistentBleedFrom(tick([inst("bleed", 4, false)]))).toBeNull();
    expect(ta.persistentBleedFrom(tick([inst("bleed", 0)]))).toBeNull();
    expect(ta.persistentBleedFrom({ speaker: {}, rolls: [] })).toBeNull();
    expect(ta.persistentBleedFrom({ content: "hello" })).toBeNull();
    expect(ta.persistentBleedFrom(null)).toBeNull();
    expect(ta.persistentBleedFrom(tick([inst("bleed", 4)], { speaker: {} }))).toBeNull();
  });
  it("a tick with bleed and fire counts only the bleed", () => {
    expect(ta.persistentBleedFrom(tick([inst("fire", 5), inst("bleed", 2)]))).toMatchObject({ amount: 2 });
  });
});

describe("the Bloodletting table entry (#2088)", () => {
  it("the table validates, with the new trigger kind, and holds the entry", () => {
    expect(problems).toEqual([]);
    expect(ta.TRIGGERS).toContain("nearbyPersistentBleed");
    expect(entry).toMatchObject({ name: "Bloodletting", trigger: "nearbyPersistentBleed", when: { withinFeet: 5, damageType: "bleed" }, tempHp: 40, frequencyKind: "item", effects: [{ to: "self" }] });
    expect(entry.effects[0].uuid).toBe(`Compendium.pf2e.bestiary-effects.Item.${FIX.effect.id}`);
    expect(entry.fixture).toEqual({ name: "Bloodletting", cost: 0, descriptionHash: entry.descriptionHash });
  });
  it("conforms to the JSON schema", () => {
    const validate = new Ajv({ allErrors: true }).compile(load("data/schema/npc-trigger-abilities.schema.json"));
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
  });
  it("matches the real Father Skinsaw item and not a changed text or one of the other eight Bloodletting texts", () => {
    expect(ta.matchTriggerEntry(entries, FIX.item)?.key).toBe("bloodletting|father-skinsaw");
    const changed = { ...FIX.item, system: { ...FIX.item.system, description: { value: FIX.item.system.description.value.replace("40 temporary", "41 temporary") } } };
    expect(ta.matchTriggerEntry(entries, changed)).toBeNull();
    const seaDevil = { name: "Bloodletting", system: { description: { value: "<p>When the sea devil deals piercing or slashing damage, it also deals @Damage[1d4[bleed]] if the target was @UUID[Compendium.pf2e.conditionitems.Item.Off-Guard] or if the attack was a critical hit.</p>" } } };
    expect(ta.matchTriggerEntry(entries, seaDevil)).toBeNull();
  });
  it("the amount equals the linked effect's own TempHP rule and duration (1 minute)", () => {
    expect(FIX.effect.rules).toEqual([{ key: "TempHP", value: entry.tempHp }]);
    expect(FIX.effect.duration).toMatchObject({ unit: "minutes", value: 1 });
  });
  it("is recorded as a reaction row: a free def for the new trigger", () => {
    const def = REACTION_DEFS.find((d) => d.id === "bloodletting");
    expect(def).toMatchObject({ free: true, triggers: ["nearbyPersistentBleed"], kind: "nearbyBleedEffect" });
    expect(def.match.test("Bloodletting")).toBe(true);
    expect(REACTION_TRIGGERS).toContain("nearbyPersistentBleed");
  });
  it("is no longer listed as another ticket's item", () => {
    expect(ta.LEFT_OUT.map((x) => x.name)).not.toContain("Bloodletting");
  });
});

describe("the gate for nearbyPersistentBleed (#2088)", () => {
  const ctx = (over = {}) => ({ damaged: 4, damageTypes: ["bleed"], distanceFeet: 5, ...over });
  it("bleed within 5 feet passes", () => expect(ownEventGatesPass(entry, "nearbyPersistentBleed", ctx())).toBe(true));
  it("10 feet away, another type, or no damage fails", () => {
    expect(ownEventGatesPass(entry, "nearbyPersistentBleed", ctx({ distanceFeet: 10 }))).toBe(false);
    expect(ownEventGatesPass(entry, "nearbyPersistentBleed", ctx({ damageTypes: ["fire"] }))).toBe(false);
    expect(ownEventGatesPass(entry, "nearbyPersistentBleed", ctx({ damaged: 0 }))).toBe(false);
    expect(ownEventGatesPass(entry, "nearbyPersistentBleed", ctx({ distanceFeet: undefined }))).toBe(false);
  });
});

describe("executing Bloodletting (#2088)", () => {
  let created;
  const who = (id, { temp = 0, defeated = false } = {}) => ({ id, name: id, isDefeated: defeated, actor: { id, uuid: `Actor.${id}`, system: { attributes: { hp: { value: 50, max: 100, temp } } } }, token: { uuid: `Token.${id}` } });
  const itemOf = (value = 1) => {
    const item = { ...structuredClone(FIX.item), id: "bl1", uuid: "Item.bl1", update: vi.fn(async () => {}) };
    item.system.frequency = { max: 1, per: "round", value };
    return item;
  };
  const deps = (over = {}) => ({
    loadEffect: vi.fn(async () => ({ name: FIX.effect.name, toObject: () => structuredClone({ name: FIX.effect.name, type: "effect", system: { duration: FIX.effect.duration, rules: FIX.effect.rules }, flags: {} }) })),
    effectSource: (reactor, item, effect, recipient) => ({ ...effect.toObject(), flags: { [MODULE_ID]: { agentSelfEffect: true } }, system: { ...effect.toObject().system, context: { origin: { actor: reactor.actor.uuid, item: item.uuid }, target: { actor: recipient.actor.uuid } } } }),
    createEffectItem: vi.fn(async (actor, source) => { created.push({ id: actor.id, source }); }),
    grantTempHp: vi.fn(async (actor, amount) => { actor.system.attributes.hp.temp = Math.max(actor.system.attributes.hp.temp ?? 0, amount); }),
    postUsage: vi.fn(async (item) => { await item.update({ "system.frequency.value": item.system.frequency.value - 1 }); }),
    distanceFeet: vi.fn(() => 5),
    ...over,
  });
  const run = (args, d) => ta.executeTriggerAbility({ def: REACTION_DEFS.find((x) => x.id === "bloodletting"), ...args }, d);
  const args = (over = {}) => { const item = itemOf(); const reactor = who("skinsaw"); const target = who("victim"); return { combat: {}, reactor, item, entry, ctx: { item, entry, target }, ...over }; };
  beforeEach(() => { created = []; globalThis.foundry = { utils: { escapeHTML: (s) => s } }; });

  it("gives Skinsaw the linked effect (40 temporary HP, 1 minute) and posts the usage card once", async () => {
    const d = deps();
    const a = args();
    const out = await run(a, d);
    expect(out).toMatchObject({ performed: true });
    expect(created).toHaveLength(1);
    expect(created[0].id).toBe("skinsaw");
    expect(created[0].source.system.rules).toEqual([{ key: "TempHP", value: 40 }]);
    expect(d.postUsage).toHaveBeenCalledTimes(1);
  });
  it("is once per round: a spent item frequency does nothing and spends nothing", async () => {
    const d = deps();
    const item = itemOf(0);
    const out = await run({ ...args(), item, ctx: { item, entry, target: who("victim") } }, d);
    expect(out.performed).toBe(false);
    expect(created).toEqual([]);
    expect(d.postUsage).not.toHaveBeenCalled();
  });
  it("a target more than 5 feet away, the user's own tick, a defeated user: nothing", async () => {
    const d = deps({ distanceFeet: vi.fn(() => 10) });
    expect((await run(args(), d)).performed).toBe(false);
    const same = who("skinsaw");
    expect((await run({ ...args(), ctx: { ...args().ctx, target: same }, reactor: same }, deps())).performed).toBe(false);
    expect((await run({ ...args(), reactor: who("skinsaw", { defeated: true }) }, deps())).performed).toBe(false);
    expect(created).toEqual([]);
  });
  it("existing larger temporary HP is never lowered, even if the effect's rule would overwrite it", async () => {
    const reactor = who("skinsaw", { temp: 60 });
    const d = deps({ createEffectItem: vi.fn(async (actor, source) => { created.push({ id: actor.id, source }); actor.system.attributes.hp.temp = 40; }) });
    await run(args({ reactor }), d);
    expect(reactor.actor.system.attributes.hp.temp).toBe(60);
    const low = who("skinsaw", { temp: 10 });
    await run(args({ reactor: low }), deps({ createEffectItem: vi.fn(async (actor) => { actor.system.attributes.hp.temp = 40; created.push({}); }) }));
    expect(low.actor.system.attributes.hp.temp).toBe(40);
  });
});

// The real pack: the entry's hash is found on Father Skinsaw's item and the linked effect says what the table says.
const PACKS = process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`;
describe.skipIf(!existsSync(PACKS))("Bloodletting matches the real pf2e item (pf2e data)", () => {
  it("Father Skinsaw's Bloodletting matches the entry, and Effect: Bloodletting is TempHP 40 for 1 minute", () => {
    const actor = JSON.parse(readFileSync(`${PACKS}/curtain-call-bestiary/book-3-bring-the-house-down/father-skinsaw.json`, "utf8"));
    const item = actor.items.find((i) => i.name === "Bloodletting");
    expect(ta.matchTriggerEntry(entries, item)?.key).toBe("bloodletting|father-skinsaw");
    const eff = JSON.parse(readFileSync(`${PACKS}/bestiary-effects/effect-bloodletting.json`, "utf8"));
    expect(eff._id).toBe(FIX.effect.id);
    expect(eff.system.rules).toEqual([{ key: "TempHP", value: entry.tempHp }]);
    expect(eff.system.duration).toMatchObject({ unit: "minutes", value: 1 });
  });
});
