import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach } from "vitest";
import { applyAgentDecision } from "../scripts/dungeon-combat.mjs";
import { buildFeatCandidates, buildFeatVocabulary } from "../scripts/agent-candidates.mjs";
import { FEAT_KIND_CLASS } from "../scripts/form-state.mjs";
import { makeCombat, makeCombatant, installGlobals, turnState } from "./helpers/feat-execution-fixture.mjs";

// #2586 Task 2: the AI Champion's Devoted Guardian is a feat vocabulary entry (kind devotedGuardian) and runs through applyAgentDecision.
// Fixture: the real feat and shields from the pf2e 8.7.2 pack.
const REAL = JSON.parse(readFileSync(new URL("./fixtures/devoted-guardian-real.json", import.meta.url), "utf8"));

beforeEach(() => installGlobals());

const entry = { itemId: "f1", slug: "devoted-guardian", name: "Devoted Guardian", cost: 1, traits: ["champion", "fighter"], wardId: "w1", bonus: 2, summary: "guard Soft" };

describe("the feat vocabulary", () => {
  it("carries the devotedGuardian kind with its ward, and the candidate keeps the ward and the cost", () => {
    const vocabulary = buildFeatVocabulary({ devotedGuardianEntries: [entry] });
    expect(vocabulary).toHaveLength(1);
    expect(vocabulary[0]).toMatchObject({ type: "feat", kind: "devotedGuardian", itemId: "f1", slug: "devoted-guardian", cost: 1, wardId: "w1", targetId: null });
    const [candidate] = buildFeatCandidates({ featVocabulary: vocabulary, picks: [{ type: "feat", slug: "devoted-guardian", targetId: null, rationale: "r" }] });
    expect(candidate).toMatchObject({ id: "feat:f1", kind: "devotedGuardian", wardId: "w1", cost: 1 });
  });
  it("is classified as an 'other' feat kind", () => {
    expect(FEAT_KIND_CLASS.devotedGuardian).toBe("other");
  });
});

describe("through applyAgentDecision", () => {
  const live = (shield) => ({ ...shield, get isRaised() { return true; }, get isBroken() { return false; }, get isDestroyed() { return false; } });
  function setup({ raised = true, wardGx = 1 } = {}) {
    const feat = { id: "f1", name: "Devoted Guardian", slug: "devoted-guardian", type: "feat", system: structuredClone(REAL.feat.system), flags: {}, getOriginData: () => ({ rollOptions: [] }) };
    const guardian = makeCombatant({ id: "gd", gx: 0, gy: 0, disposition: -1, type: "character", feat: [feat] });
    guardian.actor.items = [feat];
    const shield = { id: "sh", name: REAL.towerShield.name, type: "shield", system: structuredClone(REAL.towerShield.system) };
    guardian.actor.heldShield = raised ? live(shield) : { ...shield, isRaised: false, isBroken: false, isDestroyed: false };
    const ward = makeCombatant({ id: "w1", gx: wardGx, gy: 0, disposition: -1, type: "character" });
    ward.actor.system.attributes.ac = { value: 15 };
    const foe = makeCombatant({ id: "orc", gx: 9, gy: 0, disposition: 1 });
    const combat = makeCombat(guardian, [ward, foe], { picks: [{ type: "feat", slug: "devoted-guardian", targetId: null, rationale: "r" }] });
    combat.started = true;
    return { combat, guardian, ward };
  }
  it("spends the feat's one action and puts the +2 effect on the ward's actor", async () => {
    const { combat, ward } = setup();
    await applyAgentDecision(combat, "gd", "feat:f1", "r");
    expect(ward.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [, [src]] = ward.actor.createEmbeddedDocuments.mock.calls[0];
    expect(src.system.rules[0]).toMatchObject({ key: "FlatModifier", selector: "ac", type: "circumstance", value: 2 });
    expect(src.flags["pf2e-dungeon-crawl"].devotedGuardian).toMatchObject({ guardianActorId: "gd", shieldId: "sh" });
    expect(turnState(combat).actionsRemaining).toBe(2);
  });
  it("offers nothing and writes nothing with the shield lowered or the ally out of reach", async () => {
    for (const opts of [{ raised: false }, { wardGx: 4 }]) {
      const { combat, ward } = setup(opts);
      await applyAgentDecision(combat, "gd", "feat:f1", "r");
      expect(ward.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
      expect(turnState(combat).actionsRemaining).toBe(3);
    }
  });
});
