import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";

// #2175: the core seams. Fated Duel is offered through the REAL pending-turn rebuild (getPendingAgentTurn's feat vocabulary), chosen through
// applyAgentDecision and run by the real executor dispatch; nothing here hand-builds a candidate. Each seam has a wiring test that fails when its one core
// line is removed (the mutation checks are recorded in the report).
vi.mock("../scripts/combat-leaves-3.mjs", async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    // The opponent's decision seam only: the rest of resolveReactions is the real one.
    resolveReactions: (combat, event, execute, deps = {}) => real.resolveReactions(combat, event, execute, event.trigger === "fatedDuel" && globalThis.__duelAnswer ? { ...deps, ...globalThis.__duelAnswer } : deps),
  };
});
const { applyAgentDecision, promptEffectText, getPendingAgentTurn, applyDefeatIfReducedToZero } = await import("../scripts/dungeon-combat.mjs");
const { buildFeatVocabulary, buildFeatCandidates } = await import("../scripts/agent-candidates.mjs");
const { FEAT_KIND_CLASS } = await import("../scripts/form-state.mjs");
const { reactionCandidateId } = await import("../scripts/npc-reactions.mjs");
const { resetMythicRefunds } = await import("../scripts/mythic-points.mjs");
const { FATED_DUEL_ACCEPT_DEF, WEEKLY_FLAG, readDuels, writeDuels, makeDuel, fatedDuelOption } = await import("../scripts/fated-duel.mjs");
const { makeCombat, makeCombatant, installGlobals, turnState } = await import("./helpers/feat-execution-fixture.mjs");
const { checkPf2eDataDir, requirePf2eDataDir } = await import("../tools/lib/pf2e-data-dir.mjs");

const MODULE = "pf2e-dungeon-crawl";
const data = checkPf2eDataDir();
let REAL;
beforeAll(() => {
  if (data.missing) return;
  requirePf2eDataDir();
  REAL = JSON.parse(readFileSync(`${data.packsDir}/feats/archetype/prophesied-monarch/fated-duel.json`, "utf8"));
});

beforeEach(() => {
  installGlobals();
  resetMythicRefunds();
  globalThis.__duelAnswer = null;
  globalThis.game.pf2e = {
    Modifier: class { constructor(o) { Object.assign(this, o); } },
    settings: { variants: { pwol: { enabled: false } } },
    actions: { demoralize: vi.fn(({ callback }) => callback({ outcome: "success" })) },
  };
  globalThis.game.users = { activeGM: { isSelf: true } };
});

/** The duelist (a character with the real feat and 2 of 3 Mythic Points) at (5,5) and an orc at gx (disposition 1 = the other side). */
function setup({ orcGx = 8, points = 2, orcAgent = true } = {}) {
  const feat = { id: "f1", name: "Fated Duel", slug: "fated-duel", type: "feat", system: { ...structuredClone(REAL.system), slug: "fated-duel" }, flags: {}, getOriginData: () => ({ rollOptions: [] }) };
  const me = makeCombatant({ id: "me", gx: 5, gy: 5, disposition: -1, type: "character", feat: [feat] });
  const store = {};
  Object.assign(me.actor, {
    name: "me", level: 18, items: [feat],
    getFlag: (m, k) => (m === MODULE ? store[k] : undefined),
    setFlag: vi.fn(async (m, k, v) => { if (m === MODULE) store[k] = v; }),
    _store: store,
  });
  me.actor.system.resources = { mythicPoints: { value: points, max: 3 } };
  me.actor.update = vi.fn(async (changes) => { for (const [path, v] of Object.entries(changes)) if (path === "system.resources.mythicPoints.value") me.actor.system.resources.mythicPoints.value = v; });
  const orc = makeCombatant({ id: "orc", gx: orcGx, gy: 5, disposition: 1 });
  if (!orcAgent) orc.getFlag = () => undefined;
  const combat = makeCombat(me, [orc], { picks: [{ type: "feat", slug: "fated-duel", targetId: "orc", rationale: "r" }] });
  combat.started = true;
  return { combat, me, orc };
}

describe.skipIf(data.missing)("Fated Duel through the real candidate and executor path", () => {
  it("an accepting opponent starts a duel record, the Mythic Point and weekly use stay spent and one action is charged", async () => {
    const { combat, me, orc } = setup();
    globalThis.__duelAnswer = { requestDecisionFor: () => async () => ({ candidateId: reactionCandidateId(FATED_DUEL_ACCEPT_DEF.id, orc.id) }) };
    await applyAgentDecision(combat, "me", "feat:f1:orc", "r");
    const duels = readDuels(combat);
    expect(duels).toHaveLength(1);
    expect(duels[0]).toMatchObject({ aId: "me", bId: "orc", startWorldTime: 1000, doomed: 0 });
    expect(me.actor.system.resources.mythicPoints.value).toBe(1);
    expect(me.actor._store[WEEKLY_FLAG]).toBe(1000);
    expect(turnState(combat).actionsRemaining).toBe(2);
    expect(globalThis.game.pf2e.actions.demoralize).not.toHaveBeenCalled();
  });

  it("a refusal returns the point, keeps the weekly use spent and Demoralizes through the real maneuver path with mythic proficiency (10 + level)", async () => {
    const { combat, me, orc } = setup();
    globalThis.__duelAnswer = { requestDecisionFor: () => async () => ({ candidateId: "decline" }) };
    await applyAgentDecision(combat, "me", "feat:f1:orc", "r");
    expect(readDuels(combat)).toEqual([]);
    expect(me.actor.system.resources.mythicPoints.value).toBe(2);
    expect(me.actor._store[WEEKLY_FLAG]).toBe(1000);
    const demoralize = globalThis.game.pf2e.actions.demoralize;
    expect(demoralize).toHaveBeenCalledTimes(1);
    const args = demoralize.mock.calls[0][0];
    expect(args.actors).toEqual([me.actor]);
    expect(args.skill).toBeUndefined();
    expect(args.modifiers).toHaveLength(1);
    expect(args.modifiers[0]).toMatchObject({ slug: "mythic-proficiency", label: "Mythic", type: "proficiency", modifier: 28 });
    expect(orc.actor.increaseCondition).toHaveBeenCalled();
    expect(turnState(combat).actionsRemaining).toBe(2);
  });

  it("is not offered beyond 30 feet: choosing it does nothing and spends nothing", async () => {
    const { combat, me } = setup({ orcGx: 12 });
    await applyAgentDecision(combat, "me", "feat:f1:orc", "r");
    expect(readDuels(combat)).toEqual([]);
    expect(me.actor.system.resources.mythicPoints.value).toBe(2);
    expect(turnState(combat).actionsRemaining).toBe(3);
  });

  it("is not offered without a Mythic Point", async () => {
    const { combat, me } = setup({ points: 0 });
    await applyAgentDecision(combat, "me", "feat:f1:orc", "r");
    expect(readDuels(combat)).toEqual([]);
    expect(me.actor._store[WEEKLY_FLAG]).toBeUndefined();
  });
});

describe("the small seams outside the core file", () => {
  const entry = { itemId: "f1", slug: "fated-duel", name: "Fated Duel", cost: 1, traits: ["mythic"], targetId: "orc", summary: "declare a Fated Duel on orc" };
  it("buildFeatVocabulary carries a fatedDuel entry per opponent and the candidate keeps the target and cost", () => {
    const vocabulary = buildFeatVocabulary({ fatedDuelEntries: [entry, { ...entry, targetId: "bat" }] });
    expect(vocabulary.map((v) => [v.kind, v.targetId])).toEqual([["fatedDuel", "orc"], ["fatedDuel", "bat"]]);
    const [candidate] = buildFeatCandidates({ featVocabulary: vocabulary, picks: [{ type: "feat", slug: "fated-duel", targetId: "bat", rationale: "r" }], opponents: [{ id: "bat", name: "Bat" }] });
    expect(candidate).toMatchObject({ id: "feat:f1:bat", kind: "fatedDuel", targetId: "bat", cost: 1 });
  });
  it("has no attack trait, so a finisher this turn does not bar it", () => {
    expect(buildFeatVocabulary({ fatedDuelEntries: [entry], turnState: { finisherUsed: true } })).toHaveLength(1);
  });
  it("is classified as an 'other' feat kind", () => {
    expect(FEAT_KIND_CLASS.fatedDuel).toBe("other");
  });
  it("the player prompt names what accepting means", () => {
    const text = promptEffectText(fatedDuelOption({ duelist: { name: "Queen" }, opponent: { id: "orc" } }));
    expect(text).toContain("30 feet");
    expect(text).toContain("Doomed 1");
    expect(text).toContain("Demoralize");
  });
});

describe.skipIf(data.missing)("the AI opponent filter at the candidate-builder seam", () => {
  /** me (5,5), orc (8,5) and bob (6,7): both are hostile to me and in reach. */
  function crowd() {
    const w = setup();
    const bob = makeCombatant({ id: "bob", gx: 6, gy: 7, disposition: 1 });
    w.combat.combatants.push(bob);
    return { ...w, bob };
  }
  const targetsOf = async (combat) => new Set((await getPendingAgentTurn(combat)).candidates.map((c) => c.targetId).filter(Boolean));
  it("offers every opponent without a duel", async () => {
    const { combat } = crowd();
    const targets = await targetsOf(combat);
    expect(targets.has("orc")).toBe(true);
    expect(targets.has("bob")).toBe(true);
  });
  it("offers a duelist only the other duelist", async () => {
    const { combat } = crowd();
    await writeDuels(combat, [makeDuel({ a: { id: "me", actorId: "me" }, b: { id: "orc", actorId: "orc" }, now: 1000, id: "d1" })]);
    const targets = await targetsOf(combat);
    expect(targets.has("orc")).toBe(true);
    expect(targets.has("bob")).toBe(false);
  });
});

describe.skipIf(data.missing)("the defeat seam", () => {
  it("a duelist reduced to 0 HP ends its duel record", async () => {
    const { combat, me, orc } = setup();
    await writeDuels(combat, [makeDuel({ a: { id: "me", actorId: "me" }, b: { id: "orc", actorId: "orc" }, now: 1000, id: "d1" })]);
    orc.parent = combat;
    orc.actor.system.attributes.hp.value = 0;
    orc.toggleDefeated = vi.fn(async () => { orc.isDefeated = true; });
    await applyDefeatIfReducedToZero(orc);
    expect(readDuels(combat)).toEqual([]);
    expect(me.actor.system.resources.mythicPoints.value).toBe(2);
  });
  it("a creature that is not at 0 HP leaves the record alone", async () => {
    const { combat, orc } = setup();
    await writeDuels(combat, [makeDuel({ a: { id: "me", actorId: "me" }, b: { id: "orc", actorId: "orc" }, now: 1000, id: "d1" })]);
    orc.parent = combat;
    await applyDefeatIfReducedToZero(orc);
    expect(readDuels(combat)).toHaveLength(1);
  });
});
