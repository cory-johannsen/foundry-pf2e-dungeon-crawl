/**
 * #3729: the Tide Giant's Cloak of High Tide. The state is pf2e's own toggle: the Cloak item carries a RollOption rule `cloak-of-high-tide`
 * (`toggleable: true`) and an Aura rule gated on it, so the system's aura and this module read the same value and the module stores nothing.
 * `cloakActive` reads `actor.rollOptions.all` (a plain record on the prepared actor, the key present only while the option is on, as
 * `nimbusActive` reads the Ascended Celestial nimbus, #1858); `toggleCloak` calls `actor.toggleRollOption("all", option, itemId, value)`, which
 * updates the item's rule and resolves to the value, or null when the rule was not found or the update returned nothing.
 *
 * "At the start of each of the giant's turns in combat, their cloak of high tide automatically activates if it's inactive or ends if it's already
 * active ... The cloak is inactive when the tide giant isn't in combat." So `flipCloak` runs at the turn start (the #2166 turnStart trigger,
 * turn-start-feat-trigger.mjs) and `endCloak` when the combat ends or the giant leaves it (`registerCloakHooks`, module.mjs).
 * A leaf: it imports nothing, so the combat core and the readers (npc-basic-burst-execute.mjs) can both use it (#2388).
 * The aura's healing (5 HP vitality to a creature other than a tide giant, once per round) is aura-heal.mjs (#3815); the pf2e Aura rule still draws the aura.
 */
const MODULE_ID = "pf2e-dungeon-crawl";

/** The roll option the item's RollOption rule sets. */
export const CLOAK_OPTION = "cloak-of-high-tide";
const DOMAIN = "all";

/** Whether the actor's cloak is active: `actor.rollOptions.all["cloak-of-high-tide"]` (false for a missing actor, record or option). */
export function cloakActive(actor) {
  return actor?.rollOptions?.all?.[CLOAK_OPTION] === true;
}

/**
 * Switches the cloak on or off through the system's toggle. True when the cloak is now in the wanted state (the roll options rebuilt to it, or
 * the call resolved to the wanted value); a missing `toggleRollOption`, a throw, or a call that changed nothing is logged and gives false. Never throws.
 */
export async function toggleCloak(actor, item, on) {
  try {
    if (typeof actor?.toggleRollOption !== "function" || !item?.id) {
      console.error(`${MODULE_ID} | #3729: cannot toggle the cloak of high tide: ${actor?.name ?? "no actor"} has no toggleRollOption or the cloak item has no id`);
      return false;
    }
    const resolved = await actor.toggleRollOption(DOMAIN, CLOAK_OPTION, item.id, on);
    if (cloakActive(actor) === on || resolved === on) return true;
    console.error(`${MODULE_ID} | #3729: toggling the cloak of high tide on ${actor.name ?? "an actor"} changed nothing (resolved ${resolved})`);
    return false;
  } catch (err) {
    console.error(`${MODULE_ID} | #3729: toggling the cloak of high tide failed:`, err?.message ?? err);
    return false;
  }
}

/**
 * The turn-start flip: an inactive cloak turns on, an active one ends. `{ on }` is the new state; null when the combatant is defeated, has no actor,
 * or the toggle failed (the state is then unchanged).
 */
export async function flipCloak(combatant, item) {
  if (!combatant?.actor || combatant.isDefeated) return null;
  const on = !cloakActive(combatant.actor);
  return (await toggleCloak(combatant.actor, item, on)) ? { on } : null;
}

/** The embedded items of an actor as an array: an EmbeddedCollection live (iterates its values), an Array in a fixture. */
function itemsOf(actor) {
  const raw = actor?.items;
  if (Array.isArray(raw)) return raw;
  if (Array.isArray(raw?.contents)) return raw.contents;
  return raw && typeof raw[Symbol.iterator] === "function" ? [...raw] : [];
}

/** The item whose RollOption rule sets the cloak option (the Cloak of High Tide itself), or null. */
export function cloakItemOf(actor) {
  return itemsOf(actor).find((i) => Array.isArray(i?.system?.rules) && i.system.rules.some((r) => r?.key === "RollOption" && r.option === CLOAK_OPTION)) ?? null;
}

/** Switches an active cloak off (combat ended, or the giant left it). True only when it was on and is now off. Never throws. */
export async function endCloak(actor) {
  try {
    if (!cloakActive(actor)) return false;
    const item = cloakItemOf(actor);
    return item ? await toggleCloak(actor, item, false) : false;
  } catch (err) {
    console.error(`${MODULE_ID} | #3729: ending the cloak of high tide failed:`, err?.message ?? err);
    return false;
  }
}

/** The turnStart option for the cloak's reviewed row: one free option for a standing giant (the executor re-checks everything). */
export function cloakOptions({ reactor, def, item, trigger, ctx = {} }, entry) {
  if (!entry?.cloak || entry.trigger !== trigger || !reactor?.actor || reactor.isDefeated) return [];
  return [{ reactor, def, ctx: { ...ctx, trigger, item, entry } }];
}

/**
 * Registers the combat-end switch-off (module.mjs, through safeRegister): `deleteCombat` ends the cloak of every combatant, `deleteCombatant` that of
 * the one who left. Only the active GM client writes (`deps.isActiveGm`).
 */
export function registerCloakHooks(hooks, deps) {
  hooks.on("deleteCombat", async (combat) => {
    if (!deps.isActiveGm?.()) return;
    for (const c of [...(combat?.combatants ?? [])]) await endCloak(c?.actor);
  });
  hooks.on("deleteCombatant", async (combatant) => {
    if (!deps.isActiveGm?.()) return;
    await endCloak(combatant?.actor);
  });
}
