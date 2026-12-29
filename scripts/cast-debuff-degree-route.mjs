import { castSpellDegreeRow, getSpellDegreeTable, lookupSpellDegreeRow } from "./spell-degree-cast.mjs";
import { lightFlatCheckMisses } from "./combat-leaves.mjs"; // #4132

/**
 * #3900: an NPC caster's castDebuff of a spell that has a reviewed row in data/spell-degree-rows.json (Paralyze, Enfeeble) casts through that row.
 * The legacy castDebuff path reads only `@UUID[...]{Label}` condition tags (parseConditionsByOutcome), so Paralyze's failure and critical failure
 * (`@UUID[...Paralyzed] for 1 round`, plain "Paralyzed for 4 rounds") parsed to nothing and the Mage rolled a save that applied nothing; the row has the
 * reviewed durations and Paralyze's turn-end record (#3799). `castSpellDegreeRow` is the same code a hazard's cast runs (#3685): it casts, rolls the one
 * save with the entry's spell DC and applies the degree attributed to `combatant` (the real NPC combatant, never a proxy; its `hazard` option is only the
 * name of the source argument, and nothing it writes says "hazard").
 *
 * `core` is dungeon-combat.mjs SPELL_DEGREE_CORE (#2388: this file never imports it). Resolves `{ handled: false }` (the caller runs its legacy path,
 * nothing was cast, rolled or written) when the entry or spell is not on the caster, the target has no such save, the table is not loaded or has no row for
 * the spell (name and text hash), the row is not a single-creature row, or the row's save is not the candidate's `save`; otherwise
 * `{ handled: true, outcome }`, the target's save outcome (null when the target was inside an immunity window or the save gave no result). Never routes twice:
 * the caller returns on `handled`, so the legacy save is not rolled as well. `opts = { save, post?, whisper?, skipTarget? }` (post and whisper default to chat messages; #4132: the NPC caster's flat check (`skipTarget`, default `lightFlatCheckMisses`) comes before the save, and a miss resolves `{ handled: true, outcome: "success" }` with nothing applied).
 */
export async function castDebuffViaDegreeRow(core, combatant, target, spellId, entryId, opts = {}) {
  const entry = combatant?.actor?.spellcasting?.contents?.find((e) => e.id === entryId);
  const spell = entry?.spells?.contents?.find((s) => s.id === spellId);
  if (!entry || !spell || !target?.actor?.saves?.[opts.save]) return { handled: false };
  const { row } = lookupSpellDegreeRow(getSpellDegreeTable(), spell);
  if (!row || row.area?.kind !== "single" || row.save !== opts.save) return { handled: false };
  const chat = globalThis.ChatMessage;
  const post = opts.post ?? ((html) => chat?.create?.({ content: html }));
  const whisper = opts.whisper ?? ((html) => chat?.create?.({ content: html, whisper: chat.getWhisperRecipients?.("GM")?.map((u) => u.id) ?? [] }));
  // #4132: RAW Concealed (DC 5) / Hidden (DC 11): this route is the NPC caster's own cast (a hazard's cast calls castSpellDegreeRow directly and passes none), so the flat check is built here;
  // `opts.skipTarget` overrides it (tests). A miss leaves the target unaffected and no save is rolled.
  let skipped = false;
  const flat = opts.skipTarget ?? ((t) => lightFlatCheckMisses(combatant.combat ?? combatant.parent ?? null, combatant, t, { attackName: "spell" }));
  const skipTarget = async (t) => { const miss = (await flat(t)) === true; skipped = skipped || miss; return miss; };
  const out = await castSpellDegreeRow(core, combatant, [target], { entryId, spellId }, row, {
    hazard: combatant, post, whisper, castOptions: { target: { document: target.token } }, skipTarget,
  });
  if (!out) return { handled: false };
  return { handled: true, outcome: out.results[0]?.outcome ?? (skipped ? "success" : null) }; // #4132: a flat-check miss is "success" (unaffected), not a null save result
}
