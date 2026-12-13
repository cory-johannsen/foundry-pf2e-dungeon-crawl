// #2285 Task 2: the Smoke Curtain and Alchemical Shot executors, driven through executeGunslingerFeat (the dispatch the
// game uses) with real pf2e 8.7.2 feat text, real compendium weapons, real bombs and a REAL prose-zones createZone against
// a fake scene whose Regions test points against their own circle (so "inside" and "outside" are geometry, not a flag).
// The agent-decision wiring is in gunslinger-smoke-alchemical-wiring.test.mjs.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, computeGunslingerVocabularyEntries, executeGunslingerFeat } from "../scripts/dungeon-combat.mjs";
import { firearmFacts, isJammed, setMisfireRule } from "../scripts/firearm-state.mjs";
import { configureZoneEffects, sweepExpiredZones, ZONE_EFFECT_BEHAVIOR_TYPE, TERRAIN_BEHAVIOR_TYPE } from "../scripts/prose-zones.mjs";
import { conditionItemUuid } from "../scripts/condition-uuid.mjs";
import { makeCombatant } from "./helpers/feat-execution-fixture.mjs";
import { ammoItem, firearmStrike, gunslingerSetup, installGlobals, liveWeapon, turnState } from "./helpers/firearm-fixture.mjs";
import { featItem, liveBomb, powder, sourceBomb } from "./helpers/shot-feats-fixture.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const G = 100;
const BACKUP_FEAT = JSON.parse(readFileSync(new URL("./fixtures/instant-backup-real.json", import.meta.url), "utf8")).feat;

beforeEach(() => {
  installGlobals();
  globalThis.ChatMessage = { ...(globalThis.ChatMessage ?? {}), getSpeaker: () => ({}) };
  globalThis.CONFIG.RegionBehavior = { dataModels: { [ZONE_EFFECT_BEHAVIOR_TYPE]: {}, [TERRAIN_BEHAVIOR_TYPE]: {} } };
  globalThis.CONFIG.Dice.rolls = [
    class DamageRoll {
      constructor(formula) { this.formula = formula; }
      async evaluate() { this.total = 4; return this; }
    },
  ];
});
afterEach(() => { setMisfireRule(null); configureZoneEffects(null); vi.restoreAllMocks(); });

/** The weapon's Strike with scripted outcomes; like the system, a ranged Strike spends a round through consumeAmmo. */
function scripted(weapon, outcomes, calls) {
  const strike = firearmStrike(weapon);
  const queue = [...outcomes];
  strike.variants.forEach((v, i) => {
    v.roll = vi.fn(async () => {
      calls?.push(`strike:${i}`);
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: queue.shift() ?? "failure" } } }, rolls: [{}] });
      if (weapon.system.range) await weapon.consumeAmmo();
    });
  });
  strike.damage = vi.fn(async () => null);
  strike.critical = vi.fn(async () => null);
  return strike;
}

/** A fake scene: Regions are created with `testPoint` against their own circle; tokens carry their actor. */
function fakeScene(combat, combatants) {
  const regions = [];
  let n = 0;
  const scene = combat.scene;
  // a Foundry Collection also answers filter / map / find / some, which the turn builder calls on scene.regions
  scene.regions = { get contents() { return regions; }, get: (id) => regions.find((r) => r.id === id), filter: (f) => regions.filter(f), map: (f) => regions.map(f), find: (f) => regions.find(f), some: (f) => regions.some(f) };
  scene.tokens = { contents: [], get: (id) => scene.tokens.contents.find((t) => t.id === id) };
  for (const c of combatants) {
    Object.assign(c.token, { id: `tok-${c.id}`, actor: c.actor, elevation: 0, parent: scene });
    c.tokenId = `tok-${c.id}`;
    scene.tokens.contents.push(c.token);
  }
  scene.createEmbeddedDocuments = vi.fn(async (_type, docs) => docs.map((d) => {
    const region = {
      id: `r${++n}`, ...d,
      getFlag: (ns, key) => region.flags?.[ns]?.[key],
      testPoint: (p) => { const s = region.shapes[0]; return Math.hypot(p.x - s.x, p.y - s.y) <= s.radius; },
    };
    regions.push(region);
    return region;
  }));
  scene.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { for (const id of ids) regions.splice(regions.findIndex((r) => r.id === id), 1); });
  return { scene, regions };
}

/** Zone effect deps over `actor.items` (each effect a plain object carrying its flags), as prose-zones.test.mjs does. */
function zoneDeps() {
  const regionIdOf = (i) => i?.flags?.[MODULE_ID]?.zoneEffect?.regionId;
  return {
    fromUuid: vi.fn(async () => { throw new Error("an inline effect needs no uuid lookup"); }),
    createEffectOn: vi.fn(async (actor, source) => { actor.items.push(source); }),
    holdsEffect: (actor, regionId) => actor.items.some((i) => regionIdOf(i) === regionId),
    removeEffectFrom: vi.fn(async (actor, regionId) => { actor.items = actor.items.filter((i) => regionIdOf(i) !== regionId); }),
    dispositionOf: () => 0,
  };
}

const dose = (quantity) => powder(quantity);
const pistol = (over = {}) => liveWeapon("flintlock-pistol", { rounds: 1, ...over });

/** A Gunslinger (id "gs", token at 0,0) with `extras`, a foe at `foeAt` squares and an outsider 20 squares away. */
function setup({ kind, weapon = pistol(), outcomes = ["success"], extras = [], foeAt = 2, feats = [], nextTurnKnown = true }) {
  const calls = [];
  const foe = makeCombatant({ id: "orc", gx: foeAt, gy: 0, disposition: 1 });
  const outsider = makeCombatant({ id: "far", gx: 20, gy: 3, disposition: 1 });
  const strike = scripted(weapon, outcomes, calls);
  const { gunslinger, combat, actor } = gunslingerSetup({ weapons: [weapon], stack: [ammoItem(weapon.system.ammo.baseType, 5)], foes: [foe, outsider], picks: [], actionsRemaining: 3, feats: [featItem(kind), ...feats], strikes: [strike] });
  actor.name = "Gunslinger";
  actor.level = 8;
  actor.classDC = { dc: { value: 24 } };
  actor.applyDamage = vi.fn(async () => {});
  actor.itemTypes.weapon = [weapon, ...extras.filter((i) => i.type === "weapon")];
  actor.itemTypes.consumable = extras.filter((i) => i.type === "consumable");
  actor.items = [...actor.items, ...extras, ...feats]; // feats (Instant Backup) are read from actor.items by the reaction
  const everyone = [gunslinger, foe, outsider];
  combat.combatants = Object.assign(everyone, { get: (id) => everyone.find((c) => c.id === id) });
  combat.turns = nextTurnKnown ? everyone : [];
  const { scene, regions } = fakeScene(combat, everyone);
  const deps = zoneDeps();
  configureZoneEffects(deps);
  const asFoe = (c) => ({ id: c.id, name: c.id, hasLineOfSight: true, distanceSquares: Math.abs(c.token.x / G), distanceFeet: Math.abs(c.token.x / G) * 5, token: c.token, actor: c.actor });
  const entries = () => computeGunslingerVocabularyEntries(actor, [asFoe(foe)], 3, { featureCtx: { firearms: firearmFacts(actor) }, gridDistanceFt: 5, demoralizeImmune: () => false });
  const entry = entries().find((e) => e.gunslingerKind === kind);
  const candidate = entry ? { type: "feat", kind: "gunslinger", gunslingerKind: entry.gunslingerKind, slug: entry.baseSlug, itemId: entry.itemId, weaponId: entry.weaponId, weaponSlug: entry.weaponSlug, targetId: entry.targetId, cost: entry.cost } : null;
  const pickId = entry ? `feat:${entry.itemId}:${entry.targetId}:${entry.slug}` : null;
  if (entry) turnState(combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
  return { gunslinger, combat, actor, foe, outsider, weapon, strike, scene, regions, deps, candidate, calls, entries, pickId, decide: () => applyAgentDecision(combat, "gs", pickId, "r"), run: (over = {}) => executeGunslingerFeat(combat, gunslinger, { ...candidate, ...over }) };
}

describe("Smoke Curtain", () => {
  const sc = (over = {}) => setup({ kind: "smokeCurtain", extras: [dose(2)], ...over });

  it("Strikes at the turn's multiple attack penalty and reports one attack", async () => {
    const s = sc();
    turnState(s.combat).mapIncrement = 1;
    const result = await s.run();
    expect(s.strike.variants[1].roll).toHaveBeenCalledTimes(1);
    expect(s.strike.variants[0].roll).not.toHaveBeenCalled();
    expect(result).toMatchObject({ performed: true, attacks: 1, strikeRecords: [{ targetId: "orc", outcome: "success" }] });
  });

  it("creates one 20-foot emanation zone on the shooter that does not follow it and ends at its next turn", async () => {
    const s = sc();
    await s.run();
    expect(s.scene.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [region] = s.regions;
    expect(region.name).toBe("Smoke Curtain");
    expect(region.shapes[0]).toMatchObject({ type: "circle", x: 50, y: 50, radius: 50 + (20 / 5) * G });
    const zone = region.flags[MODULE_ID].zone;
    expect(zone).toMatchObject({ itemKey: "smoke-curtain|gs", sourceTokenId: "tok-gs", followsSource: false, expiresAtRoundTurn: { round: 2, turn: 0 }, effect: { who: "any" } });
    expect(zone.effect.uuid).toBeUndefined();
    expect(region.behaviors.map((b) => b.type)).toContain(ZONE_EFFECT_BEHAVIOR_TYPE);
  });

  it("gives Concealed to a creature inside the smoke and not to one outside, with the inline effect's own shape", async () => {
    const s = sc();
    await s.run();
    const inside = s.foe.actor.items;
    expect(inside).toHaveLength(1);
    expect(inside[0]).toMatchObject({ type: "effect", name: "Effect: Smoke Curtain (Concealed)", flags: { [MODULE_ID]: { zoneEffect: { regionId: s.regions[0].id } } } });
    expect(inside[0].system.rules).toEqual([{ key: "GrantItem", uuid: conditionItemUuid("concealed"), inMemoryOnly: true }]);
    expect(inside[0].system.duration).toMatchObject({ unit: "unlimited" });
    expect(s.outsider.actor.items).toEqual([]);
    expect(s.actor.items.filter((i) => i.type === "effect")).toHaveLength(1); // the shooter is inside its own smoke
  });

  it("the smoke and its Concealed effect are gone once its expiry turn is reached", async () => {
    const s = sc();
    await s.run();
    expect(await sweepExpiredZones(s.scene, 0, { round: 1, turn: 2 })).toEqual([]);
    expect(s.regions).toHaveLength(1);
    const removed = await sweepExpiredZones(s.scene, 0, { round: 2, turn: 0 });
    expect(removed).toHaveLength(1);
    expect(s.regions).toHaveLength(0);
    expect(s.foe.actor.items.filter((i) => i.type === "effect")).toEqual([]);
  });

  it("misfires on a critical failure only: a plain failure and a success leave the firearm working", async () => {
    for (const outcome of ["success", "criticalSuccess", "failure"]) {
      const s = sc({ outcomes: [outcome] });
      const result = await s.run();
      expect(isJammed(s.weapon), outcome).toBe(false);
      expect(result.strikeRecords[0].outcome).toBe(outcome);
      expect(s.regions, outcome).toHaveLength(1); // the smoke is made whatever the Strike did
    }
    const s = sc({ outcomes: ["criticalFailure"] });
    const result = await s.run();
    expect(isJammed(s.weapon)).toBe(true);
    expect(result.strikeRecords[0].outcome).toBe("criticalFailure");
    expect(result.results[0].text).toContain("jams");
    expect(s.regions).toHaveLength(1);
  });

  it("does not consume the black powder, and says so; the card carries the outside-concealment flat-check note", async () => {
    const stack = dose(2);
    const s = setup({ kind: "smokeCurtain", extras: [stack] });
    const result = await s.run();
    expect(stack.update).not.toHaveBeenCalled();
    expect(stack.delete).not.toHaveBeenCalled();
    expect(stack.system.quantity).toBe(2);
    expect(result.gmNote).toMatch(/DC 5 flat check/);
    expect(result.gmNote).toMatch(/black powder is not consumed/i);
  });

  it("a compendium-shaped dose stack works the same", async () => {
    const s = sc({ extras: [powder(1, { live: false })] });
    expect((await s.run()).performed).toBe(true);
  });

  it("a zone that cannot be created reports a GM note and does not lose the Strike", async () => {
    const s = sc({ outcomes: ["criticalSuccess"] });
    s.scene.createEmbeddedDocuments.mockRejectedValueOnce(new Error("no region"));
    const result = await s.run();
    expect(result).toMatchObject({ performed: true, attacks: 1, strikeRecords: [{ outcome: "criticalSuccess" }] });
    expect(result.gmNote).toMatch(/could not be created/);
    expect(s.regions).toHaveLength(0);
  });

  it("with no next turn to read, the smoke is made but the GM is told to end it by hand", async () => {
    const s = sc({ nextTurnKnown: false });
    const result = await s.run();
    expect(s.regions[0].flags[MODULE_ID].zone.expiresAtRoundTurn).toBeNull();
    expect(result.gmNote).toMatch(/next turn/);
  });

  it("a pick that no longer holds (no powder, unloaded, unpinned rule, out of range) spends nothing and Strikes nothing", async () => {
    const noPowder = sc();
    noPowder.actor.itemTypes.consumable = [];
    noPowder.actor.items = noPowder.actor.items.filter((i) => i.type !== "consumable");
    expect(await noPowder.run()).toEqual({ performed: false });
    const unloaded = sc();
    unloaded.weapon.subitems = [];
    expect(await unloaded.run()).toEqual({ performed: false });
    const unpinned = sc();
    setMisfireRule({ pinned: false, text: "", reviewer: null, flatCheckDc: null, effect: "jam" });
    expect(await unpinned.run()).toEqual({ performed: false });
    setMisfireRule(null);
    const far = sc();
    far.foe.token.x = 60 * G;
    expect(await far.run()).toEqual({ performed: false });
    for (const s of [noPowder, unloaded, unpinned, far]) {
      expect(s.strike.variants.every((v) => v.roll.mock.calls.length === 0)).toBe(true);
      expect(s.scene.createEmbeddedDocuments).not.toHaveBeenCalled();
    }
  });
});

describe("Smoke Curtain through the Instant Backup reaction (#2290)", () => {
  const swappable = (slug, over = {}) => {
    const w = liveWeapon(slug, over);
    w.update = vi.fn(async (changes) => {
      for (const [key, value] of Object.entries(changes)) if (key.startsWith("system.equipped.")) w.system.equipped = { ...w.system.equipped, [key.split(".")[2]]: value };
    });
    return w;
  };
  const backupFeat = () => ({ id: "ib1", slug: "instant-backup", name: BACKUP_FEAT.name, type: "feat", system: structuredClone(BACKUP_FEAT.system) });

  it("a critical failure misfires through applyMisfire, which offers Instant Backup: the firearm is released, the backup drawn, the reaction spent", async () => {
    const sword = swappable("longsword", { carryType: "worn", handsHeld: 0 });
    const s = setup({ kind: "smokeCurtain", weapon: swappable("flintlock-pistol", { rounds: 1 }), outcomes: ["criticalFailure"], extras: [dose(1), sword], feats: [backupFeat()] });
    const result = await s.run();
    expect(isJammed(s.weapon)).toBe(true);
    expect(s.weapon.system.equipped).toMatchObject({ carryType: "worn", handsHeld: 0 });
    expect(sword.system.equipped).toMatchObject({ carryType: "held", handsHeld: 1 });
    expect(s.combat.getFlag(MODULE_ID, "reactionUsed")).toEqual({ gs: 1 });
    expect(result.results[0].text).toContain(`released the ${s.weapon.name}`);
    expect(result.strikeRecords[0].outcome).toBe("criticalFailure");
    expect(s.regions).toHaveLength(1);
  });
  it("a plain failure never reaches applyMisfire, so no reaction is offered", async () => {
    const sword = swappable("longsword", { carryType: "worn", handsHeld: 0 });
    const s = setup({ kind: "smokeCurtain", weapon: swappable("flintlock-pistol", { rounds: 1 }), outcomes: ["failure"], extras: [dose(1), sword], feats: [backupFeat()] });
    await s.run();
    expect(isJammed(s.weapon)).toBe(false);
    expect(sword.update).not.toHaveBeenCalled();
    expect(s.combat.getFlag(MODULE_ID, "reactionUsed")).toEqual({});
  });
});

describe("Alchemical Shot", () => {
  const as = (over = {}) => setup({ kind: "alchemicalShot", extras: [liveBomb("lesser", { quantity: 2 })], ...over });
  const persistentCalls = (s) => s.foe.actor.applyDamage.mock.calls.map(([args]) => args);
  const selfCalls = (s) => s.actor.applyDamage.mock.calls.map(([args]) => args);

  it("consumes one bomb from a stack before the Strike is rolled", async () => {
    const bomb = liveBomb("lesser", { quantity: 2 });
    const s = as({ extras: [bomb] });
    bomb.update.mockImplementation(async (changes) => { s.calls.push("bomb"); bomb.system.quantity = changes["system.quantity"]; });
    await s.run();
    expect(bomb.system.quantity).toBe(1);
    expect(bomb.update).toHaveBeenCalledWith({ "system.quantity": 1 });
    expect(s.calls).toEqual(["bomb", "strike:0"]);
  });
  it("deletes the last bomb of a stack", async () => {
    const bomb = liveBomb("lesser", { quantity: 1 });
    const s = as({ extras: [bomb] });
    await s.run();
    expect(bomb.delete).toHaveBeenCalledTimes(1);
    expect(bomb.update).not.toHaveBeenCalled();
  });
  it("a compendium-shaped bomb is read the same way", async () => {
    const bomb = sourceBomb("lesser", { quantity: 2 });
    bomb.update = vi.fn(async (changes) => { bomb.system.quantity = changes["system.quantity"]; });
    const s = as({ extras: [bomb] });
    await s.run();
    expect(bomb.system.quantity).toBe(1);
  });

  it.each([["lesser", "1d6"], ["moderate", "1d6"], ["greater", "2d6"], ["major", "3d6"]])("a hit with a %s alchemist's fire applies %s persistent fire damage to the target", async (grade, dice) => {
    const s = as({ extras: [liveBomb(grade, { quantity: 1 })] });
    await s.run();
    const [call] = persistentCalls(s);
    expect(call.damage.formula).toBe(`(${dice})[persistent,fire]`);
    expect(call).toMatchObject({ token: s.foe.token, outcome: "success" });
    expect(selfCalls(s)).toEqual([]);
  });
  it("a bomb of another type persists in that type (acid flask)", async () => {
    const s = as({ extras: [liveBomb("acid", { quantity: 1 })] });
    await s.run();
    expect(persistentCalls(s)[0].damage.formula).toBe("(1d6)[persistent,acid]");
  });
  it("a critical hit applies the persistent damage once, not doubled", async () => {
    const s = as({ outcomes: ["criticalSuccess"] });
    await s.run();
    expect(persistentCalls(s)).toHaveLength(1);
    expect(persistentCalls(s)[0].outcome).toBe("success");
  });
  it("a target the Strike defeated takes no persistent damage", async () => {
    const s = as();
    s.strike.variants[0].roll.mockImplementationOnce(async () => {
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "criticalSuccess" } } }, rolls: [{}] });
      await s.weapon.consumeAmmo();
      s.foe.isDefeated = true;
    });
    await s.run();
    expect(persistentCalls(s)).toEqual([]);
  });

  it.each(["failure", "criticalFailure"])("a %s burns the Gunslinger for 1d6 of the bomb's type, misfires the firearm and applies no persistent damage", async (outcome) => {
    const s = as({ outcomes: [outcome] });
    const result = await s.run();
    expect(persistentCalls(s)).toEqual([]);
    const [self] = selfCalls(s);
    expect(self.damage.formula).toBe("1d6[fire]");
    expect(self).toMatchObject({ token: s.gunslinger.token, outcome: "success" });
    expect(isJammed(s.weapon)).toBe(true);
    expect(result.strikeRecords[0].outcome).toBe("criticalFailure"); // a misfire makes the attack a critical failure
    expect(result.results[0].text).toContain("jams");
  });
  it("a success does not misfire or burn the Gunslinger", async () => {
    const s = as({ outcomes: ["success"] });
    await s.run();
    expect(isJammed(s.weapon)).toBe(false);
    expect(selfCalls(s)).toEqual([]);
  });
  it("a crossbow shot that fails burns the Gunslinger but does not misfire (it is not a firearm), and the card says so", async () => {
    const s = as({ weapon: liveWeapon("crossbow", { rounds: 1, handsHeld: 2 }), outcomes: ["failure"] });
    expect(s.candidate).toBeTruthy();
    const result = await s.run();
    expect(selfCalls(s)).toHaveLength(1);
    expect(isJammed(s.weapon)).toBe(false);
    expect(result.gmNote).toMatch(/crossbow/i);
  });
  it("the card names the bomb, the damage type and that the Strike's own damage type is not retyped", async () => {
    const s = as();
    const result = await s.run();
    expect(result.results[0].text).toMatch(/Alchemist's Fire/i);
    expect(result.gmNote).toMatch(/fire damage/);
    expect(result.gmNote).toMatch(/not retyped|by hand/);
  });
  it("a bomb that cannot be consumed spends nothing: no Strike, performed false", async () => {
    const bomb = liveBomb("lesser", { quantity: 2 });
    bomb.update.mockRejectedValueOnce(new Error("locked"));
    const s = as({ extras: [bomb] });
    expect(await s.run()).toEqual({ performed: false });
    expect(bomb.system.quantity).toBe(2);
    expect(s.strike.variants.every((v) => v.roll.mock.calls.length === 0)).toBe(true);
  });
  it("a pick that no longer holds (the bomb is gone, the misfire rule unpinned, the firearm unloaded) returns performed false", async () => {
    const gone = as();
    gone.actor.itemTypes.weapon = [gone.weapon];
    gone.actor.items = gone.actor.items.filter((i) => i.type !== "weapon" || i === gone.weapon);
    expect(await gone.run()).toEqual({ performed: false });
    const unloaded = as();
    unloaded.weapon.subitems = [];
    expect(await unloaded.run()).toEqual({ performed: false });
    const unpinned = as();
    setMisfireRule({ pinned: false, text: "", reviewer: null, flatCheckDc: null, effect: "jam" });
    expect(await unpinned.run()).toEqual({ performed: false });
    for (const s of [gone, unloaded, unpinned]) expect(s.strike.variants.every((v) => v.roll.mock.calls.length === 0)).toBe(true);
  });
  it("a failure through Instant Backup: the same applyMisfire seam offers the reaction", async () => {
    const sword = liveWeapon("longsword", { carryType: "worn", handsHeld: 0 });
    sword.update = vi.fn(async (changes) => { for (const [k, v] of Object.entries(changes)) if (k.startsWith("system.equipped.")) sword.system.equipped = { ...sword.system.equipped, [k.split(".")[2]]: v }; });
    const w = liveWeapon("flintlock-pistol", { rounds: 1 });
    w.update = vi.fn(async (changes) => { for (const [k, v] of Object.entries(changes)) if (k.startsWith("system.equipped.")) w.system.equipped = { ...w.system.equipped, [k.split(".")[2]]: v }; });
    const s = setup({ kind: "alchemicalShot", weapon: w, outcomes: ["failure"], extras: [liveBomb("lesser", { quantity: 1 }), sword], feats: [{ id: "ib1", slug: "instant-backup", name: BACKUP_FEAT.name, type: "feat", system: structuredClone(BACKUP_FEAT.system) }] });
    const result = await s.run();
    expect(isJammed(w)).toBe(true);
    expect(sword.system.equipped.carryType).toBe("held");
    expect(result.results[0].text).toContain("drew the");
  });
});

// WIRING: the same picks through applyAgentDecision (the agent turn): the decision looks the pick up in the real candidate
// list, dispatches it through executeFeatCandidate -> executeGunslingerFeat, and records the action. Removing the dispatch
// line in executeGunslingerFeat makes these fail.
describe("through applyAgentDecision (the agent turn)", () => {
  it("Smoke Curtain: the pick Strikes, makes the smoke zone with Concealed inside it, and spends two actions", async () => {
    const s = setup({ kind: "smokeCurtain", extras: [dose(1)], outcomes: ["success"] });
    await s.decide();
    expect(s.strike.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(s.regions).toHaveLength(1);
    expect(s.regions[0].flags[MODULE_ID].zone.itemKey).toBe("smoke-curtain|gs");
    expect(s.foe.actor.items.filter((i) => i.type === "effect")).toHaveLength(1);
    expect(turnState(s.combat).actionsRemaining).toBe(1);
  });
  it("Smoke Curtain: a critical failure jams the firearm", async () => {
    const s = setup({ kind: "smokeCurtain", extras: [dose(1)], outcomes: ["criticalFailure"] });
    await s.decide();
    expect(isJammed(s.weapon)).toBe(true);
  });
  it("Alchemical Shot: the pick consumes the bomb, Strikes and puts persistent damage on the target, spending two actions", async () => {
    const bomb = liveBomb("greater", { quantity: 1 });
    const s = setup({ kind: "alchemicalShot", extras: [bomb], outcomes: ["success"] });
    await s.decide();
    expect(bomb.delete).toHaveBeenCalledTimes(1);
    expect(s.strike.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(s.foe.actor.applyDamage.mock.calls[0][0].damage.formula).toBe("(2d6)[persistent,fire]");
    expect(turnState(s.combat).actionsRemaining).toBe(1);
  });
  it("Alchemical Shot: a failure burns the Gunslinger and jams the firearm", async () => {
    const s = setup({ kind: "alchemicalShot", extras: [liveBomb("lesser", { quantity: 1 })], outcomes: ["failure"] });
    await s.decide();
    expect(isJammed(s.weapon)).toBe(true);
    expect(s.actor.applyDamage.mock.calls[0][0].damage.formula).toBe("1d6[fire]");
  });
});
