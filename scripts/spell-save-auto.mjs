// #4259: the pure rules for rolling an AI creature's save automatically when a player casts a spell with a save at it. `buildSpellSaveStamp` makes the record
// `interceptSpellMessage` writes on the cast card (the live targets exist only on the casting client); `aiSaveTargets` picks who the acting client rolls for. A leaf:
// it imports nothing and reads no Foundry global; every collaborator arrives as an argument.

export const SPELL_SAVE_FLAG = "spellSave";
export const AI_SAVES_ROLLED_FLAG = "aiSavesRolled";
export const AI_SAVE_OUTCOMES_FLAG = "aiSaveOutcomes"; // #4268: { combatantId: degree } written on the cast card as each AI target's save is rolled
export const AI_DAMAGE_APPLIED_FLAG = "aiDamageApplied"; // #4268: combatant ids the module already applied a damage card's roll to (written on the CAST card)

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
 * #4268: the stamped cast card a spell damage card belongs to, as `{ cast, ambiguous }`. Live (pf2e 8.7.2, probed) the damage card carries NO key naming the cast card
 * (`origin.messageId` is null), only `origin.uuid` (the spell item) and the speaker, so the link is by those plus state: a candidate is a stamped cast card of the same spell
 * uuid and speaker actor, for the combat's live round (`liveRound(stamp)`), that still has a recorded AI save outcome whose damage was not applied (`aiDamageApplied` on the
 * cast card). Exactly one candidate links; none links nothing; MORE THAN ONE (two casts of the same spell in flight) is `ambiguous`: the caller applies to neither.
 */
export function damageCardLink(damage, castMessages, { liveRound } = {}) {
  const pf = damage?.flags?.pf2e;
  const uuid = pf?.origin?.uuid;
  const actor = damage?.speaker?.actor;
  if (!uuid || !actor) return { cast: null, ambiguous: false };
  const found = Array.from(castMessages ?? []).filter((m) => {
    const stamp = m.flags?.["pf2e-dungeon-crawl"]?.[SPELL_SAVE_FLAG];
    if (!stamp || m.flags?.pf2e?.origin?.uuid !== uuid || m.speaker?.actor !== actor) return false;
    if (typeof liveRound === "function" && liveRound(stamp) !== stamp.round) return false;
    return aiDamageTargets(m, { alreadyApplied: m.flags?.["pf2e-dungeon-crawl"]?.[AI_DAMAGE_APPLIED_FLAG] ?? [] }).length > 0;
  });
  return found.length === 1 ? { cast: found[0], ambiguous: false } : { cast: null, ambiguous: found.length > 1 };
}

/** #4268: `[{ combatantId, outcome }]` for the AI targets whose save outcome the cast card recorded and whose damage was not applied yet. */
export function aiDamageTargets(castMessage, { alreadyApplied = [] } = {}) {
  const outcomes = castMessage?.flags?.["pf2e-dungeon-crawl"]?.[AI_SAVE_OUTCOMES_FLAG];
  if (!outcomes || typeof outcomes !== "object") return [];
  const done = new Set(alreadyApplied);
  return Object.entries(outcomes).filter(([id, outcome]) => typeof outcome === "string" && !done.has(id)).map(([combatantId, outcome]) => ({ combatantId, outcome }));
}

/**
 * #4298: which source gives a plain spell's conditions for a save `outcome`. `row` is the reviewed spell-degree row (or null), `parsed` the spell text's condition
 * tags by degree (`parseConditionsByOutcome`). A row for this `save` that has the degree wins (the tags are then NOT applied as well); a row for this save without the
 * degree is "empty" (the reviewed text gives that degree nothing); else the tags for the degree; else "empty" when the tags read some other degree, "unreadable" when
 * neither source reads the spell at all.
 */
export function pickSpellConditions({ row = null, parsed = null, outcome, save } = {}) {
  if (row && row.save === save && row.degrees && typeof row.degrees === "object") {
    return row.degrees[outcome] ? { source: "row", degree: row.degrees[outcome] } : { source: "none", reason: "empty" };
  }
  const byDegree = parsed && typeof parsed === "object" ? parsed : {};
  if (Array.isArray(byDegree[outcome]) && byDegree[outcome].length) return { source: "tags", conditions: byDegree[outcome] };
  return { source: "none", reason: Object.values(byDegree).some((list) => Array.isArray(list) && list.length) ? "empty" : "unreadable" };
}
