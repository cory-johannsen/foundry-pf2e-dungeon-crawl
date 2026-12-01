/**
 * #1021: spell-counteracting NPC reactions -- the item-text half. No Foundry
 * API surface beyond the documents handed in: it reads a reaction item's own
 * trigger/effect text and decides which VARIANT of a same-named reaction the
 * item is (the registry matches by name only, and several of these names are
 * shared by unrelated items), pulls the counteract numbers out of the text,
 * finds a Counterspell reactor's matching spell and expends its slot.
 *
 * Every parser was checked against the compendium item text (pf2e packs,
 * Monster Core 1-2, Bestiary 1-3, Kingmaker/PFS bestiaries):
 *   - Capture Spell (fortune dragons): "succeeds or critically succeeds on a
 *     saving throw against a spell" -> counteract rank N, modifier +N; on a
 *     success "unaffected ... regains one expended spontaneous spell slot".
 *   - Canceling Rune (rune dragons): "target of a spell that requires a
 *     saving throw" -> counteract rank N / modifier +N; recharge 1d4 rounds.
 *   - Reflect Spell: the silver dragon's ("critically succeeds at a saving
 *     throw against a spell ... reflected back upon the caster, with the
 *     effect of Spell Turning") and the portal eater's ("Casts a Spell that
 *     targets the portal eater ... counteract ... If the spell is
 *     counteracted, it targets the caster instead"). The maharaja's
 *     ("Casts a Spell the maharaja knows") and Vehanezhad's (spell attack
 *     roll) are different mechanics and are NOT matched.
 *   - Retune (melody on the wind): "targeted by a spell with the auditory
 *     trait" -> counteract; success sweeps the spell back at the caster.
 *   - Counterspell (liches and others): "A creature casts a spell X has
 *     prepared / knows" -> expend that spell's slot, then counteract the
 *     casting. King Harral's ("dispel") and Kelganth's (no counteract
 *     sentence) variants are NOT matched.
 *   - Alter Dweomer (dweomercat): tradition-keyed effect before the spell:
 *     arcane 4d6 force feedback to the caster (basic Reflex save), divine
 *     +1 status to skill checks, occult invisible, primal 10 temp HP.
 */

import { parseCounteractStats } from "./counteract.mjs";
import { hasSpellSlotRemaining, hasSpellUsesRemaining } from "./agent-candidates.mjs";

const stripHtml = (html) => String(html ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
export const itemText = (item) => stripHtml(item?.system?.description?.value);

/** Trait slugs of a spell (`system.traits.value`, or a `traits` Set/array). */
export function spellTraitSlugs(spell) {
  const raw = spell?.system?.traits?.value ?? (spell?.traits ? Array.from(spell.traits) : []);
  return Array.from(raw ?? []).map((t) => String(t).toLowerCase());
}

/** The rank a spell was actually cast at: the system's own `rank` getter,
 * else the heightened level, else its base level. */
export function castRank(spell) {
  return spell?.rank ?? spell?.system?.location?.heightenedLevel ?? spell?.system?.level?.value ?? null;
}

const slugOf = (spell) =>
  String(spell?.slug ?? spell?.name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");

/**
 * The reviewed reading of one reaction item, or `null` when its text is not
 * a variant this module models (the reaction is then never offered).
 * Returns `{ variant, rank?, modifier?, ... }`.
 */
export function spellReactionConfig(defId, item) {
  const html = item?.system?.description?.value ?? "";
  const text = stripHtml(html);
  const stats = parseCounteractStats(html);
  switch (defId) {
    case "capture-spell":
      if (!/succeeds or critically succeeds on a saving throw against a spell/i.test(text)) return null;
      if (stats.rank == null || stats.modifier == null) return null;
      return { variant: "capture", rank: stats.rank, modifier: stats.modifier };
    case "canceling-rune":
      if (!/target of a spell that requires a saving throw/i.test(text)) return null;
      if (stats.rank == null || stats.modifier == null) return null;
      return {
        variant: "cancelRune",
        rank: stats.rank,
        modifier: stats.modifier,
        rechargeFormula: /\[\[\/gmr (\d+d\d+) #Recharge/.exec(html)?.[1] ?? "1d4",
      };
    case "reflect-spell":
      if (/critically succeeds at a saving throw against a spell/i.test(text)) return { variant: "reflectSave" };
      if (/Casts a Spell that targets/i.test(text) && /counteract/i.test(text) && /targets the caster instead/i.test(text)) {
        if (stats.rank == null || stats.modifier == null) return null;
        return { variant: "reflectTargeted", rank: stats.rank, modifier: stats.modifier };
      }
      return null;
    case "retune":
      if (!/targeted by a spell (that has|with) the auditory trait/i.test(text)) return null;
      if (!/counteract the spell/i.test(text) || !/sweeps it back to its origin/i.test(text)) return null;
      return { variant: "retune", usesPerformance: /Performance check/i.test(text) };
    case "counterspell": {
      if (!/casts a spell .*?(has prepared|knows|has in (its|his|her|their) repertoire)/i.test(text)) return null;
      if (!/attempts? to counteract the triggering spell/i.test(text)) return null;
      const bonus = /\[\[\/gmr \d+d\d+\s*\+\s*(\d+) #Counteract/i.exec(html)?.[1];
      return { variant: "counterspell", bonus: bonus != null ? Number(bonus) : 0 };
    }
    case "alter-dweomer": {
      if (!/targeted by a spell or is within the area of a spell/i.test(text)) return null;
      const dc = /@Check\[reflex\|dc:(\d+)\|basic\]/i.exec(html)?.[1];
      const formula = /@Damage\[(\d+d\d+)\[force\]\]/i.exec(html)?.[1];
      const tempHp = /gains (\d+) temporary Hit Points/i.exec(text)?.[1];
      return {
        variant: "alterDweomer",
        feedback: dc && formula ? { dc: Number(dc), formula } : null,
        tempHp: tempHp != null ? Number(tempHp) : null,
      };
    }
    default:
      return null;
  }
}

/**
 * Whether a Capture Spell / Reflect Spell (silver) reaction applies to a save
 * against a spell. `event.spell` (`{ name, rank, casterName }`) is present
 * only when the module itself rolled the save for a spell it cast; a save the
 * system rolled carries no spell data, so these never apply to it.
 */
export function spellSaveReactionApplies(defId, event, item) {
  if (!event?.spell || event.spell.rank == null) return false;
  const cfg = spellReactionConfig(defId, item);
  if (!cfg) return false;
  if (defId === "capture-spell") return event.outcome === "success" || event.outcome === "criticalSuccess";
  if (defId === "reflect-spell") return cfg.variant === "reflectSave" && event.outcome === "criticalSuccess";
  return false;
}

/**
 * Capture Spell / Reflect Spell's outcome, for `runSaveReaction`. Capture
 * Spell rolls the item's own counteract (rank and modifier from its text)
 * against the save's DC (the spell's DC): on success the reactor is
 * unaffected (treated as a critical success: no damage, no condition) and
 * regains an expended spontaneous slot; on failure the save stands.
 * Reflect Spell leaves the save as rolled (critical success: unaffected) and
 * reports the reflection for the caller to resolve against the caster.
 */
export async function runSpellSaveReaction(defId, event, { item, actor, rollCounteract, rng } = {}) {
  const cfg = spellReactionConfig(defId, item);
  if (!cfg || !event?.spell) return null;
  if (defId === "reflect-spell") {
    return {
      outcome: event.outcome,
      reflected: true,
      note: `Reflect Spell turns ${event.spell.name} back on ${event.spell.casterName ?? "the caster"} (the effect of Spell Turning); resolve it against the caster by hand.`,
      announce: `${event.spell.name} is reflected back at ${event.spell.casterName ?? "the caster"}!`,
    };
  }
  const result = rollCounteract({
    modifier: cfg.modifier,
    dc: Number(event.dc),
    counteractorRank: cfg.rank,
    targetRank: Number(event.spell.rank),
    rng,
  });
  const detail = `Counteract rank ${cfg.rank}, ${result.total} vs DC ${event.dc} (${result.degree}) against rank ${event.spell.rank}.`;
  if (!result.counteracted) {
    return { outcome: event.outcome, note: `${detail} Capture Spell fails to counteract.`, announce: `${event.spell.name} slips past the capture.` };
  }
  let regained = false;
  try {
    regained = await regainSpontaneousSlot(actor);
  } catch (err) {
    console.warn("pf2e-dungeon-crawl | #1021: could not restore a spontaneous slot:", err?.message ?? err);
  }
  return {
    outcome: "criticalSuccess",
    counteracted: true,
    note: `${detail} ${regained ? "One expended spontaneous slot was restored." : "No expended spontaneous slot to restore (apply by hand if the sheet tracks one)."}`,
    announce: `${event.spell.name} is captured; the creature is unaffected!`,
  };
}

/** Restores one expended spontaneous slot (the highest rank that is short),
 * returning whether one was restored. */
export async function regainSpontaneousSlot(actor) {
  for (const entry of actor?.spellcasting?.contents ?? Array.from(actor?.spellcasting ?? [])) {
    if (entry?.system?.prepared?.value !== "spontaneous") continue;
    for (let rank = 10; rank >= 1; rank--) {
      const slot = entry.system?.slots?.[`slot${rank}`];
      if (slot && (slot.value ?? 0) < (slot.max ?? 0)) {
        await entry.update({ [`system.slots.slot${rank}.value`]: (slot.value ?? 0) + 1 });
        return true;
      }
    }
  }
  return false;
}

/**
 * A Counterspell reactor's own copy of the cast spell with a slot left:
 * `{ entry, spell, rank }` or null. Matched by slug (a heightened or
 * differently-named copy of the same spell still counts); prepared entries
 * check the per-instance `expended` flag and spontaneous entries the rank
 * pool, via the same helpers the AI's own casting uses (#620).
 */
export function findCounterspellSource(actor, castSpell) {
  const wanted = slugOf(castSpell);
  if (!wanted) return null;
  for (const entry of actor?.spellcasting?.contents ?? []) {
    for (const spell of entry.spells?.contents ?? []) {
      if (slugOf(spell) !== wanted) continue;
      if (!hasSpellUsesRemaining(spell) || !hasSpellSlotRemaining(spell, entry)) continue;
      const rank = castRank(spell) ?? 0;
      if (rank < 1) continue; // a cantrip has no slot to expend
      return { entry, spell, rank };
    }
  }
  return null;
}

/** Expends the slot behind a Counterspell: flips the prepared instance
 * `expended`, or decrements the spontaneous rank pool. An innate spell's
 * `location.uses` is decremented. Throws when it cannot (the caller treats
 * that as "skip the reaction" before anything else changed). */
export async function expendCounterspellSlot({ entry, spell, rank }) {
  const type = entry.system?.prepared?.value;
  if (type === "spontaneous") {
    const slot = entry.system?.slots?.[`slot${rank}`];
    await entry.update({ [`system.slots.slot${rank}.value`]: Math.max(0, (slot?.value ?? 0) - 1) });
    return;
  }
  if (type === "prepared") {
    const slot = entry.system?.slots?.[`slot${rank}`];
    const prepared = (slot?.prepared ?? []).map((p) => ({ ...p }));
    const index = prepared.findIndex((p) => p.id === spell.id && !p.expended);
    if (index < 0) throw new Error("no unexpended prepared instance");
    prepared[index].expended = true;
    await entry.update({ [`system.slots.slot${rank}.prepared`]: prepared });
    return;
  }
  const uses = spell.system?.location?.uses;
  if (uses && typeof uses.value === "number") {
    await spell.update({ "system.location.uses.value": Math.max(0, uses.value - 1) });
  }
}
