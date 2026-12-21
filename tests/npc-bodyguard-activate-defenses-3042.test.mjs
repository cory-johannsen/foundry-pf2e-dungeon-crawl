import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import Ajv from "ajv";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { validateAllySingleTable, allySingleEntryFor, descriptorFromSingleEntry, setAllySingleTable, LEFT_OUT } from "../scripts/npc-ally-single-table.mjs";
import { parseSelfAbility } from "../scripts/npc-self-parse.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { registerTroopDefenceHooks } from "../scripts/troop-defence-hooks.mjs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { installGlobals, makeCombat, MODULE_ID, G } from "./helpers/feat-execution-fixture.mjs";
import { liveItem, member, putTokensOnScene } from "./helpers/troop-defence-fixture.mjs";
import { bonusOf, withUpdate } from "./helpers/while-adjacent-bonus.mjs";

// #3042: Bodyguard's Defense (the 1-action Bodyguard, Veteran Bodyguard and Master Bodyguard text) and Activate Defenses (the Clockwork Soldier's
// 8.7.2 text and the two clockwork vessels' older wording) as ally-single entries modelled on the Clockwork Infantry's Raise Defenses. Every item and
// effect is the REAL pf2e 8.7.2 pack data; the offer and the execution go through the REAL getPendingAgentTurn -> applyAgentDecision path and the
// adjacency end through the REAL registered hooks. Each case runs with plain and live-shaped actors: a Set `traits`, an id-form compendium source,
// `attributes.immunities` and `system.attributes.hp {value,max,temp}` on EVERY actor (#3130 / #3168 lesson).
const { packsDir } = requirePf2eDataDir();
const readPack = (rel) => JSON.parse(readFileSync(path.join(packsDir, rel), "utf8"));
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-ally-single-effects.json");
const schema = load("data/schema/npc-ally-single-effects.schema.json");
const slice = load("tests/fixtures/npc-ally-single-slice.json");
const { entries, problems } = validateAllySingleTable(raw);

const BODYGUARD = readPack("pathfinder-npc-core/mercenary/bodyguard.json");
const VETERAN = readPack("pfs-season-6-bestiary/6-18/veteran-bodyguard.json");
const MASTER = readPack("pfs-season-6-bestiary/6-18/master-bodyguard.json");
const NINTH = readPack("pfs-season-3-bestiary/3-11/ninth-army-bodyguard.json");
const SOLDIER = readPack("pathfinder-monster-core-2/clockwork-soldier.json");
const INFESTED = readPack("pfs-season-4-bestiary/4-06/infested-clockwork-vessel.json");
const POSSESSED = readPack("pfs-season-4-bestiary/4-06/possessed-clockwork-vessel.json");
const GUARD_EFFECT = readPack("bestiary-effects/effect-bodyguards-defense.json");
const PLATE_EFFECT = readPack("bestiary-effects/effect-activate-defenses.json");
const GUARD_UUID = `Compendium.pf2e.bestiary-effects.Item.${GUARD_EFFECT._id}`;
const PLATE_UUID = `Compendium.pf2e.bestiary-effects.Item.${PLATE_EFFECT._id}`;

const KEYS = { guard: "ally-single|bodyguards-defense", ninth: "ally-single|bodyguards-defense-ninth-army", soldier: "ally-single|activate-defenses-clockwork-soldier", vessel: "ally-single|activate-defenses-clockwork-vessel" };
const HASHES = { guard: "0e6e84f1cccbde", soldier: "14835f7e978a68", vessel: "050bb420d2f4d7", ninth: "0f752ba650f2d1" };
const textOf = (actor, name) => actor.items.find((i) => i.name === name).system.description.value;
const entryOf = (k) => entries.find((e) => e.key === KEYS[k]);

describe("the entries ship pinned to the real 8.7.2 texts (#3042)", () => {
  it("the table validates clean and holds the three new entries", () => {
    expect(problems).toEqual([]);
    for (const k of Object.keys(KEYS)) expect(entryOf(k), k).toBeTruthy();
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
  });
  it("each hash is the one computed from the real pack text (not copied from the slice)", () => {
    expect(descriptionHash(textOf(BODYGUARD, "Bodyguard's Defense"))).toBe(HASHES.guard);
    expect(descriptionHash(textOf(VETERAN, "Bodyguard's Defense"))).toBe(HASHES.guard);
    expect(descriptionHash(textOf(MASTER, "Bodyguard's Defense"))).toBe(HASHES.guard);
    expect(descriptionHash(textOf(SOLDIER, "Activate Defenses"))).toBe(HASHES.soldier);
    expect(descriptionHash(textOf(INFESTED, "Activate Defenses"))).toBe(HASHES.vessel);
    expect(descriptionHash(textOf(POSSESSED, "Activate Defenses"))).toBe(HASHES.vessel);
    expect(descriptionHash(textOf(NINTH, "Bodyguard's Defense"))).toBe(HASHES.ninth);
    expect(entryOf("guard").descriptionHash).toBe(HASHES.guard);
    expect(entryOf("soldier").descriptionHash).toBe(HASHES.soldier);
    expect(entryOf("vessel").descriptionHash).toBe(HASHES.vessel);
  });
  it("the linked effects are +2 circumstance AC for 1 round at turn-start, so bonus and duration match the texts", () => {
    for (const fx of [GUARD_EFFECT, PLATE_EFFECT]) {
      expect(fx.system.rules).toEqual([{ key: "FlatModifier", selector: "ac", type: "circumstance", value: 2 }]);
      expect(fx.system.duration).toMatchObject({ unit: "rounds", value: 1, expiry: "turn-start" });
    }
    expect(entryOf("guard").effectUuid).toBe(GUARD_UUID);
    expect(entryOf("soldier").effectUuid).toBe(PLATE_UUID);
    expect(entryOf("vessel").effectUuid).toBe(PLATE_UUID);
  });
  it("Bodyguard's Defense: one action, an adjacent ally (not itself), ends when no longer adjacent", () => {
    expect(entryOf("guard")).toMatchObject({ cost: 1, rangeFeet: 5, targetFilter: "creature", endsWhenNotAdjacent: true });
    expect(entryOf("guard").includeSelf).toBeUndefined();
    expect(entryOf("guard").replacesPrevious).toBeUndefined();
  });
  it("Activate Defenses: one action, the soldier or an adjacent creature, one plate at a time (replacesPrevious), ends when no longer adjacent", () => {
    for (const k of ["soldier", "vessel"]) {
      expect(entryOf(k), k).toMatchObject({ cost: 1, rangeFeet: 5, targetFilter: "creature", includeSelf: true, endsWhenNotAdjacent: true, replacesPrevious: true });
    }
  });
  it("every real creature's item matches its entry through the real parse, and the Ninth Army Bodyguard's different text does not", () => {
    setAllySingleTable(entries);
    try {
      for (const [actor, name, k] of [[BODYGUARD, "Bodyguard's Defense", "guard"], [VETERAN, "Bodyguard's Defense", "guard"], [MASTER, "Bodyguard's Defense", "guard"],
        [SOLDIER, "Activate Defenses", "soldier"], [INFESTED, "Activate Defenses", "vessel"], [POSSESSED, "Activate Defenses", "vessel"]]) {
        const item = liveItem(actor, name);
        expect(allySingleEntryFor(item, entries), `${actor.name} ${name}`).toBe(entryOf(k));
        expect(parseSelfAbility(item), `${actor.name} ${name}`).toMatchObject({ family: "allyEffectSingle", allySingleEntryKey: KEYS[k] });
      }
      // #3224: the Ninth Army Bodyguard's different text has its OWN entry, and the 1-action text still matches only the first
      const ninth = liveItem(NINTH, "Bodyguard's Defense");
      expect(allySingleEntryFor(ninth, entries)).toBe(entryOf("ninth"));
      expect(allySingleEntryFor(ninth, entries)).not.toBe(entryOf("guard"));
      expect(parseSelfAbility(ninth)).toMatchObject({ family: "allyEffectSingle", allySingleEntryKey: KEYS.ninth });
    } finally {
      setAllySingleTable(null);
    }
  });
  it("a changed text disables each entry", () => {
    for (const [actor, name, find, swap] of [[BODYGUARD, "Bodyguard's Defense", "+2", "+3"], [SOLDIER, "Activate Defenses", "+2", "+3"], [INFESTED, "Activate Defenses", "+2", "+3"]]) {
      const item = liveItem(actor, name);
      item.system.description.value = item.system.description.value.replace(find, swap);
      expect(allySingleEntryFor(item, entries), `${actor.name}`).toBeNull();
    }
  });
  it("the Clockwork Infantry's Raise Defenses entry is unchanged", () => {
    const rd = entries.find((e) => e.key === "ally-single|raise-defenses-clockwork-infantry");
    expect(rd).toMatchObject({ descriptionHash: "116bb38af6be10", cost: 1, rangeFeet: 5, includeSelf: true, endsWhenNotAdjacent: true, onceEachRound: true, effectUuid: "Compendium.pf2e.bestiary-effects.Item.szOyQaUgKZ09q4Ux" });
    expect(rd.replacesPrevious).toBeUndefined();
  });
  it("the descriptors carry the extras, with no frequency and no recharge (these texts have no frequency)", () => {
    const d = descriptorFromSingleEntry(entryOf("soldier"), liveItem(SOLDIER, "Activate Defenses"));
    expect(d.params).toMatchObject({ rangeFeet: 5, includeSelf: true, endsWhenNotAdjacent: true, replacesPrevious: true, effectUuid: PLATE_UUID });
    expect(d.frequency).toBeNull();
    expect(d.rechargeFormula).toBeNull();
    const g = descriptorFromSingleEntry(entryOf("guard"), liveItem(BODYGUARD, "Bodyguard's Defense"));
    expect(g.params.includeSelf).toBeUndefined();
    expect(g.params).toMatchObject({ endsWhenNotAdjacent: true, effectUuid: GUARD_UUID });
  });
  it("#3224: the Ninth Army Bodyguard's 2-action text is an entry now: the LEFT_OUT row is gone and the slice holds it as a built text", () => {
    expect(LEFT_OUT.find((l) => l.name === "Bodyguard's Defense")).toBeUndefined();
    expect(slice.leftOut.some((f) => f.name === "Bodyguard's Defense")).toBe(false);
    expect(slice.entries.some((f) => f.name === "Bodyguard's Defense" && f.descriptionHash === HASHES.ninth)).toBe(true);
  });
  it("#3224: the Ninth Army entry: two actions, 30 feet, whileAdjacent, the see-and-hear filter, the real effect, allies only, pinned to its own hash", () => {
    expect(entryOf("ninth")).toMatchObject({
      name: "Bodyguard's Defense", descriptionHash: HASHES.ninth, cost: 2, rangeFeet: 30, targetFilter: "creature", whileAdjacent: true,
      filters: [{ type: "userSeesAndHearsTarget" }], effectUuid: GUARD_UUID,
    });
    expect(entryOf("ninth").includeSelf).toBeUndefined();
    expect(entryOf("ninth").endsWhenNotAdjacent).toBeUndefined();
    expect(entryOf("ninth").descriptionHash).not.toBe(entryOf("guard").descriptionHash);
    const d = descriptorFromSingleEntry(entryOf("ninth"), liveItem(NINTH, "Bodyguard's Defense"));
    expect(d.cost).toBe(2);
    expect(d.params).toMatchObject({ rangeFeet: 30, whileAdjacent: true, effectUuid: GUARD_UUID, filters: [{ type: "userSeesAndHearsTarget" }] });
    expect(d.params.endsWhenNotAdjacent).toBeUndefined();
  });
  it("#3224: a changed Ninth Army text disables its entry", () => {
    const item = liveItem(NINTH, "Bodyguard's Defense");
    item.system.description.value = item.system.description.value.replace("+2", "+3");
    expect(allySingleEntryFor(item, entries)).toBeNull();
  });
});

// ---- the real turn -------------------------------------------------------------------------------------------------------------------------
const docOf = (fx, uuid) => ({
  uuid, slug: fx.name.toLowerCase().replace(/'/g, "").replace(/[^a-z0-9]+/g, "-"), name: fx.name, system: { rules: fx.system.rules, duration: fx.system.duration },
  toObject() {
    return { _id: "orig", name: this.name, type: "effect", img: "x", system: { rules: structuredClone(fx.system.rules), duration: { ...fx.system.duration }, slug: this.slug }, flags: { core: { sourceId: uuid } } };
  },
});

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  const docs = { [GUARD_UUID]: docOf(GUARD_EFFECT, GUARD_UUID), [PLATE_UUID]: docOf(PLATE_EFFECT, PLATE_UUID) };
  globalThis.fromUuid = vi.fn(async (uuid) => docs[uuid] ?? null);
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = Number(this.formula); return this; } async toMessage() {} };
  setAllySingleTable(entries);
});
afterEach(() => setAllySingleTable(null));

/** A member whose actor carries every field a live one does for the readers in play: immunities and hp {value,max,temp}. */
function mk(id, gx, gy, opts, live) {
  const c = member(id, gx, gy, { traits: ["humanoid"], ...opts, source: live ? (opts.source ?? `Compendium.pf2e.pathfinder-npc-core.Actor.${"a".repeat(16)}`) : null });
  c.actor.attributes = { ...(c.actor.attributes ?? {}), immunities: [] };
  c.actor.system.attributes = { ...(c.actor.system.attributes ?? {}), hp: { value: 20, max: 20, temp: 0 } };
  if (live) c.actor.traits = new Set(opts.traits ?? ["humanoid"]);
  return c;
}

/** The guard at (1,1); `adj` at (2,1), `diag` at (2,2), `gap` at (3,1) (one square away); `foe` hostile at (1,2) touching. */
function scene({ actor, itemName, target, live, round = 1 }) {
  const item = liveItem(actor, itemName, "ab1", "grd");
  const grd = mk("grd", 1, 1, { name: actor.name, items: [item], level: 5, traits: ["humanoid"] }, live);
  grd.initiative = 12;
  const adj = mk("adj", 2, 1, { name: "Ally", traits: ["humanoid"] }, live);
  const diag = mk("diag", 2, 2, { name: "Diagonal", traits: ["humanoid"] }, live);
  const gap = mk("gap", 3, 1, { name: "Gap", traits: ["humanoid"] }, live);
  const combat = makeCombat(grd, [adj, diag, gap], { picks: ["adj", "diag", "grd"].map((targetId) => ({ type: "npcSelf", slug: itemName === "Activate Defenses" ? "activate-defenses" : "bodyguard-s-defense", targetId, rationale: "guard" })), actionsRemaining: 3, width: 24 });
  combat.round = round;
  combat.turns = [grd, adj, diag, gap];
  putTokensOnScene(combat);
  return { grd, adj, diag, gap, combat, item };
}
const offers = async (combat, name) => (await getPendingAgentTurn(combat)).npcSelfVocabulary.filter((v) => v.name === name);
const created = (c) => c.actor.createEmbeddedDocuments.mock.calls.flatMap(([, docs]) => docs);
const effects = (c) => c.actor.itemTypes.effect.map((e) => e.name);

describe.each([[false], [true]])("Bodyguard's Defense through the real turn (live shape %s)", (live) => {
  const sc = (target = "adj", round = 1) => scene({ actor: BODYGUARD, itemName: "Bodyguard's Defense", target, live, round });
  it("is offered for each adjacent ally (diagonal included), never the bodyguard itself and never one a square away", async () => {
    const s = sc();
    const found = await offers(s.combat, "Bodyguard's Defense");
    expect(found.map((v) => v.targetId).sort()).toEqual(["adj", "diag"]);
    expect(found[0]).toMatchObject({ type: "npcSelf", cost: 1 });
  });
  it("is not offered once its text changes", async () => {
    const s = sc();
    s.item.system.description.value = s.item.system.description.value.replace("+2", "+3");
    expect(await offers(s.combat, "Bodyguard's Defense")).toEqual([]);
  });
  it("applies the real effect to the ally, flagged with both token ids to end when not adjacent, counted from the bodyguard's initiative", async () => {
    const s = sc();
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "grd", "npcSelf:ab1:adj", "guard");
    const [doc] = created(s.adj);
    expect(doc.name).toBe("Effect: Bodyguard's Defense");
    expect(doc.system.rules).toEqual([{ key: "FlatModifier", selector: "ac", type: "circumstance", value: 2 }]);
    expect(doc.system.duration).toMatchObject({ expiry: "turn-start", unit: "rounds", value: 1 });
    expect(doc.system.start).toEqual({ value: 1000, initiative: 12 });
    expect(doc.flags[MODULE_ID]).toMatchObject({ agentSelfEffect: true, endsWhenNotAdjacent: { sourceTokenId: "grd", targetTokenId: "adj" } });
    expect(doc.flags[MODULE_ID].endsWithCombat).toBe(true); // a rounds / turn-start duration is combat-scoped (scripts/combat-scoped-effect.mjs), swept at combat end
    expect(created(s.diag)).toEqual([]);
    expect(created(s.grd)).toEqual([]);
    expect(s.item.toMessage).toHaveBeenCalledTimes(1);
  });
  it("an ally that already has the effect is not offered it again", async () => {
    const s = sc();
    s.adj.actor.itemTypes.effect.push({ slug: "effect-bodyguards-defense", system: { context: { origin: { item: "x" } } } });
    expect((await offers(s.combat, "Bodyguard's Defense")).map((v) => v.targetId)).toEqual(["diag"]);
  });
  it("the bonus ends through the registered hooks when the ally walks out of adjacency, and not while it stays adjacent", async () => {
    const s = sc();
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "grd", "npcSelf:ab1:adj", "guard");
    const handlers = {};
    registerTroopDefenceHooks({ on: (name, fn) => { (handlers[name] ??= []).push(fn); } }, { isActiveGm: () => true });
    s.adj.token.y += G; // (2,2): still touching
    for (const fn of handlers.updateToken) await fn(s.adj.token, { y: s.adj.token.y });
    expect(effects(s.adj)).toEqual(["Effect: Bodyguard's Defense"]);
    s.adj.token.x += 3 * G;
    for (const fn of handlers.updateToken) await fn(s.adj.token, { x: s.adj.token.x });
    expect(effects(s.adj)).toEqual([]);
  });
  it("the Veteran and Master Bodyguards (same text) are offered it too", async () => {
    for (const actor of [VETERAN, MASTER]) {
      const s = scene({ actor, itemName: "Bodyguard's Defense", target: "adj", live });
      expect((await offers(s.combat, "Bodyguard's Defense")).map((v) => v.targetId).sort(), actor.name).toEqual(["adj", "diag"]);
    }
  });
});

describe.each([[false], [true]])("Activate Defenses through the real turn (live shape %s)", (live) => {
  const sc = (actor, target = "adj", round = 1) => scene({ actor, itemName: "Activate Defenses", target, live, round });
  it.each([["Clockwork Soldier (8.7.2 text)", SOLDIER], ["Infested Clockwork Vessel", INFESTED], ["Possessed Clockwork Vessel", POSSESSED]])("%s: offered for itself and each adjacent ally, not one a square away", async (_n, actor) => {
    const s = sc(actor);
    expect((await offers(s.combat, "Activate Defenses")).map((v) => v.targetId).sort()).toEqual(["adj", "diag", "grd"]);
  });
  it("is not offered once its text changes", async () => {
    const s = sc(SOLDIER);
    s.item.system.description.value = s.item.system.description.value.replace("+2", "+3");
    expect(await offers(s.combat, "Activate Defenses")).toEqual([]);
  });
  it("an adjacent creature gets the real effect with the adjacency record; the soldier itself gets it with none", async () => {
    const a = sc(SOLDIER, "adj");
    await getPendingAgentTurn(a.combat);
    await applyAgentDecision(a.combat, "grd", "npcSelf:ab1:adj", "guard");
    const [doc] = created(a.adj);
    expect(doc.name).toBe("Effect: Activate Defenses");
    expect(doc.system.rules).toEqual([{ key: "FlatModifier", selector: "ac", type: "circumstance", value: 2 }]);
    expect(doc.flags[MODULE_ID]).toMatchObject({ agentSelfEffect: true, endsWhenNotAdjacent: { sourceTokenId: "grd", targetTokenId: "adj" } });
    const b = sc(SOLDIER, "grd");
    await getPendingAgentTurn(b.combat);
    await applyAgentDecision(b.combat, "grd", "npcSelf:ab1:grd", "guard");
    const [own] = created(b.grd);
    expect(own.name).toBe("Effect: Activate Defenses");
    expect(own.flags[MODULE_ID].endsWhenNotAdjacent).toBeUndefined();
    expect(created(b.adj)).toEqual([]);
  });
  it("using it again ends the first plate: the earlier effect is gone and the new one is on the new target (one plate at a time)", async () => {
    const s = sc(SOLDIER, "adj");
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "grd", "npcSelf:ab1:adj", "guard");
    expect(effects(s.adj)).toEqual(["Effect: Activate Defenses"]);
    s.combat.getFlag(MODULE_ID, "agentTurnState").actionsRemaining = 3;
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "grd", "npcSelf:ab1:diag", "guard");
    expect(effects(s.adj)).toEqual([]);
    expect(effects(s.diag)).toEqual(["Effect: Activate Defenses"]);
  });
  it("the plate ends through the registered hooks when the creature walks away", async () => {
    const s = sc(SOLDIER, "adj");
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "grd", "npcSelf:ab1:adj", "guard");
    const handlers = {};
    registerTroopDefenceHooks({ on: (name, fn) => { (handlers[name] ??= []).push(fn); } }, { isActiveGm: () => true });
    s.adj.token.x += 3 * G;
    for (const fn of handlers.updateToken) await fn(s.adj.token, { x: s.adj.token.x });
    expect(effects(s.adj)).toEqual([]);
  });
});

// ---- #3224: the Ninth Army Bodyguard through the real turn ----------------------------------------------------------------------------------
/** Effects created on `c` get a working `update` (dotted keys, as Foundry's), so the toggle really lands on the stored flags. */
function updatable(c) {
  const create = c.actor.createEmbeddedDocuments;
  c.actor.createEmbeddedDocuments = vi.fn(async (...args) => (await create(...args)).map(withUpdate));
}
/** The bodyguard "grd" at (1,1); `near` (5,1) 20 ft; `adj` (2,1) touching; `behind` (1,4) 15 ft but behind a wall; `far` (9,1) 40 ft; `foe` hostile at (1,2). */
function ninthScene({ live, conditions = [] }) {
  const item = liveItem(NINTH, "Bodyguard's Defense", "ab1", "grd");
  const grd = mk("grd", 1, 1, { name: NINTH.name, items: [item], level: 5, traits: ["humanoid"], conditions }, live);
  grd.initiative = 12;
  const near = mk("near", 5, 1, { name: "Near", traits: ["humanoid"] }, live);
  const adj = mk("adj", 2, 1, { name: "Adjacent", traits: ["humanoid"] }, live);
  const behind = mk("behind", 1, 4, { name: "Behind", traits: ["humanoid"] }, live);
  const far = mk("far", 9, 1, { name: "Far", traits: ["humanoid"] }, live);
  for (const c of [near, adj, behind, far]) updatable(c);
  const combat = makeCombat(grd, [near, adj, behind, far], { picks: ["near", "adj"].map((targetId) => ({ type: "npcSelf", slug: "bodyguard-s-defense", targetId, rationale: "guard" })), actionsRemaining: 3, width: 24 });
  combat.scene.height = 10 * G;
  combat.scene.walls = { contents: [{ c: [0, 3 * G, 6 * G, 3 * G], move: 20, sight: 20, sound: 20, door: 0 }] }; // a wall on a grid line between rows 2 and 3: blocks (1,1) -> (1,4), not row 1
  combat.turns = [grd, near, adj, behind, far];
  putTokensOnScene(combat);
  return { grd, near, adj, behind, far, combat, item };
}
const effectOn = (c) => c.actor.itemTypes.effect.find((e) => e.name === "Effect: Bodyguard's Defense");

describe.each([[false], [true]])("the Ninth Army Bodyguard's Defense through the real turn (live shape %s, #3224)", (live) => {
  it("offers it only for allies it can see and hear within 30 feet: 20 ft and touching yes; behind a wall and 40 ft away no; never itself", async () => {
    const s = ninthScene({ live });
    const found = await offers(s.combat, "Bodyguard's Defense");
    expect(found.map((v) => v.targetId).sort()).toEqual(["adj", "near"]);
    expect(found[0]).toMatchObject({ type: "npcSelf", cost: 2 });
  });
  it("a deafened or blinded bodyguard offers it to nobody", async () => {
    for (const slug of ["deafened", "blinded"]) {
      const s = ninthScene({ live, conditions: [slug] });
      expect(await offers(s.combat, "Bodyguard's Defense"), slug).toEqual([]);
    }
  });
  it("a silenced ally is not offered it", async () => {
    const s = ninthScene({ live });
    s.near.actor.itemTypes.effect.push({ slug: "silenced", system: {} });
    expect((await offers(s.combat, "Bodyguard's Defense")).map((v) => v.targetId)).toEqual(["adj"]);
  });
  it("a creature 20 feet away gets the effect with the bonus OFF; moving it adjacent turns the +2 on; stepping away turns it off (the effect stays); back on again", async () => {
    const s = ninthScene({ live });
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "grd", "npcSelf:ab1:near", "guard");
    const eff = effectOn(s.near);
    expect(eff, "created on the chosen creature").toBeTruthy();
    expect(eff.flags[MODULE_ID].whileAdjacent).toEqual({ sourceTokenId: "grd", targetTokenId: "near", active: false, on: 0 });
    expect(eff.flags[MODULE_ID].endsWhenNotAdjacent).toBeUndefined();
    expect(eff.system.duration).toMatchObject({ expiry: "turn-start", unit: "rounds", value: 1 });
    expect(s.item.toMessage).toHaveBeenCalledTimes(1);
    expect(bonusOf(eff)).toBe(0); // not adjacent when picked: the effect exists, the bonus does not
    const handlers = {};
    registerTroopDefenceHooks({ on: (name, fn) => { (handlers[name] ??= []).push(fn); } }, { isActiveGm: () => true });
    const move = async (gx) => {
      s.near.token.x = gx * G; // the document already at the destination (the plain shape)
      for (const fn of handlers.updateToken) await fn(s.near.token, { x: s.near.token.x });
    };
    await move(2 + 0); // (2,1) is the bodyguard's neighbour? the bodyguard is at (1,1): (2,1) touches
    expect(bonusOf(eff)).toBe(2);
    await move(6);
    expect(bonusOf(eff)).toBe(0);
    expect(effectOn(s.near)).toBe(eff); // never deleted
    await move(2);
    expect(bonusOf(eff)).toBe(2);
  });
  it("a creature already adjacent when picked has the +2 at once", async () => {
    const s = ninthScene({ live });
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "grd", "npcSelf:ab1:adj", "guard");
    const eff = effectOn(s.adj);
    expect(eff.flags[MODULE_ID].whileAdjacent).toMatchObject({ active: true, on: 1 });
    expect(bonusOf(eff)).toBe(2);
  });
  it("the bodyguard becoming Unconscious mid-duration turns it off, and ending the condition turns it back on while still adjacent", async () => {
    const s = ninthScene({ live });
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "grd", "npcSelf:ab1:adj", "guard");
    const eff = effectOn(s.adj);
    const handlers = {};
    registerTroopDefenceHooks({ on: (name, fn) => { (handlers[name] ??= []).push(fn); } }, { isActiveGm: () => true });
    const cond = { id: "u1", type: "condition", slug: "unconscious", parent: s.grd.actor };
    s.grd.actor.getActiveTokens = () => [s.grd.token];
    s.grd.actor.conditions = { items: [{ slug: "unconscious", id: "u1" }], [Symbol.iterator]() { return this.items[Symbol.iterator](); } };
    for (const fn of handlers.createItem) await fn(cond);
    expect(bonusOf(eff)).toBe(0);
    s.grd.actor.conditions = [];
    for (const fn of handlers.deleteItem) await fn(cond);
    expect(bonusOf(eff)).toBe(2);
  });
  it("an ally that already has the effect is not offered it again", async () => {
    const s = ninthScene({ live });
    s.near.actor.itemTypes.effect.push({ slug: "effect-bodyguards-defense", system: { context: { origin: { item: "x" } } } });
    expect((await offers(s.combat, "Bodyguard's Defense")).map((v) => v.targetId)).toEqual(["adj"]);
  });
});
