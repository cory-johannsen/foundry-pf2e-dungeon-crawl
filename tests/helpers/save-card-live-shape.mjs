/**
 * #1392: the `saving-throw` ChatMessage shape pf2e 8.7.2 builds, for tests of
 * the save-card interception. Sources (read-only bundle
 * /srv/foundry/data/Data/systems/pf2e/pf2e.mjs):
 *  - flags.pf2e.context: the object `E` at :19395-19436 (Check.roll). `actor` and
 *    `token` are ID STRINGS (not uuids), `origin`/`target` are `{actor, token}`
 *    UUIDs or null, `options` is a sorted ARRAY (`Array.from(set).sort()`),
 *    `dc` is `{label, scope, slug, value, visible}` (:19431-19436, scope
 *    "check" for a save, "attack" for a strike), `outcome`/`unadjustedOutcome`
 *    are degree strings, `isReroll` a boolean, `item` is deleted.
 *  - flags.pf2e.origin: the spell's `getOriginData()` (:47095, :54978).
 *  - flavor: target-dc-result.hbs rendered with `PF2E.Check.Result.Label`
 *    ("Result: <unadjusted>..</unadjusted> <offset>by N</offset>", :19700-19760):
 *    `convertXMLNode` (:18721) turns `<unadjusted>` into `<span class="{degree}">`
 *    and `<offset>` into `<span data-whose="opposer">`; a `data-visibility`
 *    attribute appears only for a GM-only part.
 *  - rolls: a CheckRoll whose `.dice[0]` is the d20 Die (`faces`, `results:
 *    [{result, active}]`) and `.total`.
 * The speaker is `{scene, actor, token, alias}` (ids).
 */
export const LIVE_SAVE_FLAVOR = (degree = "failure", label = "Failure", offset = "-8") =>
  '<div class="target-dc-result" data-tooltip-class="pf2e" data-tooltip-direction="UP">' +
  '<div class="target-dc"><span data-whose="opposer">DC 20</span></div>' +
  `<div class="result degree-of-success">Result: <span class="${degree}">${label}</span> <span data-whose="opposer">by ${offset}</span></div></div>`;

const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];
const LABELS = { criticalFailure: "Critical Failure", failure: "Failure", success: "Success", criticalSuccess: "Critical Success" };

export function liveSaveContext({ outcome = "failure", save = "reflex", dc = 20, options = ["damaging-effect", "item:trait:fire", "saving-throw"], actorId = "dragon-actor", tokenId = "dragon-token", ...over } = {}) {
  return {
    type: "saving-throw",
    identifier: null,
    domains: ["all", "saving-throw", `${save}-save`, save],
    actor: actorId,
    token: tokenId,
    origin: { actor: "Actor.caster", token: "Scene.scene1.Token.caster-token" },
    target: null,
    options: Array.from(options).sort(),
    contextualOptions: { postRoll: [] },
    notes: [],
    messageMode: "roll",
    rollTwice: false,
    title: "PF2E.SavingThrow.Reflex",
    traits: [],
    substitutions: [],
    dc: { label: null, scope: "check", slug: null, value: dc, visible: true },
    skipDialog: true,
    isReroll: false,
    outcome,
    unadjustedOutcome: outcome,
    ...over,
  };
}

/** A pending (preCreateChatMessage-time) save card. `updateSource` is a spy-able stub. */
export function liveSaveCard({ outcome = "failure", total = 12, natural = 6, tokenId = "dragon-token", actorId = "dragon-actor", flags = {}, context = {}, ...rest } = {}) {
  return {
    id: null, // a message about to be created has no id yet
    flavor: LIVE_SAVE_FLAVOR(outcome, LABELS[outcome]),
    speaker: { scene: "scene1", actor: actorId, token: tokenId, alias: "Dragon" },
    rolls: [{ total, dice: [{ faces: 20, results: [{ result: natural, active: true }] }] }],
    flags: {
      pf2e: {
        context: liveSaveContext({ outcome, actorId, tokenId, ...context }),
        origin: { actor: "Actor.caster", uuid: "Actor.caster.Item.fireball", type: "spell", castRank: 3, variant: null, rollOptions: [] },
        modifierName: "reflex",
        modifiers: [],
      },
      ...flags,
    },
    updateSource: () => {},
    ...rest,
  };
}

export { DEGREES, LABELS };
