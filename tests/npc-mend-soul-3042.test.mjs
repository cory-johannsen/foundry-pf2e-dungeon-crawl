import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import Ajv from "ajv";
import { validateGrabSaveTable, grabSaveEntryFor, describeGrabSaveOffer, setGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { heldHealProblems, heldHealMatches, heldHealTargets, describeHeldHealOffer } from "../scripts/npc-held-heal.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { installNine, holdWorld, realItemSource, MODULE_ID } from "./helpers/requirement-nine-fixture.mjs";

// #3042 Task 3: Eseneth's Mend Soul (pf2e 8.7.2, 1 action, once per round, manipulate): "The eseneth restores @Damage[25[healing]] HP to itself or an
// incorporeal creature it has Grabbed." An entry of #3041's held-creature heal family (heldHeal) extended with `includeSelf` and a held-creature
// `targetTraits` filter. The real item comes from the pack (hash computed here) and from the committed self-ability slice; the offer and the
// execution run through the REAL getPendingAgentTurn / applyAgentDecision with plain and live-shaped worlds (Collection tokens, Set traits,
// `attributes.immunities` and `system.attributes.hp {value,max,temp}` on every actor, the live grab store).
const { packsDir } = requirePf2eDataDir();
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const ESENETH = JSON.parse(readFileSync(path.join(packsDir, "pathfinder-monster-core-2/eseneth.json"), "utf8"));
const raw = load("data/npc-grab-save-abilities.json");
const schema = load("data/schema/npc-grab-save-abilities.schema.json");
const { entries, problems } = validateGrabSaveTable(raw);
const HASH = "1aabff68a0b83b";
const mend = () => entries.find((e) => e.name === "Mend Soul");
const thereThere = () => entries.find((e) => e.name === "There, There");
const real = () => { const s = realItemSource("Eseneth", "Mend Soul"); return { type: s.type, name: s.name, system: structuredClone(s.system) }; };
const packItem = () => ESENETH.items.find((i) => i.name === "Mend Soul");
const withText = (item, text) => ({ ...item, system: { ...item.system, description: { value: text } } });

describe("the Mend Soul entry (#3042)", () => {
  it("ships clean, valid against the schema, and pinned to the hash computed from the real pack item", () => {
    expect(problems).toEqual([]);
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(descriptionHash(packItem().system.description.value)).toBe(HASH);
    expect(descriptionHash(real().system.description.value)).toBe(HASH);
    expect(mend()).toMatchObject({ ability: "heldHeal", name: "Mend Soul", descriptionHash: HASH, requires: "heldGrabbed", heal: { amount: 25 }, includeSelf: true, targetTraits: ["incorporeal"] });
    expect(mend().fixture).toEqual({ name: "Mend Soul", descriptionHash: HASH });
  });
  it("the real item (pack shape and the slice shape, a Set of traits too) matches exactly this entry; the item's own enricher is the entry's 25", () => {
    for (const item of [real(), { ...packItem(), system: structuredClone(packItem().system) }]) {
      expect(grabSaveEntryFor(item, entries)).toBe(mend());
      expect(/@Damage\[(\d+)\[healing\]\]/.exec(item.system.description.value)[1]).toBe("25");
    }
    const live = real();
    live.id = "a1"; live.slug = null; live._source = { system: structuredClone(live.system) }; live.system.traits = { value: new Set(live.system.traits.value) };
    expect(grabSaveEntryFor(live, entries)).toBe(mend());
    expect(real().system.frequency).toMatchObject({ max: 1, per: "round" });
    expect(real().system.actions.value).toBe(1);
    expect(real().system.traits.value).toEqual(["manipulate"]);
  });
  it("a changed number, a changed word or another name drops the entry", () => {
    const text = real().system.description.value;
    expect(grabSaveEntryFor(withText(real(), text.replace("25[healing]", "26[healing]")), entries)).toBeNull();
    expect(grabSaveEntryFor(withText(real(), text.replace("incorporeal", "corporeal")), entries)).toBeNull();
    expect(grabSaveEntryFor({ ...real(), name: "Mend" }, entries)).toBeNull();
    expect(heldHealMatches(real(), mend())).toBe(true);
  });
  it("includeSelf and targetTraits are validated: includeSelf only as true, targetTraits a non-empty list of distinct slugs", () => {
    const base = structuredClone(mend());
    const check = (patch) => heldHealProblems({ ...base, ...patch }).join("\n");
    expect(check({})).toBe("");
    expect(check({ includeSelf: false })).toMatch(/includeSelf/);
    expect(check({ includeSelf: "yes" })).toMatch(/includeSelf/);
    for (const bad of [[], "incorporeal", [1], [""], ["a", "a"], ["Incorporeal"]]) expect(check({ targetTraits: bad }), JSON.stringify(bad)).toMatch(/targetTraits/);
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    for (const bad of [{ includeSelf: false }, { targetTraits: [] }, { targetTraits: ["a", "a"] }]) {
      const doc = { ...raw, entries: raw.entries.map((e) => (e.name === "Mend Soul" ? { ...e, ...bad } : e)) };
      expect(validate(doc), JSON.stringify(bad)).toBe(false);
    }
  });
  it("There, There is unchanged: no includeSelf, no targetTraits", () => {
    expect(thereThere()).toMatchObject({ descriptionHash: "095107b920a92c", heal: { amount: 10 } });
    expect(thereThere().includeSelf).toBeUndefined();
    expect(thereThere().targetTraits).toBeUndefined();
  });
});

// ---- the pure target rule, plain and live-shaped stand-ins ---------------------------------------------------------------------------------
const actorOf = (id, { traits = [], hp = { value: 10, max: 40, temp: 0 }, live = false, immunities = [] } = {}) => ({
  id, isDefeated: false,
  actor: { id, attributes: { immunities, hp }, system: { attributes: { hp }, traits: { value: traits } }, ...(live ? { traits: new Set(traits) } : {}) },
});
describe.each([[false], [true]])("heldHealTargets with includeSelf and targetTraits (live shape %s)", (live) => {
  const trait = (actor, t) => (actor.traits ? actor.traits.has(t) : actor.system.traits.value.includes(t));
  const deps = (held) => ({ heldIds: () => held, hasCondition: () => true, inReach: () => true, targetHasTrait: trait });
  const user = () => actorOf("npc", { live, traits: ["incorporeal", "undead"] });
  const pick = (pool, held, who = user()) => heldHealTargets({ combatant: who, entry: mend(), pool, deps: deps(held) }).map((t) => t.id);
  it("offers the user (hurt) plus each held incorporeal creature, never a held corporeal one, one held by another, or an unheld one", () => {
    const ghost = actorOf("ghost", { live, traits: ["incorporeal", "undead"] });
    const brute = actorOf("brute", { live, traits: ["humanoid"] });
    const free = actorOf("free", { live, traits: ["incorporeal"] });
    expect(pick([ghost, brute, free], ["ghost", "brute"])).toEqual(["npc", "ghost"]);
  });
  it("offers the user alone when nothing is held", () => {
    expect(pick([actorOf("free", { live, traits: ["incorporeal"] })], [])).toEqual(["npc"]);
  });
  it("never the user at full Hit Points (temporary HP does not count), and never a full-HP held creature", () => {
    const full = actorOf("npc", { live, hp: { value: 40, max: 40, temp: 9 } });
    const ghost = actorOf("ghost", { live, traits: ["incorporeal"] });
    const fullGhost = actorOf("fg", { live, traits: ["incorporeal"], hp: { value: 40, max: 40, temp: 0 } });
    expect(pick([ghost, fullGhost], ["ghost", "fg"], full)).toEqual(["ghost"]);
  });
  it("fails closed on an unreadable trait reader, and a held creature whose traits cannot be read is not offered", () => {
    const ghost = actorOf("ghost", { live, traits: ["incorporeal"] });
    expect(heldHealTargets({ combatant: user(), entry: mend(), pool: [ghost], deps: { ...deps(["ghost"]), targetHasTrait: undefined } }).map((t) => t.id)).toEqual(["npc"]);
    expect(heldHealTargets({ combatant: user(), entry: mend(), pool: [ghost], deps: { ...deps(["ghost"]), targetHasTrait: () => { throw new Error("boom"); } } }).map((t) => t.id)).toEqual(["npc"]);
  });
  it("There, There (no includeSelf, no filter) still returns only the held creature, whatever its traits", () => {
    const brute = actorOf("brute", { live, traits: ["humanoid"] });
    const out = heldHealTargets({ combatant: user(), entry: thereThere(), pool: [brute], deps: deps(["brute"]) });
    expect(out.map((t) => t.id)).toEqual(["brute"]);
  });
  it("describes the offer for the user or the held creature without claiming anything else changes", () => {
    expect(describeHeldHealOffer(mend(), "Eseneth")).toMatch(/Eseneth regains 25 HP/);
    expect(describeHeldHealOffer(mend(), "Eseneth")).toMatch(/itself or an incorporeal creature/);
    expect(describeGrabSaveOffer(mend(), "Ghost")).toMatch(/25/);
    expect(describeHeldHealOffer(thereThere(), "Ghost")).not.toMatch(/itself/);
  });
});

// ---- through the real turn ---------------------------------------------------------------------------------------------------------------
let api;
beforeAll(async () => { api = await import("../scripts/dungeon-combat.mjs"); });
// The heal is the item's own "25" and the once-per-round recharge is "1": a Roll stand-in that evaluates a plain number to itself serves both.
beforeEach(() => {
  installNine();
  globalThis.Roll = class {
    constructor(formula, data) { this.formula = formula; this.data = data; globalThis.Roll.formulas.push(formula); }
    async evaluate() { this.total = Number(this.formula); return this; }
    async toMessage() {}
  };
  globalThis.Roll.formulas = [];
});
afterEach(() => setGrabSaveTable(null));

const world = (o) => holdWorld({ actorName: "Eseneth", abilityName: "Mend Soul", slug: "mend-soul", selfPick: true, ...o });
const offers = async (w) => (await api.getPendingAgentTurn(w.combat)).npcSelfVocabulary.filter((e) => e.name === "Mend Soul");
const ids = async (w) => (await offers(w)).map((e) => e.targetId).sort();
const decide = (w, targetId) => api.applyAgentDecision(w.combat, "npc", `npcSelf:${w.item.id}:${targetId}`, "r");
const lastLog = (w) => w.combat.getFlag(MODULE_ID, "agentLog").at(-1);
const ghost = (extra = {}) => ({ id: "g1", gx: 2, gy: 1, traits: ["incorporeal", "undead"], hp: { value: 15, max: 60, temp: 0 }, ...extra });

describe.each([[false], [true]])("Mend Soul through the real turn (live shape %s)", (live) => {
  it("with nothing held, the hurt eseneth is offered itself", async () => {
    const w = world({ live, held: [] });
    const found = await offers(w);
    expect(found.map((e) => e.targetId)).toEqual(["npc"]);
    expect(found[0]).toMatchObject({ family: "grabSave", cost: 1, type: "npcSelf" });
    expect(found[0].summary).toMatch(/25/);
  });
  it("holding an incorporeal creature it is offered both; a corporeal held creature, an unheld ghost and one held by another are never offered", async () => {
    const w = world({ live, held: [ghost(), ghost({ id: "body", gy: 2, traits: ["humanoid"] })],
      others: [{ id: "free", gx: 1, gy: 2, conds: ["grabbed"], traits: ["incorporeal"] }, { id: "theirs", gx: 0, gy: 1, conds: ["grabbed"], traits: ["incorporeal"], holder: "someoneElse" }] });
    expect(await ids(w)).toEqual(["g1", "npc"]);
  });
  it("a held incorporeal creature that is no longer Grabbed is not offered", async () => {
    const w = world({ live, held: [ghost({ conds: [] })] });
    expect(await ids(w)).toEqual(["npc"]);
  });
  it("nothing is offered when the eseneth is at full HP and nothing qualifies", async () => {
    expect(await offers(world({ live, held: [], hp: { value: 40, max: 40 } }))).toEqual([]);
    expect(await offers(world({ live, held: [ghost({ traits: ["humanoid"] })], hp: { value: 40, max: 40 } }))).toEqual([]);
  });
  it("heals itself 25 and nothing else (no condition, no effect, no other creature)", async () => {
    const w = world({ live, held: [ghost()], hp: { value: 10, max: 40 } });
    const [g] = w.held;
    const conditions = JSON.stringify(g.actor.conditions);
    await decide(w, "npc");
    expect(Roll.formulas).toContain("25");
    expect(w.npc.actor.system.attributes.hp.value).toBe(35);
    expect(g.actor.system.attributes.hp.value).toBe(15);
    expect(JSON.stringify(g.actor.conditions)).toBe(conditions);
    expect(w.npc.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(g.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(g.actor.increaseCondition).not.toHaveBeenCalled();
    expect(w.item.toMessage).toHaveBeenCalledTimes(1);
    expect(lastLog(w).result.text).toMatch(/25 HP/);
  });
  it("heals the held incorporeal creature 25 and leaves the eseneth alone", async () => {
    const w = world({ live, held: [ghost()], hp: { value: 10, max: 40 } });
    await decide(w, "g1");
    expect(w.held[0].actor.system.attributes.hp.value).toBe(40);
    expect(w.npc.actor.system.attributes.hp.value).toBe(10);
  });
  it("never heals past the maximum", async () => {
    const w = world({ live, held: [], hp: { value: 30, max: 40 } });
    await decide(w, "npc");
    expect(w.npc.actor.system.attributes.hp.value).toBe(40);
  });
  it("is once per round: spent, not offered again this round, offered again next round", async () => {
    const w = world({ live, held: [ghost()], hp: { value: 10, max: 60 } });
    w.combat.round = 1;
    expect(await ids(w)).toEqual(["g1", "npc"]);
    await decide(w, "npc");
    expect(await offers(w)).toEqual([]);
    w.combat.round = 2;
    expect(await ids(w)).toEqual(["g1", "npc"]);
  });
  it("the live counter of the real item (value a Number, spent by item.update) is never restored by pf2e, yet it is offered again next round", async () => {
    const w = world({ live, held: [], hp: { value: 10, max: 60 } });
    w.item.system.frequency = { max: 1, per: "round", value: 1 };
    w.combat.round = 1;
    await offers(w);
    await decide(w, "npc");
    expect(await offers(w)).toEqual([]);
    w.combat.round = 2;
    w.item.system.frequency.value = 0; // pf2e never restores a per-round counter
    expect((await offers(w)).map((e) => e.targetId)).toEqual(["npc"]);
  });
  it("is not offered once its text changes", async () => {
    const w = world({ live, held: [ghost()] });
    w.item.system.description.value = w.item.system.description.value.replace("25[healing]", "26[healing]");
    expect(await offers(w)).toEqual([]);
  });
  it("its traits are only manipulate, so a held creature immune to mental or emotion is still healed (#3122's immunity gate reads the item's own traits); full HP is not", async () => {
    const w = world({ live, held: [ghost({ immunities: [["mental"], ["emotion"]] }), ghost({ id: "g2", gy: 2, hp: { value: 60, max: 60, temp: 0 } })], hp: { value: 40, max: 40 } });
    expect(await ids(w)).toEqual(["g1"]);
  });
  it("a stale offer cannot heal a creature that reached full HP after it was offered: nothing is spent", async () => {
    const w = world({ live, held: [ghost()], hp: { value: 40, max: 40 } });
    expect(await ids(w)).toEqual(["g1"]);
    w.held[0].actor.system.attributes.hp.value = 60;
    await decide(w, "g1");
    expect(w.held[0].actor.system.attributes.hp.value).toBe(60);
    expect(w.item.toMessage).not.toHaveBeenCalled();
  });
  it("an unreadable immunity list on the user does not matter (the item has no emotion or mental trait), but unreadable HP is fail-closed", async () => {
    const w = world({ live, held: [] });
    w.npc.actor.system.attributes.hp = undefined;
    expect(await offers(w)).toEqual([]);
  });
});
