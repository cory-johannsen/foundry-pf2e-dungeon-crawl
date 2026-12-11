/**
 * #1748: executing a reviewed Don Mask option (the table of npc-cast-with-ability.mjs). The offer
 * (`castWithAbilityCandidates` in npc-cast-with-ability-runtime.mjs) has already checked the lockout, the boon and the
 * compendium spell; this file orders the steps so nothing is spent unless the spell was cast: the temporary entry and
 * spell are embedded, the spell is cast, and they are removed again whatever the cast did (a throw included); only a
 * cast spell earns the boon and the lockout. Every Foundry-touching step is injected (`deps`), so the file imports only
 * the pure table module.
 */
import { entryWired } from "./npc-cast-with-ability.mjs";

/**
 * `ctx`: { item, entry, option }. `deps`:
 *  embed() -> { entryId, spellId } | null (the temporary primal innate entry and the compendium spell on it; null:
 *    nothing was left behind and nothing is cast);
 *  cast(embedded) -> boolean (the spell was cast: castInnateSpell's `cast`; it never throws, a throw counts as false);
 *  remove(embedded) (both temporary documents; failing is reported, never thrown);
 *  createBoon() -> boolean (the option's flagged effect); stampLockout() (the world-time frequency).
 * Returns `{ performed, text?, tone?, gmNote? }`; `performed: false` means nothing was spent: no boon, no lockout.
 */
export async function applyDonMask(ctx, deps) {
  const { item, entry, option } = ctx;
  if (!entryWired(entry) || entry.kind !== "donMask") return { performed: false };
  const notes = [];

  let embedded = null;
  try {
    embedded = await deps.embed();
  } catch {
    embedded = null;
  }
  if (!embedded) return { performed: false };

  let cast = false;
  try {
    cast = (await deps.cast(embedded)) === true;
  } catch {
    cast = false;
  } finally {
    try {
      await deps.remove(embedded);
    } catch {
      notes.push(`${item.name}: could not remove the temporary spell and spellcasting entry; delete the "Temporary Innate Spells" entry by hand.`);
    }
  }
  if (!cast) return { performed: false, ...(notes.length ? { gmNote: notes.join("\n") } : {}) };

  const parts = [`casts ${option.spellSlug.replace(/-/g, " ")}`];
  let made = false;
  try {
    made = (await deps.createBoon()) === true;
  } catch {
    made = false;
  }
  if (made) parts.push(`gains the ${option.mask} boon (Fatigued when it ends)`);
  else notes.push(`${item.name}: could not apply the ${option.mask} boon; add it manually (it ends after ${Math.round(entry.boonSeconds / 60)} minute and the mummer is then Fatigued).`);

  try {
    await deps.stampLockout();
  } catch {
    notes.push(`${item.name}: could not record the ${Math.round(entry.lockoutSeconds / 60)} minutes lockout; do not use it again for that long.`);
  }

  return { performed: true, text: parts.join("; "), tone: "success", ...(notes.length ? { gmNote: notes.join("\n") } : {}) };
}
