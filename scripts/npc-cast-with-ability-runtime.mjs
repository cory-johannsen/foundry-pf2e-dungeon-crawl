/**
 * #1748: the Foundry half of the cast-with-ability family (the table and rules are npc-cast-with-ability.mjs, the
 * ordering npc-cast-with-ability-apply.mjs): reading the live creature for the offer, embedding and removing the
 * temporary primal innate spellcasting entry and spell, building the executor's deps, and the `deleteItem` handler
 * that makes the creature Fatigued when its mask boon ends. Uses Foundry globals (`fromUuid`, `game`).
 */
import {
  loadCastTable, castEntryFor, entryWired, expandOptions, boonEffectSource, temporaryEntrySource, temporarySpellSource,
  lockedOut, lockoutStamp, CAST_BOON_FLAG, TEMP_CAST_FLAG, isMaskBoon, balladDescriptor, balladEffectSource,
} from "./npc-cast-with-ability.mjs";
import { applyDonMask, applyBallad } from "./npc-cast-with-ability-apply.mjs";
import { LOCKOUT_FLAG } from "./npc-timed-self-state.mjs";
import { castInnateSpell, findSpellBySlugs } from "./npc-innate-cast.mjs";
import { createCopiesOnEachSegment } from "./troop-segments.mjs"; // #3479

const MODULE_ID = "pf2e-dungeon-crawl";

const worldTime = () => globalThis.game?.time?.worldTime;
const itemsOf = (actor) => Array.from(actor?.items?.contents ?? actor?.items ?? []);
const flaggedTemporary = (i) => i?.flags?.[MODULE_ID]?.[TEMP_CAST_FLAG] === true;

/** The mask boon effects on `actor` (any option of any entry; a Ballad effect is not one): a second mask is refused while one exists. */
export function boonEffectsOf(actor) {
  return (actor?.itemTypes?.effect ?? []).filter(isMaskBoon);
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
export async function castWithAbilityCandidates(actor, item, host = null) {
  const entry = castEntryFor(actor, item, await loadCastTable());
  if (!entry || !entryWired(entry)) return [];
  if (entry.kind === "ballad") return balladCandidates(actor, item, entry, host);
  if (entry.kind !== "donMask") return [];
  if (lockedOut(actor, entry.key, worldTime())) return [];
  if (boonEffectsOf(actor).length) return [];
  const found = [];
  for (const option of expandOptions(entry)) if (await spellAvailable(option.spellUuid)) found.push({ entry, option });
  return found;
}

/** The compendium effect document of a Ballad option, or null. */
async function balladEffect(option) {
  try {
    const doc = await fromUuid(option.allyEffectUuid);
    return typeof doc?.toObject === "function" ? doc : null;
  } catch {
    return null;
  }
}

/**
 * The recipients of one Ballad option right now: the singer and its allies in the emanation with line of sight, not
 * unconscious or dying, not already carrying that effect. The range, sight, exclusion and already-has checks are
 * `host.resolveAllyBuffTargets` (the ally-area resolver of dungeon-combat.mjs), called with the table's emanation as an
 * `allyEffectArea` descriptor; the item handed to it is keyed by the option, so carrying the OTHER anthem's effect
 * (also created by this ability) never blocks this one, only the same effect does.
 */
function balladTargets(host, item, entry, option, effect) {
  const stand = { uuid: `${item.uuid}#${option.key}`, name: item.name };
  return host.resolveAllyBuffTargets(host.combat, host.combatant, balladDescriptor(entry), stand, effect.slug);
}

/** The Ballad options `actor` can use now: the creature carries the anthem (any of the option's slugs, in any
 * spellcasting entry), its compendium effect resolves, and someone (the singer included) would receive it. Needs the
 * board (`host`); without it nothing is offered. */
async function balladCandidates(actor, item, entry, host) {
  if (!host?.combat || !host.combatant || typeof host.resolveAllyBuffTargets !== "function") return [];
  const found = [];
  for (const option of expandOptions(entry)) {
    if (!findSpellBySlugs(actor, option.spellSlugs)) continue;
    const effect = await balladEffect(option);
    if (effect && balladTargets(host, item, entry, option, effect).length) found.push({ entry, option });
  }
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
export async function applyNpcCastWithAbility(combat, combatant, item, { entry, option }, host = null) {
  const actor = combatant.actor;
  if (entry.kind === "ballad") return applyNpcBallad(combat, combatant, item, { entry, option }, host);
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

/** Executes a live Ballad `{ entry, option }`: the anthem is cast from the creature's own spell (a focus cantrip is
 * not an innate one), then the option's compendium effect (with the table's duration override and the family's own
 * flag) is created on each live recipient. Returns what `applyBallad` does. */
async function applyNpcBallad(combat, combatant, item, { entry, option }, host) {
  const actor = combatant.actor;
  if (!host?.resolveAllyBuffTargets || typeof host.effectSource !== "function") return { performed: false };
  const effect = await balladEffect(option);
  const spell = findSpellBySlugs(actor, option.spellSlugs);
  if (!effect || !spell) return { performed: false };
  const hostFull = { ...host, combat, combatant };
  return applyBallad({ item, entry, option, self: combatant }, {
    resolveTargets: () => balladTargets(hostFull, item, entry, option, effect),
    effectName: effect.name ?? option.anthem,
    cast: async () => (await castInnateSpell({ combatant, spellSlug: spell.spell.slug, found: spell })).cast === true,
    createEffect: async (target) => { if (!(await createCopiesOnEachSegment(target, balladEffectSource(host.effectSource(combatant, item, effect, target), option), { skipPresent: true })).ok) throw new Error("the creature dropped the effect"); }, // #3479: every segment of a troop ally; an immune creature resolves []
  });
}

/**
 * The `deleteItem` hook body: a mask boon effect that is gone (it ran its minute, or was removed by hand) leaves the
 * creature Fatigued, once. Active GM only; nothing when the effect went because its actor was deleted (a dungeon
 * cleanup), which leaves nothing to tire. Never throws.
 */
export async function handleCastBoonDeleted(item) {
  try {
    if (!(globalThis.game?.users?.activeGM?.isSelf ?? false) || item?.type !== "effect" || !isMaskBoon(item)) return;
    const parent = item.parent;
    if (!parent || parent._deleting === true || parent._deleted === true || (parent.collection && parent.id && !parent.collection.has(parent.id))) return;
    await parent.increaseCondition("fatigued");
  } catch (err) {
    console.error(`${MODULE_ID} | #1748: making the creature Fatigued when its mask boon ended failed:`, err?.message ?? err);
  }
}
