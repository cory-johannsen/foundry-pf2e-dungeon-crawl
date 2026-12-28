/**
 * #4013: an NPC that casts a battle-form spell takes the form. pf2e's BattleForm rule element is character-only (`validActorTypes: ["character"]`, read live), so on an NPC it
 * does nothing; this leaf translates the #3958 table row (data/battle-form-spells.json, per form: Speeds, size, AC formula, temporary HP, Strikes) into the plain rule elements the
 * system DOES run on an NPC (TempHP, CreatureSize, BaseSpeed, Strike, FlatModifier, Sense, Resistance, Weakness, Immunity, DamageDice: read live) plus the module's own `assumeForm`
 * record (#1077; `replacesStrikes: "all"` hides the NPC's own Strikes, `restricts` blocks spells and item activation) and applies them the way an NPC prose `assumeForm` step does
 * (npc-prose-execute.mjs: createTimedEffectFromRules, enterForm, the token growing for a Large or Huge form and `originalFootprint` kept, #1972/#3316).
 *
 * What the NPC gets, from the spell text (no NPC exception in it): the form's size and Speeds (formSpeedRules: forced where it drops its own, read from `movement.speeds`, never the null
 * derived `attributes.speed`), AC = the form's formula with the NPC's level (applied as an untyped FlatModifier equal to the formula minus the NPC's own base AC, so its own AC effects still
 * apply), the form's temporary HP, the form's Strikes (the form's attack modifier or the NPC's own best melee modifier when higher: "If your unarmed attack bonus is higher, you can use it
 * instead" has no NPC equivalent, so it is read that way), Athletics when the effect lists it and the NPC's own is lower, and the senses, resistances, weaknesses and immunities the pack effect
 * lists for the chosen form. It keeps its own HP, saves, other skills and abilities. NAMED LIMITS: a conditional extra damage die and a resistance or weakness written as a formula of
 * @item.level are not copied (a note says so); the AI is not offered a Dismiss (the form ends on expiry, on Unconscious, or when something leaves the form).
 * Imports nothing from battle-form-spells.mjs (it imports this leaf): the tier is passed in, `tierFor` repeats `tierAt` (a test pins them equal). Never imports dungeon-combat.mjs.
 */
import { inBattleForm, hugeFootprintFits, squaresOfSize } from "./battle-form.mjs";
import { formSpeedRules, actorSpeedsOf } from "./form-strikes.mjs";
import { currentForm, enterForm } from "./form-state.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const kebab = (s) => String(s).replace(/([a-z0-9])([A-Z])/g, "$1-$2").replace(/[\s_]+/g, "-").toLowerCase();

/** The tier a form applies at `rank`: the highest `from` not above it, or null (battle-form-spells.mjs's `tierAt`, repeated; a test pins them equal). */
export function tierFor(form, rank) {
  const tiers = (form?.tiers ?? []).filter((t) => t.from <= rank);
  return tiers.length ? tiers.reduce((a, b) => (b.from > a.from ? b : a)) : null;
}

/** "16 + @actor.level" with `level` -> 16 + level; a plain number as itself; anything else null (never guessed). */
export function evalFormulaAc(formula, level) {
  if (typeof formula === "number" && Number.isFinite(formula)) return formula;
  const m = /^\s*(\d+)\s*\+\s*@actor\.level\s*$/.exec(String(formula ?? ""));
  return m && num(level) !== null ? Number(m[1]) + level : null;
}

const levelOf = (actor) => num(actor?.system?.details?.level?.value) ?? num(actor?.level);
/** The NPC's own base AC: the source value (derived adds the effects, which still apply on top), else the derived one. */
const baseAcOf = (actor) => num(actor?._source?.system?.attributes?.ac?.value) ?? num(actor?.system?.attributes?.ac?.value);
const meleeItems = (actor) => {
  const fromTypes = Array.from(actor?.itemTypes?.melee ?? []);
  if (fromTypes.length) return fromTypes;
  return Array.from(actor?.system?.actions ?? []).map((a) => a?.item).filter((i) => i && i.type === "melee");
};
/** The NPC's own best melee Strike total modifier (`system.bonus.value` on its melee items), or null with none. */
export function ownBestMeleeModifier(actor) {
  const mods = meleeItems(actor).map((m) => num(m?.system?.bonus?.value)).filter((v) => v !== null);
  return mods.length ? Math.max(...mods) : null;
}

/** The average of one damage string ("2d6+4", "1d8", "7"), or null. */
function averageOf(text) {
  const m = /^\s*(?:(\d+)d(\d+))?\s*([+-]\s*\d+)?\s*$/.exec(String(text ?? ""));
  if (!m || (m[1] === undefined && m[3] === undefined)) return null;
  const dice = m[1] ? (Number(m[1]) * (Number(m[2]) + 1)) / 2 : 0;
  return dice + (m[3] ? Number(m[3].replace(/\s+/g, "")) : 0);
}
/** The NPC's own best ready Strike's expected damage: the sum of its melee or ranged item's damageRolls; 0 with none. */
export function npcOwnBestStrikeDamage(actor) {
  let best = 0;
  for (const a of Array.from(actor?.system?.actions ?? [])) {
    if (!a || a.ready === false || !a.item) continue;
    const rolls = Object.values(a.item.system?.damageRolls ?? {});
    const total = rolls.reduce((sum, r) => sum + (averageOf(r?.damage) ?? 0), 0);
    if (total > best) best = total;
  }
  return best;
}

/** Why `actor` cannot take this form (a string), or null. `pick`: { form, tier, castRank }. */
export function npcFormRefusal(actor, { form, tier, castRank } = {}) {
  if (actor?.type !== "npc") return "not an NPC";
  if (!form || form.usable !== true) return form?.reason ?? "the form is not usable";
  if (!tier) return `the form has no tier at rank ${castRank}`;
  const level = levelOf(actor);
  if (level === null) return "the NPC's level cannot be read";
  if (evalFormulaAc(tier.armorClass, level) === null) return "the form's AC formula cannot be read";
  if (baseAcOf(actor) === null) return "the NPC's own AC cannot be read";
  if (!Array.isArray(tier.strikes) || !tier.strikes.length) return "the form has no Strikes";
  if (currentForm(actor) || inBattleForm(actor)) return "already in a form";
  return null;
}

/** The BattleForm rule of the pack effect that applies to `form`: its predicate names the form's roll option, or the lone unpredicated one. */
function chosenRule(effectRules, form) {
  const rules = (Array.isArray(effectRules) ? effectRules : []).filter((r) => r?.key === "BattleForm");
  return rules.find((r) => form.rollOption && Array.isArray(r.predicate) && r.predicate.includes(form.rollOption)) ?? (rules.length === 1 && !rules[0].predicate ? rules[0] : null);
}
const plainNumber = (v) => (typeof v === "number" ? v : null);

/** Senses, resistances, weaknesses, immunities and the Athletics bonus the pack effect lists for the chosen form, as rule elements (what cannot be copied is named in `notes`). */
function extrasFrom(effectRules, form, castRank, actor, notes) {
  const rule = chosenRule(effectRules, form);
  if (!rule) return [];
  const bracket = (rule.brackets ?? []).filter((b) => b.start <= castRank).sort((a, b) => b.start - a.start)[0]?.value ?? {};
  const o = rule.overrides ?? {};
  const rules = [];
  for (const [sense, v] of Object.entries({ ...(o.senses ?? {}), ...(bracket.senses ?? {}) })) {
    rules.push({ key: "Sense", selector: kebab(sense), ...(v?.acuity ? { acuity: v.acuity } : {}), ...(num(v?.range) !== null ? { range: v.range } : {}) });
  }
  const lists = [["Resistance", o.resistances], ["Weakness", [...(o.weaknesses ?? []), ...(bracket.weaknesses ?? [])]], ["Immunity", o.immunities]];
  for (const [key, list] of lists) {
    for (const x of Array.isArray(list) ? list : []) {
      if (key === "Immunity") { rules.push({ key, type: x.type }); continue; }
      const value = plainNumber(x.value);
      if (value === null) notes.push(`${key.toLowerCase()} ${x.type} is a formula and was not copied`);
      else rules.push({ key, type: x.type, value });
    }
  }
  const athletics = num({ ...(o.skills ?? {}), ...(bracket.skills ?? {}) }.athletics?.modifier);
  const own = num(actor?.skills?.athletics?.mod);
  if (athletics !== null && own !== null && athletics > own) rules.push({ key: "FlatModifier", selector: "athletics", type: "untyped", value: athletics - own, label: "Battle form Athletics" });
  return rules;
}

const durationSecondsOf = (text) => {
  const m = /^\s*(\d+)\s*(minute|hour)s?\s*$/i.exec(String(text ?? ""));
  return m ? Number(m[1]) * (m[2].toLowerCase() === "hour" ? 3600 : 60) : null;
};

/**
 * The rule elements and form record for `actor` taking `form` at `tier`. `{ rules, record, growTo, durationSeconds, notes }` or `{ refused }`. `effectRules` (the pack effect's rules, optional) adds
 * senses, resistances, weaknesses, immunities and Athletics. The record has no `effectUuid` or world times yet (`applyNpcBattleForm` fills them).
 */
export function battleFormRecord({ row, effectRow, form, tier, castRank, actor, effectRules = null }) {
  const why = npcFormRefusal(actor, { form, tier, castRank });
  if (why) return { refused: why };
  const level = levelOf(actor);
  const notes = [];
  const label = form.value ?? String(effectRow?.name ?? row?.name ?? "form").replace(/^Spell Effect:\s*/i, "");
  const name = `${row.name} (${label})`;
  const rules = [];
  if (tier.size) rules.push({ key: "CreatureSize", value: tier.size });
  if (num(tier.tempHP) > 0) rules.push({ key: "TempHP", value: tier.tempHP });
  const acDiff = evalFormulaAc(tier.armorClass, level) - baseAcOf(actor);
  if (acDiff !== 0) rules.push({ key: "FlatModifier", selector: "ac", type: "untyped", value: acDiff, label: `${row.name} AC` });
  rules.push(...formSpeedRules(actorSpeedsOf(actor), form.speeds));
  const own = ownBestMeleeModifier(actor);
  for (const s of tier.strikes) {
    const slug = kebab(s.name);
    rules.push({
      key: "Strike", slug, label: s.name, category: "unarmed",
      attackModifier: Math.max(num(s.modifier) ?? 0, own ?? -Infinity),
      damage: { base: { damageType: s.damageType ?? "bludgeoning", dice: s.dice ?? 0, die: s.die ?? "d4", modifier: s.bonus ?? 0 } },
      traits: [...(s.traits ?? [])],
    });
  }
  for (const x of form.extraDamage ?? []) {
    if (x.conditional) { notes.push(`a conditional extra ${x.damageType ?? ""} damage die was not copied`); continue; }
    rules.push({ key: "DamageDice", selector: Array.isArray(x.selector) ? x.selector[0] : x.selector, diceNumber: x.dice, dieSize: x.die, damageType: x.damageType, ...(x.category ? { category: x.category } : {}) });
  }
  rules.push(...extrasFrom(effectRules, form, castRank, actor, notes));
  const squares = squaresOfSize(tier.size);
  return {
    rules, notes, durationSeconds: durationSecondsOf(row.duration), growTo: squares ? squares.gw : null,
    record: {
      slug: kebab(`${row.name}-${label}`), name, source: row.name, entryKey: row.key, dismissCost: 1, scraps: false,
      restricts: form.canCast ? ["activate-item"] : ["cast-spell", "activate-item"], replacesStrikes: "all", endsOnUnconscious: true,
    },
  };
}

const tokenDocOf = (combatant) => combatant?.token?.document ?? combatant?.token ?? combatant?.actor?.getActiveTokens?.()?.[0]?.document ?? null;

/**
 * Applies the form AFTER the spell was cast (the slot is spent by the caller): builds the rules, refuses where a Large or Huge form has no room, creates the timed effect, records the form,
 * and grows the token. `cand`: { spell, row, effectUuid, formValue, castRank }; `core`: { fromUuid, createTimedEffectFromRules }. Resolves `{ performed, attacks: 0, text, tone }`
 * (`performed: false` with the reason when it could not apply). Never throws; needs only the combatant it is given (a token and an actor), no combat.
 */
export async function applyNpcBattleForm(combat, combatant, cand, core) {
  const fail = (text) => ({ performed: false, attacks: 0, text, tone: "failure" });
  try {
    const actor = combatant?.actor;
    const { spell, row, castRank } = cand;
    const effectRow = row?.effects?.find((e) => e.uuid === cand.effectUuid);
    const form = effectRow?.forms?.find((f) => f.value === cand.formValue && f.usable === true);
    const tier = tierFor(form, castRank);
    let effectRules = null;
    try {
      const doc = await core.fromUuid?.(cand.effectUuid);
      effectRules = typeof doc?.toObject === "function" ? doc.toObject().system?.rules ?? null : null;
    } catch {
      effectRules = null;
    }
    const built = battleFormRecord({ row, effectRow, form, tier, castRank, actor, effectRules });
    if (built.refused) return fail(built.refused);
    const tokenDoc = tokenDocOf(combatant);
    if (built.growTo && !(tokenDoc && hugeFootprintFits(tokenDoc, tokenDoc.parent ?? combat?.scene, { gw: built.growTo, gh: built.growTo }))) return fail(`no room for the ${tier.size} form`);
    // The core the AI loop passes carries no createTimedEffectFromRules (its wiring is pinned verbatim); load it on first use (save-outcome-effects is heavy).
    const createTimed = core.createTimedEffectFromRules ?? (await import("./save-outcome-effects.mjs")).createTimedEffectFromRules;
    const created = await createTimed(combatant, spell, combatant, built.rules, built.durationSeconds, {
      name: built.record.name,
      description: `<p>${spell.name}: ${built.record.name}.${built.notes.length ? ` Not applied: ${built.notes.join("; ")}.` : ""}</p>`,
      flags: { [MODULE_ID]: { agentSelfEffect: true, formEffect: true } },
    });
    if (!created?.uuid) return fail("the form effect was not created");
    const now = globalThis.game?.time?.worldTime ?? 0;
    await enterForm(actor, {
      ...built.record, effectUuid: created.uuid, enteredAtWorldTime: now, expiresAtWorldTime: built.durationSeconds ? now + built.durationSeconds : null,
      ...(built.growTo && tokenDoc ? { originalFootprint: { gw: Math.max(1, Math.round(tokenDoc.width ?? 1)), gh: Math.max(1, Math.round(tokenDoc.height ?? 1)) } } : {}),
    });
    if (built.growTo && tokenDoc) {
      try {
        await tokenDoc.update?.({ width: built.growTo, height: built.growTo });
      } catch (err) {
        console.warn(`${MODULE_ID} | #4013: growing ${actor?.name}'s token for ${built.record.name} failed:`, err?.message ?? err);
      }
    }
    return { performed: true, attacks: 0, text: `${spell.name}: becomes ${built.record.name} (rank ${castRank})${built.notes.length ? `; not applied: ${built.notes.join("; ")}` : ""}`, tone: "success" };
  } catch (err) {
    console.error(`${MODULE_ID} | #4013: applying an NPC battle form failed:`, err?.message ?? err);
    return fail(`the form could not be applied (${err?.message ?? err})`);
  }
}
