/**
 * #1931: pure helpers for form swaps that replace Strikes and Speeds (Change
 * Shape, Fold Form, ...). No Foundry globals: the actor is read through plain
 * property access so the helpers run in tests.
 *
 * - `isOwnStrike` / `strikeReplaced`: which Strike actions a form record hides
 *   (`replacesStrikes`). The creature's own Strike items are never deleted or
 *   disabled; the form record just names them.
 * - `formSpeedRules`: an unforced BaseSpeed can only raise or add a Speed, so a
 *   form that lowers or drops one of the creature's own Speeds uses a FORCED
 *   BaseSpeed (value 0 removes the Speed, as pf2e's own prepareMovementData does).
 * - `expandForms`: a table step with a `forms` list becomes one ordinary
 *   single-form `assumeForm` step per form the creature can take.
 */

const MODULE_ID = "pf2e-dungeon-crawl";

export const SPEED_TYPES = Object.freeze(["land", "fly", "swim", "climb", "burrow"]);

/** Whether `action` is a Strike backed by an item embedded on `actor` (not a synthetic Strike rule element). Unreadable is false (fail open). */
export function isOwnStrike(actor, action) {
  try {
    const item = action?.item;
    if (!item || item.id == null || !actor?.items?.get) return false;
    return actor.items.get(item.id) === item;
  } catch {
    return false;
  }
}

/** Whether the form `record` hides this Strike action: it names the actor's own Strike ("all" or by slug). */
export function strikeReplaced(record, actor, action) {
  const replaces = record?.replacesStrikes;
  if (replaces == null || replaces === false) return false;
  if (!isOwnStrike(actor, action)) return false;
  if (replaces === "all") return true;
  if (!Array.isArray(replaces)) return false;
  const slug = String(action?.item?.slug ?? action?.slug ?? "").toLowerCase();
  return slug !== "" && replaces.some((s) => String(s).toLowerCase() === slug);
}

/**
 * The actor's own (base) Speeds as `{ land, fly?, ... }`. Live, pf2e 8.7.2 deletes the derived `system.attributes.speed` and keeps the
 * Speeds at `system.movement.speeds[type].base` (`value` already includes any effect, so a form's own deltas would be read back as the
 * creature's Speeds); the source is `_source.system.attributes.speed` (`value` is land, `otherSpeeds` the rest), which is also the
 * compendium shape. #1931: reading only `attributes.speed` found nothing live, so no Speed was ever dropped.
 */
export function actorSpeedsOf(actor) {
  const out = {};
  const moved = actor?.system?.movement?.speeds;
  if (moved && typeof moved === "object") {
    for (const type of SPEED_TYPES) {
      const base = Number(moved[type]?.base);
      if (Number.isFinite(base) && base > 0) out[type] = base;
    }
    if (Object.keys(out).length) return out;
  }
  const speed = actor?._source?.system?.attributes?.speed ?? actor?.system?.attributes?.speed;
  const land = Number(speed?.value);
  if (Number.isFinite(land) && land > 0) out.land = land;
  for (const other of Array.isArray(speed?.otherSpeeds) ? speed.otherSpeeds : []) {
    const value = Number(other?.value);
    if (SPEED_TYPES.includes(other?.type) && Number.isFinite(value) && value > 0) out[other.type] = value;
  }
  return out;
}

/**
 * The rules that turn the creature's own Speeds into the form's: an unforced
 * `BaseSpeed` for every Speed the form has above the creature's own (or the
 * creature lacks); a FORCED `BaseSpeed` (`force: true`) for every own Speed the
 * form lowers, and with value 0 for every own Speed the form drops. pf2e 8.7.2's
 * `prepareMovementData` prefers forced candidates over the creature's own base,
 * and a forced 0 removes the Speed (`movement.speeds[type]` is null). #1931:
 * the earlier negative `FlatModifier` was floored at 5 live (fly 35 - 35 = 5,
 * not removed). Equal Speeds give no rule.
 */
export function formSpeedRules(actorSpeeds, formSpeeds) {
  const rules = [];
  for (const type of SPEED_TYPES) {
    const own = Number(actorSpeeds?.[type]) > 0 ? Number(actorSpeeds[type]) : 0;
    const form = Number(formSpeeds?.[type]) > 0 ? Number(formSpeeds[type]) : 0;
    if (form > own) rules.push({ key: "BaseSpeed", selector: type, value: form });
    else if (form < own) rules.push({ key: "BaseSpeed", selector: type, value: form, force: true });
  }
  return rules;
}

/** `when: { flag, equals }` against the actor's module flags; a form without `when` is always available. */
function formAvailable(form, actor) {
  if (!form.when) return true;
  return actor?.getFlag?.(MODULE_ID, form.when.flag) === form.when.equals;
}

/**
 * The single-form `assumeForm` steps a step offers this actor: its `forms`
 * filtered by each form's optional `when`, each carrying the step's shared
 * fields (dismissCost, durationSeconds, restricts, ...) with the form's own
 * overriding them. A step with no `forms` expands to itself.
 */
export function expandForms(step, actor) {
  if (!Array.isArray(step?.forms)) return [{ slug: step?.slug, name: step?.name, step }];
  const { forms, slug: _slug, name: _name, ...shared } = step;
  return forms
    .filter((form) => formAvailable(form, actor))
    .map((form) => {
      const { when: _when, ...own } = form;
      return { slug: form.slug, name: form.name, step: { ...shared, ...own, op: "assumeForm" } };
    });
}
