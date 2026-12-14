/**
 * #2334: Arcane Consumption on an unattended magic item (Hexmoth +16, Hexworm +11).
 *
 * "...consume the magic of an adjacent magical effect or unattended magic item. It attempts a counteract check against
 * the target... On a success, the magical effect ends. A magic item instead becomes a mundane item for 1 round. The
 * hexmoth gains 2d8 healing Hit Points." The effect half is #1956's (`runConsumeMagic`); this file is the item half:
 * finding the unattended item (a magical item on an adjacent loot token), the counteract numbers, the trait strip
 * and its restore patch, and the executor branch `runConsumeItem` (the one write is `deps.stripMagicalItem`).
 * The restore is `mundane-item-restore.mjs`.
 *
 * Live shape (Foundry 14, pf2e 8.7.2, read-only live query): `item.traits` is a Set built from `item.system.traits.value`
 * (an Array); `item.level` is a number; a world actor's `items` is a Collection. Every read here accepts either trait
 * shape and a Collection or an Array of items and tokens; writes go through `system.traits.value` (the Array).
 */
import { counteractRank } from "./counteract.mjs";
import { simpleDcForLevel } from "./skill-challenge-mechanics.mjs";
import { npcCounteractRank, rollRecorded } from "./npc-counteract-targets.mjs";
import { footprintGapSquares, REACH_EPSILON } from "./combat-primitives.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
/** The flag key (under this module's scope) on a stripped item: `{ originalTraits, restoreAtWorldTime }`. */
export const MUNDANE_ITEM_FLAG = "mundaneItem";
/**
 * How long "for 1 round" lasts on the world clock. OWNER APPROVAL NEEDED: the text says only "1 round"; 6 seconds per round
 * is the module's existing convention (hazard-buffs.mjs `hazardBuffSource` `seconds = 6`: "whole rounds (6 seconds each)").
 * The restore also fires on the combat's round change or the combat ending, whichever comes first.
 */
export const MUNDANE_ITEM_SECONDS = 6; // OWNER APPROVAL NEEDED

/** A Foundry Collection (values, `.contents`) or an Array, as an array. */
const asArray = (c) => Array.from(c?.contents ?? c ?? []);

/** The item's traits as an Array: `system.traits.value` when it is an Array (the source of truth for writes), else the `traits` Set. */
function traitList(item) {
  const value = item?.system?.traits?.value;
  if (Array.isArray(value)) return [...value];
  if (item?.traits && typeof item.traits[Symbol.iterator] === "function") return Array.from(item.traits);
  return [];
}

/** Whether the item carries the `magical` trait, by its Set, its system Array, or either. */
export function isMagicalItem(item) {
  if (typeof item?.traits?.has === "function" && item.traits.has("magical")) return true;
  const value = item?.system?.traits?.value;
  return Array.isArray(value) && value.includes("magical");
}

/** This module's flag off a document: the live `getFlag`, else the plain `flags` object. */
function readFlag(doc, key) {
  if (typeof doc?.getFlag === "function") return doc.getFlag(MODULE_ID, key);
  return doc?.flags?.[MODULE_ID]?.[key];
}

/** Whether the item is mundane right now because of this ability (its flag is present). */
export function isMundaneNow(item) {
  return !!readFlag(item, MUNDANE_ITEM_FLAG);
}

/** The magical items a loot actor holds that are not already mundane through this ability (`items` an Array or a Collection). */
export function magicalItemsOn(lootActor) {
  return asArray(lootActor?.items).filter((item) => item && isMagicalItem(item) && !isMundaneNow(item));
}

const levelOf = (item) => {
  const level = item?.level ?? item?.system?.level?.value;
  return Number.isFinite(level) ? level : 0;
};

/** The highest-level `{ token, item }` row, ties by name; null when there is none. */
export function pickMagicalItem(rows) {
  const list = Array.from(rows ?? []);
  if (!list.length) return null;
  return [...list].sort((a, b) => levelOf(b.item) - levelOf(a.item) || String(a.item?.name ?? "").localeCompare(String(b.item?.name ?? "")))[0];
}

/**
 * The counteract numbers against an item. RAW gives no DC for counteracting an unattended item (GM-adjudicated), so this is
 * the closest modelable reading (OWNER APPROVAL NEEDED, dispatcher-confirmed): the standard DC for the item's level
 * (GM Core's DC by level) and the item's counteract rank = its level halved, rounded up (Player Core, Counteracting).
 */
export function itemCounteractNumbers(item) {
  const level = levelOf(item);
  return { dc: simpleDcForLevel(level), rank: counteractRank({ level }) };
}

/** The item update that makes it mundane: no `magical` trait (the rest in order) and the record to restore it. */
export function stripPatch(item, worldTime) {
  const originalTraits = traitList(item);
  return {
    "system.traits.value": originalTraits.filter((t) => t !== "magical"),
    [`flags.${MODULE_ID}.${MUNDANE_ITEM_FLAG}`]: { originalTraits, restoreAtWorldTime: worldTime + MUNDANE_ITEM_SECONDS },
  };
}

/** The item update that puts the recorded traits back exactly and unsets the flag; null with no usable record. */
export function restorePatch(item) {
  const record = readFlag(item, MUNDANE_ITEM_FLAG);
  if (!Array.isArray(record?.originalTraits)) return null;
  return { "system.traits.value": [...record.originalTraits], [`flags.${MODULE_ID}.-=${MUNDANE_ITEM_FLAG}`]: null };
}

/**
 * The unattended magic item next to `combatant`: the highest-level magical item on a loot token (a corpse's loot, a room
 * prop, a dropped weapon; all `type: "loot"` actors) within one square of its token, on the combat's scene.
 * `{ token, item, holderName } | null`.
 */
export function adjacentMagicalItem(combat, combatant) {
  const scene = combat?.scene;
  const from = combatant?.token;
  if (!scene || !from) return null;
  const gridSize = scene.grid?.size ?? 100;
  const rows = [];
  for (const token of asArray(scene.tokens)) {
    try {
      if (token?.actor?.type !== "loot") continue;
      const gap = footprintGapSquares(from, token, gridSize);
      if (Math.max(gap.dx, gap.dy) > 1 + REACH_EPSILON) continue;
      for (const item of magicalItemsOn(token.actor)) rows.push({ token, item });
    } catch {
      // an unreadable token is not a target
    }
  }
  const best = pickMagicalItem(rows);
  return best ? { ...best, holderName: best.token.name ?? best.token.actor?.name ?? null } : null;
}

/** The default write: the strip patch on the item. */
export async function stripMagicalItem(item, patch) {
  await item.update(patch);
}

const hurt = (actor) => {
  const hp = actor?.system?.attributes?.hp;
  return Number.isFinite(hp?.value) && Number.isFinite(hp?.max) && hp.value < hp.max;
};

/**
 * The item half's offer: only a hurt creature with no recorded effect in range (`effectRows` empty; the effect half is
 * preferred) and an unattended magical item adjacent. The spec's call. `{ token, item, holderName } | null`.
 */
export function consumableItemRow(combat, combatant, deps, effectRows) {
  if (effectRows?.length || !hurt(combatant?.actor)) return null;
  return (deps?.adjacentMagicalItem ?? adjacentMagicalItem)(combat, combatant);
}

/**
 * The item half of `runConsumeMagic`. The chosen item is re-read live (still the highest-level magical item on an adjacent
 * loot token, still magical); the counteract check rolls at the step's modifier against the item's numbers. A success
 * strips `magical` for 1 round (flag + restore hook); the creature gains `step.heal` on every outcome (RAW: its own
 * sentence, no "on a success"; dispatcher ruling). `healSelf` is the executor's own capped healing roll.
 */
export async function runConsumeItem(step, ctx, healSelf) {
  const { combat, combatant, item, deps, report, candidate } = ctx;
  const found = (deps.adjacentMagicalItem ?? adjacentMagicalItem)(combat, combatant);
  if (!found || found.token?.id !== candidate?.lootTokenId || found.item?.id !== candidate?.itemRefId) throw new Error("that item is gone, no longer adjacent or no longer magical");
  const worldTime = deps.worldTime ? deps.worldTime() : globalThis.game?.time?.worldTime;
  if (!Number.isFinite(worldTime)) throw new Error("the world clock cannot be read");
  const { dc, rank } = itemCounteractNumbers(found.item);
  const name = found.item.name ?? "the item";
  const roll = rollRecorded({ modifier: step.modifier, dc, counteractorRank: npcCounteractRank(combatant.actor), targetRank: rank, rng: deps.rng });
  report.notes.push(`${name}: counteract ${roll.total} vs DC ${dc} (${roll.degree})`);
  if (!roll.counteracted) {
    report.applied.push(`${name} holds`);
    report.text = `${item.name}: ${name} holds`;
  } else {
    try {
      await (deps.stripMagicalItem ?? stripMagicalItem)(found.item, stripPatch(found.item, worldTime));
      const until = (Number.isFinite(combat?.round) ? combat.round : 0) + 1;
      report.applied.push(`consumed the magic of ${name}`);
      report.text = `${item.name}: consumes the magic of ${name}; it is a mundane item until round ${until}`;
    } catch (err) {
      report.notes.push(`counteracted ${name} but could not strip its magic (${err?.message ?? err}); make it mundane by hand`);
      report.text = `${item.name}: consumes the magic of ${name}`;
    }
  }
  await healSelf(step.heal, ctx);
}
