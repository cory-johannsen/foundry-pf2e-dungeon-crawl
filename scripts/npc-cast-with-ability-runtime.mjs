/**
 * #1748: the Foundry half of the cast-with-ability family (the table and rules are npc-cast-with-ability.mjs, the
 * ordering npc-cast-with-ability-apply.mjs): reading the live creature for the offer, embedding and removing the
 * temporary primal innate spellcasting entry and spell, building the executor's deps, and the `deleteItem` handler
 * that makes the creature Fatigued when its mask boon ends. Uses Foundry globals (`fromUuid`, `game`).
 */
import {
  loadCastTable, castEntryFor, entryWired, expandOptions, boonEffectSource, temporaryEntrySource, temporarySpellSource,
  lockedOut, lockoutStamp, CAST_BOON_FLAG, TEMP_CAST_FLAG,
} from "./npc-cast-with-ability.mjs";
import { applyDonMask } from "./npc-cast-with-ability-apply.mjs";
import { LOCKOUT_FLAG } from "./npc-timed-self-state.mjs";
import { castInnateSpell } from "./npc-innate-cast.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

const worldTime = () => globalThis.game?.time?.worldTime;
const itemsOf = (actor) => Array.from(actor?.items?.contents ?? actor?.items ?? []);
const flaggedTemporary = (i) => i?.flags?.[MODULE_ID]?.[TEMP_CAST_FLAG] === true;

/** The mask boon effects on `actor` (any option of any entry): a second mask is refused while one exists. */
export function boonEffectsOf(actor) {
  return (actor?.itemTypes?.effect ?? []).filter((e) => e?.flags?.[MODULE_ID]?.[CAST_BOON_FLAG]);
}

async function spellAvailable(uuid) {
  try {
    return typeof (await fromUuid(uuid))?.toObject === "function";
  } catch {
    return false;
  }
}

/**
 * The options of the reviewed cast-with-ability item `item` that `actor` can use right now, as `{ entry, option }`:
 * the entry's kind is wired, its world-time lockout has passed, no mask boon is on the creature, and the option's
 * compendium spell resolves (a mask whose spell is missing is not offered). Re-resolved by the executor.
 */
export async function castWithAbilityCandidates(actor, item) {
  const entry = castEntryFor(actor, item, await loadCastTable());
  if (!entry || !entryWired(entry)) return [];
  if (entry.kind !== "donMask") return [];
  if (lockedOut(actor, entry.key, worldTime())) return [];
  if (boonEffectsOf(actor).length) return [];
  const found = [];
  for (const option of expandOptions(entry)) if (await spellAvailable(option.spellUuid)) found.push({ entry, option });
  return found;
}

/** Removes the temporary documents named by `ids` (`{ entryId, spellId? }`) that are still on the actor. Never throws. */
export async function removeTemporaryInnateEntry(actor, ids) {
  const present = new Set(itemsOf(actor).map((i) => i.id));
  const doomed = [ids?.spellId, ids?.entryId].filter((id) => id && present.has(id));
  if (!doomed.length) return;
  try {
    await actor.deleteEmbeddedDocuments("Item", doomed);
  } catch (err) {
    console.error(`${MODULE_ID} | #1748: removing the temporary spellcasting entry failed:`, err?.message ?? err);
    throw err;
  }
}

/** Removes the temporary entries and spells a crashed earlier cast left behind (they carry the module's flag). */
export async function sweepStaleTemporaries(actor) {
  const stale = itemsOf(actor).filter(flaggedTemporary).map((i) => i.id);
  if (stale.length) await actor.deleteEmbeddedDocuments("Item", stale);
}

/**
 * Embeds the compendium spell `spellUuid` on a temporary primal innate spellcasting entry whose derived spell DC is
 * `dc` (the stored number offsets the elite or weak adjustment the system adds), at heightened `rank`, with the one
 * use the system's `consume` needs. Returns `{ entryId, spellId }`, or null (nothing left behind) when the spell does
 * not resolve or either document cannot be created.
 */
export async function createTemporaryInnateEntry(actor, spellUuid, { rank, dc, tradition = "primal" }) {
  let entryId = null;
  try {
    const doc = await fromUuid(spellUuid);
    if (typeof doc?.toObject !== "function") return null;
    const adjustment = actor.isElite ? 2 : actor.isWeak ? -2 : 0;
    const [entry] = await actor.createEmbeddedDocuments("Item", [temporaryEntrySource({ dc, adjustment, tradition })]);
    entryId = entry?.id ?? null;
    if (!entryId) return null;
    const [spell] = await actor.createEmbeddedDocuments("Item", [temporarySpellSource(doc.toObject(), entryId, rank)]);
    if (!spell?.id) throw new Error("the temporary spell was not created");
    return { entryId, spellId: spell.id };
  } catch (err) {
    console.error(`${MODULE_ID} | #1748: embedding the temporary spell failed:`, err?.message ?? err);
    if (entryId) await removeTemporaryInnateEntry(actor, { entryId }).catch(() => {});
    return null;
  }
}

/**
 * Executes a live `{ entry, option }` of Don Mask for `combatant`: the temporary entry and spell exist only around the
 * cast, the boon is the option's flagged effect, the lockout a world-time stamp on the actor. Returns
 * `{ performed, text?, tone?, gmNote? }`; the caller posts the usage card when it was performed.
 */
export async function applyNpcCastWithAbility(combat, combatant, item, { entry, option }) {
  const actor = combatant.actor;
  const deps = {
    embed: async () => {
      await sweepStaleTemporaries(actor).catch((err) => console.error(`${MODULE_ID} | #1748: clearing stale temporary entries failed:`, err?.message ?? err));
      return createTemporaryInnateEntry(actor, option.spellUuid, { rank: option.rank, dc: option.dc, tradition: option.tradition });
    },
    cast: async (embedded) => (await castInnateSpell({ combatant, spellSlug: option.spellSlug, entryId: embedded.entryId, ...(option.overlayIds ? { castOptions: { overlayIds: option.overlayIds } } : {}) })).cast === true,
    remove: (embedded) => removeTemporaryInnateEntry(actor, embedded),
    createBoon: async () => {
      try {
        await actor.createEmbeddedDocuments("Item", [boonEffectSource(option, entry.boonSeconds)]);
        return true;
      } catch (err) {
        console.error(`${MODULE_ID} | #1748: applying ${item.name}'s boon failed:`, err?.message ?? err);
        return false;
      }
    },
    stampLockout: async () => {
      const now = worldTime();
      if (!Number.isFinite(now)) throw new Error("the world clock is unreadable");
      await actor.setFlag(MODULE_ID, LOCKOUT_FLAG, { ...(actor.getFlag?.(MODULE_ID, LOCKOUT_FLAG) ?? {}), ...lockoutStamp(entry.key, now, entry.lockoutSeconds) });
    },
  };
  return applyDonMask({ item, entry, option }, deps);
}

/**
 * The `deleteItem` hook body: a mask boon effect that is gone (it ran its minute, or was removed by hand) leaves the
 * creature Fatigued, once. Active GM only; nothing when the effect went because its actor was deleted (a dungeon
 * cleanup), which leaves nothing to tire. Never throws.
 */
export async function handleCastBoonDeleted(item) {
  try {
    if (!(globalThis.game?.users?.activeGM?.isSelf ?? false) || item?.type !== "effect" || !item.flags?.[MODULE_ID]?.[CAST_BOON_FLAG]) return;
    const parent = item.parent;
    if (!parent || parent._deleting === true || parent._deleted === true || (parent.collection && parent.id && !parent.collection.has(parent.id))) return;
    await parent.increaseCondition("fatigued");
  } catch (err) {
    console.error(`${MODULE_ID} | #1748: making the creature Fatigued when its mask boon ended failed:`, err?.message ?? err);
  }
}
