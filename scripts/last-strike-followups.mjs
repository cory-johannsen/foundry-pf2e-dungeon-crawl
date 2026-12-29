/**
 * #2792 (Giant Tsetse Fly's Blood Draw), #2794 (Gau Cho Rong's Devour), #2795 (Nyctessa's Taste Blood): follow-up actions that need "the last
 * action was a successful <limb> Strike". Three reviewed entries of #2023's grab-save table (data/npc-grab-save-abilities.json), each pinned by
 * `descriptionHash`, `requires: "lastStrike"` (#2368's seam) with `lastStrike { limb, damaged }`: `damaged: true` additionally needs the recorded
 * Strike to have dealt damage (`strike.dealtDamage`; #3058: recordLastAction writes the damage really dealt, measured from the target's hit points by
 * strike-damage-dealt.mjs, so a hit absorbed in full by resistance or immunity does not count; temporary HP taking the damage does). The ability-specific data is one `followup` object (a kind plus its numbers).
 * Natbakh's Drain Dreams (#2793) is NOT here: the event-history table has run it since #1688 (data/npc-event-history-abilities.json), and a
 * second entry would offer it twice.
 *
 * PURE part (validator, matcher, offer rule, summary; delegated to from npc-grab-save.mjs as gnaw/smothering-grasp are) and the three executors
 * (`applyLastStrikeFollowup`, called from npc-grab-save-apply.mjs). Every Foundry-touching step is injected (`deps`). No Foundry and no combat imports.
 */
const MODULE_ID = "pf2e-dungeon-crawl";

export const FOLLOWUP_ABILITY = "lastStrikeFollowup";
export const FOLLOWUP_KINDS = Object.freeze(["bloodDraw", "devour", "tasteBlood"]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const DICE_RE = /^\d+d\d+(?:\+\d+)?$/;
const FIELDS = ["key", "ability", "name", "descriptionHash", "requires", "lastStrike", "followup", "limitations", "reviewer", "fixture"];
const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "a creature";
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function noExtra(o, allowed, where, p) {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
}

/** Per kind: the one shape the text gives. The validator and the offer summary read these numbers; the matcher checks them against the item's own enrichers. */
const KIND_FIELDS = Object.freeze({
  bloodDraw: ["kind", "damage"],
  devour: ["kind", "damage", "bonus"],
  tasteBlood: ["kind", "save", "dc", "targetTraits", "livingTarget", "condition", "tempHp", "immuneSeconds"],
});

function kindProblems(f, p) {
  if (!isObj(f) || !FOLLOWUP_KINDS.includes(f.kind)) return p.push(`followup.kind must be one of ${FOLLOWUP_KINDS.join("/")}`);
  noExtra(f, KIND_FIELDS[f.kind], "followup", p);
  const dmg = f.damage;
  if (f.kind === "bloodDraw") {
    if (!isObj(dmg) || !DICE_RE.test(String(dmg.formula)) || !DICE_RE.test(String(dmg.animalFormula)) || dmg.type !== "bleed") p.push("followup.damage must be { formula, animalFormula, type: bleed }");
    else noExtra(dmg, ["formula", "animalFormula", "type"], "followup.damage", p);
  } else if (f.kind === "devour") {
    if (!isObj(dmg) || !DICE_RE.test(String(dmg.formula)) || dmg.type !== "bleed" || dmg.persistent !== true) p.push("followup.damage must be { formula, type: bleed, persistent: true }");
    else noExtra(dmg, ["formula", "type", "persistent"], "followup.damage", p);
    const b = f.bonus;
    if (!isObj(b) || b.skill !== "intimidation" || b.action !== "demoralize" || b.value !== 2 || b.seconds !== 60) p.push("followup.bonus must be { skill: intimidation, action: demoralize, value: 2, seconds: 60 }");
    else noExtra(b, ["skill", "action", "value", "seconds"], "followup.bonus", p);
  } else {
    if (f.save !== "fortitude" || !Number.isInteger(f.dc) || f.dc <= 0) p.push("followup needs save fortitude and a positive dc");
    if (!(Array.isArray(f.targetTraits) && f.targetTraits.length === 1 && f.targetTraits[0] === "humanoid")) p.push('followup.targetTraits must be ["humanoid"]');
    if (f.livingTarget !== true) p.push("followup.livingTarget must be true");
    const c = f.condition;
    if (!isObj(c) || c.slug !== "drained" || c.value !== 1) p.push("followup.condition must be { slug: drained, value: 1 }");
    else noExtra(c, ["slug", "value"], "followup.condition", p);
    const t = f.tempHp;
    if (!isObj(t) || !Number.isInteger(t.amount) || t.amount <= 0 || !Number.isInteger(t.minutes) || t.minutes <= 0) p.push("followup.tempHp must be { amount, minutes } with positive integers");
    else noExtra(t, ["amount", "minutes"], "followup.tempHp", p);
    if (!Number.isInteger(f.immuneSeconds) || f.immuneSeconds <= 0) p.push("followup.immuneSeconds must be a positive integer");
  }
}

/** The problems of one follow-up entry (empty when valid). */
export function followupProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, FIELDS, "entry", p);
  if (!/^grab-save\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be grab-save|<slug>");
  if (e.ability !== FOLLOWUP_ABILITY) p.push(`ability must be ${FOLLOWUP_ABILITY}`);
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (e.requires !== "lastStrike") p.push("a lastStrikeFollowup requires lastStrike");
  const ls = e.lastStrike;
  if (!isObj(ls) || !/^[a-z-]+$/.test(String(ls.limb)) || typeof ls.damaged !== "boolean") p.push("lastStrike must be { limb, damaged } (damaged a boolean)");
  else noExtra(ls, ["limb", "damaged"], "lastStrike", p);
  kindProblems(e.followup, p);
  if (e.limitations !== undefined && !(Array.isArray(e.limitations) && e.limitations.every(isStr))) p.push("limitations must be an array of non-empty strings");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/**
 * True when `item` is the item `entry` pins (name and hash, checked by the caller's lookup) AND its own enrichers carry the entry's numbers: Blood
 * Draw's `@Damage[1d4[bleed]]` and `@Damage[1d6[bleed]]`, Devour's `@Damage[1d6[persistent,bleed]]`, Taste Blood's `@Check[fortitude|dc:21]`.
 */
export function followupMatches(item, entry) {
  const f = entry?.followup;
  if (!f) return false;
  const html = String(item?.system?.description?.value ?? "");
  const has = (s) => html.includes(s);
  switch (f.kind) {
    case "bloodDraw": return has(`@Damage[${f.damage.formula}[bleed]]`) && has(`@Damage[${f.damage.animalFormula}[bleed]]`) && !/@Check\[/.test(html);
    case "devour": return has(`@Damage[${f.damage.formula}[persistent,bleed]]`) && !/@Check\[/.test(html);
    case "tasteBlood": return has(`@Check[${f.save}|dc:${f.dc}]`) && !/@Damage\[/.test(html);
    default: return false;
  }
}

/**
 * The creatures `combatant` can use the follow-up `entry` on right now: only the target of its own last matching Strike
 * (`deps.lastStrikeTarget(combatant, entry)`: the right limb, a hit, damaged when the entry says so, else null), in reach. Taste Blood also needs a
 * living humanoid that is not within its 1-day immunity (`deps.targetHasTrait`, `deps.isLiving`, `deps.isImmune`). A missing or throwing reader fails closed.
 */
export function followupTargets({ combatant, entry, pool, deps }) {
  if (!entry?.followup || !combatant || !Array.isArray(pool) || !deps) return [];
  const safe = (fn, ...args) => {
    try {
      return typeof fn === "function" ? fn(...args) : undefined;
    } catch {
      return undefined;
    }
  };
  const strikeTargetId = safe(deps.lastStrikeTarget, combatant, entry) ?? null;
  if (strikeTargetId === null) return [];
  return pool.filter((target) => {
    if (!target?.actor || target.isDefeated || target.id === combatant.id || target.id !== strikeTargetId) return false;
    if (entry.followup.kind === "tasteBlood") {
      if (!entry.followup.targetTraits.every((t) => safe(deps.targetHasTrait, target.actor, t) === true)) return false;
      if (safe(deps.isLiving, target.actor) !== true) return false;
      if (safe(deps.isImmune, combatant, target) !== false) return false; // "temporarily immune": unreadable fails closed
    }
    return safe(deps.inReach, combatant, target) === true;
  });
}

/** The one-line summary the reasoning model sees for an offered follow-up. */
export function describeFollowupOffer(entry, targetName) {
  const f = entry.followup;
  const after = `as the follow-up to its successful ${entry.lastStrike.limb} Strike${entry.lastStrike.damaged ? " that damaged the target" : ""}`;
  switch (f.kind) {
    case "bloodDraw": return `${targetName} takes ${f.damage.formula} bleed damage (${f.damage.animalFormula} if it is an animal), ${after}`;
    case "devour": return `${targetName} takes ${f.damage.formula} persistent bleed damage and the user gains +${f.bonus.value} to Demoralize it for ${f.bonus.seconds / 60} minute, ${after}`;
    default: return `${targetName} (a living humanoid) makes a Fortitude DC ${f.dc} save or becomes Drained ${f.condition.value}; the user gains ${f.tempHp.amount} temporary Hit Points for ${f.tempHp.minutes} minutes and ${targetName} is immune to ${entry.name} for 1 day, ${after}`;
  }
}

// --- Devour's Intimidation bonus ------------------------------------------------------------------------------------------------------------

/** The flagged effect a Devour leaves on the gau cho rong: `flags[MODULE_ID].devoured = { targetId, expiresAtWorldTime }`; one minute of world time. */
export function devourEffectSource({ name, abilityName, targetId, targetName, now, bonus }) {
  return {
    name: `Effect: ${abilityName} (${targetName})`,
    type: "effect",
    img: "icons/svg/aura.svg",
    system: {
      slug: "effect-devour",
      description: { value: `<p>${name ?? "A creature"} learned the languages ${targetName} knows from its blood and understands and speaks them in a distorted version of its voice. It gets a +${bonus.value} circumstance bonus to Intimidation checks to Demoralize ${targetName} for ${bonus.seconds / 60} minute. The languages are not tracked by the module.</p>` },
      duration: { value: bonus.seconds / 60, unit: "minutes", expiry: null, sustained: false }, // world time: the effect outlives a combat, the flag below is what the Demoralize reads
      rules: [],
      tokenIcon: { show: true },
      traits: { value: [] },
    },
    flags: { [MODULE_ID]: { agentSelfEffect: true, devoured: { targetId, expiresAtWorldTime: now + bonus.seconds, value: bonus.value } } },
  };
}

/** Every embedded effect of `actor` (`itemTypes.effect` Array/Collection live, else `items`); never throws. */
function effectsOf(actor) {
  try {
    const typed = actor?.itemTypes?.effect;
    if (typed && typeof typed[Symbol.iterator] === "function") return Array.from(typed);
    const items = actor?.items;
    if (items && typeof items[Symbol.iterator] === "function") return Array.from(typeof items.values === "function" ? items.values() : items);
  } catch { /* unreadable: no effects */ }
  return [];
}

/**
 * The circumstance bonus `actor` has to a Demoralize against `targetId` right now: the Devour value (2) while an unexpired Devour effect names that creature,
 * else 0. Another creature, an expired effect or an unreadable one gives nothing. Circumstance bonuses do not stack, so the largest counts.
 */
export function devourBonusFor(actor, targetId, now) {
  if (targetId == null || !Number.isFinite(now)) return 0;
  let best = 0;
  for (const e of effectsOf(actor)) {
    const d = e?.flags?.[MODULE_ID]?.devoured;
    if (d && d.targetId === targetId && Number.isFinite(d.expiresAtWorldTime) && now < d.expiresAtWorldTime && Number.isFinite(d.value)) best = Math.max(best, d.value);
  }
  return best;
}

/** The Demoralize modifiers `actor` gets against `target`: `[Modifier]` (one +2 circumstance Intimidation modifier) or [] (no bonus, no Modifier class). */
export function devourModifiers(actor, target, { now = globalThis.game?.time?.worldTime, makeModifier = globalThis.game?.pf2e?.Modifier ? (o) => new globalThis.game.pf2e.Modifier(o) : null } = {}) {
  const value = devourBonusFor(actor, target?.id, now);
  if (!value || typeof makeModifier !== "function") return [];
  try {
    return [makeModifier({ slug: "devour", label: "Devour", modifier: value, type: "circumstance" })];
  } catch {
    return [];
  }
}

// --- the executors --------------------------------------------------------------------------------------------------------------------------

/** The Taste Blood temporary Hit Points: an effect carrying the system's own TempHP rule (it grants them and takes them away when it ends), 10 minutes of world time. */
export function tempHpEffectSource({ name, abilityName, amount, minutes }) {
  return {
    name: `Effect: ${abilityName} (temporary Hit Points)`,
    type: "effect",
    img: "icons/svg/aura.svg",
    system: {
      slug: "effect-taste-blood-temp-hp",
      description: { value: `<p>${name ?? "A creature"} drank blood with ${abilityName}: ${amount} temporary Hit Points for ${minutes} minutes.</p>` },
      duration: { value: minutes, unit: "minutes", expiry: null, sustained: false },
      rules: [{ key: "TempHP", value: amount }],
      tokenIcon: { show: true },
      traits: { value: [] },
    },
    flags: { [MODULE_ID]: { agentSelfEffect: true, followupTempHp: { amount } } },
  };
}

/**
 * Damage from the follow-up's own formula to `target` through the system's damage pipeline. `{ dealt, text, note }`: `dealt` the damage taken
 * (null: unreadable), `text` the card clause, `note` a GM note when it could not be applied. Never throws.
 */
async function dealDamage({ item, target, formula, damageType, label }, deps) {
  const victim = nameOf(target);
  try {
    const roll = await deps.rollDamage(formula, damageType);
    const res = await deps.applyDamage(roll, target, { multiplier: 1 }); // dmg-reaction: dep a follow-up Strike; its Strike seam offers reactions
    const dealt = Number.isFinite(res?.dealt) ? res.dealt : null;
    return { dealt, text: dealt === 0 ? `${victim} takes no ${label} damage (immune)` : `${victim} takes ${formula} ${label} damage` };
  } catch (err) {
    return { dealt: null, text: null, note: `${victim}: ${item.name}'s damage could not be applied (${err?.message ?? err}); apply ${formula} ${label} damage by hand.` };
  }
}

/** Blood Draw: 1d4 bleed damage, 1d6 when the target is an animal. No save. */
async function applyBloodDraw({ item, entry, target }, deps) {
  const { damage } = entry.followup;
  let animal = false;
  try {
    animal = deps.targetHasTrait(target.actor, "animal") === true;
  } catch { /* unreadable: not an animal */ }
  const formula = animal ? damage.animalFormula : damage.formula;
  const res = await dealDamage({ item, target, formula, damageType: damage.type, label: animal ? "bleed (an animal)" : "bleed" }, deps);
  return { performed: true, tone: res.dealt === null || res.dealt > 0 ? "success" : "failure", target: { id: target.id, name: nameOf(target) }, text: res.text ?? `${nameOf(target)} is not damaged`, ...(res.note ? { gmNote: res.note } : {}) };
}

/** Devour: 1d6 persistent bleed damage, and a 1-minute +2 circumstance Demoralize bonus against that creature (a flagged effect on the user). No save. */
async function applyDevour({ combatant, item, entry, target }, deps) {
  const { damage, bonus } = entry.followup;
  const victim = nameOf(target);
  const user = nameOf(combatant);
  const notes = [];
  const parts = [];
  const res = await dealDamage({ item, target, formula: damage.formula, damageType: "persistent,bleed", label: "persistent bleed" }, deps);
  if (res.text) parts.push(res.text);
  if (res.note) notes.push(res.note);
  let ok = false;
  try {
    await deps.createEffect(combatant.actor, devourEffectSource({ name: user, abilityName: item.name, targetId: target.id, targetName: victim, now: deps.now(), bonus }));
    ok = true;
    parts.push(`${user} learns the languages ${victim} knows (a note: languages are not tracked) and gets +${bonus.value} circumstance to Demoralize ${victim} for ${bonus.seconds / 60} minute`);
  } catch (err) {
    notes.push(`${user}: the Devour effect could not be created (${err?.message ?? err}); give it +${bonus.value} circumstance to Demoralize ${victim} for ${bonus.seconds / 60} minute by hand.`);
  }
  return { performed: true, tone: ok || res.dealt === null || res.dealt > 0 ? "success" : "failure", target: { id: target.id, name: victim }, text: parts.join("; "), ...(notes.length ? { gmNote: notes.join("\n") } : {}) };
}

/**
 * Taste Blood: the user drinks (its temporary Hit Points, whatever the target's save), the target's Fortitude save (failure or critical failure: Drained 1)
 * and the 1-day immunity, recorded for every outcome.
 */
async function applyTasteBlood({ combatant, item, entry, target }, deps) {
  const f = entry.followup;
  const victim = nameOf(target);
  const user = nameOf(combatant);
  const notes = [];
  const parts = [];
  const saved = await deps.rollSaveFor(target, f.dc);
  if (!saved) return { performed: false };
  const failed = saved.outcome === "failure" || saved.outcome === "criticalFailure";
  let landed = false;

  // The user's temporary Hit Points: the effect's own TempHP rule grants and ends them; the larger-of write restores a bigger existing amount the rule overwrote.
  const before = Number(combatant.actor?.system?.attributes?.hp?.temp) || 0;
  let made = false;
  try {
    await deps.createEffect(combatant.actor, tempHpEffectSource({ name: user, abilityName: item.name, amount: f.tempHp.amount, minutes: f.tempHp.minutes }));
    made = true;
  } catch (err) {
    notes.push(`${user}: the ${f.tempHp.minutes}-minute temporary Hit Points effect could not be created (${err?.message ?? err}); they will not end on their own.`);
  }
  try {
    await deps.grantTempHp(Math.max(before, f.tempHp.amount));
    landed = true;
    parts.push(`${user} drinks ${victim}'s blood and gains ${f.tempHp.amount} temporary Hit Points for ${f.tempHp.minutes} minutes${made ? "" : " (not timed)"}`);
  } catch (err) {
    notes.push(`${user}: could not apply ${f.tempHp.amount} temporary Hit Points (${err?.message ?? err}); apply them by hand for ${f.tempHp.minutes} minutes.`);
  }

  if (failed) {
    const { slug, value } = f.condition;
    let took = null;
    try {
      took = await deps.applyCondition(target, slug, value);
    } catch (err) {
      console.error(`${MODULE_ID} | #2795: applying ${slug} threw:`, err?.message ?? err);
    }
    if (took === true) { landed = true; parts.push(`${victim} fails the Fortitude save (DC ${f.dc}) and becomes ${cap(slug)} ${value}`); }
    else if (took === false) parts.push(`${victim} fails the Fortitude save (DC ${f.dc}) but is already ${cap(slug)} ${value} or more (not lowered)`);
    else if (took === "negated") parts.push(`${victim} fails the Fortitude save (DC ${f.dc}) and resists the drain`);
    else notes.push(`${victim}: ${cap(slug)} ${value} could not be applied; add it by hand.`);
  } else {
    parts.push(`${victim} succeeds at the Fortitude save (DC ${f.dc})`);
  }

  try {
    await deps.setImmunityUntil(target, f.immuneSeconds);
    parts.push(`${victim} is immune to ${item.name} for 1 day`);
  } catch (err) {
    notes.push(`${victim}: the 1-day immunity to ${item.name} could not be recorded (${err?.message ?? err}); do not use it on ${victim} again for 1 day.`);
  }
  return { performed: true, tone: landed ? "success" : "failure", target: { id: target.id, name: victim }, text: parts.join("; "), ...(notes.length ? { gmNote: notes.join("\n") } : {}) };
}

/**
 * `ctx`: { combatant, item, entry, target }. `deps`: rollDamage(formula, type) -> roll; applyDamage(roll, target, { multiplier }) -> { dealt };
 * targetHasTrait(actor, trait); createEffect(actor, source); now() -> world time (seconds); rollSaveFor(target, dc) -> { outcome } | null (null: nothing spent);
 * applyCondition(target, slug, value) -> true | false | "negated"; grantTempHp(amount) (to the user); setImmunityUntil(target, seconds).
 * Returns `{ performed, text?, tone?, target?, gmNote? }`. Never throws: a failing step is a GM note and the earlier steps stand.
 */
export async function applyLastStrikeFollowup(ctx, deps) {
  try {
    switch (ctx.entry?.followup?.kind) {
      case "bloodDraw": return await applyBloodDraw(ctx, deps);
      case "devour": return await applyDevour(ctx, deps);
      case "tasteBlood": return await applyTasteBlood(ctx, deps);
      default: return { performed: false };
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #2792: ${ctx.item?.name} failed:`, err?.message ?? err);
    return { performed: true, tone: "failure", target: { id: ctx.target?.id, name: nameOf(ctx.target) }, text: `${ctx.item?.name ?? "The ability"} could not be completed`, gmNote: `${nameOf(ctx.target)}: ${ctx.item?.name} could not be completed (${err?.message ?? err}); apply it by hand.` };
  }
}
