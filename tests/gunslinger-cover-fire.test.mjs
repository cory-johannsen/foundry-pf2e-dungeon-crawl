// #1878: Cover Fire through the Gunslinger vocabulary and executor, with the real pf2e 8.7.2 feat text and real
// compendium weapons. Live shapes (read-only query of the 14.371 world): the feat's `system.frequency` is
// `{ value: 1, max: 1, per: "round" }` and `traits.value` is an Array; a Strike action's `ready` is a boolean.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("../scripts/agent-service-client.mjs", async (orig) => ({ ...(await orig()), fetchCombatDecision: vi.fn() }));

import { fetchCombatDecision } from "../scripts/agent-service-client.mjs";
import { applyAgentDecision, computeGunslingerVocabularyEntries, executeGunslingerFeat } from "../scripts/dungeon-combat.mjs";
import { findGunslingerFeat, firearmFacts } from "../scripts/firearm-state.mjs";
import { buildFeatVocabulary } from "../scripts/agent-candidates.mjs";
import { coverFireSpent } from "../scripts/cover-fire.mjs";
import { makeCombatant } from "./helpers/feat-execution-fixture.mjs";
import { ammoItem, firearmStrike, gunslingerSetup, installGlobals, liveWeapon, turnState } from "./helpers/firearm-fixture.mjs";

const AUDIT = JSON.parse(readFileSync(new URL("./fixtures/magus-gunslinger-feat-audit.json", import.meta.url), "utf8")).entries;
const MODULE = "pf2e-dungeon-crawl";
const coverFireItem = () => {
  const e = AUDIT.find((x) => x.slug === "cover-fire");
  return {
    id: "id-cf", slug: "cover-fire", name: e.name, type: e.type,
    system: { description: { value: e.description }, actionType: { value: e.actionType }, actions: { value: e.actions }, traits: { value: [...e.traits] }, frequency: { value: 1, max: 1, per: "round" } },
  };
};

class Modifier {
  constructor(data) { Object.assign(this, data); }
}

beforeEach(() => {
  installGlobals();
  globalThis.ChatMessage = { ...(globalThis.ChatMessage ?? {}), getSpeaker: () => ({}) };
  globalThis.game.pf2e = { Modifier };
  globalThis.game.time = { worldTime: 1000 };
  globalThis.game.settings = { get: (_m, key) => (key === "agentServiceUrl" ? "http://svc" : key === "agentServiceApiKey" ? "k" : undefined) };
  fetchCombatDecision.mockReset();
});

/** The service answers the duck decision with `candidateId` (default: duck). */
const service = (answer) => fetchCombatDecision.mockImplementation(async () => (answer === "throw" ? Promise.reject(new Error("down")) : { candidateId: answer }));
const DUCK = "reaction:cover-fire-duck:orc";

function foeAt(id, gx, { initiative = 8 } = {}) {
  const c = makeCombatant({ id, gx, gy: 0, disposition: 1 });
  c.initiative = initiative;
  c.actor.uuid = `Actor.${id}`;
  c.actor.items = [];
  c.actor.createEmbeddedDocuments = vi.fn(async (_t, docs) => {
    const made = docs.map((d, i) => ({ ...d, id: `fx${c.actor.items.length + i}`, delete: vi.fn(async function () { c.actor.items = c.actor.items.filter((x) => x.id !== this.id); }) }));
    made.forEach((m) => { m.delete = async () => { c.actor.items = c.actor.items.filter((x) => x.id !== m.id); }; });
    c.actor.items.push(...made);
    return made;
  });
  return c;
}
const asFoe = (c) => ({ id: c.id, name: c.id, hasLineOfSight: true, distanceSquares: Math.abs(c.token.x / 100), distanceFeet: Math.abs(c.token.x / 100) * 5, token: c.token, actor: c.actor });

function setup({ weapon = liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 }), foes = [foeAt("orc", 2)], actions = 3, feats = [coverFireItem()], outcome = "success", spentRound = undefined } = {}) {
  const strike = firearmStrike(weapon);
  strike.variants.forEach((v, i) => {
    v.index = i;
    v.roll = vi.fn(async (args) => {
      v.lastArgs = args;
      // what the target carried while the Strike was rolled
      v.targetEffects = foes[0].actor.items.map((x) => x.name);
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [{}] });
      await weapon.consumeAmmo();
    });
  });
  strike.damage = vi.fn(async () => ({ total: 7, alter: async () => ({ total: 7 }) }));
  strike.critical = strike.damage;
  const { gunslinger, combat, actor } = gunslingerSetup({
    weapons: [weapon], stack: [ammoItem(weapon.system.ammo?.baseType ?? "rounds-flintlock-pistol", 5)], foes, picks: [], actionsRemaining: actions, feats, strikes: [strike],
  });
  const flags = {};
  if (spentRound !== undefined) flags.coverFireRound = spentRound;
  actor.getFlag = vi.fn((_m, k) => flags[k]);
  actor.setFlag = vi.fn(async (_m, k, v) => { flags[k] = v; });
  combat.round = 1;
  combat.turns = [gunslinger, ...foes];
  combat.combatants = Object.assign([gunslinger, ...foes], { get: (id) => [gunslinger, ...foes].find((c) => c.id === id) });
  gunslinger.initiative = 15;
  const entries = (extra = {}) => computeGunslingerVocabularyEntries(actor, foes.map(asFoe), actions, { featureCtx: { firearms: firearmFacts(actor) }, gridDistanceFt: 5, coverFireSpent: coverFireSpent(actor, combat.round), ...extra });
  const entry = entries()[0];
  if (entry) turnState(combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
  const candidate = entry ? { type: "feat", kind: "gunslinger", gunslingerKind: entry.gunslingerKind, slug: entry.baseSlug, itemId: entry.itemId, weaponId: entry.weaponId, weaponSlug: entry.weaponSlug, targetId: entry.targetId, cost: entry.cost } : null;
  return { gunslinger, combat, actor, entry, entries, candidate, weapon, strike, foes, flags, id: entry ? `feat:${entry.itemId}:${entry.targetId}:${entry.slug}` : null };
}
const direct = (s) => executeGunslingerFeat(s.combat, s.gunslinger, s.candidate);
const effectNames = (c) => c.actor.items.map((i) => i.name);

describe("the pinned text", () => {
  it("is the real pf2e 8.7.2 text; a drifted text disables the entry", () => {
    expect(findGunslingerFeat(coverFireItem())).toMatchObject({ kind: "coverFire" });
    const drifted = coverFireItem();
    drifted.system.description.value = drifted.system.description.value.replace("+2 circumstance bonus to AC", "+3 circumstance bonus to AC");
    expect(findGunslingerFeat(drifted)).toBeNull();
  });
});

describe("vocabulary", () => {
  it("is offered for a loaded firearm and a foe in range, with its live (frequency-bearing) item", () => {
    const s = setup();
    expect(s.entries()).toHaveLength(1);
    expect(s.entry).toMatchObject({ gunslingerKind: "coverFire", cost: 1, targetId: "orc" });
    expect(s.entry.summary).toContain("duck");
  });
  it("is offered for a loaded crossbow", () => {
    expect(setup({ weapon: liveWeapon("hand-crossbow", { handsHeld: 1, rounds: 1 }) }).entries()).toHaveLength(1);
  });
  it("one candidate per foe in range, and none past the weapon's maximum range", () => {
    expect(setup({ foes: [foeAt("a", 2), foeAt("b", 4)] }).entries().map((e) => e.targetId)).toEqual(["a", "b"]);
    expect(setup({ foes: [foeAt("far", 60)] }).entries()).toEqual([]); // 300 ft; the pistol maximum range is 6 increments, 240 ft
  });
  it("is not offered with an empty weapon, a melee weapon or no wielded weapon", () => {
    expect(setup({ weapon: liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 0 }) }).entries()).toEqual([]);
    expect(setup({ weapon: liveWeapon("longsword", { handsHeld: 1 }) }).entries()).toEqual([]);
    expect(setup({ weapon: liveWeapon("flintlock-pistol", { handsHeld: 0, rounds: 1 }) }).entries()).toEqual([]);
  });
  it("is not offered a second time in a round, but is the next round", () => {
    expect(setup({ spentRound: 1 }).entries()).toEqual([]);
    const s = setup({ spentRound: 1 });
    s.combat.round = 2;
    expect(s.entries({ coverFireSpent: coverFireSpent(s.actor, 2) })).toHaveLength(1);
  });
  it("is not offered with no action left", () => {
    expect(setup({ actions: 0 }).entries()).toEqual([]);
  });
  it("makes a Strike, so a finisher bars it", () => {
    const s = setup();
    expect(buildFeatVocabulary({ gunslingerEntries: [s.entry], turnState: { finisherUsed: false } })).toHaveLength(1);
    expect(buildFeatVocabulary({ gunslingerEntries: [s.entry], turnState: { finisherUsed: true } })).toEqual([]);
  });
});

describe("execution: the target ducks", () => {
  it("+2 AC (no cover) while the Strike is rolled and none after; the ranged penalty lands afterwards; the Gunslinger gets no +1", async () => {
    service(DUCK);
    const s = setup();
    const result = await direct(s);
    expect(s.strike.variants[0].targetEffects).toEqual(["Effect: Cover Fire (duck)"]);
    const duckFx = s.foes[0].actor.createEmbeddedDocuments.mock.calls[0][1][0];
    expect(duckFx.system.rules[0]).toMatchObject({ selector: "ac", value: 2, type: "circumstance" });
    expect(effectNames(s.foes[0])).toEqual(["Effect: Cover Fire (ducked)"]); // the AC effect is gone, the penalty stays
    expect(s.strike.variants[0].lastArgs.modifiers).toBeUndefined();
    expect(result).toMatchObject({ performed: true, attacks: 1, strikeRecords: [{ outcome: "success" }] });
    expect(result.results[0].text).toContain("ducks");
    expect(result.results[0].text).toContain("model");
  });
  it("+4 AC when the target has cover (not +2 and +2 stacked)", async () => {
    service(DUCK);
    const s = setup();
    s.combat.scene = { grid: { size: 100, distance: 5 }, tokens: [] };
    // an item cover cell between the two tokens
    const cover = await import("../scripts/cover-calc.mjs");
    vi.spyOn(cover, "coverBetween").mockReturnValue({ level: "standard", bonus: 2 });
    await direct(s);
    const duckFx = s.foes[0].actor.createEmbeddedDocuments.mock.calls[0][1][0];
    expect(duckFx.system.rules[0].value).toBe(4);
    vi.restoreAllMocks();
  });
  it("the penalty effect is the -2 ranged one, started at the target's initiative (target acts later: 0 rounds)", async () => {
    service(DUCK);
    const s = setup({ foes: [foeAt("orc", 2, { initiative: 8 })] });
    await direct(s);
    const penalty = s.foes[0].actor.createEmbeddedDocuments.mock.calls[1][1][0];
    expect(penalty.system.rules[0]).toMatchObject({ selector: "attack-roll", value: -2, predicate: ["item:ranged"] });
    expect(penalty.system.start).toEqual({ value: 1000, initiative: 8 });
    expect(penalty.system.duration.value).toBe(0);
  });
  // #3489: the -2 ranged penalty persists until the end of the target's next turn, so every segment of a troop target gets it; the duck AC
  // effect (created before the one Strike, deleted after it) stays on the target's own actor.
  it("the ranged penalty reaches every segment of a troop target; the duck AC effect stays on its own actor (#3489)", async () => {
    service(DUCK);
    const s = setup();
    const own = s.foes[0].actor;
    const others = [foeAt("seg1", 3).actor, foeAt("seg2", 4).actor];
    // live shape: a created effect shows in itemTypes.effect at once (pf2e resolves [] and keeps nothing when it drops one)
    for (const a of [own, ...others]) Object.defineProperty(a.itemTypes ??= {}, "effect", { get: () => a.items, configurable: true });
    own.system.traits = { ...(own.system.traits ?? {}), value: ["troop"] };
    own.otherSegments = others;
    await direct(s);
    expect(own.createEmbeddedDocuments.mock.calls.map((c) => c[1][0].name)).toEqual(["Effect: Cover Fire (duck)", "Effect: Cover Fire (ducked)"]);
    for (const a of others) expect(a.createEmbeddedDocuments.mock.calls.map((c) => c[1][0].name)).toEqual(["Effect: Cover Fire (ducked)"]);
  });
  it("a target that already acted this round gets the 1-round duration", async () => {
    service(DUCK);
    const s = setup({ foes: [foeAt("orc", 2, { initiative: 20 })] });
    await direct(s);
    expect(s.foes[0].actor.createEmbeddedDocuments.mock.calls[1][1][0].system.duration.value).toBe(1);
  });
  it("the AC effect is deleted even when the Strike throws", async () => {
    service(DUCK);
    const s = setup();
    s.strike.variants[0].roll = vi.fn(async () => { throw new Error("roll failed"); });
    await expect(direct(s)).rejects.toThrow("roll failed");
    expect(s.foes[0].actor.items).toEqual([]);
  });
  it("a defeated-by-the-Strike target gets no penalty effect", async () => {
    service(DUCK);
    const s = setup();
    s.strike.variants[0].roll = vi.fn(async () => {
      s.foes[0].isDefeated = true;
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "criticalSuccess" } } }, rolls: [{}] });
      await s.weapon.consumeAmmo();
    });
    await direct(s);
    expect(effectNames(s.foes[0])).toEqual([]);
  });
});

describe("execution: the target does not duck", () => {
  it.each([
    ["an explicit decline", "decline"],
    ["an unknown answer", "reaction:other:orc"],
    ["a service failure", "throw"],
  ])("%s: the Gunslinger gets +1 circumstance to the roll, and no effect lands on the target", async (_n, answer) => {
    service(answer);
    const s = setup();
    const result = await direct(s);
    const [mod] = s.strike.variants[0].lastArgs.modifiers;
    expect(mod).toBeInstanceOf(Modifier);
    expect(mod).toMatchObject({ slug: "cover-fire", modifier: 1, type: "circumstance" });
    expect(s.foes[0].actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(result.results[0].text).toContain("does not duck");
    expect(result).toMatchObject({ performed: true, attacks: 1 });
  });
  it("with no agent service configured the target does not duck", async () => {
    globalThis.game.settings = { get: () => undefined };
    const s = setup();
    await direct(s);
    expect(fetchCombatDecision).not.toHaveBeenCalled();
    expect(s.strike.variants[0].lastArgs.modifiers).toHaveLength(1);
  });
  it("without game.pf2e.Modifier the Strike still happens and the GM is told", async () => {
    service("decline");
    globalThis.game.pf2e = {};
    const s = setup();
    const result = await direct(s);
    expect(s.strike.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(result.gmNote).toContain("+1");
  });
});

describe("execution: bookkeeping", () => {
  it("marks the round spent, so the second use in the round is refused", async () => {
    service("decline");
    const s = setup();
    await direct(s);
    expect(s.flags.coverFireRound).toBe(1);
    expect(await direct(s)).toEqual({ performed: false });
    expect(s.strike.variants[0].roll).toHaveBeenCalledTimes(1);
  });
  it("re-checks: an emptied weapon, a foe now out of range or an already-spent round perform nothing and ask nothing", async () => {
    service(DUCK);
    const dry = setup();
    dry.weapon.subitems.splice(0);
    expect(await direct(dry)).toEqual({ performed: false });
    const far = setup();
    far.foes[0].token.x = 60 * 100;
    expect(await direct(far)).toEqual({ performed: false });
    const spent = setup();
    spent.flags.coverFireRound = 1;
    expect(await direct(spent)).toEqual({ performed: false });
    expect(fetchCombatDecision).not.toHaveBeenCalled();
  });
  it("runs through the agent decision: 1 action, the MAP advances once, the decision is asked once", async () => {
    service("decline");
    const s = setup();
    await applyAgentDecision(s.combat, "gs", s.id, "r");
    expect(turnState(s.combat).actionsRemaining).toBe(2);
    expect(turnState(s.combat).mapIncrement).toBe(1);
    expect(fetchCombatDecision).toHaveBeenCalledTimes(1);
  });
});
