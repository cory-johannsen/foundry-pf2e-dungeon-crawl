import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { applyAgentDecision } from "../scripts/dungeon-combat.mjs";
import { installGlobals, makeCombatant, makeCombat, turnState } from "./helpers/feat-execution-fixture.mjs";

// #2593 Task 2: the AI Ranger's Hunt Prey runs the free Recall Knowledge check about the prey and, on a critical success, gives the pack's Effect: Monster
// Hunter to itself and every standing ally, through the real executor (applyAgentDecision). Fixtures: the real Monster Hunter feat and effect from the pf2e
// 8.7.2 pack; the Recall Knowledge result is the array of { outcome } callbacks the system action's use() resolves to (pf2e.mjs SingleCheckActionVariant.use).
const REAL = JSON.parse(readFileSync(new URL("./fixtures/monster-hunter-real.json", import.meta.url), "utf8"));
const MODULE = "pf2e-dungeon-crawl";
const HUNT_PREY_EFFECT = "Compendium.pf2e.feat-effects.Item.MeXyXqWY9qN42bSQ";
const MH_EFFECT = "Compendium.pf2e.feat-effects.Item.W2tWq0gdAcnoz2MO";

let outcome;
let recallUse;
beforeEach(() => {
  installGlobals();
  outcome = "criticalSuccess";
  recallUse = vi.fn(async () => [{ outcome }]);
  globalThis.game.pf2e = { actions: { get: (slug) => (slug === "recall-knowledge" ? { use: recallUse } : undefined) } };
  globalThis.fromUuid = vi.fn(async (uuid) => {
    if (uuid === HUNT_PREY_EFFECT) return { slug: "effect-hunt-prey", system: { rules: [] }, toObject: () => ({ _id: "src", name: "Effect: Hunt Prey", type: "effect", system: { slug: "effect-hunt-prey", rules: [{ key: "TokenMark", slug: "hunted-prey" }] } }) };
    if (uuid === MH_EFFECT) return { toObject: () => structuredClone({ _id: REAL.effect._id, name: REAL.effect.name, type: "effect", system: REAL.effect.system }) };
    return null;
  });
});

const liveCreated = (actor, src) => { const doc = { id: `new-${src.name}`, system: {} }; actor.itemTypes.effect.push(doc); return [doc]; };

function setup({ feats = true, agentAllies = 2 } = {}) {
  const huntPrey = {
    id: "hp1", uuid: "Actor.atk.Item.hp1", slug: "hunt-prey", name: "Hunt Prey",
    system: { actionType: { value: "action" }, actions: { value: 1 }, selfEffect: { uuid: HUNT_PREY_EFFECT, name: "Effect" }, frequency: null, traits: { value: ["concentrate", "ranger"] }, rules: [] },
    flags: { pf2e: { rulesSelections: {} } }, getOriginData: () => ({ rollOptions: ["origin:item:hunt-prey"] }), toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
  const feat = { id: "mh1", uuid: "Actor.atk.Item.mh1", slug: "monster-hunter", name: "Monster Hunter", type: "feat", system: { ...structuredClone(REAL.feat.system), traits: { ...REAL.feat.system.traits, otherTags: [] } }, getOriginData: () => ({ rollOptions: ["origin:item:slug:monster-hunter"] }) };
  const attacker = makeCombatant({ id: "atk", gx: 0, gy: 0, disposition: -1, type: "character", action: [huntPrey], effect: [], feat: feats ? [feat] : [] });
  attacker.actor.getActiveTokens = () => [{}];
  attacker.actor.id = "atk";
  attacker.actor.skills = { nature: { mod: 7 }, arcana: { mod: 2 } };
  attacker.actor.setFlag = vi.fn(async () => {});
  attacker.actor.createEmbeddedDocuments = vi.fn(async (_t, [src]) => liveCreated(attacker.actor, src)); // #3479: live shape: the created effect is on the actor afterwards (a create resolving [] means pf2e dropped it)
  const prey = makeCombatant({ id: "opp", gx: 3, gy: 0, disposition: 1 });
  prey.actor.id = "act-opp";
  const allies = Array.from({ length: agentAllies }, (_, i) => {
    const a = makeCombatant({ id: `al${i}`, gx: 0, gy: i + 1, disposition: -1, type: "character" });
    a.actor.createEmbeddedDocuments = vi.fn(async (_t, [src]) => liveCreated(a.actor, src));
    return a;
  });
  const combat = makeCombat(attacker, [prey, ...allies], { picks: [{ type: "feat", slug: "hunt-prey", targetId: "opp", rationale: "r" }] });
  combat.started = true;
  return { attacker, prey, allies, combat };
}
const monsterHunterSources = (c) => c.actor.createEmbeddedDocuments.mock.calls.map(([, [src]]) => src).filter((s) => s.name === "Effect: Monster Hunter");

describe("an AI Ranger's Hunt Prey (#2593)", () => {
  it("rolls the free Recall Knowledge once about the prey and, on a critical success, gives the effect to itself and every ally with the Ranger as origin and the mark on the prey", async () => {
    const { attacker, allies, combat } = setup();
    await applyAgentDecision(combat, "atk", "feat:hp1:opp", "r");
    expect(recallUse).toHaveBeenCalledTimes(1);
    expect(recallUse.mock.calls[0][0]).toMatchObject({ statistic: "nature", actors: [attacker.actor] });
    for (const c of [attacker, ...allies]) {
      const [src, ...more] = monsterHunterSources(c);
      expect(more).toEqual([]);
      expect(src.system.rules[0]).toEqual({ key: "TokenMark", slug: "monster-hunter", uuid: "Scene.s.Token.opp" });
      expect(src.system.context.origin).toMatchObject({ actor: "Actor.atk", item: "Actor.atk.Item.mh1" });
    }
    expect(attacker.actor.setFlag).toHaveBeenCalledWith(MODULE, "monsterHunter", { "act-opp": 1000 });
  });
  it("spends only Hunt Prey's own action: the check is free", async () => {
    const { combat } = setup();
    await applyAgentDecision(combat, "atk", "feat:hp1:opp", "r");
    expect(turnState(combat).actionsRemaining).toBe(2);
  });
  it.each(["success", "failure", "criticalFailure"])("a %s gives nothing and records nothing", async (o) => {
    outcome = o;
    const { attacker, allies, combat } = setup();
    await applyAgentDecision(combat, "atk", "feat:hp1:opp", "r");
    expect(recallUse).toHaveBeenCalledTimes(1);
    for (const c of [attacker, ...allies]) expect(monsterHunterSources(c)).toEqual([]);
    expect(attacker.actor.setFlag).not.toHaveBeenCalled();
  });
  it("a Ranger without Monster Hunter rolls nothing extra", async () => {
    const { attacker, combat } = setup({ feats: false });
    await applyAgentDecision(combat, "atk", "feat:hp1:opp", "r");
    expect(recallUse).not.toHaveBeenCalled();
    expect(monsterHunterSources(attacker)).toEqual([]);
    expect(turnState(combat).actionsRemaining).toBe(2);
  });
});
