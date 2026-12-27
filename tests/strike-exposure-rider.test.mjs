import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { loadAfflictionTable, resolveAfflictionForItem, matchesSourceItem } from "../scripts/afflictions.mjs";

// #3665: the eight filth fever carriers, read from the real pf2e 8.7.2 pack items (never typed here). Each creature's own `Filth Fever` item must
// hash to a reviewed row of data/npc-afflictions.json, and the row's DC must be the item's own DC.
const PACKS = process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`;
const TABLE = loadAfflictionTable(JSON.parse(readFileSync(new URL("../data/npc-afflictions.json", import.meta.url), "utf8")), { hashOf: descriptionHash });

export const CARRIERS = [
  { name: "Enormous Rat", file: "pfs-season-4-bestiary/4-01/enormous-rat", dc: 14, strikes: ["Jaws"] },
  { name: "Giant Rat (PFS 3-98)", file: "pfs-season-3-bestiary/3-98/giant-rat-pfs-3-98", dc: 14, strikes: ["Jaws"] },
  { name: "Vulture Rat", file: "lost-omens-bestiary/travel-guide/vulture-rat", dc: 14, strikes: ["Jaws"] },
  { name: "Zombie Snake", file: "book-of-the-dead-bestiary/zombie-snake", dc: 14, strikes: ["Fangs"] },
  { name: "Carrion Golem", file: "pathfinder-bestiary-2/carrion-golem", dc: 19, strikes: ["Jaws", "Claw"] },
  { name: "Otyugh", file: "pathfinder-bestiary/otyugh", dc: 20, strikes: ["Jaws"] },
  { name: "Meat Guardian", file: "blood-lords-bestiary/book-2-graveclaw/meat-guardian", dc: 20, strikes: ["Jaws", "Claw"] },
  { name: "Injured Weak Otyugh", file: "pfs-season-1-bestiary/quests/injured-weak-otyugh", dc: 20, strikes: ["Jaws"], slug: "filth-fever-dc20-day" },
];
const readPack = (file) => JSON.parse(readFileSync(`${PACKS}/${file}.json`, "utf8"));
const filthItem = (actor) => actor.items.find((i) => i.name === "Filth Fever");

describe("every carrier's Filth Fever item resolves to a reviewed row (#3665)", () => {
  it("the table loads clean", () => expect(TABLE.disabled).toEqual([]));
  it.each(CARRIERS)("$name: the item's own hash matches a reviewed row whose DC is the item's DC", (c) => {
    const actor = readPack(c.file);
    expect(actor.name).toBe(c.name);
    const item = filthItem(actor);
    const html = item.system.description.value;
    expect(html).toContain(`dc:${c.dc}]`);
    const def = resolveAfflictionForItem("Filth Fever", html, TABLE, descriptionHash);
    expect(def?.save.dc).toBe(c.dc);
    if (c.slug) expect(def.slug).toBe(c.slug);
    // a hash match, not the name-only fallback (which is null for the shared name)
    expect(matchesSourceItem(def, html, { hashOf: descriptionHash })).toBe(true);
  });
  it.each(CARRIERS)("$name: every Strike naming filth-fever is on the pack's melee items", (c) => {
    const actor = readPack(c.file);
    const strikes = actor.items.filter((i) => i.type === "melee" && i.system.attackEffects?.value?.includes("filth-fever")).map((i) => i.name);
    expect(strikes.sort()).toEqual([...c.strikes].sort());
  });
});

// ---- Task 2: the rider ----------------------------------------------------------------------------------------------------------------------
import { vi, beforeEach, afterEach } from "vitest";
import { findAfflictions, MODULE_ID } from "../scripts/afflictions.mjs";
import { exposureSlugsFor, strikeExposureHandled, resolveStrikeExposureRider, settleStrikeExposure, pendingStrikeExposures } from "../scripts/strike-exposure-rider.mjs";
import { finishOwnDamage } from "../scripts/npc-own-event.mjs";
import { postStrikeRiderReminder } from "../scripts/dungeon-strike-riders.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

// Live shape (checked against the pack and pf2e): `actor.items` is a Collection (iterates values, has find), the Filth Fever ability is an `action`
// item whose system.slug is null for most carriers (an Array fixture too, for the compendium shape), `attackEffects.value` an Array of slugs.
class Collection {
  constructor(items) { this.contents = items; }
  [Symbol.iterator]() { return this.contents[Symbol.iterator](); }
  find(fn) { return this.contents.find(fn); }
  filter(fn) { return this.contents.filter(fn); }
}
const packActor = (c) => structuredClone(readPack(c.file));
const strikeOf = (actor, name) => {
  const item = actor.items.find((i) => i.type === "melee" && i.name === name);
  return { slug: item.name.toLowerCase(), label: item.name, item: { slug: item.name.toLowerCase(), name: item.name, type: "melee", system: item.system } };
};
const fakeMarker = (data) => ({ id: `m${Math.random().toString(36).slice(2, 7)}`, name: data.name, type: "effect", flags: structuredClone(data.flags ?? {}), system: structuredClone(data.system ?? {}), update: vi.fn(async () => {}) });
function victim({ immunities = [] } = {}) {
  const actor = {
    name: "Victim", uuid: "Actor.v", items: [], system: { attributes: { immunities } },
    get itemTypes() { return { effect: actor.items.filter((i) => i.type === "effect") }; },
    createEmbeddedDocuments: vi.fn(async (_t, docs) => { const made = docs.map(fakeMarker); actor.items.push(...made); return made; }),
    deleteEmbeddedDocuments: vi.fn(async () => {}),
  };
  return { id: "pc", name: "Victim", actor, token: { id: "t-pc" } };
}
function afflictionDepsFor(overrides = {}) {
  return {
    table: TABLE, hashOf: descriptionHash, worldTime: () => 1000, round: () => 2,
    rollSave: vi.fn(async () => "success"), rollDice: vi.fn(async () => 2), applyCondition: vi.fn(async () => true), removeCondition: vi.fn(async () => {}),
    applyDamage: vi.fn(async () => {}), post: vi.fn(async () => {}), whisper: vi.fn(async () => {}), killTarget: vi.fn(async () => "defeated"), ...overrides,
  };
}
function world(c, { collection = true, mutate = null, immunities = [] } = {}) {
  const actor = packActor(c);
  if (mutate) mutate(actor);
  const combatant = { id: "atk", name: c.name, actor: { items: collection ? new Collection(actor.items) : actor.items }, token: { id: "t-atk" } };
  return { actor, combatant, target: victim({ immunities }), combat: { id: "combat", round: 2 }, deps: afflictionDepsFor() };
}
const tracked = (w, strike, damaged) => ({ kind: "strike", attacker: w.combatant, target: w.target, limb: strike.slug, damaged, hpLost: damaged });
const markerOf = (target) => findAfflictions(target.actor)[0]?.flags?.[MODULE_ID]?.affliction;
const rider = (w, strike, outcome, extra = {}) => resolveStrikeExposureRider(w.combat, w.combatant, w.target, strike, outcome, { afflictions: w.deps, ...extra });

beforeEach(() => { pendingStrikeExposures.clear(); });

describe("exposureSlugsFor / strikeExposureHandled (#3665)", () => {
  it.each(CARRIERS)("$name: every filth-fever Strike names one reviewed row at the creature's own DC (live shape: Collection, slug null)", (c) => {
    const w = world(c);
    for (const name of c.strikes) {
      const found = exposureSlugsFor(strikeOf(w.actor, name), w.combatant.actor.items, TABLE, descriptionHash);
      expect(found.map((f) => `${f.slug}:${f.def.save.dc}`)).toEqual([`filth-fever:${c.dc}`]);
      expect(found[0].item.name).toBe("Filth Fever");
      expect(strikeExposureHandled(found[0].item, strikeOf(w.actor, name), TABLE, descriptionHash)).toBe(true);
    }
  });
  it("the same answer with a plain Array of items (compendium shape)", () => {
    const w = world(CARRIERS[5], { collection: false });
    expect(exposureSlugsFor(strikeOf(w.actor, "Jaws"), w.combatant.actor.items, TABLE, descriptionHash)).toHaveLength(1);
  });
  it("an item whose description changed is not reviewed: nothing found, not handled", () => {
    const w = world(CARRIERS[5], { mutate: (a) => { a.items.find((i) => i.name === "Filth Fever").system.description.value += "<p>edited</p>"; } });
    const strike = strikeOf(w.actor, "Jaws");
    expect(exposureSlugsFor(strike, w.combatant.actor.items, TABLE, descriptionHash)).toEqual([]);
    expect(strikeExposureHandled({ name: "Filth Fever", system: { description: { value: w.actor.items.find((i) => i.name === "Filth Fever").system.description.value } } }, strike, TABLE, descriptionHash)).toBe(false);
  });
  it("a creature with no Filth Fever item, and a slug with no item (grab, knockdown), find nothing", () => {
    const w = world(CARRIERS[5], { mutate: (a) => { a.items = a.items.filter((i) => i.name !== "Filth Fever"); } });
    expect(exposureSlugsFor(strikeOf(w.actor, "Jaws"), w.combatant.actor.items, TABLE, descriptionHash)).toEqual([]);
    const enormous = world(CARRIERS[0]);
    const slugs = exposureSlugsFor(strikeOf(enormous.actor, "Jaws"), enormous.combatant.actor.items, TABLE, descriptionHash).map((f) => f.slug);
    expect(slugs).toEqual(["filth-fever"]); // gnaw-bones and knockdown stay GM reminders
  });
});

describe("resolveStrikeExposureRider + settleStrikeExposure (#3665)", () => {
  const strikes = CARRIERS.flatMap((c) => c.strikes.map((s) => [`${c.name} ${s}`, c, s]));
  it.each(strikes)("%s: a hit that deals damage exposes once, with the creature's own DC and stage track", async (_n, c, name) => {
    const w = world(c);
    const strike = strikeOf(w.actor, name);
    expect(await rider(w, strike, "success")).toEqual({ exposed: [], queued: ["filth-fever"] });
    expect(w.target.actor.createEmbeddedDocuments).not.toHaveBeenCalled(); // nothing before the damage lands
    const r = await settleStrikeExposure(tracked(w, strike, 6));
    expect(r.exposed).toEqual(["Filth Fever"]);
    expect(w.target.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(w.deps.rollSave.mock.calls[0][1].save.dc).toBe(c.dc);
    expect(markerOf(w.target).slug).toBe(c.slug ?? { 14: "filth-fever-dc14", 19: "filth-fever-dc19", 20: "filth-fever-dc20" }[c.dc]);
    expect((await settleStrikeExposure(tracked(w, strike, 6)))).toBeNull(); // consumed: no second exposure
    expect(w.target.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });
  it("a critical hit exposes once, at the same DC", async () => {
    const w = world(CARRIERS[5]);
    const strike = strikeOf(w.actor, "Jaws");
    await rider(w, strike, "criticalSuccess");
    await settleStrikeExposure(tracked(w, strike, 12));
    expect(w.target.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(w.deps.rollSave.mock.calls[0][1].save.dc).toBe(20);
  });
  it("the Injured Weak Otyugh gets the day-length variant", async () => {
    const w = world(CARRIERS[7]);
    const strike = strikeOf(w.actor, "Jaws");
    await rider(w, strike, "success");
    await settleStrikeExposure(tracked(w, strike, 3));
    expect(markerOf(w.target).slug).toBe("filth-fever-dc20-day");
  });
  it.each(["failure", "criticalFailure", undefined])("a %s exposes nobody, queues nothing and clears an earlier queue", async (outcome) => {
    const w = world(CARRIERS[5]);
    const strike = strikeOf(w.actor, "Jaws");
    await rider(w, strike, "success"); // an earlier hit never reached its damage
    expect(await rider(w, strike, outcome)).toBeNull();
    expect(pendingStrikeExposures.size).toBe(0);
    expect(await settleStrikeExposure(tracked(w, strike, 5))).toBeNull();
    expect(w.target.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("a hit whose damage was fully negated (resistance, immunity, a negating reaction) exposes nobody and clears the queue", async () => {
    const w = world(CARRIERS[5]);
    const strike = strikeOf(w.actor, "Jaws");
    await rider(w, strike, "success");
    expect(await settleStrikeExposure(tracked(w, strike, 0))).toBeNull();
    expect(w.target.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(pendingStrikeExposures.size).toBe(0);
  });
  it("damage by another Strike, another target or another kind does not spend the queue", async () => {
    const c = CARRIERS[4];
    const w = world(c);
    const jaws = strikeOf(w.actor, "Jaws");
    await rider(w, jaws, "success");
    expect(await settleStrikeExposure({ ...tracked(w, jaws, 5), limb: "claw" })).toBeNull();
    expect(await settleStrikeExposure({ ...tracked(w, jaws, 5), target: { ...victim(), id: "other-pc" } })).toBeNull();
    expect(await settleStrikeExposure({ ...tracked(w, jaws, 5), kind: "elementalBlast" })).toBeNull();
    expect(w.target.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect((await settleStrikeExposure(tracked(w, jaws, 5))).exposed).toEqual(["Filth Fever"]);
  });
  it("both Strikes of a Carrion Golem expose independently (the second is the target's already-affected check)", async () => {
    const w = world(CARRIERS[4]);
    for (const name of ["Jaws", "Claw"]) {
      const strike = strikeOf(w.actor, name);
      await rider(w, strike, "success");
      expect((await settleStrikeExposure(tracked(w, strike, 4))).exposed).toEqual(["Filth Fever"]);
    }
    expect(w.deps.post.mock.calls.map((c) => c[0]).join()).toMatch(/already affected/);
    const other = world(CARRIERS[4]); // a fresh target for each Strike: two markers, two saves
    const claw = strikeOf(other.actor, "Claw");
    await rider(other, claw, "success");
    await settleStrikeExposure(tracked(other, claw, 4));
    expect(other.deps.rollSave).toHaveBeenCalledTimes(1);
  });
  it("a target immune to disease is told it is unaffected and gets no marker", async () => {
    const w = world(CARRIERS[5], { immunities: [{ type: "disease" }] });
    const strike = strikeOf(w.actor, "Jaws");
    await rider(w, strike, "success");
    await settleStrikeExposure(tracked(w, strike, 5));
    expect(w.target.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(w.deps.post.mock.calls[0][0]).toMatch(/unaffected by Filth Fever/);
  });
  it("an unreviewed item text exposes nobody and queues nothing", async () => {
    const w = world(CARRIERS[5], { mutate: (a) => { a.items.find((i) => i.name === "Filth Fever").system.description.value += "<p>edited</p>"; } });
    const strike = strikeOf(w.actor, "Jaws");
    expect(await rider(w, strike, "success")).toEqual({ exposed: [], queued: [] });
    expect(pendingStrikeExposures.size).toBe(0);
    expect(w.target.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("a creature with no Filth Fever item exposes nobody", async () => {
    const w = world(CARRIERS[5], { mutate: (a) => { a.items = a.items.filter((i) => i.name !== "Filth Fever"); } });
    const strike = strikeOf(w.actor, "Jaws");
    expect(await rider(w, strike, "success")).toEqual({ exposed: [], queued: [] });
  });
  it("a throwing exposure never aborts: the GM is whispered, the result is empty, nothing is thrown", async () => {
    const w = world(CARRIERS[5]);
    const strike = strikeOf(w.actor, "Jaws");
    const boom = vi.fn(async () => { throw new Error("no marker"); });
    await rider(w, strike, "success", { applyExposure: boom });
    await expect(settleStrikeExposure(tracked(w, strike, 5))).resolves.toEqual({ exposed: [] });
    expect(boom).toHaveBeenCalledTimes(1);
    expect(w.deps.whisper.mock.calls.join()).toMatch(/Filth Fever/);
  });
  it("an afflictions provider that is a function (the call-site thunk) is resolved with the combat, and a throwing provider is swallowed", async () => {
    const w = world(CARRIERS[5]);
    const strike = strikeOf(w.actor, "Jaws");
    const provider = vi.fn(async () => w.deps);
    await resolveStrikeExposureRider(w.combat, w.combatant, w.target, strike, "success", { afflictions: provider });
    await settleStrikeExposure(tracked(w, strike, 5));
    expect(provider).toHaveBeenCalledWith(w.combat);
    expect(w.target.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const bad = await resolveStrikeExposureRider(w.combat, w.combatant, w.target, strike, "success", { afflictions: async () => { throw new Error("table"); } });
    expect(bad).toEqual({ exposed: [], queued: [] });
  });
});

describe("finishOwnDamage settles the queue (#3665)", () => {
  const own = { loadTriggerTable: async () => {}, resolveReactions: async () => [] };
  it("a Strike's damage that removed Hit Points exposes the target; the damage seam is t.damaged from applyTrackedDamage", async () => {
    const w = world(CARRIERS[5]);
    const strike = strikeOf(w.actor, "Jaws");
    await rider(w, strike, "success");
    await finishOwnDamage(w.combat, { ...tracked(w, strike, 7), noted: false, damageTypes: ["piercing"], melee: true }, "success", own);
    expect(w.target.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });
  it("damage that removed nothing exposes nobody", async () => {
    const w = world(CARRIERS[5]);
    const strike = strikeOf(w.actor, "Jaws");
    await rider(w, strike, "success");
    await finishOwnDamage(w.combat, { ...tracked(w, strike, 0), noted: false, damageTypes: ["piercing"], melee: true }, "success", own);
    expect(w.target.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(pendingStrikeExposures.size).toBe(0);
  });
  it("a throwing settle never stops the own-damage events", async () => {
    const w = world(CARRIERS[5]);
    const strike = strikeOf(w.actor, "Jaws");
    await rider(w, strike, "success");
    const emit = vi.fn(async () => []);
    await expect(finishOwnDamage(w.combat, { ...tracked(w, strike, 7), noted: false, damageTypes: [], melee: true }, "success", { ...own, resolveReactions: emit, strikeExposure: async () => { throw new Error("x"); } })).resolves.toBeUndefined();
  });
});

describe("postStrikeRiderReminder stops whispering a handled slug (#3665)", () => {
  beforeEach(() => {
    globalThis.foundry = { utils: {} };
    globalThis.ChatMessage = { create: async (d) => { ChatMessage.calls.push(d); }, calls: [], getWhisperRecipients: () => [{ id: "gm1" }] };
    globalThis.game = { i18n: { format: () => "", localize: (k) => k }, messages: { contents: [] } };
    globalThis.fetch = async () => ({ ok: true, json: async () => JSON.parse(readFileSync(new URL("../data/npc-afflictions.json", import.meta.url), "utf8")) });
  });
  afterEach(() => { delete globalThis.foundry; delete globalThis.ChatMessage; delete globalThis.game; delete globalThis.fetch; });
  it("the Enormous Rat's reminder drops filth-fever and keeps its Gnaw Bones (knockdown has its own resolver)", async () => {
    const w = world(CARRIERS[0]);
    await postStrikeRiderReminder(w.combatant, strikeOf(w.actor, "Jaws"), "success");
    const text = ChatMessage.calls.map((c) => c.content).join("");
    expect(text).not.toMatch(/filth-fever|Filth Fever/);
    expect(text).toMatch(/Gnaw Bones/i);
  });
  it("an edited Filth Fever item is still reminded", async () => {
    const w = world(CARRIERS[5], { mutate: (a) => { a.items.find((i) => i.name === "Filth Fever").system.description.value += "<p>edited</p>"; } });
    await postStrikeRiderReminder(w.combatant, strikeOf(w.actor, "Jaws"), "success");
    expect(ChatMessage.calls.map((c) => c.content).join("")).toMatch(/Filth Fever/);
  });
  it("a creature with no Filth Fever item still gets the bare slug reminder", async () => {
    const w = world(CARRIERS[5], { mutate: (a) => { a.items = a.items.filter((i) => i.name !== "Filth Fever"); } });
    await postStrikeRiderReminder(w.combatant, strikeOf(w.actor, "Jaws"), "success");
    expect(ChatMessage.calls.map((c) => c.content).join("")).toMatch(/filth-fever \(no matching ability item/);
  });
});

describe("the table is loaded only when a Strike's effect reads like an affliction (#3665)", () => {
  it("a Strike whose effects have no affliction-like item never asks for the afflictions deps", async () => {
    const w = world(CARRIERS[0]);
    const strike = strikeOf(w.actor, "Jaws");
    strike.item.system = { attackEffects: { value: ["knockdown", "gnaw-bones"] } };
    const provider = vi.fn(async () => w.deps);
    expect(await resolveStrikeExposureRider(w.combat, w.combatant, w.target, strike, "success", { afflictions: provider })).toEqual({ exposed: [], queued: [] });
    expect(provider).not.toHaveBeenCalled();
  });
});

describe("dungeon-combat.mjs calls the rider at both landed-Strike sites (#3665, source pin)", () => {
  const src = readCombatSource();
  it("imports it and calls it once beside each resolveAttachRider, with the afflictionDeps function", () => {
    expect(src).toContain('import { resolveStrikeExposureRider } from "./strike-exposure-rider.mjs"');
    const call = "      await resolveAttachRider(combat, combatant, target, strike, outcome); // #2738\n      await resolveStrikeExposureRider(combat, combatant, target, strike, outcome, { afflictions: afflictionDeps }); // #3665\n";
    expect(src.split(call)).toHaveLength(3);
  });
});

describe("a name-only fallback is not a review (#3665)", () => {
  const strike = { slug: "bite", item: { system: { attackEffects: { value: ["befouled-body"] } } } };
  const reviewed = TABLE.entries.get("befouled-body").reviewed.sourceText;
  const itemWith = (html) => [{ name: "Befouled Body", type: "action", system: { slug: null, description: { value: html } } }];
  it("an unambiguous name with the reviewed text is found; the same name with edited text is not", () => {
    expect(exposureSlugsFor(strike, itemWith(reviewed), TABLE, descriptionHash).map((f) => f.def.slug)).toEqual(["befouled-body"]);
    expect(exposureSlugsFor(strike, itemWith(`${reviewed}<p>Stage 1 edited</p>`), TABLE, descriptionHash)).toEqual([]);
  });
});

// ---- Beyond the plan's 11 Strikes: the two other reviewed rows a Strike delivers today (pack scan) -----------------------------------------
// Jungle Drake / Stinger -> Jungle Drake Venom (slug jungle-drake-venom on the item) and Shriezyx / Fangs -> Numbing Toxin (item slug null). Their other
// exposures (Spit Venom, Flash Web) are save-outcome abilities, a different path that never reads a Strike's attackEffects.
const EXTRA = [
  { name: "Jungle Drake", file: "pathfinder-monster-core/jungle-drake", strike: "Stinger", effect: "jungle-drake-venom", item: "Jungle Drake Venom", dc: 24, slug: "jungle-drake-venom" },
  { name: "Shriezyx", file: "pathfinder-monster-core-2/shriezyx", strike: "Fangs", effect: "numbing-toxin", item: "Numbing Toxin", dc: 20, slug: "numbing-toxin" },
];
describe.each(EXTRA)("$name $strike: exactly one exposure per damaging hit (#3665)", (c) => {
  const worldOf = (o) => world({ ...c, strikes: [c.strike] }, o);
  it("the pack item hashes to the reviewed row at its own DC (hash match, live shape)", () => {
    const w = worldOf();
    const strike = strikeOf(w.actor, c.strike);
    expect(strike.item.system.attackEffects.value).toEqual([c.effect]);
    const found = exposureSlugsFor(strike, w.combatant.actor.items, TABLE, descriptionHash);
    expect(found.map((f) => `${f.item.name}:${f.def.slug}:${f.def.save.dc}`)).toEqual([`${c.item}:${c.slug}:${c.dc}`]);
  });
  it("a hit that deals damage starts one affliction marker and one save, even if settled twice", async () => {
    const w = worldOf();
    const strike = strikeOf(w.actor, c.strike);
    await rider(w, strike, "success");
    expect((await settleStrikeExposure(tracked(w, strike, 5))).exposed).toEqual([c.item]);
    expect(await settleStrikeExposure(tracked(w, strike, 5))).toBeNull();
    expect(w.target.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(w.deps.rollSave).toHaveBeenCalledTimes(1);
    expect(w.deps.rollSave.mock.calls[0][1].save.dc).toBe(c.dc);
    expect(findAfflictions(w.target.actor)).toHaveLength(1);
    expect(markerOf(w.target).slug).toBe(c.slug);
  });
  it("a hit fully negated by resistance exposes nobody; a miss exposes nobody", async () => {
    const w = worldOf();
    const strike = strikeOf(w.actor, c.strike);
    await rider(w, strike, "success");
    expect(await settleStrikeExposure(tracked(w, strike, 0))).toBeNull();
    expect(await rider(w, strike, "failure")).toBeNull();
    expect(await settleStrikeExposure(tracked(w, strike, 5))).toBeNull();
    expect(w.target.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  describe("the old GM reminder", () => {
    beforeEach(() => {
      globalThis.foundry = { utils: {} };
      globalThis.ChatMessage = { create: async (d) => { ChatMessage.calls.push(d); }, calls: [], getWhisperRecipients: () => [{ id: "gm1" }] };
      globalThis.game = { i18n: { format: () => "", localize: (k) => k }, messages: { contents: [] } };
      globalThis.fetch = async () => ({ ok: true, json: async () => JSON.parse(readFileSync(new URL("../data/npc-afflictions.json", import.meta.url), "utf8")) });
    });
    afterEach(() => { delete globalThis.foundry; delete globalThis.ChatMessage; delete globalThis.game; delete globalThis.fetch; });
    it("omits the handled slug (nothing is whispered: it is the Strike's only effect)", async () => {
      const w = worldOf();
      await postStrikeRiderReminder(w.combatant, strikeOf(w.actor, c.strike), "success");
      expect(ChatMessage.calls).toEqual([]);
    });
    it("still reminds when the item text was edited", async () => {
      const w = worldOf({ mutate: (a) => { a.items.find((i) => i.name === c.item).system.description.value += "<p>Stage 1 edited</p>"; } });
      await postStrikeRiderReminder(w.combatant, strikeOf(w.actor, c.strike), "success");
      expect(ChatMessage.calls.map((m) => m.content).join("")).toContain(c.item);
    });
  });
});
