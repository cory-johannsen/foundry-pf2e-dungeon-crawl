// #2285 WIRING (owner lesson from #2663: a step the fixtures skip failed live): Smoke Curtain and Alchemical Shot through
// the REAL entry points the game uses. Offering: getPendingAgentTurn -> buildPendingAgentTurn (computeGunslingerVocabularyEntries
// -> buildFeatVocabulary -> buildFeatCandidates). Execution (Task 2, below): applyAgentDecision -> executeFeatCandidate ->
// executeGunslingerFeat. Real feat text and real bomb / powder data; nothing calls an executor or builder directly.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { setMisfireRule } from "../scripts/firearm-state.mjs";
import { makeCombatant } from "./helpers/feat-execution-fixture.mjs";
import { ammoItem, gunslingerSetup, installGlobals, liveWeapon, turnState } from "./helpers/firearm-fixture.mjs";
import { featItem, liveBomb, powder } from "./helpers/shot-feats-fixture.mjs";

beforeEach(() => {
  installGlobals();
  globalThis.ChatMessage = { ...(globalThis.ChatMessage ?? {}), getSpeaker: () => ({}) };
});
afterEach(() => { setMisfireRule(null); vi.restoreAllMocks(); });

/** A Gunslinger with a loaded flintlock pistol, `extras` carried and the feat `kind`, one foe 2 squares away. */
function turn({ kind, extras = [], weapons = [liveWeapon("flintlock-pistol", { rounds: 1 })], actions = 3 }) {
  const foe = makeCombatant({ id: "orc", gx: 2, gy: 0, disposition: 1 });
  const { gunslinger, combat, actor } = gunslingerSetup({ weapons, stack: [ammoItem("rounds-flintlock-pistol", 5)], foes: [foe], picks: [], actionsRemaining: actions, feats: [featItem(kind)] });
  actor.name = "Gunslinger";
  actor.itemTypes.weapon = [...weapons, ...extras.filter((i) => i.type === "weapon")];
  actor.itemTypes.consumable = extras.filter((i) => i.type === "consumable");
  actor.items = [...actor.items, ...extras];
  actor.level = 8;
  actor.classDC = { dc: { value: 24 } };
  return { gunslinger, combat, actor, foe, weapons };
}

const OFFERED = {
  smokeCurtain: { gunslingerKind: "smokeCurtain", extras: () => [powder(1)] },
  alchemicalShot: { gunslingerKind: "alchemicalShot", extras: () => [liveBomb("lesser")] },
};

describe("the real turn builder offers each feat only with its Requirements", () => {
  it.each(Object.keys(OFFERED))("%s: in featVocabulary with the requirements, absent without them", async (kind) => {
    const { gunslingerKind, extras } = OFFERED[kind];
    const yes = turn({ kind, extras: extras() });
    const pending = await getPendingAgentTurn(yes.combat);
    const entry = pending.featVocabulary.find((e) => e.gunslingerKind === gunslingerKind);
    expect(entry).toMatchObject({ type: "feat", kind: "gunslinger", cost: 2, targetId: "orc", weaponId: yes.weapons[0].id });
    const no = turn({ kind, extras: [] });
    const without = await getPendingAgentTurn(no.combat);
    expect(without.featVocabulary.filter((e) => e.gunslingerKind === gunslingerKind)).toEqual([]);
  });
  it.each(Object.keys(OFFERED))("%s: a persisted pick becomes a real candidate carrying the weapon and target", async (kind) => {
    const { gunslingerKind, extras } = OFFERED[kind];
    const s = turn({ kind, extras: extras() });
    const first = await getPendingAgentTurn(s.combat);
    const entry = first.featVocabulary.find((e) => e.gunslingerKind === gunslingerKind);
    turnState(s.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
    const pending = await getPendingAgentTurn(s.combat);
    const candidate = pending.candidates.find((c) => c.type === "feat" && c.gunslingerKind === gunslingerKind);
    expect(candidate).toMatchObject({ kind: "gunslinger", gunslingerKind, weaponId: s.weapons[0].id, targetId: "orc", cost: 2 });
  });
  it.each(Object.keys(OFFERED))("%s: a Strike feat is dropped once a finisher was used this turn", async (kind) => {
    const s = turn({ kind, extras: OFFERED[kind].extras() });
    turnState(s.combat).finisherUsed = true;
    const pending = await getPendingAgentTurn(s.combat);
    expect(pending.featVocabulary.filter((e) => e.gunslingerKind === OFFERED[kind].gunslingerKind)).toEqual([]);
  });
  it.each(Object.keys(OFFERED))("%s: not offered with only 1 action left", async (kind) => {
    const s = turn({ kind, extras: OFFERED[kind].extras(), actions: 1 });
    const pending = await getPendingAgentTurn(s.combat);
    expect(pending.featVocabulary.filter((e) => e.gunslingerKind === OFFERED[kind].gunslingerKind)).toEqual([]);
  });
});
