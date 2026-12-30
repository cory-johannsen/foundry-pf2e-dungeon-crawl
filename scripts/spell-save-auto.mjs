// #4259: the pure rules for rolling an AI creature's save automatically when a player casts a spell with a save at it. `buildSpellSaveStamp` makes the record
// `interceptSpellMessage` writes on the cast card (the live targets exist only on the casting client); `aiSaveTargets` picks who the acting client rolls for. A leaf:
// it imports nothing and reads no Foundry global; every collaborator arrives as an argument.

export const SPELL_SAVE_FLAG = "spellSave";
export const AI_SAVES_ROLLED_FLAG = "aiSavesRolled";
export const AI_SAVE_OUTCOMES_FLAG = "aiSaveOutcomes"; // #4268: { combatantId: degree } written on the cast card as each AI target's save is rolled
export const AI_DAMAGE_APPLIED_FLAG = "aiDamageApplied"; // #4268: combatant ids the module already applied this damage card's roll to

const SAVE_SLUGS = new Set(["fortitude", "reflex", "will"]);

/**
 * The stamp `{ combatId, casterId, round, targetIds: [combatant ids], dc, save, basic, areaShape }`, or null when the spell has no `system.defense.save`, the DC is not a number
 * or there are no targets. `targets` are combatants; `spell` has the live shape `system.defense.save = { statistic, basic }` and `system.area?.type`.
 */
export function buildSpellSaveStamp({ combat, caster, targets, spell, dc } = {}) {
  const save = spell?.system?.defense?.save;
  const slug = typeof save === "string" ? save : save?.statistic;
  if (!SAVE_SLUGS.has(slug) || !Number.isFinite(Number(dc))) return null;
  const ids = Array.from(targets ?? []).map((t) => t?.id).filter(Boolean);
  if (!ids.length || !combat?.id || !caster?.id) return null;
  return {
    combatId: combat.id,
    casterId: caster.id,
    round: combat.round,
    targetIds: [...new Set(ids)],
    dc: Number(dc),
    save: slug,
    basic: typeof save === "object" ? save.basic === true : false,
    areaShape: typeof spell.system?.area?.type === "string" ? spell.system.area.type : null,
  };
}

/**
 * The combatants the acting client rolls a save for: named by the stamp, alive, not the caster, AI-controlled (`isAi(combatant)`), holding `actor.saves[stamp.save]`, and not in
 * `alreadyRolled` (combatant ids). A target missing from the combat is skipped.
 */
export function aiSaveTargets(combat, stamp, { isAi, alreadyRolled = [] } = {}) {
  if (!stamp || typeof isAi !== "function") return [];
  const rolled = new Set(alreadyRolled);
  const members = Array.from(combat?.combatants?.contents ?? combat?.combatants ?? []);
  const out = [];
  for (const id of stamp.targetIds ?? []) {
    const c = members.find((m) => m.id === id);
    if (!c || c.isDefeated || c.id === stamp.casterId || rolled.has(c.id)) continue;
    if (!isAi(c) || !c.actor?.saves?.[stamp.save]) continue;
    out.push(c);
  }
  return out;
}

const AREA_FROM_CASTER = new Set(["cone", "line", "emanation"]);

/**
 * The `{ origin, shape }` area descriptor `rollSaveWithReactions` takes for cover (mirrors `saveAreaFor` in the combat leaves, which this leaf may not import): a cone, line or
 * emanation starts at the caster's cell. A burst's centre is not on a player's cast card, so it gives undefined (no cover; the `area-effect` roll option still comes from the spell
 * itself); so does an unknown shape or a caster with no token position.
 */
export function areaFor(combat, caster, shape) {
  try {
    if (!AREA_FROM_CASTER.has(shape)) return undefined;
    const size = combat?.scene?.grid?.size ?? 100;
    const t = caster?.token;
    if (!Number.isFinite(t?.x) || !Number.isFinite(t?.y) || !(size > 0)) return undefined;
    return { origin: { gx: Math.round(t.x / size), gy: Math.round(t.y / size) }, shape };
  } catch {
    return undefined;
  }
}

/**
 * #4268: the stamped cast card a spell damage card belongs to. `castMessages` is the stamped cards, oldest first. pf2e's own link comes first: the damage card's
 * `flags.pf2e.origin.messageId` equals the cast card's id. Only when that key is ABSENT does the fallback apply: the newest stamped card of the same caster actor
 * (speaker.actor) and spell (origin.uuid) whose stamp is for the combat's live round (`liveRound(stamp)`). A messageId that names no stamped card gives null (it
 * belongs to a card this module did not stamp).
 */
export function damageCardLink(damage, castMessages, { liveRound } = {}) {
  const pf = damage?.flags?.pf2e;
  const cards = Array.from(castMessages ?? []);
  const named = pf?.origin?.messageId;
  if (named) return cards.find((m) => m.id === named) ?? null;
  const uuid = pf?.origin?.uuid;
  const actor = damage?.speaker?.actor;
  if (!uuid || !actor) return null;
  for (let i = cards.length - 1; i >= 0; i -= 1) {
    const m = cards[i];
    const stamp = m.flags?.["pf2e-dungeon-crawl"]?.[SPELL_SAVE_FLAG];
    if (m.flags?.pf2e?.origin?.uuid !== uuid || m.speaker?.actor !== actor || !stamp) continue;
    if (typeof liveRound === "function" && liveRound(stamp) !== stamp.round) continue;
    return m;
  }
  return null;
}

/** #4268: `[{ combatantId, outcome }]` for the AI targets whose save outcome the cast card recorded and whose damage was not applied yet. */
export function aiDamageTargets(castMessage, { alreadyApplied = [] } = {}) {
  const outcomes = castMessage?.flags?.["pf2e-dungeon-crawl"]?.[AI_SAVE_OUTCOMES_FLAG];
  if (!outcomes || typeof outcomes !== "object") return [];
  const done = new Set(alreadyApplied);
  return Object.entries(outcomes).filter(([id, outcome]) => typeof outcome === "string" && !done.has(id)).map(([combatantId, outcome]) => ({ combatantId, outcome }));
}
