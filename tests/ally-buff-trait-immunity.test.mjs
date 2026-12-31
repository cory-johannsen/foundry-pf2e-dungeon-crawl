import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, getPendingAgentTurn, resolveAllyBuffTargets } from "../scripts/dungeon-combat.mjs";
import { validateAllyAreaTable, setAllyAreaTable, descriptorFromEntry } from "../scripts/npc-ally-area-table.mjs";
import { validateAllySingleTable, setAllySingleTable, descriptorFromSingleEntry } from "../scripts/npc-ally-single-table.mjs";
import { installGlobals, makeCombatant, makeCombat, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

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

describe.each([["plain compendium rows", plainImmunity], ["live Immunity objects", liveImmunity]])("ally-area buffs (%s)", (_n, imm) => {
  it("Dire Warning (emotion + mental): offered and applied to everyone but the mental- and emotion-immune; the summary names them", async () => {
    const item = areaItem(DIRE);
    const ok = member("ok", 3, 1);
    const fire = member("fire", 4, 1, { immunities: [imm("fire")] });
    const mental = member("mental", 5, 1, { immunities: [imm("mental")] });
    const emotion = member("emotion", 6, 1, { immunities: [imm("emotion")] });
    const { npc, combat } = setup(item, { allies: [ok, fire, mental, emotion], picks: areaPick("dire-warning") });
    expect(await offeredIds(combat)).toEqual(["npc", "ok", "fire"]);
    await applyAgentDecision(combat, "npc", "npcSelf:ab1", "rally");
    expect([got(npc), got(ok), got(fire), got(mental), got(emotion)]).toEqual([1, 1, 1, 0, 0]);
    expect(lastText(combat)).toContain("mental is immune to mental effects and is unaffected.");
    expect(lastText(combat)).toContain("emotion is immune to emotion effects and is unaffected.");
    expect(lastText(combat)).toMatch(/gives .* to npc, ok, fire/);
  });
  it("an exception covering the trait does not block", async () => {
    const item = areaItem(DIRE);
    const k = member("k", 3, 1, { immunities: [imm("mental", ["mental"])] });
    const { combat } = setup(item, { allies: [k], picks: areaPick("dire-warning") });
    expect(await offeredIds(combat)).toEqual(["npc", "k"]);
  });
  it("the user itself (the text names it) is dropped when immune, and an ability with no non-immune target is not offered", async () => {
    const item = areaItem(DIRE);
    const k = member("k", 3, 1, { immunities: [imm("mental")] });
    const { combat } = setup(item, { allies: [k], self: { immunities: [imm("emotion")] } });
    expect((await getPendingAgentTurn(combat)).npcSelfVocabulary).toEqual([]);
  });
  it("Battle Cry's mental-only text still reaches an emotion-immune ally; its emotion text does not", async () => {
    const e = member("e", 3, 1, { immunities: [imm("emotion")] });
    const m = member("m", 4, 1, { immunities: [imm("mental")] });
    const a = setup(areaItem(CRY_MENTAL), { allies: [e, m] });
    expect(await offeredIds(a.combat)).toEqual(["npc", "e"]);
    const e2 = member("e", 3, 1, { immunities: [imm("emotion")] });
    const m2 = member("m", 4, 1, { immunities: [imm("mental")] });
    const b = setup(areaItem(CRY_EMOTION), { allies: [e2, m2] });
    expect(await offeredIds(b.combat)).toEqual(["npc"]);
  });
  it("a stale offer: an ally that turned immune after the offer gets nothing and is named; the others are still buffed", async () => {
    const item = areaItem(DIRE);
    const a = member("a", 3, 1);
    const b = member("b", 4, 1);
    const { npc, combat } = setup(item, { allies: [a, b], picks: areaPick("dire-warning") });
    expect(await offeredIds(combat)).toEqual(["npc", "a", "b"]);
    b.actor.attributes.immunities = [imm("mental")];
    await applyAgentDecision(combat, "npc", "npcSelf:ab1", "rally");
    expect([got(npc), got(a), got(b)]).toEqual([1, 1, 0]);
    expect(lastText(combat)).toContain("b is immune to mental effects and is unaffected.");
  });
  it("rows whose item has neither trait are unchanged: Enraging Whistle and Healing Pulse still reach a mental-immune ally", async () => {
    const w = member("w", 3, 1, { traits: ["animal"], immunities: [imm("mental"), imm("emotion")] });
    const wh = setup(areaItem(WHISTLE), { allies: [w] });
    expect(await offeredIds(wh.combat)).toContain("w");
    const p = member("p", 3, 1, { traits: ["animal"], hp: [5, 20], immunities: [imm("mental"), imm("emotion")] });
    const pu = setup(areaItem(PULSE), { allies: [p] });
    expect(await offeredIds(pu.combat)).toContain("p");
  });
});

describe.each([["plain compendium rows", plainImmunity], ["live Immunity objects", liveImmunity]])("ally-single buffs (%s)", (_n, imm) => {
  it("Word of Caution (mental): a mental-immune ally is not offered; an emotion-immune one is", async () => {
    const item = singleItem(CAUTION, "wc1", { max: 1, per: "round", value: 1 });
    const m = member("m", 3, 1, { immunities: [imm("mental")] });
    const e = member("e", 4, 1, { immunities: [imm("emotion")] });
    const ok = member("ok", 5, 1);
    const { combat } = setup(item, { allies: [m, e, ok] });
    expect(await offeredIds(combat)).toEqual(["e", "ok"]);
  });
  it("Words of Encouragement: a stale offer to an ally that turned immune gives nothing, no immunity window, spends nothing", async () => {
    const item = singleItem(ENCOURAGE, "we1");
    const a = member("a", 3, 1);
    const { npc, combat } = setup(item, { allies: [a], picks: singlePick("words-of-encouragement", "a") });
    expect(await offeredIds(combat)).toEqual(["a"]);
    a.actor.attributes.immunities = [imm("emotion")];
    await applyAgentDecision(combat, "npc", "npcSelf:we1:a", "go");
    expect(got(a)).toBe(0);
    expect(window(a, "words-of-encouragement")).toBeUndefined();
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(npc.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("the summary of a single-ally buff names only the chosen ally's immunity, never another immune ally in range", async () => {
    const item = singleItem(ENCOURAGE, "we1");
    const a = member("a", 3, 1);
    const other = member("other", 4, 1, { immunities: [imm("emotion")] });
    const { combat } = setup(item, { allies: [a, other], picks: singlePick("words-of-encouragement", "a") });
    expect(await offeredIds(combat)).toEqual(["a"]);
    await applyAgentDecision(combat, "npc", "npcSelf:we1:a", "go");
    expect(got(a)).toBe(1);
    expect(lastText(combat)).not.toMatch(/immune/);
  });
  it("Medic! (healing only) is unchanged by a mental immunity", async () => {
    const hurt = member("hurt", 2, 1, { hp: [5, 50], immunities: [imm("mental")] });
    const { combat } = setup(singleItem(MEDIC, "m1"), { allies: [hurt] });
    expect(await offeredIds(combat)).toEqual(["hurt"]);
  });
  it("Spotlight (emotion only, real Theater Phantasm item): skips an emotion-immune creature, not a mental-immune one", () => {
    const real = spotlightFx.spotlight.find((x) => x.hash === "1f55a51ae5ee7d");
    const item = { ...structuredClone(real.item), id: "sp1", slug: "spotlight", uuid: "Actor.npc.Item.sp1" };
    const entry = singleTable.find((e) => e.descriptionHash === "1f55a51ae5ee7d");
    const e = member("e", 3, 1, { immunities: [imm("emotion")] });
    const m = member("m", 4, 1, { immunities: [imm("mental")] });
    const { npc, combat } = setup(item, { allies: [e, m] });
    const ids = resolveAllyBuffTargets(combat, combatant(npc), descriptorFromSingleEntry(entry, item), item, "effect-spotlight").map((c) => c.id);
    expect(ids).toEqual(["m"]);
  });
});
const combatant = (c) => c;

describe("fail closed and live shapes", () => {
  it("an ally whose immunity list cannot be read is skipped for an emotion/mental row, never for a row without the traits", async () => {
    const k = member("k", 3, 1);
    delete k.actor.attributes;
    const { combat } = setup(areaItem(DIRE), { allies: [k] });
    expect(await offeredIds(combat)).toEqual(["npc"]);
    const k2 = member("k", 3, 1, { traits: ["animal"] });
    delete k2.actor.attributes;
    const w = setup(areaItem(WHISTLE), { allies: [k2] });
    expect(await offeredIds(w.combat)).toContain("k");
  });
  it("item traits as a Set (live documents) are read like an Array", () => {
    const item = areaItem(DIRE);
    item.system.traits.value = new Set(item.system.traits.value);
    const m = member("m", 3, 1, { immunities: [liveImmunity("mental")] });
    const ok = member("ok", 4, 1);
    const { npc, combat } = setup(item, { allies: [m, ok] });
    const entry = areaTable.find((e) => e.descriptionHash === DIRE);
    expect(resolveAllyBuffTargets(combat, npc, descriptorFromEntry(entry, item), item, "effect-dire-warning").map((c) => c.id)).toEqual(["npc", "ok"]);
  });
  it("a Collection-like immunity list (not an Array) fails closed", async () => {
    const m = member("m", 3, 1);
    m.actor.attributes.immunities = new Set();
    const { combat } = setup(areaItem(DIRE), { allies: [m] });
    expect(await offeredIds(combat)).toEqual(["npc"]);
  });
  it("a combatant with no actor is never a target", () => {
    const item = areaItem(DIRE);
    const ghost = { id: "g", name: "g", actor: null, isDefeated: false, token: member("g", 3, 1).token };
    const { npc, combat } = setup(item, { allies: [ghost] });
    const entry = areaTable.find((e) => e.descriptionHash === DIRE);
    expect(resolveAllyBuffTargets(combat, npc, descriptorFromEntry(entry, item), item, "effect-dire-warning").map((c) => c.id)).toEqual(["npc"]);
  });
});

// The reviewed rows against their real items: exactly the rows whose item carries emotion / mental are checked for those traits.
describe("which table rows are checked (real item traits)", () => {
  const traitsOfRow = (fixtureList, e) => fixtureList.find((x) => x.descriptionHash === e.descriptionHash)?.item?.system?.traits?.value;
  it("22 rows across the two tables (24 with the two Inspiring Display rows, #3122) carry emotion or mental; the rest carry neither", async () => {
    const { abilityEffectTraits } = await import("../scripts/effect-trait-immunity.mjs");
    const checked = [];
    const unchecked = [];
    for (const [rows, fx] of [[areaTable, area.entries], [singleTable, single.entries]]) {
      for (const e of rows) {
        const own = traitsOfRow(fx, e) ?? (e.descriptionHash === "1f55a51ae5ee7d" ? spotlightFx.spotlight.find((x) => x.hash === e.descriptionHash).item.system.traits.value : undefined);
        if (own === undefined) { unchecked.push(`${e.name} (no fixture item: ${e.key})`); continue; }
        (abilityEffectTraits({ system: { traits: { value: own } } }).length ? checked : unchecked).push(e.name);
      }
    }
    expect(checked.length).toBe(27); // #1946: + Stay in the Fight! (auditory, mental: a mental-immune ally is skipped); #3044: + No Quarter! and Reminder of Doom (auditory, emotion, mental)
    expect([...new Set(checked)].sort()).toEqual(["Battle Cry", "Bosun's Command", "Call to Blood", "Captain's Command", "Dire Warning", "Inspiring Display", "Lantern of Hope", "Leader's Command", "No Quarter!", "Plunderer's Command", "Reminder of Doom", "Spotlight", "Stay in the Fight!", "Stoke the Fervent", "Word of Caution", "Word of Heroism", "Words of Encouragement"]);
    expect(unchecked.filter((n) => !n.includes("no fixture item")).sort()).toEqual(["Activate Defenses", "Activate Defenses", "Artificer's Command", "Bark Orders", "Bodyguard's Defense", "Bodyguard's Defense", "Call Dancers", "Chaotic Spawning", "Commanding Shout", "Damned Restoration", "Enraging Whistle", "Flight Commander of Dis", "Healing Pulse", "Inspired Recitation", "Medic!", "Prepare Fangs", "Prepare Fangs", "Prepare Fangs", "Raise Defenses", "Scraping Clamor", "Song of the Skies", "Sting of the Lash"]); // #1945: Song of the Skies carries air, auditory and primal, neither emotion nor mental; #1946: the three Prepare Fangs texts carry neither trait; #3142: Call Dancers carries auditory and healing, neither emotion nor mental
    expect(unchecked.filter((n) => n.includes("no fixture item")).length).toBe(4); // the three Interpose rows: the pack items carry no traits (checked by hand against the pack); #3356: Obvious Flattery (auditory only, not emotion/mental; its fixture is tests/fixtures/ally-event-real-items.json)
  });
});

// #3479: a troop on the grid is one token per segment and the module makes each flagged token a combatant, so ONE troop can be FOUR
// combatants whose actors reach one another through `actor.otherSegments` (own excluded, the live shape). It is one recipient:
// each segment actor gets exactly one copy, not one per combatant.
describe("a troop that is several combatants is one recipient", () => {
  const troopOfFour = () => {
    const cs = ["t0", "t1", "t2", "t3"].map((id, i) => member(id, 3 + i, 1, { traits: ["orc", "troop"] }));
    for (const c of cs) c.actor.otherSegments = cs.filter((x) => x !== c).map((x) => x.actor);
    return cs;
  };
  it("resolveAllyBuffTargets names one combatant of the troop", () => {
    const item = areaItem(DIRE);
    const cs = troopOfFour();
    const ok = member("ok", 8, 1);
    const { npc, combat } = setup(item, { allies: [...cs, ok] });
    const entry = areaTable.find((e) => e.descriptionHash === DIRE);
    expect(resolveAllyBuffTargets(combat, npc, descriptorFromEntry(entry, item), item, "effect-dire-warning").map((c) => c.id)).toEqual(["npc", "t0", "ok"]);
  });
  it("applying the ability leaves exactly one effect on every segment actor", async () => {
    const item = areaItem(DIRE);
    const cs = troopOfFour();
    const { npc, combat } = setup(item, { allies: cs, picks: areaPick("dire-warning") });
    await applyAgentDecision(combat, "npc", "npcSelf:ab1", "rally");
    expect(cs.map((c) => c.actor.itemTypes.effect.length)).toEqual([1, 1, 1, 1]);
    expect(npc.actor.itemTypes.effect).toHaveLength(1);
  });
});
