import { describe, it, expect } from "vitest";
import { buildCandidateList, buildFeatVocabulary, buildNpcSelfVocabulary, initAgentTurnState, NPC_SELF_VOCABULARY_CAP } from "../scripts/agent-candidates.mjs";
import { troopImmune, dropTroopImmune } from "../scripts/troop-segments.mjs";

// #3488: Troop Defenses (NPC Core pg 231): "Troops are typically immune to non-damaging effects that
// target a single creature". The AI offer filter drops every single-creature non-damaging ability against a
// troop, not only castDebuff and Demoralize. An ability that can target 5+ creatures can target a segment
// (10+ two, 20+ the whole troop), so a multi-target offer stays; damage is never filtered (damage-then-rest).

// LIVE shape: a troop combatant has ONE entry in `tokens`; the other segments are `actor.otherSegments`.
const segmentActor = (id) => ({
  id, type: "npc",
  system: { traits: { value: ["animal", "troop"] }, attributes: { hp: { value: 120, max: 120, thresholds: [{ hp: 120, segments: 4 }, { hp: 80, segments: 3 }, { hp: 40, segments: 2 }] } } },
});
const troopActor = () => ({ ...segmentActor("ant1"), otherSegments: [segmentActor("ant2"), segmentActor("ant3"), segmentActor("ant4")] });
const plainActor = () => ({ id: "pc", type: "character", system: { traits: { value: ["human"] }, attributes: { hp: { value: 30, max: 30 } } } });

const troopToken = { id: "tk" };
const combat = {
  combatants: [
    { id: "cT", actor: troopActor(), tokens: [troopToken], token: troopToken },
    { id: "cP", actor: plainActor(), tokens: [{ id: "tp" }], token: { id: "tp" } },
  ],
};
const opponents = [
  { id: "cT", name: "Giant Ant Army", distanceSquares: 1, hasLineOfSight: true },
  { id: "cP", name: "Fighter", distanceSquares: 1, hasLineOfSight: true },
];

const npcSelfEntry = (family, slug, target, extra = {}) => ({
  family, itemId: `i-${slug}`, slug, name: slug, cost: 1, targetId: target, affectedIds: [target], traits: [], summary: `${slug} on ${target}`, ...extra,
});
const NPC_SELF = [
  ...["cT", "cP"].flatMap((t) => [
    npcSelfEntry("brand", "brand-of-the-impenitent", t),
    npcSelfEntry("suspendSoul", "suspend-soul", t),
    npcSelfEntry("grabSave", "smothering-grasp", t),
    npcSelfEntry("grabSave", "crush", t), // a different grab-save ability: not named by the ticket, left to the GM
    npcSelfEntry("markedTarget", "mark-prey", t),
    npcSelfEntry("checkVsDc", "sages-analysis", t),
  ]),
  npcSelfEntry("checkVsDc", "bellow", "cT", { affectedIds: ["cT", "a", "b", "c", "d"] }), // 5 targets: can target a segment
  npcSelfEntry("checkVsDc", "pair", "cT", { affectedIds: ["cT", "a"] }),
  npcSelfEntry("ownState", "close-ranks", null, { affectedIds: ["cT"] }), // a self ability: never a "single creature" attack
];
const featEntry = (patientId) => ({ itemId: "bm", slug: "battle-medicine", name: "Battle Medicine", cost: 1, patientId, traits: [], summary: "heal", kind: "battleMedicine" });

// patient: the one Battle Medicine entry the real builder yields per healer (the patient is chosen by battleMedicineEntries)
function list(patient = "cT") {
  // the real vocabulary is capped at NPC_SELF_VOCABULARY_CAP entries: build it in slices of that size
  const npcSelfVocabulary = Array.from({ length: Math.ceil(NPC_SELF.length / NPC_SELF_VOCABULARY_CAP) }, (_, i) => buildNpcSelfVocabulary({ npcSelfEntries: NPC_SELF.slice(i * NPC_SELF_VOCABULARY_CAP, (i + 1) * NPC_SELF_VOCABULARY_CAP), turnState: null })).flat();
  const featVocabulary = buildFeatVocabulary({ battleMedicineEntries: [featEntry(patient)] });
  const picks = [
    ...npcSelfVocabulary.map((e) => ({ type: "npcSelf", slug: e.slug, targetId: e.targetId, itemId: e.itemId })),
    ...featVocabulary.map((e) => ({ type: "feat", slug: e.slug, targetId: e.targetId, itemId: e.itemId, kind: e.kind })),
  ];
  return buildCandidateList({ opponents, readyActions: [], turnState: initAgentTurnState(), npcSelfVocabulary, featVocabulary, maneuverPicks: picks });
}
const keyOf = (c) => `${c.type}:${c.family ?? c.kind ?? ""}:${c.slug}:${c.targetId ?? ""}:${c.patientId ?? ""}`;

describe("the candidates come from the real builders", () => {
  it("carries every ability against the troop and the control", () => {
    const l = list();
    for (const slug of ["brand-of-the-impenitent", "suspend-soul", "smothering-grasp", "crush", "mark-prey", "sages-analysis"]) {
      expect(l.filter((c) => c.slug === slug).map((c) => c.targetId).sort(), slug).toEqual(["cP", "cT"]);
    }
    expect(l.filter((c) => c.kind === "battleMedicine").map((c) => c.patientId)).toEqual(["cT"]);
    expect(list("cP").filter((c) => c.kind === "battleMedicine").map((c) => c.patientId)).toEqual(["cP"]);
  });
});

describe("troopImmune: single-creature non-damaging abilities", () => {
  const troop = () => combat.combatants[0].actor;
  it("is true for Brand, Suspend Soul, Smothering Grasp, a marked target, a check ability and Battle Medicine on a troop patient", () => {
    const l = list();
    for (const slug of ["brand-of-the-impenitent", "suspend-soul", "smothering-grasp", "mark-prey"]) {
      expect(troopImmune(l.find((c) => c.slug === slug && c.targetId === "cT"), troop()), slug).toBe(true);
      expect(troopImmune(l.find((c) => c.slug === slug && c.targetId === "cP"), plainActor()), `${slug} control`).toBe(false);
    }
    expect(troopImmune(l.find((c) => c.kind === "battleMedicine" && c.patientId === "cT"), troop())).toBe(true);
    expect(troopImmune(list("cP").find((c) => c.kind === "battleMedicine"), plainActor())).toBe(false);
  });
  it("leaves a grab-save ability the ticket does not name, a check ability (Recall Knowledge is no effect on the creature) and a self ability alone", () => {
    const l = list();
    expect(troopImmune(l.find((c) => c.slug === "sages-analysis" && c.targetId === "cT"), troop())).toBe(false);
    expect(troopImmune(l.find((c) => c.slug === "crush" && c.targetId === "cT"), troop())).toBe(false);
    expect(troopImmune(l.find((c) => c.slug === "close-ranks"), troop())).toBe(false);
  });
  it("thresholds: an offer that can target 5 or more creatures can target a segment, so it stays; 2 to 4 targets is no segment", () => {
    const l = list();
    expect(troopImmune(l.find((c) => c.slug === "bellow"), troop())).toBe(false);
    expect(troopImmune(l.find((c) => c.slug === "pair"), troop())).toBe(false); // other targets stay valid: the offer is not dropped
    const brand = (n) => ({ type: "npcSelf", family: "brand", slug: "brand-of-the-impenitent", targetId: "cT", affectedIds: ["cT", ...Array.from({ length: n - 1 }, (_, i) => `y${i}`)] });
    expect(troopImmune(brand(1), troop())).toBe(true);
    expect(troopImmune(brand(4), troop())).toBe(true); // 4 creatures: too few to target a segment, the troop is still unaffected
    expect(troopImmune(brand(5), troop())).toBe(false);
    expect(troopImmune(brand(10), troop())).toBe(false);
    expect(troopImmune({ type: "strike", family: "brand", targetId: "cT" }, troop())).toBe(false); // only an npcSelf offer carries these families
    const twenty = { type: "npcSelf", family: "checkVsDc", targetId: "cT", affectedIds: ["cT", ...Array.from({ length: 19 }, (_, i) => `x${i}`)] };
    expect(troopImmune(twenty, troop())).toBe(false);
  });
  it("damage is never filtered (damage-then-rest): a damaging offer from the same families' neighbours stays", () => {
    for (const c of [{ type: "strike", targetId: "cT" }, { type: "castArea", affectedIds: ["cT"] }, { type: "npcSelf", family: "foeAreaDamage", targetId: null, affectedIds: ["cT"] }]) {
      expect(troopImmune(c, troop()), c.type).toBe(false);
    }
  });
});

describe("dropTroopImmune on the real list", () => {
  it("removes exactly the single-creature non-damaging offers against the troop and keeps the control's", () => {
    const l = list();
    const out = dropTroopImmune(l, combat);
    const gone = l.filter((c) => !out.includes(c)).map(keyOf).sort();
    expect(gone).toEqual([
      "feat:battleMedicine:battle-medicine::cT",
      "npcSelf:brand:brand-of-the-impenitent:cT:",
            "npcSelf:grabSave:smothering-grasp:cT:",
      "npcSelf:markedTarget:mark-prey:cT:",
      "npcSelf:suspendSoul:suspend-soul:cT:",
    ].sort());
    for (const slug of ["brand-of-the-impenitent", "suspend-soul", "smothering-grasp", "mark-prey"]) expect(out.some((c) => c.slug === slug && c.targetId === "cP"), slug).toBe(true);
    expect(dropTroopImmune(list("cP"), combat).some((c) => c.kind === "battleMedicine" && c.patientId === "cP")).toBe(true); // a plain patient stays
    expect(out.some((c) => c.slug === "bellow")).toBe(true);
    expect(out.at(-1).type).toBe("endTurn");
  });
  it("a plain scene with no troop is returned unchanged (same array)", () => {
    const l = list();
    const plain = { combatants: [{ id: "cT", actor: plainActor() }, { id: "cP", actor: plainActor() }] };
    expect(dropTroopImmune(l, plain)).toBe(l);
  });
  it("resolves a Battle Medicine patient from patientId, not targetId (which is null)", () => {
    const only = [{ type: "feat", kind: "battleMedicine", slug: "battle-medicine", targetId: null, patientId: "cT" }];
    expect(dropTroopImmune(only, combat)).toEqual([]);
  });
});
