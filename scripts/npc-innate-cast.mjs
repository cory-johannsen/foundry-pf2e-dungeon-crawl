/**
 * #1047: casts one fixed innate spell from inside an ability executor
 * (Dispelling Strike, Dimensional Ambush, Drain Magic). The spell is resolved
 * by slug from the creature's own innate spellcasting entry, so a creature
 * that lacks it cannot use the ability. The "utility" path is for spells with
 * neither an attack nor a save (Dispel Magic, Translocate): it suppresses the
 * check and damage dialogs the way `castSpellAndApplySave` does, calls
 * `entry.cast` (posts the spell card and lets pf2e spend an innate use) and
 * returns the numbers the caller needs to resolve the effect itself.
 * Never throws.
 */

const MODULE_ID = "pf2e-dungeon-crawl";

/** The innate entry and spell for `spellSlug`, or null. `entryId` (#1748) limits the search to that one entry. */
export function findInnateSpell(actor, spellSlug, entryId = null) {
  const entries = Array.from(actor?.spellcasting?.contents ?? actor?.spellcasting ?? []);
  for (const entry of entries) {
    if (entry?.system?.prepared?.value !== "innate") continue;
    if (entryId && entry.id !== entryId) continue;
    const spell = Array.from(entry.spells?.contents ?? entry.spells ?? []).find((s) => s?.slug === spellSlug);
    if (spell) return { entry, spell };
  }
  return null;
}

/**
 * #1748: the creature's own spell for the first of `slugs` that it carries (the slugs are in preference order, e.g.
 * the remaster name then the pre-remaster one), in ANY spellcasting entry: an innate spell, or a cantrip of a focus
 * or other entry (the real Love Siktempora keeps Inspire Courage and Inspire Defense as cantrips of its "Bard
 * Composition Spells" focus entry, which `findInnateSpell` never looks at). A non-innate spell must be a cantrip,
 * so this never reaches for a slot or a focus point. Returns `{ entry, spell }` or null.
 */
export function findSpellBySlugs(actor, slugs) {
  const entries = Array.from(actor?.spellcasting?.contents ?? actor?.spellcasting ?? []);
  for (const slug of slugs ?? []) {
    for (const entry of entries) {
      const spell = Array.from(entry?.spells?.contents ?? entry?.spells ?? []).find((s) => s?.slug === slug);
      if (!spell) continue;
      const cantrip = spell.isCantrip === true || (spell.system?.traits?.value ?? []).includes("cantrip");
      if (entry.system?.prepared?.value === "innate" || cantrip) return { entry, spell };
    }
  }
  return null;
}

/** The rank the spell is cast at (its heightened level). */
export function innateSpellRank(spell) {
  const rank = spell?.rank ?? spell?.system?.location?.heightenedLevel ?? spell?.system?.level?.value;
  return Number.isFinite(rank) ? rank : 1;
}

/** An innate spell with a use cap and none left. */
function usesSpent(spell) {
  const uses = spell?.system?.location?.uses;
  return uses != null && Number.isFinite(uses.max) && !(uses.value > 0);
}

/**
 * Casts `spellSlug` from the combatant's own innate entry. `mode` "utility"
 * is the only supported path. Returns `{ cast, spell, rank, dc, attackMod }`;
 * `{ cast: false }` when the creature lacks the spell, its use is spent, the
 * mode is unsupported or the cast throws.
 */
export async function castInnateSpell({ combatant, spellSlug, target = null, mode = "utility", entryId = null, castOptions = null, found: preFound = null }) {
  if (mode !== "utility") return { cast: false, reason: `unsupported mode ${mode}` };
  // #1748: `found` ({ entry, spell }, from findSpellBySlugs) casts a spell an innate lookup cannot find (a focus cantrip).
  const found = preFound ?? findInnateSpell(combatant?.actor, spellSlug, entryId);
  if (!found) return { cast: false, reason: `no innate ${spellSlug}` };
  const { entry, spell } = found;
  if (usesSpent(spell)) return { cast: false, reason: `${spellSlug} has no uses left` };
  // #1748: `entryId` names the entry to cast from (a temporary one the caller embedded); `castOptions.overlayIds`
  // casts that spell variant (Blazing Bolt's 3-action version) and refuses when it cannot be loaded. Both optional.
  const overlayIds = castOptions?.overlayIds;
  const variant = overlayIds?.length ? (spell.loadVariant?.({ overlayIds, entryId: entry.id }) ?? null) : spell;
  if (!variant) return { cast: false, reason: `${spellSlug} has no such variant` };

  const settings = game.user.flags?.pf2e?.settings;
  const prevShowCheck = settings?.showCheckDialogs;
  const prevShowDamage = settings?.showDamageDialogs;
  await game.user.update({
    "flags.pf2e.settings.showCheckDialogs": false,
    "flags.pf2e.settings.showDamageDialogs": false,
  });
  try {
    await entry.cast(variant, { ...(target?.token ? { target: { document: target.token } } : {}), createMessage: true });
    return {
      cast: true,
      spell,
      rank: innateSpellRank(spell),
      dc: entry.statistic?.dc?.value ?? 10,
      attackMod: entry.statistic?.check?.mod ?? 0,
    };
  } catch (err) {
    console.error(`${MODULE_ID} | #1047: casting innate ${spellSlug} failed:`, err?.message ?? err);
    return { cast: false, reason: String(err?.message ?? err) };
  } finally {
    await game.user.update({
      "flags.pf2e.settings.showCheckDialogs": prevShowCheck,
      "flags.pf2e.settings.showDamageDialogs": prevShowDamage,
    });
  }
}
