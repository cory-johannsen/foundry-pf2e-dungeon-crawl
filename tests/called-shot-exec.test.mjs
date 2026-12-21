// #2281 Task 2: the Called Shot effects, the wings fall and the executor, over real pf2e 8.7.2 data. The effect builders are
// compared with the pack effects' own rule values; the executor is driven through executeGunslingerFeat with a real candidate
// (the real rollAndApplyStrikeAtVariant underneath) and the full decision path is in called-shot-wiring.test.mjs.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { executeGunslingerFeat, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { setMisfireRule } from "../scripts/firearm-state.mjs";
import { calledShotEffectSources, lowerFlyingTarget } from "../scripts/called-shot.mjs";
import { conditionItemUuid } from "../scripts/condition-uuid.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { REAL, csSetup, liveWeapon, turnState } from "./helpers/called-shot-fixture.mjs";
import { cleanupAgentSelfEffectsPass } from "../scripts/combat-leaves-3.mjs";

beforeEach(() => {
  installGlobals();
  globalThis.ChatMessage = { ...(globalThis.ChatMessage ?? {}), getSpeaker: () => ({}) };
});
afterEach(() => { setMisfireRule(null); vi.restoreAllMocks(); });

const gunslinger = { id: "gs", initiative: 17, actor: { id: "gs", uuid: "Actor.gs" }, token: { uuid: "Scene.s.Token.gs" } };
const PACK = REAL.effects;
// The pack's rule elements by part (indexes into the real rules: 0 and 1 are the ChoiceSets, then arms, head, legs, the crit GrantItem).
const packShort = { arms: PACK["called-shot"].rules[2], head: PACK["called-shot"].rules[3], legs: PACK["called-shot"].rules[4] };
const packCrit = { arms: PACK["called-shot-critical"].rules[1], head: PACK["called-shot-critical"].rules[2], legs: PACK["called-shot-critical"].rules[3] };
/** The pack rule as a hand-built effect carries it: no predicate (the ChoiceSets are not used) and the condition by id (the pack's
 * name-form UUID resolves to nothing, #1105). */
const bare = (rule) => {
  const { predicate, ...rest } = rule;
  if (rest.uuid) rest.uuid = conditionItemUuid(rest.uuid.split(".").pop().toLowerCase());
  return rest;
};

describe("the hand-built effects mirror the pack effects' rule values", () => {
  it("the pack facts the test relies on: both effects exist with their ids, durations and the three parts", () => {
    expect(PACK["called-shot"]._id).toBe("9yDGgsjW3vTZt0ez");
    expect(PACK["called-shot-critical"]._id).toBe("kcxz1zHReNt8zm8Y");
    expect(PACK["called-shot"].duration).toEqual({ value: 1, unit: "rounds", expiry: "turn-end", sustained: false });
    expect(PACK["called-shot-critical"].duration).toEqual({ value: 1, unit: "minutes", expiry: "turn-start", sustained: false });
    expect(packShort.arms.alterations[0]).toEqual({ mode: "upgrade", property: "badge-value", value: 2 });
    expect(packShort.legs.value).toBe(-10);
    expect(packCrit.legs.value).toBe(-5);
  });
  it.each(["arms", "head", "legs"])("%s: the short effect's duration and rules are the pack's", (part) => {
    const [short] = calledShotEffectSources({ part, gunslinger });
    expect(short.system.duration).toEqual(PACK["called-shot"].duration);
    expect(short.system.rules).toEqual([bare(packShort[part])]);
  });
  it.each(["arms", "head", "legs"])("%s: the critical effect's duration and rules are the pack's", (part) => {
    const sources = calledShotEffectSources({ part, critical: true, gunslinger });
    expect(sources).toHaveLength(2);
    expect(sources[1].system.duration).toEqual(PACK["called-shot-critical"].duration);
    expect(sources[1].system.rules).toEqual([bare(packCrit[part])]);
  });
  it("names the part and stamps the Gunslinger's world time and initiative so the expiry counts from the Gunslinger's turn", () => {
    const [short, crit] = calledShotEffectSources({ part: "head", critical: true, gunslinger, worldTime: 4242 });
    expect(short.name).toBe("Effect: Called Shot (Head)");
    expect(crit.name).toBe("Effect: Called Shot (Head, Critical)");
    for (const s of [short, crit]) {
      expect(s.type).toBe("effect");
      expect(s.system.start).toEqual({ value: 4242, initiative: 17 });
      expect(s.system.context.origin).toMatchObject({ actor: "Actor.gs", token: "Scene.s.Token.gs" });
      expect(s.flags["pf2e-dungeon-crawl"].calledShot).toMatchObject({ part: "head", sourceActorId: "gs" });
    }
    expect(short.flags["pf2e-dungeon-crawl"].agentSelfEffect).toBeUndefined();
    expect(short.flags["pf2e-dungeon-crawl"].calledShot.critical).toBe(false);
    expect(crit.flags["pf2e-dungeon-crawl"].calledShot.critical).toBe(true);
  });
  it("without a readable initiative the effect has no start stamp (the plain 1-round expiry)", () => {
    const [short] = calledShotEffectSources({ part: "arms", gunslinger: { ...gunslinger, initiative: null } });
    expect(short.system.start).toBeUndefined();
    const [bareShort] = calledShotEffectSources({ part: "arms" });
    expect(bareShort.system.start).toBeUndefined();
    expect(bareShort.system.context).toBeUndefined();
  });
  it("wings and an unknown part have no effect item", () => {
    expect(calledShotEffectSources({ part: "wings", critical: true, gunslinger })).toEqual([]);
    expect(calledShotEffectSources({ part: "tail", gunslinger })).toEqual([]);
  });
});

describe("lowerFlyingTarget", () => {
  const fl = (elevation) => ({ token: { elevation, update: vi.fn(async function (c) { Object.assign(this, c); }) } });
  it("lowers by the feet, never below 0, returning the feet fallen", async () => {
    const a = fl(30);
    expect(await lowerFlyingTarget(a, 20)).toBe(20);
    expect(a.token.elevation).toBe(10);
    expect(await lowerFlyingTarget(a, 40)).toBe(10);
    expect(a.token.elevation).toBe(0);
  });
  it("writes nothing for a creature on the ground and never throws", async () => {
    const ground = fl(0);
    expect(await lowerFlyingTarget(ground, 20)).toBe(0);
    expect(ground.token.update).not.toHaveBeenCalled();
    const broken = fl(30);
    broken.token.update = vi.fn(async () => { throw new Error("boom"); });
    expect(await lowerFlyingTarget(broken, 20)).toBe(0);
    expect(await lowerFlyingTarget({ token: null }, 20)).toBe(0);
    expect(await lowerFlyingTarget(null, 20)).toBe(0);
  });
});

async function candidateOf(s, targetId) {
  const entry = (await getPendingAgentTurn(s.combat)).featVocabulary.find((e) => e.gunslingerKind === "calledShot" && (!targetId || e.targetId === targetId));
  if (!entry) throw new Error("Called Shot was not offered");
  turnState(s.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
  return (await getPendingAgentTurn(s.combat)).candidates.find((c) => c.gunslingerKind === "calledShot");
}
const run = async (s, targetId) => executeGunslingerFeat(s.combat, s.gunslinger, await candidateOf(s, targetId));
const created = (s, i = 0) => s.foes[i].actor.createEmbeddedDocuments.mock.calls.flatMap(([, sources]) => sources);

describe.each([["plain", false], ["live", true]])("the executor (%s foe shape)", (_label, live) => {
  const CASES = [["arms", "ogre-warrior", "Enfeebled"], ["head", "kobold-cavern-mage", "Stupefied"]];
  it.each(CASES)("a hit that deals damage applies the %s effect to the TARGET, not the Gunslinger", async (part, creature) => {
    const s = csSetup({ foes: [{ id: "t", gx: 2, creature, live }] });
    const result = await run(s);
    expect(result).toMatchObject({ performed: true, attacks: 1 });
    const sources = created(s);
    expect(sources).toHaveLength(1);
    expect(sources[0].name).toBe(`Effect: Called Shot (${part === "arms" ? "Arms" : "Head"})`);
    expect(sources[0].system.rules[0].alterations).toEqual([{ mode: "upgrade", property: "badge-value", value: 2 }]);
    expect(s.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(result.results[0].text).toContain(part);
    expect(result.results[0].text).toMatch(/Enfeebled 2|Stupefied 2/);
    expect(result.results[0].tone).toBe("success");
  });
  it("a hit on a creature whose best Strike is thrown applies the legs effect: a -10 status penalty to all Speeds", async () => {
    const s = csSetup({ foes: [{ id: "t", gx: 2, creature: "ogre-warrior", live }] });
    const foe = s.foes[0].actor;
    if (live) foe.system.actions.find((a) => a.item.slug === "javelin").totalModifier = 30;
    else foe.items.find((i) => i.name === "Javelin").system.bonus.value = 30;
    const result = await run(s);
    expect(created(s).map((x) => x.system.rules)).toEqual([[{ key: "FlatModifier", selector: "all-speeds", type: "status", value: -10, hideIfDisabled: true }]]);
    expect(result.results[0].text).toContain("legs");
  });
  it("a critical hit adds the minute-long second effect", async () => {
    const s = csSetup({ outcomes: ["criticalSuccess"], foes: [{ id: "t", gx: 2, creature: "kobold-cavern-mage", live }] });
    const result = await run(s);
    const sources = created(s);
    expect(sources.map((x) => x.name)).toEqual(["Effect: Called Shot (Head)", "Effect: Called Shot (Head, Critical)"]);
    expect(sources[1].system.duration).toEqual({ value: 1, unit: "minutes", expiry: "turn-start", sustained: false });
    expect(sources.every((x) => x.system.start.initiative === 17 && x.system.start.value === 1000)).toBe(true);
    expect(result.results[0].text).toMatch(/Stupefied 1 for 1 minute/);
  });
  it.each(["failure", "criticalFailure"])("a %s applies nothing and still reports the attack", async (outcome) => {
    const s = csSetup({ outcomes: [outcome], foes: [{ id: "t", gx: 2, creature: "ogre-warrior", live }] });
    const result = await run(s);
    expect(result).toMatchObject({ performed: true, attacks: 1 });
    expect(s.foes[0].actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(result.results[0].tone).toBe("failure");
  });
  it("a hit that deals no damage (a resistance swallows it) applies nothing and says so", async () => {
    const s = csSetup({ absorb: true, foes: [{ id: "t", gx: 2, creature: "ogre-warrior", live }] });
    const result = await run(s);
    expect(s.foes[0].actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(s.foes[0].actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(result.results[0].text).toMatch(/no damage, no effect/);
  });
  it("a critical hit that deals no damage applies neither effect", async () => {
    const s = csSetup({ absorb: true, outcomes: ["criticalSuccess"], foes: [{ id: "t", gx: 2, creature: "ogre-warrior", live }] });
    await run(s);
    expect(s.foes[0].actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("a hit that defeats the target applies no effect (there is nothing left to debilitate)", async () => {
    const s = csSetup({ damage: 8, foes: [{ id: "t", gx: 2, creature: "ogre-warrior", live, hp: 5 }] });
    const result = await run(s);
    expect(s.foes[0].isDefeated).toBe(true);
    expect(s.foes[0].actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(result).toMatchObject({ performed: true, attacks: 1 });
    const flier = csSetup({ damage: 8, foes: [{ id: "f", gx: 2, creature: "wyvern", live, hp: 5, elevation: 30 }] });
    await run(flier);
    expect(flier.foes[0].token.elevation).toBe(30);
  });
  it("wings lowers a flier 20 feet, 40 on a critical hit, never below the ground, with no damage, no Prone and no effect item", async () => {
    const s = csSetup({ foes: [{ id: "f", gx: 2, creature: "wyvern", live, elevation: 30 }] });
    const result = await run(s);
    expect(s.foes[0].token.elevation).toBe(10);
    expect(result.results[0].text).toMatch(/wings.*falls 20 feet, taking no damage/);
    expect(s.foes[0].actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(s.foes[0].actor.increaseCondition).not.toHaveBeenCalled();
    expect(s.foes[0].actor.applyDamage).toHaveBeenCalledTimes(1); // the Strike's own damage only, no fall damage
    const crit = csSetup({ outcomes: ["criticalSuccess"], foes: [{ id: "f", gx: 2, creature: "harpy", live, elevation: 50 }] });
    await run(crit);
    expect(crit.foes[0].token.elevation).toBe(10);
    const low = csSetup({ outcomes: ["criticalSuccess"], foes: [{ id: "f", gx: 2, creature: "harpy", live, elevation: 15 }] });
    const lowResult = await run(low);
    expect(low.foes[0].token.elevation).toBe(0);
    expect(lowResult.results[0].text).toContain("falls 15 feet");
  });
  it("wings on a miss or a no-damage hit leaves the flier where it is", async () => {
    const miss = csSetup({ outcomes: ["failure"], foes: [{ id: "f", gx: 2, creature: "wyvern", live, elevation: 30 }] });
    await run(miss);
    expect(miss.foes[0].token.elevation).toBe(30);
    const absorbed = csSetup({ absorb: true, foes: [{ id: "f", gx: 2, creature: "wyvern", live, elevation: 30 }] });
    await run(absorbed);
    expect(absorbed.foes[0].token.elevation).toBe(30);
  });
});

describe("the Strike and the pick's re-check", () => {
  it("makes one Strike at the turn's current penalty through the Strike path (MAP, ammunition), spends the round and reports one attack", async () => {
    const s = csSetup({ mapIncrement: 1 });
    const result = await run(s);
    expect(s.rolled.map((r) => [r.weaponId, r.variant])).toEqual([[s.weapons[0].id, 1]]);
    expect(s.weapons[0].subitems[0].quantity).toBe(0);
    expect(result).toMatchObject({ performed: true, attacks: 1, strikeRecords: [{ slug: "flintlock-pistol", targetId: "orc", outcome: "success" }] });
  });
  it("a failed effect creation reports a GM note and still counts the attack", async () => {
    const s = csSetup();
    s.foes[0].actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error("no"); });
    const result = await run(s);
    expect(result).toMatchObject({ performed: true, attacks: 1 });
    expect(result.gmNote).toMatch(/by hand/);
  });
  it("a pick that no longer holds returns performed false and rolls nothing: weapon unloaded, out of range, rule unpinned, wings after the flier landed, a part that no longer fits", async () => {
    const mk = async () => { const s = csSetup({ foes: [{ id: "f", gx: 2, creature: "wyvern", elevation: 30 }] }); const c = await candidateOf(s); return { s, c }; };
    let { s, c } = await mk();
    s.weapons[0].subitems[0].quantity = 0;
    expect(await executeGunslingerFeat(s.combat, s.gunslinger, c)).toEqual({ performed: false });
    ({ s, c } = await mk());
    s.foes[0].token.x = 60 * 100;
    expect(await executeGunslingerFeat(s.combat, s.gunslinger, c)).toEqual({ performed: false });
    ({ s, c } = await mk());
    setMisfireRule({ pinned: false }); // Called Shot's text has no misfire: an unpinned misfire rule does not stop it
    expect((await executeGunslingerFeat(s.combat, s.gunslinger, c)).performed).toBe(true);
    setMisfireRule(null);
    ({ s, c } = await mk());
    s.foes[0].token.elevation = 0; // landed
    expect(await executeGunslingerFeat(s.combat, s.gunslinger, c)).toEqual({ performed: false });
    ({ s, c } = await mk());
    s.foes[0].actor.system.traits.value = ["ooze"]; // headless now
    expect(await executeGunslingerFeat(s.combat, s.gunslinger, { ...c, calledShotPart: "head" })).toEqual({ performed: false });
    expect(s.rolled).toEqual([]);
  });
});


// #3479: a troop target is several unlinked tokens, each with its own synthetic actor and items. LIVE (ops-verifier, Oprak Firestorm
// Battalion): `combatant.tokens` holds ONE entry; the other segments' actors are only reachable as the Array `actor.otherSegments`.
describe("Called Shot on a troop target (#3479)", () => {
  function segment(id, { immune = false } = {}) {
    const seg = { id, uuid: `Actor.${id}`, type: "npc", name: id, flags: {}, system: { traits: { value: ["troop"] } }, itemTypes: { effect: [] }, otherSegments: [] };
    seg.createEmbeddedDocuments = vi.fn(async (_t, sources) => {
      if (immune) return [];
      return sources.map((src, i) => { const d = { ...structuredClone(src), id: `${id}-fx${seg.itemTypes.effect.length + i}`, parent: seg }; seg.itemTypes.effect.push(d); return d; });
    });
    seg.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { seg.itemTypes.effect = seg.itemTypes.effect.filter((e) => !ids.includes(e.id)); });
    return seg;
  }
  /** the foe at foes[0] becomes a troop of n segment actors (own = its actor), live shape: its combatant keeps one token. */
  function troopFoe(s, n, { dropOwn = false } = {}) {
    const own = s.foes[0].actor;
    own.system.traits.value = [...own.system.traits.value, "troop"];
    own.otherSegments = Array.from({ length: n - 1 }, (_, i) => segment(`seg${i + 1}`));
    for (const o of own.otherSegments) o.otherSegments = [own, ...own.otherSegments.filter((x) => x !== o)];
    own.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { own.itemTypes.effect = own.itemTypes.effect.filter((e) => !ids.includes(e.id)); });
    if (dropOwn) own.createEmbeddedDocuments = vi.fn(async () => []);
    return [own, ...own.otherSegments];
  }
  it("a hit puts the effect on every segment actor; a critical puts both effects on each", async () => {
    const s = csSetup({ outcomes: ["criticalSuccess"], foes: [{ id: "t", gx: 2, creature: "kobold-cavern-mage", live: true }] });
    const segs = troopFoe(s, 4);
    const result = await run(s);
    expect(result.results[0].text).toMatch(/Stupefied 1 for 1 minute/);
    for (const a of segs) expect(a.itemTypes.effect.map((e) => e.name), a.id).toEqual(["Effect: Called Shot (Head)", "Effect: Called Shot (Head, Critical)"]);
  });
  it("plain shape: a one-actor target gets one effect", async () => {
    const s = csSetup({ foes: [{ id: "t", gx: 2, creature: "ogre-warrior", live: false }] });
    await run(s);
    expect(created(s)).toHaveLength(1);
    expect(s.foes[0].actor.itemTypes.effect).toHaveLength(1);
  });
  it("the own segment dropping the effect (immune, resolves []) is not reported as applied: a GM note, no text claim, nothing on the other segments", async () => {
    const s = csSetup({ foes: [{ id: "t", gx: 2, creature: "ogre-warrior", live: true }] });
    const segs = troopFoe(s, 3, { dropOwn: true });
    const result = await run(s);
    expect(result).toMatchObject({ performed: true, attacks: 1 });
    expect(result.gmNote).toMatch(/by hand/);
    expect(result.results[0].text).not.toMatch(/Enfeebled/);
    for (const o of segs.slice(1)) expect(o.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("combat end: the sweep takes the effect off every segment", async () => {
    const s = csSetup({ foes: [{ id: "t", gx: 2, creature: "ogre-warrior", live: true }] });
    const segs = troopFoe(s, 3);
    await run(s);
    for (const a of segs) expect(a.itemTypes.effect.length, a.id).toBe(1);
    await cleanupAgentSelfEffectsPass({ combatants: [s.foes[0]] });
    for (const a of segs) expect(a.itemTypes.effect, a.id).toEqual([]);
  });
});
