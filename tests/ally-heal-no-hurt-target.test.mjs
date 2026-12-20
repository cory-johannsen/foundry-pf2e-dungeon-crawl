// #3168: a heal-only ally-area ability (Healing Pulse: "restores 5d8 Hit Points to the turtle and each living ally within 10
// feet") is not offered, and burns no lockout, when nobody it would reach is below max HP. Medic! (single, heal only) and
// Damned Restoration (heal + a +2 damage effect) are pinned as they were. Real pf2e 8.7.2 items (the table slices), through
// the real getPendingAgentTurn / applyAgentDecision; live actor shape: attributes.immunities Array, system.attributes.hp.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { validateAllyAreaTable, setAllyAreaTable } from "../scripts/npc-ally-area-table.mjs";
import { validateAllySingleTable, setAllySingleTable } from "../scripts/npc-ally-single-table.mjs";
import { installGlobals, makeCombatant, makeCombat, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

// #3168 (harness copied from #3130's)
// #3130: the emotion / mental ally buffs of the two reviewed tables skip a creature immune to a trait the ability's own
// item carries, at the offer (getPendingAgentTurn) and at the apply (applyAgentDecision), and the result names it.
// Real pf2e 8.7.2 items and effects (the table slices); each branch has a plain compendium-shaped immunity row and a live
// Immunity object (its own test()). Rule: Player Core p. 408 "Immunity" -- no exception for beneficial effects.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const area = load("tests/fixtures/npc-ally-area-slice.json");
const single = load("tests/fixtures/npc-ally-single-slice.json");
const spotlightFx = load("tests/fixtures/spotlight-real-items.json");
const areaTable = validateAllyAreaTable(load("data/npc-ally-area-effects.json")).entries;
const singleTable = validateAllySingleTable(load("data/npc-ally-single-effects.json")).entries;
const slugOf = (n) => n.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

const DIRE = "0a76193ab204bf";
const CRY_MENTAL = "1d740d7a39c45a"; // Battle Cry, traits concentrate + mental
const CRY_EMOTION = "0da4462a93a0c2"; // Battle Cry, auditory concentrate emotion mental
const WHISTLE = "02c7c40ae542f2"; // Enraging Whistle: manipulate only
const PULSE = "0a702217ccf699"; // Healing Pulse: electricity healing primal
const CAUTION = "163d01ad43d9c4"; // Word of Caution: mental
const ENCOURAGE = "0eeb68e2c1c760"; // Words of Encouragement: emotion mental (window 600 s)
const MEDIC = "18484f01ec6a75";
const DAMNED = "065b4cdf441f74";
const LANTERN = "1ddea48dbbc6c3";

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = 20; return this; }
    async toMessage() {}
  };
  const docs = {};
  const put = (id, name, rules, duration) => {
    docs[`Compendium.pf2e.bestiary-effects.Item.${id}`] = {
      slug: slugOf(name), name, system: { rules, duration },
      toObject() { return { _id: "orig", name, type: "effect", system: { rules: structuredClone(rules), duration: { ...duration } } }; },
    };
  };
  for (const [id, e] of Object.entries(area.effects)) put(id, e.name, e.rules, e.duration);
  for (const e of single.effects) put(e.id, e.name, e.system.rules, e.system.duration);
  globalThis.fromUuid = vi.fn(async (uuid) => docs[uuid] ?? null);
  setAllyAreaTable(areaTable);
  setAllySingleTable(singleTable);
});
afterEach(() => {
  setAllyAreaTable(null);
  setAllySingleTable(null);
});

function areaItem(hash, id = "ab1") {
  const f = area.entries.find((x) => x.descriptionHash === hash);
  return { ...structuredClone(f.item), id, slug: null, uuid: `Actor.npc.Item.${id}`, getOriginData: () => ({ rollOptions: [] }), update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
}
function singleItem(hash, id = "ab1", frequency) {
  const f = single.entries.find((x) => x.descriptionHash === hash);
  const item = structuredClone(f.item);
  if (frequency !== undefined) item.system.frequency = frequency;
  return { ...item, id, slug: null, uuid: `Actor.npc.Item.${id}`, getOriginData: () => ({ rollOptions: [] }), update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
}

// The pf2e Immunity object (pf2e.mjs IWR#describe): emotion -> effect + trait:emotion; mental -> damage:type:mental or (effect + trait:mental).
const liveImmunity = (type, exceptions = []) => ({
  type, exceptions,
  test: (o) => (type === "emotion" ? o.has("item:type:effect") && o.has("item:trait:emotion") : type === "mental" ? o.has("damage:type:mental") || (o.has("item:type:effect") && o.has("item:trait:mental")) : false) && !exceptions.some((x) => o.has(`item:trait:${x}`)),
});
const plainImmunity = (type, exceptions = []) => ({ type, exceptions });

function member(id, gx, gy, { traits = ["orc"], immunities = [], hp = [10, 20], disposition = -1 } = {}) {
  const c = makeCombatant({ id, gx, gy, disposition });
  const a = c.actor;
  a.system.traits.value = traits;
  a.system.details = { level: { value: 1 }, languages: { value: ["common"] } };
  a.system.attributes.hp = { value: hp[0], max: hp[1], temp: 0 };
  a.attributes.immunities = immunities;
  a.conditions = [];
  a.flags = {};
  a.setFlag = vi.fn(async (_m, key, value) => { a.flags[MODULE_ID] = { ...(a.flags[MODULE_ID] ?? {}), [key]: value }; });
  a.applyDamage = vi.fn(async ({ damage }) => { const h = a.system.attributes.hp; h.value = Math.min(h.max, h.value - damage); });
  a.update = vi.fn(async () => {});
  return c;
}
function setup(item, { allies = [], self = {}, picks = [] } = {}) {
  const npc = member("npc", 1, 1, self);
  npc.actor.itemTypes.action = [item];
  npc.actor.items = [item];
  const combat = makeCombat(npc, allies, { picks, actionsRemaining: 3, width: 24 });
  combat.turns = [npc, ...allies];
  return { npc, combat };
}
const areaPick = (slug) => [{ type: "npcSelf", slug, targetId: null, rationale: "go" }];
const singlePick = (slug, targetId) => [{ type: "npcSelf", slug, targetId, rationale: "go" }];
const offeredIds = async (combat) => (await getPendingAgentTurn(combat)).npcSelfVocabulary.flatMap((v) => v.affectedIds ?? (v.targetId ? [v.targetId] : []));
const got = (c) => c.actor.createEmbeddedDocuments.mock.calls.length;
const lastText = (combat) => combat.getFlag(MODULE_ID, "agentLog").at(-1)?.result?.text;
const window = (c, slug) => c.actor.flags[MODULE_ID]?.abilityImmunity?.[slug];

const full = [20, 20];
const hurt = [5, 20];
const pulseOffer = async (combat) => (await getPendingAgentTurn(combat)).npcSelfVocabulary.find((v) => v.slug === "healing-pulse");
const healed = (c) => c.actor.applyDamage.mock.calls.length;
const lockout = (c) => c.actor.flags[MODULE_ID]?.abilityImmunity?.["healing-pulse"];

describe("Healing Pulse (#3168)", () => {
  it("the turtle and every ally in range at full HP: not offered", async () => {
    const a = member("a", 2, 1, { hp: full });
    const b = member("b", 3, 1, { hp: full });
    const { combat } = setup(areaItem(PULSE), { allies: [a, b], self: { hp: full } });
    expect(await pulseOffer(combat)).toBeUndefined();
  });
  it("one ally hurt: offered, and the pulse reaches the turtle, the hurt ally and the full-HP ally", async () => {
    const a = member("a", 2, 1, { hp: full });
    const h = member("h", 3, 1, { hp: hurt });
    const { combat } = setup(areaItem(PULSE), { allies: [a, h], self: { hp: full } });
    expect((await pulseOffer(combat)).affectedIds).toEqual(["npc", "a", "h"]);
  });
  it("only the turtle hurt: offered (it is a target of its own pulse)", async () => {
    const a = member("a", 2, 1, { hp: full });
    const { combat } = setup(areaItem(PULSE), { allies: [a], self: { hp: hurt } });
    expect((await pulseOffer(combat)).affectedIds).toEqual(["npc", "a"]);
  });
  it("temporary HP does not make a full-HP creature hurt, and does not hide a hurt one", async () => {
    const a = member("a", 2, 1, { hp: full });
    a.actor.system.attributes.hp.temp = 15;
    const t = setup(areaItem(PULSE), { allies: [a], self: { hp: full } });
    expect(await pulseOffer(t.combat)).toBeUndefined();
    const h = member("h", 2, 1, { hp: hurt });
    h.actor.system.attributes.hp.temp = 15;
    const u = setup(areaItem(PULSE), { allies: [h], self: { hp: full } });
    expect((await pulseOffer(u.combat)).affectedIds).toEqual(["npc", "h"]);
  });
  it("a hurt creature out of range or line does not count: only creatures the pulse reaches decide", async () => {
    const far = member("far", 8, 1, { hp: hurt });
    const { combat } = setup(areaItem(PULSE), { allies: [far], self: { hp: full } });
    expect(await pulseOffer(combat)).toBeUndefined();
  });
  it("an undead ally is not living, so its missing HP does not make the pulse worth using", async () => {
    const u = member("u", 2, 1, { hp: hurt, traits: ["undead"] });
    const { combat } = setup(areaItem(PULSE), { allies: [u], self: { hp: full } });
    expect(await pulseOffer(combat)).toBeUndefined();
  });
  it("executing at full HP (a stale offer: the last hurt ally was healed in between) heals nobody, burns no lockout and no action", async () => {
    const h = member("h", 2, 1, { hp: hurt });
    const { npc, combat } = setup(areaItem(PULSE), { allies: [h], self: { hp: full }, picks: areaPick("healing-pulse") });
    const item = npc.actor.items[0];
    expect((await pulseOffer(combat)).affectedIds).toEqual(["npc", "h"]);
    h.actor.system.attributes.hp.value = 20;
    await applyAgentDecision(combat, "npc", "npcSelf:ab1", "pulse");
    expect([healed(npc), healed(h)]).toEqual([0, 0]);
    expect(lockout(npc)).toBeUndefined();
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(combat.actionsRemaining ?? 3).toBe(3);
  });
  it("executing with a hurt ally heals everyone in range (the full-HP ones are a no-op heal) and starts the lockout", async () => {
    const a = member("a", 2, 1, { hp: full });
    const h = member("h", 3, 1, { hp: hurt });
    const { npc, combat } = setup(areaItem(PULSE), { allies: [a, h], self: { hp: full }, picks: areaPick("healing-pulse") });
    await applyAgentDecision(combat, "npc", "npcSelf:ab1", "pulse");
    expect([healed(npc), healed(a), healed(h)]).toEqual([1, 1, 1]);
    expect(lockout(npc)).toBeGreaterThan(0);
  });
  it("an area entry that links an effect (Lantern of Hope) is still offered at full HP", async () => {
    const a = member("a", 2, 1, { hp: full, traits: ["good", "angel"] });
    const { combat } = setup(areaItem(LANTERN), { allies: [a], self: { hp: full } });
    expect((await getPendingAgentTurn(combat)).npcSelfVocabulary.find((v) => v.family === "allyEffectArea")).toBeDefined();
  });
  it("live shapes: a Collection-like roster is not needed; an ally with no readable HP is not hurt, but still reached when another is", async () => {
    const blind = member("blind", 2, 1);
    delete blind.actor.system.attributes.hp;
    const none = setup(areaItem(PULSE), { allies: [blind], self: { hp: full } });
    expect(await pulseOffer(none.combat)).toBeUndefined();
    const blind2 = member("blind", 2, 1);
    delete blind2.actor.system.attributes.hp;
    const h = member("h", 3, 1, { hp: hurt });
    const some = setup(areaItem(PULSE), { allies: [blind2, h], self: { hp: full } });
    expect((await pulseOffer(some.combat)).affectedIds).toEqual(["npc", "blind", "h"]);
  });
  it("max 0 and null actors are never hurt; a null-actor combatant is never a target", async () => {
    const z = member("z", 2, 1, { hp: [-1, 0] });
    const ghost = { id: "g", name: "g", actor: null, isDefeated: false, token: member("g", 3, 1).token };
    const { combat } = setup(areaItem(PULSE), { allies: [z, ghost], self: { hp: full } });
    expect(await pulseOffer(combat)).toBeUndefined();
  });
  it("its own lockout still leaves nothing to pulse even with a hurt ally", async () => {
    const h = member("h", 2, 1, { hp: hurt });
    const { npc, combat } = setup(areaItem(PULSE), { allies: [h], self: { hp: full } });
    npc.actor.flags = { [MODULE_ID]: { abilityImmunity: { "healing-pulse": 1100 } } };
    expect(await pulseOffer(combat)).toBeUndefined();
  });
});

describe("Medic! and Damned Restoration (#3168 regression pins)", () => {
  const medic = async (combat) => (await getPendingAgentTurn(combat)).npcSelfVocabulary.filter((v) => v.slug === "medic");
  it("Medic!: no hurt adjacent creature, not offered; a hurt one is; a stale heal does nothing and burns no immunity", async () => {
    const f = member("f", 2, 1, { hp: full });
    expect(await offeredIds(setup(singleItem(MEDIC, "m1"), { allies: [f] }).combat)).toEqual([]);
    const h = member("h", 2, 1, { hp: hurt });
    const { npc, combat } = setup(singleItem(MEDIC, "m1"), { allies: [h], picks: singlePick("medic", "h") });
    expect(await offeredIds(combat)).toEqual(["h"]);
    h.actor.system.attributes.hp.value = 20;
    await applyAgentDecision(combat, "npc", "npcSelf:m1:h", "bandage");
    expect(healed(h)).toBe(0);
    expect(window(h, "medic")).toBeUndefined();
    expect(npc.actor.items[0].toMessage).not.toHaveBeenCalled();
  });
  it("Damned Restoration: an undead at full HP is still offered (the +2 damage effect is a real benefit)", async () => {
    const u = member("u", 2, 1, { hp: full, traits: ["undead"] });
    const { combat } = setup(singleItem(DAMNED, "d1"), { allies: [u] });
    expect(await offeredIds(combat)).toEqual(["u"]);
  });
});
