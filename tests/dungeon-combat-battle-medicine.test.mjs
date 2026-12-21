import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { applyAgentDecision } from "../scripts/dungeon-combat.mjs";
import { buildFeatCandidates, buildFeatVocabulary } from "../scripts/agent-candidates.mjs";
import { FEAT_KIND_CLASS } from "../scripts/form-state.mjs";
import { makeCombat, makeCombatant, installGlobals, turnState } from "./helpers/feat-execution-fixture.mjs";

// #2588 Task 3: the AI's Battle Medicine is a feat vocabulary entry (kind battleMedicine) and runs through applyAgentDecision. Fixture: the real
// feat, toolkit and immunity effect from the pf2e 8.7.2 pack.
const REAL = JSON.parse(readFileSync(new URL("./fixtures/battle-medicine-real.json", import.meta.url), "utf8"));

beforeEach(() => installGlobals());

const entry = { itemId: "f1", slug: "battle-medicine", name: "Battle Medicine", cost: 1, traits: ["general", "healing", "manipulate", "skill"], patientId: "w1", dc: 20, summary: "treat Soft at DC 20" };

describe("the feat vocabulary", () => {
  it("carries the battleMedicine kind with its patient, and the candidate keeps the patient and the cost", () => {
    const vocabulary = buildFeatVocabulary({ battleMedicineEntries: [entry] });
    expect(vocabulary).toHaveLength(1);
    expect(vocabulary[0]).toMatchObject({ type: "feat", kind: "battleMedicine", itemId: "f1", slug: "battle-medicine", cost: 1, patientId: "w1", targetId: null });
    const [candidate] = buildFeatCandidates({ featVocabulary: vocabulary, picks: [{ type: "feat", slug: "battle-medicine", targetId: null, rationale: "r" }] });
    expect(candidate).toMatchObject({ id: "feat:f1", kind: "battleMedicine", patientId: "w1", cost: 1 });
  });
  it("is classified as an 'other' feat kind", () => {
    expect(FEAT_KIND_CLASS.battleMedicine).toBe("other");
  });
});

describe("through applyAgentDecision", () => {
  function setup({ wardGx = 1, toolkit = true, hp = 5 } = {}) {
    const feat = { id: "f1", name: "Battle Medicine", slug: "battle-medicine", type: "feat", system: structuredClone(REAL.feat.system), flags: {}, getOriginData: () => ({ rollOptions: [] }) };
    const kit = { id: "tk", name: "Healer's Toolkit", type: "equipment", system: { ...structuredClone(REAL.toolkit.system), slug: "healers-toolkit", equipped: { carryType: "held" } } };
    const healer = makeCombatant({ id: "hl", gx: 0, gy: 0, disposition: -1, type: "character", feat: [feat] });
    healer.actor.items = toolkit ? [feat, kit] : [feat];
    healer.actor.itemTypes.equipment = toolkit ? [kit] : [];
    healer.actor.skills = { medicine: { rank: 1, roll: vi.fn(async () => ({ degreeOfSuccess: 2, total: 19 })) } };
    const patient = makeCombatant({ id: "w1", gx: wardGx, gy: 0, disposition: -1, type: "character" });
    patient.actor.system.attributes.hp = { value: hp, max: 20 };
    const foe = makeCombatant({ id: "orc", gx: 9, gy: 0, disposition: 1 });
    const combat = makeCombat(healer, [patient, foe], { picks: [{ type: "feat", slug: "battle-medicine", targetId: null, rationale: "r" }] });
    combat.started = true;
    return { combat, healer, patient };
  }
  const stubRoll = () => { globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = 7; return this; } async toMessage() {} }; };
  it("spends the feat's one action, rolls Medicine at DC 15, heals the patient and puts the immunity on them", async () => {
    stubRoll();
    const { combat, healer, patient } = setup();
    await applyAgentDecision(combat, "hl", "feat:f1", "r");
    expect(healer.actor.skills.medicine.roll).toHaveBeenCalledTimes(1);
    expect(healer.actor.skills.medicine.roll.mock.calls[0][0].dc).toEqual({ value: 15 });
    expect(patient.actor.applyDamage).toHaveBeenCalledWith(expect.objectContaining({ damage: -7, token: patient.token, rollOptions: expect.any(Set) }));
    const [, [src]] = patient.actor.createEmbeddedDocuments.mock.calls[0];
    expect(src.system.slug).toBe("effect-battle-medicine-immunity");
    expect(src.flags["pf2e-dungeon-crawl"].battleMedicine).toEqual({ healerActorId: "hl" });
    expect(turnState(combat).actionsRemaining).toBe(2);
  });
  it("offers nothing and writes nothing with no toolkit, a healthy patient or one out of reach", async () => {
    stubRoll();
    for (const opts of [{ toolkit: false }, { hp: 15 }, { wardGx: 4 }]) {
      const { combat, healer, patient } = setup(opts);
      await applyAgentDecision(combat, "hl", "feat:f1", "r");
      expect(healer.actor.skills.medicine.roll).not.toHaveBeenCalled();
      expect(patient.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
      expect(turnState(combat).actionsRemaining).toBe(3);
    }
  });
});
