/**
 * #1249: Vool's wooden stake pick breaks and Instinctual Tinker repairs it.
 *
 * Rules as written (Shades of Blood Bestiary, Vool's "Wooden Stake Pick"
 * action): "If Vool critically fails a Strike with the janky weapon, it breaks
 * and becomes useless until he repairs it." Instinctual Tinker adds: "Vool can
 * also use this to repair a broken wooden stake pick with a Crafting DC 20
 * check." PF2e does not break the pick itself (the weapon has 0/0 HP), so this
 * module records the break as a `pickBroken` flag plus a descriptive effect.
 *
 * Vool's pick is two items: the `weapon` "+1 Wooden Stake Pick" and the NPC
 * `melee` Strike "Wooden Stake Pick" linked to it. Either may be the Strike's
 * item, so the flag is written to both and a Strike's item is matched against
 * both ids.
 *
 * This file is the Foundry-light half (the reviewed entry match, the break
 * rule, the broken-state reads, the break/clear transitions); dungeon-combat.mjs
 * and module.mjs wire it to the Strike seams.  A drifted action text disables
 * the entry, and with it both the break and the repair.
 */

import { descriptionHash } from "./npc-prose-table.mjs";

export const MODULE_ID = "pf2e-dungeon-crawl";
export const STAKE_PICK_FLAG = "pickBroken";
export const STAKE_PICK_EFFECT_FLAG = "pickBrokenEffect";

const itemsOf = (actor) => {
  const src = actor?.items;
  if (!src) return [];
  if (Array.isArray(src)) return src;
  if (Array.isArray(src.contents)) return src.contents;
  try {
    return Array.from(src);
  } catch {
    return [];
  }
};

const flagOf = (item, key) => {
  if (!item) return undefined;
  if (typeof item.getFlag === "function") {
    try {
      const v = item.getFlag(MODULE_ID, key);
      if (v !== undefined) return v;
    } catch {
      /* fall through to the raw flags */
    }
  }
  return item.flags?.[MODULE_ID]?.[key];
};

/**
 * The reviewed pick entry on `actor`, or null: the weapon named
 * `table.weaponName` and the action named `table.actionName` whose rendered
 * text hashes to `table.descriptionHash`.  The linked NPC melee Strike
 * (`table.meleeName`) is returned when present.
 */
export function stakePickEntry(actor, table) {
  if (!actor || typeof actor !== "object" || !table?.weaponName || !table?.actionName || !table?.descriptionHash) return null;
  const items = itemsOf(actor);
  const weapon = items.find((i) => i?.type === "weapon" && i.name === table.weaponName);
  if (!weapon) return null;
  const action = items.find((i) => i?.type === "action" && i.name === table.actionName);
  if (!action) return null;
  if (descriptionHash(action.system?.description?.value) !== table.descriptionHash) return null;
  const melee = table.meleeName ? (items.find((i) => i?.type === "melee" && i.name === table.meleeName) ?? null) : null;
  return { weapon, melee, action };
}

/** True only for a critical failure Strike made with the pick. */
export function breaksStakePick({ outcome, item, entry } = {}) {
  if (outcome !== "criticalFailure" || !entry?.weapon || !item?.id) return false;
  return item.id === entry.weapon.id || (entry.melee ? item.id === entry.melee.id : false);
}

/** The broken marker alone, for hot paths that must stay synchronous and table-free (the Strike gate). */
export function isPickBrokenItem(item) {
  return flagOf(item, STAKE_PICK_FLAG) === true;
}

/** True when `actor` carries the reviewed pick and its weapon is flagged broken. */
export function isPickBroken(actor, table) {
  const entry = stakePickEntry(actor, table);
  return entry ? isPickBrokenItem(entry.weapon) : false;
}

/** The descriptive effect a broken pick adds. Deliberately NOT tagged
 * `agentSelfEffect`: that tag is swept at combat end, but the pick stays broken
 * "until he repairs it". */
export function pickBrokenEffectSource(table = null) {
  return {
    type: "effect",
    name: "Wooden stake pick: broken",
    img: "systems/pf2e/icons/default-icons/effect.svg",
    system: {
      slug: table?.effectSlug ?? "pf2edc-stake-pick-broken",
      description: { value: "<p>Vool's wooden stake pick is broken and useless until he repairs it (Instinctual Tinker, Crafting DC 20).</p>" },
      duration: { value: -1, unit: "unlimited", expiry: null, sustained: false },
      tokenIcon: { show: true },
      rules: [],
    },
    flags: { [MODULE_ID]: { [STAKE_PICK_EFFECT_FLAG]: true } },
  };
}

let TABLE_CACHE = null;

/** The cached reviewed table, or null before it is loaded. */
export const cachedStakePickTable = () => TABLE_CACHE;

/** Loads data/vool-stake-pick.json (cached on success). Never rejects: a
 * failure logs and yields an empty table, which disables the feature. */
export async function loadStakePickTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/vool-stake-pick.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    TABLE_CACHE = await res.json();
    return TABLE_CACHE;
  } catch (err) {
    console.error(`${MODULE_ID} | #1249: stake pick data unavailable:`, err?.message ?? err);
    return {};
  }
}

// --- transitions -----------------------------------------------------------

const brokenEffects = (actor) =>
  itemsOf(actor).filter((i) => i?.type === "effect" && flagOf(i, STAKE_PICK_EFFECT_FLAG) === true);

const pickItems = (entry) => [entry?.weapon, entry?.melee].filter(Boolean);

/**
 * The break: flag the pick (weapon and linked melee Strike), then add the
 * effect. A no-op when already broken (no second write, no duplicate effect).
 * A failure is logged and reported via `deps.gmNote(text)`; it never throws,
 * so the Strike result stands.
 */
export async function applyStakePickBreak({ actor, entry }, deps = {}) {
  if (!actor || !entry?.weapon) return { applied: false };
  if (isPickBrokenItem(entry.weapon) || breakInFlight.has(entry.weapon.id)) return { applied: false };
  breakInFlight.add(entry.weapon.id);
  try {
    return await writeBreak({ actor, entry }, deps);
  } finally {
    breakInFlight.delete(entry.weapon.id);
  }
}

/** Weapon ids whose break write is in flight: the module's Strike seam and the
 * manual attack-roll handler can both see one critical failure. */
const breakInFlight = new Set();

async function writeBreak({ actor, entry }, deps) {
  const note = (text) => {
    try {
      deps.gmNote?.(text);
    } catch {
      /* a failing note must not mask the original failure */
    }
  };
  try {
    for (const item of pickItems(entry)) await item.setFlag(MODULE_ID, STAKE_PICK_FLAG, true);
  } catch (err) {
    console.error(`${MODULE_ID} | #1249: marking the stake pick broken failed:`, err?.message ?? err);
    note(`Could not record Vool's broken wooden stake pick (${err?.message ?? err}).`);
    return { applied: false };
  }
  try {
    await actor.createEmbeddedDocuments("Item", [pickBrokenEffectSource(deps.table)]);
  } catch (err) {
    console.error(`${MODULE_ID} | #1249: adding the broken-pick effect failed:`, err?.message ?? err);
    note(`Vool's wooden stake pick is broken but its effect could not be added (${err?.message ?? err}).`);
  }
  return { applied: true };
}

/**
 * The repair (or a GM clearing the effect): unset the flag first, then delete
 * every broken-pick effect (the effect-deleted handler re-entering finds the
 * flag already clear and does nothing).
 */
export async function clearStakePickBreak({ actor, entry }) {
  if (!actor || !entry?.weapon) return;
  for (const item of pickItems(entry)) {
    if (typeof item.unsetFlag === "function") await item.unsetFlag(MODULE_ID, STAKE_PICK_FLAG);
  }
  const effects = brokenEffects(actor);
  if (effects.length) await actor.deleteEmbeddedDocuments("Item", effects.map((e) => e.id));
}
