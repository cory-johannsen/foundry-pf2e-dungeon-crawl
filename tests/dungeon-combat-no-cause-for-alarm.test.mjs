import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { applyAgentDecision } from "../scripts/dungeon-combat.mjs";
import { buildFeatCandidates, buildFeatVocabulary } from "../scripts/agent-candidates.mjs";
import { FEAT_KIND_CLASS } from "../scripts/form-state.mjs";
import { makeCombat, makeCombatant, installGlobals, turnState } from "./helpers/feat-execution-fixture.mjs";

// #2589 Task 2: the AI's No Cause for Alarm is a feat vocabulary entry (kind noCauseForAlarm) and runs through applyAgentDecision. Fixture: the real feat
// from the pf2e 8.7.2 pack; the creatures carry the live shapes (getCondition() returning the condition item, saves.will.dc.value, skills.diplomacy.roll
// returning a roll with .total and a d20 in .dice).
const REAL = JSON.parse(readFileSync(new URL("./fixtures/no-cause-for-alarm-real.json", import.meta.url), "utf8"));

beforeEach(() => installGlobals());

const entry = { itemId: "f1", slug: "no-cause-for-alarm", name: "No Cause for Alarm", cost: 3, traits: ["auditory", "concentrate", "emotion", "general", "linguistic", "mental", "skill"], allies: 2, enemies: 1, summary: "calm 2 frightened allies" };

describe("the feat vocabulary", () => {
  it("carries the noCauseForAlarm kind and the candidate keeps the cost", () => {
    const vocabulary = buildFeatVocabulary({ noCauseForAlarmEntries: [entry] });
    expect(vocabulary).toHaveLength(1);
    expect(vocabulary[0]).toMatchObject({ type: "feat", kind: "noCauseForAlarm", itemId: "f1", slug: "no-cause-for-alarm", cost: 3, targetId: null });
    const [candidate] = buildFeatCandidates({ featVocabulary: vocabulary, picks: [{ type: "feat", slug: "no-cause-for-alarm", targetId: null, rationale: "r" }] });
    expect(candidate).toMatchObject({ id: "feat:f1", kind: "noCauseForAlarm", cost: 3 });
  });
  it("is classified as an 'other' feat kind", () => {
    expect(FEAT_KIND_CLASS.noCauseForAlarm).toBe("other");
  });
});

describe("through applyAgentDecision", () => {
  const frightenedActor = (c, value, will) => {
    const item = { id: `fr-${c.id}`, type: "condition", slug: "frightened", value, system: { slug: "frightened", value: { value, isValued: true } } };
    c.actor.conditions = [item];
    c.actor.getCondition = (s) => (s === "frightened" ? item : null);
    c.actor.itemTypes.condition = [item];
    c.actor.saves = { will: { dc: { value: will } } };
  };
  function setup({ foeFrightened = true, allyCount = 2 } = {}) {
    const feat = { id: "f1", name: "No Cause for Alarm", slug: "no-cause-for-alarm", type: "feat", system: structuredClone(REAL.feat.system), flags: {}, getOriginData: () => ({ rollOptions: [] }) };
    const champ = makeCombatant({ id: "ch", gx: 5, gy: 5, disposition: -1, type: "character", feat: [feat] });
    champ.actor.items = [feat];
    champ.actor.skills = { diplomacy: { rank: 1, roll: vi.fn(async () => ({ total: 25, dice: [{ faces: 20, total: 12 }] })) } };
    const allies = Array.from({ length: allyCount }, (_, i) => makeCombatant({ id: `al${i}`, gx: i === 0 ? 6 : 4, gy: 5, disposition: -1, type: "character" }));
    allies.forEach((a) => frightenedActor(a, 2, 15));
    const foe = makeCombatant({ id: "orc", gx: 5, gy: 3, disposition: 1 });
    if (foeFrightened) frightenedActor(foe, 1, 30);
    const combat = makeCombat(champ, [...allies, foe], { picks: [{ type: "feat", slug: "no-cause-for-alarm", targetId: null, rationale: "r" }] });
    combat.started = true;
    return { combat, champ, allies, foe };
  }
  it("spends the feat's three actions, rolls Diplomacy once and judges each creature by its own Will DC", async () => {
    const { combat, champ, allies, foe } = setup();
    await applyAgentDecision(combat, "ch", "feat:f1", "r");
    expect(champ.actor.skills.diplomacy.roll).toHaveBeenCalledTimes(1);
    for (const a of allies) {
      expect(a.actor.decreaseCondition).toHaveBeenCalledTimes(1);
      const [, [src]] = a.actor.createEmbeddedDocuments.mock.calls[0];
      expect(src.system.slug).toBe("effect-no-cause-for-alarm-immunity");
      expect(src.flags["pf2e-dungeon-crawl"].noCauseForAlarmImmunity).toBe(true);
    }
    expect(foe.actor.decreaseCondition).not.toHaveBeenCalled();
    expect(foe.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(turnState(combat).actionsRemaining).toBe(0);
  });
  it("offers nothing and writes nothing with one ally against one enemy", async () => {
    const { combat, champ, allies, foe } = setup({ allyCount: 1 });
    await applyAgentDecision(combat, "ch", "feat:f1", "r");
    expect(champ.actor.skills.diplomacy.roll).not.toHaveBeenCalled();
    expect(allies[0].actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(foe.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(turnState(combat).actionsRemaining).toBe(3);
  });
});
