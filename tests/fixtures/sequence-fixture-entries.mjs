// #1118: FIXTURE sequences for the machinery tests. They are modeled on the
// planner's proposal (Scout's Charge, Imprison Foe) but are NOT shipped
// override entries: the shipped FEAT_ACTION_OVERRIDES table is empty until the
// owner approves a list (plan Task 5 checkpoint).

/** Item-text lines the fixture entries pin (mirrors a real compendium text). */
export const SCOUTS_CHARGE_TEXT = [
  "Choose one enemy. Stride, Feint against that opponent, and then make a Strike against it.",
];

export const SCOUTS_CHARGE_PARAMS = Object.freeze({
  steps: [
    { kind: "stride", toward: "target", endAdjacent: true },
    {
      kind: "skillCheck",
      action: "feint",
      skill: "deception",
      alternateSkill: "stealth",
      against: "perceptionDC",
      // Feint: critical success = off-guard to your melee attacks until the end
      // of your next turn; success = off-guard to the next melee attack this turn.
      onCriticalSuccess: [{ slug: "off-guard", durationSeconds: "actorNextTurnEnd" }],
      onSuccess: [{ slug: "off-guard", durationSeconds: "actorNextTurnStart" }],
    },
    { kind: "strike", weaponRequirement: { melee: true }, onHit: [] },
  ],
});

export const IMPRISON_FOE_PARAMS = Object.freeze({
  requires: [{ type: "lastActionDealtDamage", target: "same" }],
  spend: { mythic: 1 },
  dc: "higherOfClassSpell",
  steps: [
    {
      kind: "save",
      save: "will",
      immuneSeconds: 86400,
      degrees: {
        criticalSuccess: { none: true, conditions: [] },
        success: { conditions: [{ slug: "stunned", value: 2, durationSeconds: null }] },
        failure: {
          conditions: [],
          approximate: [
            { kind: "removeFromPlay", durationSeconds: 60 },
            { kind: "gmNote", text: "Target transported to a cell in the actor's extradimensional dungeon for 1 minute." },
          ],
        },
        criticalFailure: {
          conditions: [],
          approximate: [
            { kind: "removeFromPlay", durationSeconds: 60 },
            { kind: "gmNote", text: "Target transported to a cell for 1 minute; stunned for the first round." },
          ],
        },
      },
    },
  ],
});
