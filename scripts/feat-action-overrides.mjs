/**
 * #947: a reviewed table of complete, hand-written descriptors for real
 * targeted feats/actions the grammar in feat-action-shapes.mjs misses or
 * misreads (the same role #935's npc-ability-overrides.mjs plays for NPC
 * abilities). An entry replaces the parser's result for that item; each one
 * must name the real item (slug) and be pinned by a fixture test against
 * that item's own compendium text.
 *
 * #1118: an entry is `{ shape: "sequence", params, verifiedText }` -- an
 * ordered list of steps from the closed set in feat-action-sequences.mjs.
 * `params` is validated (validateSequence) when looked up: an entry that
 * fails is rejected with its slug in a warning and never offered.
 *
 * #1118: it ships two owner-approved entries, Scout's Charge and Imprison Foe
 * (decision recorded on the issue). #1859 adds Coordinated Charge; its allies'
 * reaction half is raised by executeSequenceFeat, not by this table. Fated
 * Duel stays out (#2175). Nothing else is authored here without a further
 * owner decision.
 */
import { renderPlain } from "./npc-self-parse.mjs";
import { validateSequence } from "./feat-action-sequences.mjs";

/**
 * Scout's Charge (pf2e feats, archetype scout, 2 actions, flourish): Stride,
 * Feint the chosen enemy (Stealth may replace Deception), then Strike it.
 * Feint's Off-Guard matches the Feint rules text (#1860, pf2e 8.7.2
 * actions/skill/feint.json): a critical success is off-guard against the
 * actor's melee attacks until the end of its next turn, a success against its
 * next melee attack this turn, a critical failure makes the actor off-guard
 * against the target's melee attacks until the end of the actor's next turn.
 * No owner deviation remains.
 */
export const SCOUTS_CHARGE_PARAMS = Object.freeze({
  steps: [
    { kind: "stride", toward: "target", endAdjacent: true },
    {
      kind: "skillCheck",
      action: "feint",
      skill: "deception",
      alternateSkill: "stealth",
      against: "perceptionDC",
      offGuardAgainst: {
        criticalSuccess: { on: "target", until: "actorNextTurnEnd" },
        success: { on: "target", until: "nextMeleeOrTurnEnd" },
        criticalFailure: { on: "actor", until: "actorNextTurnEnd" },
      },
    },
    { kind: "strike", weaponRequirement: { melee: true }, onHit: [] },
  ],
});

/**
 * #1877: Pistol Twirl's Feint (pf2e 8.7.2 pistol-twirl): the Scout's Charge Feint step minus the Stealth swap (that is
 * Scout's Charge's own), widened to "melee and ranged attacks" (`attacks: "any"`). The success Off-Guard ends with the
 * Feinter's next sequence or Spellstrike Strike or the end of the turn (`nextAttackOrTurnEnd`). The executor adds the
 * step's `rangeFeet` (the required weapon's first range increment), which also lifts the melee-reach rule.
 */
export const PISTOL_TWIRL_STEP = Object.freeze({
  kind: "skillCheck",
  action: "feint",
  skill: "deception",
  against: "perceptionDC",
  offGuardAgainst: {
    criticalSuccess: { on: "target", until: "actorNextTurnEnd", attacks: "any" },
    success: { on: "target", until: "nextAttackOrTurnEnd", attacks: "any" },
    criticalFailure: { on: "actor", until: "actorNextTurnEnd", attacks: "any" },
  },
});

/**
 * Imprison Foe (pf2e feats, archetype archfiend, 1 action, mythic): spend 1
 * Mythic Point after damaging a creature; Will save against the higher of the
 * actor's class DC and spell DC. Any damaging action counts as the last action
 * (the event log, #1855). The failure removes the target from play for 60 s;
 * the marker stores the DC (`save`), so the imprisoned creature's turns are
 * skipped with the end-of-turn Will save run for it, and it returns to its
 * space (#1855). The critical-failure stun is a deliberate no-op: the
 * creature's turns are skipped and it returns unstunned. The 24 h immunity
 * applies whatever the result.
 */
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
            { kind: "removeFromPlay", durationSeconds: 60, save: { dc: "stored", turnSave: "will" } },
            { kind: "gmNote", text: "Target transported to a cell in the actor's extradimensional dungeon for 1 minute." },
          ],
        },
        criticalFailure: {
          conditions: [],
          approximate: [
            { kind: "removeFromPlay", durationSeconds: 60, save: { dc: "stored", turnSave: "will" } },
            { kind: "gmNote", text: "Target transported to a cell for 1 minute; stunned for the first round, which has no effect here: its turns are skipped and it returns unstunned." },
          ],
        },
      },
    },
  ],
});

/**
 * Coordinated Charge (pf2e feats, archetype marshal, 2 actions, visual, #1859):
 * Stride up to your Speed, then a melee Strike. The allies' reaction Stride
 * (when the Strike hits and damages an enemy) is not a step here: it is raised
 * from the strike step's own result by executeSequenceFeat through the
 * reaction framework, so there is no approximate list and no GM-note rider.
 */
export const COORDINATED_CHARGE_PARAMS = Object.freeze({
  steps: [
    { kind: "stride", toward: "target", endAdjacent: true },
    { kind: "strike", weaponRequirement: { melee: true }, onHit: [] },
  ],
});

// #3338: Sacred Defense (skill feat, once per hour). A Religion check on the actor itself (DC 30, or the better of DC 30 and DC 40 at
// legendary: scripts/sacred-defense.mjs), then the feat's own effect with both ChoiceSets derived from the roll: the DC pick, and 1 for a
// success (5 / 15 temporary HP) or 1.5 for a critical success (10 / 25). A failure applies nothing; a critical failure locks the feat for a day.
const SACRED_DEFENSE_PARAMS = Object.freeze({
  steps: [
    { kind: "selfSkillCheck", skill: "religion", dcFrom: "sacredDefense" },
    { kind: "applyEffectItem", effect: "selfEffect", dcFlag: "dc", degreeFlag: "degree", fromDegree: { success: { degree: 1 }, criticalSuccess: { degree: 1.5 } }, lockOnCriticalFailureSeconds: 86400 },
  ],
});

const FURIOUS_FINISH_PARAMS = Object.freeze({
  steps: [
    { kind: "selfEffect", valueFrom: "rageRounds" },
    { kind: "strike", onHit: [] },
    // The bonus effect is taken back out whatever happens (its unlimited duration would be live at the next Rage), also when the Strike could not be made.
    { kind: "endEffect", applied: true, always: true },
    { kind: "endEffect", slug: "effect-rage" },
    { kind: "applyConditionUntilRest", slug: "fatigued" },
  ],
});

// #3163: the five Strike-sequence feats modelled through the `strike` step fields (scripts/sequence-strike-fields.mjs). A combination
// weapon's melee Strike, then (if it hit) a ranged Strike with it at +2; the MAP waits until both are made.
const COMBINATION_MELEE = { melee: true, combination: true };
const COMBINATION_RANGED = { ranged: true, combination: true };
const SALVO_PARAMS = Object.freeze({
  requires: [{ type: "weapon", combination: true }],
  steps: [
    { kind: "strike", weaponRequirement: COMBINATION_MELEE, mapDeferred: true, onHit: [] },
    { kind: "strike", weaponRequirement: COMBINATION_RANGED, onlyIfPreviousHit: true, attackBonus: 2, mapDeferred: true, onHit: [] },
  ],
});
const BREAK_THEM_DOWN_PARAMS = Object.freeze({
  requires: [{ type: "weapon", combination: true }],
  steps: [
    { kind: "strike", weaponRequirement: COMBINATION_MELEE, mapDeferred: true, onHit: [] },
    {
      kind: "strike",
      weaponRequirement: COMBINATION_RANGED,
      attackBonus: 1,
      mapDeferred: true,
      bothHitNote: "Break Them Down: both Strikes hit, so the enemy takes an additional 2d6 persistent bleed damage and is Dazzled until that bleed ends. The module does not apply it; apply it by hand.",
      onHit: [],
    },
  ],
});
const TWO_WEAPON_FUSILLADE_PARAMS = Object.freeze({
  requires: [{ type: "twoWeapons", oneLoaded: true }],
  steps: [
    { kind: "strike", hand: "main", onHit: [] },
    { kind: "strike", hand: "off", onHit: [] },
  ],
});
const FINISH_THE_JOB_PARAMS = Object.freeze({
  requires: [{ type: "lastStrikeFailed", weapon: "firearm" }],
  steps: [{ kind: "strike", weaponRequirement: { melee: true, oneHanded: true }, mapFromLast: true, onHit: [] }],
});

/**
 * slug -> `{ shape: "sequence", params, verifiedText: string[], reviewer }`.
 * `verifiedText` pins the entry to the item's own compendium text (as
 * npc-ability-overrides.mjs does): every string must still occur in the item's
 * plain text (links rendered as their labels, whitespace collapsed) or the
 * entry is disabled and the parser's result applies. `reviewer` names who
 * read the item against the entry. Pins checked against pf2e 8.7.2.
 */
export const FEAT_ACTION_OVERRIDES = new Map([
  [
    "triggerbrand-salvo",
    {
      shape: "sequence",
      params: SALVO_PARAMS,
      verifiedText: [
        "Make a melee Strike with your combination weapon. If the Strike is successful, you can immediately make a ranged Strike against the same target with that combination weapon, and you get a +2 circumstance bonus to the attack roll.",
        "This counts as two attacks toward your multiple attack penalty, but you don't apply the multiple attack penalty until after making both attacks.",
      ],
      reviewer: "#3163 worker, read against pf2e 8.7.2 triggerbrand-salvo",
    },
  ],
  [
    // Named limit: a firearm with an attached bayonet or reinforced stock, and a fire lance, are not offered (their melee mode is a separate attached item); a combination weapon is.
    "stab-and-blast",
    {
      shape: "sequence",
      params: SALVO_PARAMS,
      verifiedText: [
        "Make a melee Strike with the required weapon. If the Strike is successful, you can immediately make a ranged Strike against the same target with a +2 circumstance bonus to the attack roll.",
        "This counts as two attacks toward your multiple attack penalty, but you don't apply the multiple attack penalty until after making both attacks.",
      ],
      reviewer: "#3163 worker, read against pf2e 8.7.2 stab-and-blast (combination weapon only)",
    },
  ],
  [
    "break-them-down",
    {
      shape: "sequence",
      params: BREAK_THEM_DOWN_PARAMS,
      verifiedText: [
        "Make a melee Strike and then a ranged Strike with a combination weapon, both against the same enemy; you don't need to change modes to do so.",
        "If the melee Strike hits, you gain a +1 circumstance bonus to the attack roll with the ranged Strike.",
        "Each attack counts toward your multiple attack penalty, but your multiple attack penalty doesn't increase until you've made both attacks.",
        "If both Strikes hit, you deal an additional @Damage[2d6[bleed]] damage to the enemy, and they're Dazzled until this persistent bleed damage ends.",
      ],
      reviewer: "#3163 worker, read against pf2e 8.7.2 break-them-down (the both-hit rider is a GM note)",
    },
  ],
  [
    "two-weapon-fusillade",
    {
      shape: "sequence",
      params: TWO_WEAPON_FUSILLADE_PARAMS,
      verifiedText: [
        "You're wielding two weapons, each in a different hand. At least one of these weapons must be a loaded firearm or loaded crossbow.",
        "Strike twice, once with each weapon.",
      ],
      reviewer: "#3163 worker, read against pf2e 8.7.2 two-weapon-fusillade (the second Strike takes the normal MAP increase)",
    },
  ],
  [
    "finish-the-job",
    {
      shape: "sequence",
      params: FINISH_THE_JOB_PARAMS,
      verifiedText: [
        "On your last action, you failed (but didn't critically fail) a Strike with a firearm or crossbow you're holding in one hand, and your other hand is either wielding a melee weapon or empty.",
        "Make a Strike with your other hand, using a one-handed melee weapon or unarmed attack. This Strike uses the same multiple attack penalty as the Strike that failed on the last action. Afterward, increase your multiple attack penalty normally.",
      ],
      reviewer: "#3163 worker, read against pf2e 8.7.2 finish-the-job",
    },
  ],
  [
    // #3318: Furious Finish. The bonus is the rounds left in Rage, read from the live Rage effect at the moment of use; after the
    // Strike (hit or miss) Rage ends and Fatigued applies until rest. The `selfEffect` step applies the feat's own effect.
    "furious-finish",
    {
      shape: "sequence",
      params: FURIOUS_FINISH_PARAMS,
      verifiedText: [
        "Make a Strike. If it hits, you gain a circumstance bonus to damage equal to the number of rounds remaining in your Rage (maximum 10).",
        "After this Strike, your Rage immediately ends, and you are Fatigued until you rest for at least 10 minutes.",
      ],
      reviewer: "#3318 worker (owner-approved), read against pf2e 8.7.2 furious-finish and effect-furious-finish",
    },
  ],
  [
    // #3338: Sacred Defense.
    "sacred-defense",
    {
      shape: "sequence",
      params: SACRED_DEFENSE_PARAMS,
      verifiedText: [
        "You call upon your deity to grant you their protective blessing.",
        "to increase the temporary Hit Points you gain on a successful check to 15 (25 on a critical success).",
        "Critical Success You gain 10 temporary Hit Points. You lose any remaining temporary Hit Points after 1 minute.",
        "Success You gain 5 temporary Hit Points. You lose any remaining temporary Hit Points after 1 minute.",
        "Critical Failure Your deity withholds their blessing. You cannot attempt to call to your deity again for 1 day.",
      ],
      reviewer: "#3338 worker (owner-approved design), read against pf2e 8.7.2 sacred-defense and effect-sacred-defense",
    },
  ],
  [
    "scouts-charge",
    {
      shape: "sequence",
      params: SCOUTS_CHARGE_PARAMS,
      verifiedText: [
        "Choose one enemy. Stride, Feint against that opponent, and then make a Strike against it.",
        "For your Feint, you can attempt a [[/act feint skill=stealth]]{Stealth} check instead of the Deception check that's usually required",
      ],
      reviewer: "#1118 worker (owner-approved), read against pf2e 8.7.2 scouts-charge and the feint action",
    },
  ],
  [
    "imprison-foe",
    {
      shape: "sequence",
      params: IMPRISON_FOE_PARAMS,
      verifiedText: [
        "Your last action dealt damage to a creature.",
        "Spend 1 Mythic Point to force a creature that you dealt damage to with your last action to attempt a",
        "saving throw against your class DC or spell DC, whichever is higher.",
        "the target is temporarily immune to your Imprison Foe for 24 hours.",
        "Critical Success The target is unaffected.",
        "Success The target is Stunned 2.",
        "is transported into a cell within your extradimensional dungeon for 1 minute.",
        "Critical Failure As failure, but the target is stunned for the first round it is imprisoned.",
        "At the end of each of its turns, it can attempt a new Will save to reduce the remaining duration it is imprisoned by 1 round or end it entirely on a critical success.",
        "When the duration ends, the target returns to the space it occupied when it was imprisoned, or to the nearest space if the original is now filled.",
      ],
      reviewer: "#1118 worker (owner-approved), read against pf2e 8.7.2 imprison-foe",
    },
  ],
  [
    "coordinated-charge",
    {
      shape: "sequence",
      params: COORDINATED_CHARGE_PARAMS,
      verifiedText: [
        "You Stride up to your Speed and make a melee Strike.",
        "If your Strike hits and damages an enemy, each ally within 60 feet who saw you hit can use a reaction to Stride,",
        "but they each must end their Stride closer to the creature you hit than where they started.",
      ],
      reviewer: "#1859 worker, read against pf2e 8.7.2 coordinated-charge",
    },
  ],
]);

/** The ratchet (#1118): the table never shrinks below this without the
 * golden file tests/fixtures/feat-action-override-audit.json changing with it.
 * Raise it when entries are added. */
export const MIN_OVERRIDE_ENTRIES = 10;

/** Entries already warned about, so a rejected or drifted entry logs once. */
const warned = new WeakMap();

function warnOnce(entry, key, message) {
  const seen = warned.get(entry) ?? new Set();
  if (seen.has(key)) return;
  seen.add(key);
  warned.set(entry, seen);
  console.warn(message);
}

const normalize = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

/** The override descriptor for `item` (by its slug), or null. A `sequence`
 * entry is rejected (warned once, never offered) when its params fail
 * validation or it has no pinned `verifiedText`, and disabled -- the parser's
 * result applies -- when the item's text no longer contains every pinned
 * string. */
export function findFeatActionOverride(item, table = FEAT_ACTION_OVERRIDES) {
  if (!item?.slug) return null;
  const entry = table.get(item.slug);
  if (!entry) return null;
  if (entry.shape === "sequence") {
    const valid = validateSequence(entry.params, { slug: item.slug });
    if (!valid.ok) {
      warnOnce(entry, "invalid", `#1118: rejecting the feat override ${valid.error}`);
      return null;
    }
  }
  const pins = entry.verifiedText;
  if (!Array.isArray(pins) || !pins.length || pins.some((t) => typeof t !== "string" || !normalize(t))) {
    warnOnce(entry, "unpinned", `#1118: rejecting the feat override ${item.slug}: it has no verifiedText pinning it to the item's compendium text`);
    return null;
  }
  const text = normalize(renderPlain(item.system?.description?.value ?? ""));
  const missing = pins.find((t) => !text.includes(normalize(t)));
  if (missing !== undefined) {
    warnOnce(entry, "drift", `#1118: the feat override ${item.slug} is disabled: the item's text drifted from its verifiedText (${JSON.stringify(normalize(missing).slice(0, 60))})`);
    return null;
  }
  return entry;
}

/** The golden-file rows for the table (tests/fixtures/feat-action-override-audit.json),
 * sorted by slug so a change to the table shows in a PR diff. */
export function overrideAuditRows(table = FEAT_ACTION_OVERRIDES) {
  const hasApproximate = (params) =>
    params.steps.some(
      (st) =>
        st.approximate !== undefined ||
        st.onCriticalFailure?.approximate !== undefined ||
        Object.values(st.degrees ?? {}).some((block) => block?.approximate !== undefined),
    );
  return [...table.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([slug, entry]) => ({
      slug,
      shape: entry.shape,
      steps: entry.params.steps.map((st) => st.kind),
      spendMythic: entry.params.spend?.mythic ?? 0,
      dc: entry.params.dc ?? null,
      requires: (entry.params.requires ?? []).map((p) => p.type),
      approximate: hasApproximate(entry.params),
      reviewer: entry.reviewer ?? null,
      verifiedTextCount: (entry.verifiedText ?? []).length,
    }));
}
