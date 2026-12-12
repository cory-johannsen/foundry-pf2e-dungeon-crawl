// #1877: Pistol Twirl, with the real pf2e 8.7.2 feat text (tests/fixtures/magus-gunslinger-feat-audit.json) and
// real compendium weapons: a Feint from the required weapon's first range increment, with the Off-Guard widened to
// melee and ranged attacks.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { applyAgentDecision, computeGunslingerVocabularyEntries, executeGunslingerFeat } from "../scripts/dungeon-combat.mjs";
import { findGunslingerFeat, firearmFacts, loadedRounds } from "../scripts/firearm-state.mjs";
import { buildFeatVocabulary } from "../scripts/agent-candidates.mjs";
import { makeCombatant } from "./helpers/feat-execution-fixture.mjs";
import { ammoItem, firearmStrike, gunslingerSetup, installGlobals, liveWeapon, turnState } from "./helpers/firearm-fixture.mjs";

const AUDIT = JSON.parse(readFileSync(new URL("./fixtures/magus-gunslinger-feat-audit.json", import.meta.url), "utf8")).entries;
const MODULE = "pf2e-dungeon-crawl";
const twirlItem = () => {
  const e = AUDIT.find((x) => x.slug === "pistol-twirl");
  return {
    id: "id-pt", slug: "pistol-twirl", name: e.name, type: e.type,
    system: { description: { value: e.description }, actionType: { value: e.actionType }, actions: { value: e.actions }, traits: { value: [...e.traits] } },
  };
};

beforeEach(() => {
  installGlobals();
  globalThis.ChatMessage = { ...(globalThis.ChatMessage ?? {}), getSpeaker: () => ({}) };
  globalThis.game.pf2e = { actions: { feint: vi.fn(({ callback }) => callback({ outcome: "success" })) } };
});

/** A hostile with a Perception DC and an items list that records created effects. */
function foeAt(id, gx, { immune = false } = {}) {
  const c = makeCombatant({ id, gx, gy: 0, disposition: 1 });
  c.actor.uuid = `Actor.${id}`;
  c.actor.items = [];
  c.actor.createEmbeddedDocuments = vi.fn(async (_t, docs) => {
    for (const d of docs) c.actor.items.push({ ...d, id: `fx${c.actor.items.length}` });
    return docs;
  });
  c.actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => {
    c.actor.items = c.actor.items.filter((i) => !ids.includes(i.id));
  });
  c.actor.isImmuneTo = vi.fn(() => immune);
  c.actor.getStatistic = vi.fn((slug) => (slug === "perception" ? { dc: { value: 20 } } : null));
  return c;
}
const asFoe = (c) => ({ id: c.id, name: c.id, hasLineOfSight: true, distanceSquares: Math.abs(c.token.x / 100), distanceFeet: Math.abs(c.token.x / 100) * 5, token: c.token, actor: c.actor });

function setup({ weapon = liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 }), deception = 1, foes = [foeAt("orc", 2)], actions = 3, feats = [twirlItem()], melee = false } = {}) {
  const strike = firearmStrike(weapon);
  const { gunslinger, combat, actor } = gunslingerSetup({
    weapons: [weapon], stack: [ammoItem(weapon.system.ammo?.baseType ?? "rounds-flintlock-pistol", 5)], foes, picks: [], actionsRemaining: actions, feats, strikes: [strike],
  });
  if (melee) weapon.system.range = null;
  actor.level = 5;
  actor.uuid = "Actor.gs";
  actor.skills = { deception: { rank: deception, mod: 8 } };
  actor.items = [];
  actor.createEmbeddedDocuments = vi.fn(async (_t, docs) => {
    for (const d of docs) actor.items.push({ ...d, id: `gx${actor.items.length}` });
    return docs;
  });
  actor.deleteEmbeddedDocuments = vi.fn(async () => {});
  combat.combatants = Object.assign([gunslinger, ...foes], { get: (id) => [gunslinger, ...foes].find((c) => c.id === id) });
  const entries = () => computeGunslingerVocabularyEntries(actor, foes.map(asFoe), actions, { featureCtx: { firearms: firearmFacts(actor) }, gridDistanceFt: 5, demoralizeImmune: () => false });
  const entry = entries()[0];
  if (entry) turnState(combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
  const candidate = entry ? { type: "feat", kind: "gunslinger", gunslingerKind: entry.gunslingerKind, slug: entry.baseSlug, itemId: entry.itemId, weaponId: entry.weaponId, weaponSlug: entry.weaponSlug, targetId: entry.targetId, cost: entry.cost } : null;
  return { gunslinger, combat, actor, entry, entries, candidate, weapon, foes, id: entry ? `feat:${entry.itemId}:${entry.targetId}:${entry.slug}` : null };
}
const effects = (actor) => actor.items.filter((i) => i.flags?.[MODULE]?.feintOffGuard);
const direct = (s) => executeGunslingerFeat(s.combat, s.gunslinger, s.candidate);

describe("the pinned text", () => {
  it("is the real pf2e 8.7.2 text; a drifted text disables the entry", () => {
    expect(findGunslingerFeat(twirlItem())).toMatchObject({ kind: "pistolTwirl" });
    const drifted = twirlItem();
    drifted.system.description.value = drifted.system.description.value.replace("melee and ranged attacks, rather than only your melee attacks", "melee attacks only");
    expect(findGunslingerFeat(drifted)).toBeNull();
  });
});

describe("vocabulary", () => {
  it("offers Pistol Twirl for a loaded one-handed pistol and a foe inside the first range increment", () => {
    const s = setup();
    expect(s.entries()).toHaveLength(1);
    expect(s.entry).toMatchObject({ gunslingerKind: "pistolTwirl", cost: 1, targetId: "orc" });
    expect(s.entry.summary).toContain("Feint");
  });
  it("one candidate per foe", () => {
    const s = setup({ foes: [foeAt("a", 2), foeAt("b", 4)] });
    expect(s.entries().map((e) => e.targetId)).toEqual(["a", "b"]);
  });
  it("is not offered with an empty weapon", () => {
    expect(setup({ weapon: liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 0 }) }).entries()).toEqual([]);
  });
  it("is not offered with a two-handed weapon", () => {
    expect(setup({ weapon: liveWeapon("blunderbuss", { rounds: 1, handsHeld: 2 }) }).entries()).toEqual([]);
  });
  it("is not offered with a melee weapon or no wielded weapon", () => {
    expect(setup({ weapon: liveWeapon("longsword", { handsHeld: 1 }) }).entries()).toEqual([]);
    expect(setup({ weapon: liveWeapon("flintlock-pistol", { handsHeld: 0, rounds: 1 }) }).entries()).toEqual([]);
  });
  it("is not offered without trained Deception", () => {
    expect(setup({ deception: 0 }).entries()).toEqual([]);
  });
  it("is not offered beyond the first range increment, or out of line of sight", () => {
    expect(setup({ foes: [foeAt("far", 9)] }).entries()).toEqual([]); // 45 ft; the pistol's increment is 40
    const s = setup();
    const hidden = { ...asFoe(s.foes[0]), hasLineOfSight: false };
    expect(computeGunslingerVocabularyEntries(s.actor, [hidden], 3, { featureCtx: { firearms: firearmFacts(s.actor) }, gridDistanceFt: 5 })).toEqual([]);
  });
  it("is not offered with no action left", () => {
    expect(setup({ actions: 0 }).entries()).toEqual([]);
  });
  it("is a non-Strike feat: a finisher does not bar it", () => {
    const s = setup();
    expect(buildFeatVocabulary({ gunslingerEntries: [s.entry], turnState: { finisherUsed: true } })).toHaveLength(1);
  });
});

describe("execution", () => {
  it("success: the foe gets the widened Off-Guard effect; no ammunition, no attack, no MAP", async () => {
    const s = setup();
    const before = loadedRounds(s.weapon);
    const result = await direct(s);
    expect(game.pf2e.actions.feint).toHaveBeenCalledTimes(1);
    expect(game.pf2e.actions.feint.mock.calls[0][0]).toMatchObject({ skill: "deception", difficultyClass: { value: 20 } });
    const [fx] = effects(s.foes[0].actor);
    expect(fx.system.rules[0].predicate[1]).toEqual({ or: ["item:melee", "item:ranged"] });
    expect(fx.flags[MODULE]).toMatchObject({ until: "nextAttackOrTurnEnd", attacks: "any", originActorUuid: "Actor.gs" });
    expect(fx.system.duration.value).toBe(0);
    expect(result).toMatchObject({ performed: true, attacks: 0, results: [], tone: "success" });
    expect(result.text).toContain("melee or ranged");
    expect(loadedRounds(s.weapon)).toBe(before);
    expect(before).toBe(1);
  });
  it("critical success: the longer effect, to the end of the Gunslinger's next turn", async () => {
    game.pf2e.actions.feint = vi.fn(({ callback }) => callback({ outcome: "criticalSuccess" }));
    const s = setup();
    await direct(s);
    const [fx] = effects(s.foes[0].actor);
    expect(fx.flags[MODULE].until).toBe("actorNextTurnEnd");
    expect(fx.system.duration.value).toBe(1);
    expect(fx.system.rules[0].predicate[1]).toEqual({ or: ["item:melee", "item:ranged"] });
  });
  it("critical failure: the effect is on the Gunslinger with the target as origin, melee and ranged", async () => {
    game.pf2e.actions.feint = vi.fn(({ callback }) => callback({ outcome: "criticalFailure" }));
    const s = setup();
    const result = await direct(s);
    expect(effects(s.foes[0].actor)).toHaveLength(0);
    const [fx] = effects(s.actor);
    expect(fx.system.context.origin.actor).toBe("Actor.orc");
    expect(fx.system.rules[0].predicate[1]).toEqual({ or: ["item:melee", "item:ranged"] });
    expect(result.tone).toBe("failure");
  });
  it("failure: nothing is applied, and the action is still spent", async () => {
    game.pf2e.actions.feint = vi.fn(({ callback }) => callback({ outcome: "failure" }));
    const s = setup();
    const result = await direct(s);
    expect(effects(s.foes[0].actor)).toHaveLength(0);
    expect(effects(s.actor)).toHaveLength(0);
    expect(result).toMatchObject({ performed: true, attacks: 0, tone: "failure" });
  });
  it("an immune target gets no effect", async () => {
    const s = setup({ foes: [foeAt("orc", 2, { immune: true })] });
    const result = await direct(s);
    expect(effects(s.foes[0].actor)).toHaveLength(0);
    expect(result.text).toContain("immune");
  });
  it("re-checks: an emptied weapon, lost Deception training or a foe now out of range perform nothing", async () => {
    const dry = setup();
    dry.weapon.subitems.splice(0);
    expect(await direct(dry)).toEqual({ performed: false });
    const untrained = setup();
    untrained.actor.skills.deception.rank = 0;
    expect(await direct(untrained)).toEqual({ performed: false });
    const far = setup();
    far.foes[0].token.x = 9 * 100;
    expect(await direct(far)).toEqual({ performed: false });
    expect(game.pf2e.actions.feint).not.toHaveBeenCalled();
  });
  it("runs through the agent decision at 1 action and leaves the MAP alone", async () => {
    const s = setup();
    await applyAgentDecision(s.combat, "gs", s.id, "r");
    expect(game.pf2e.actions.feint).toHaveBeenCalledTimes(1);
    expect(turnState(s.combat).actionsRemaining).toBe(2);
    expect(turnState(s.combat).mapIncrement).toBe(0);
  });
});
