/**
 * #3600: two abilities that make a bleeding creature take its persistent bleed damage immediately, hosted in #2023's grab-save table (data/npc-grab-save-abilities.json,
 * ability `persistentSiphon`, told apart by `siphonKind`), each pinned by `descriptionHash`:
 *  - the Bloodlash Bush's Blood Siphon (pf2e 8.7.2 fall-of-plaguestone, 2 actions): "siphon the blood from a victim up to 20 feet away with persistent bleed damage,
 *    causing the victim to immediately take that amount of bleed damage (basic Reflex DC 17). The bush regains an amount of Hit Points equal to double the damage
 *    dealt." Not a tick: the amount is the victim's persistent bleed roll, taken through a basic Reflex save.
 *  - the Hārakasura's Wound Thief (Monster Core 2, 1 action, divine): "touches an adjacent creature that is taking persistent bleed damage. If [it] has the holy trait, it ends
 *    the persistent bleed effect immediately and restores 2d6 Hit Points to the target ... If [it] has the unholy trait, it causes the target to immediately take damage equal to
 *    its persistent bleed value, and the hārakasura gains temporary Hit Points equal to the damage taken until the start of its next turn." Only the unholy branch is modelled
 *    (an AI-opponent's target is an enemy; the holy branch heals one), so the ability is offered to an unholy hārakasura only.
 * The PURE part npc-grab-save.mjs delegates to (validator, matcher, target rule, offer line) and the executor npc-grab-save-apply.mjs delegates to. Shaped like
 * bore-into-brain.mjs; every Foundry step is injected (`deps`). The damage is persistent-now.mjs (#3600): the system's own tick for Wound Thief, a fixed-amount
 * evaluated persistent roll for Blood Siphon.
 */
import { takingPersistent } from "./tissue-siphon.mjs"; // the persistent-condition reader (one implementation)

export const PERSISTENT_SIPHON_ABILITY = "persistentSiphon";
export const SIPHON_KINDS = Object.freeze(["bloodSiphon", "woundThief"]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const FIELDS = ["key", "ability", "name", "descriptionHash", "siphonKind", "persistentType", "save", "dc", "rangeFeet", "healMultiplier", "userTrait", "variant", "limitations", "reviewer", "fixture"];
const MODULE_ID = "pf2e-dungeon-crawl";
const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "a creature";
const safe = (fn, ...args) => {
  try {
    return typeof fn === "function" ? fn(...args) : undefined;
  } catch {
    return undefined;
  }
};

/** The basic-save damage multiplier: critical failure doubles, failure is full, success halves, critical success none. */
const basicMultiplier = (outcome) => ({ criticalFailure: 2, failure: 1, success: 0.5 })[outcome] ?? 0;

/** Whether `actor` has trait `slug` (live: a Set at `actor.traits`; compendium or fixture: an Array at `system.traits.value`). Unreadable: false. */
function hasTrait(actor, slug) {
  try {
    if (actor?.traits && typeof actor.traits.has === "function") return actor.traits.has(slug);
    return Array.from(actor?.system?.traits?.value ?? []).includes(slug);
  } catch {
    return false;
  }
}

/** The problems of one persistentSiphon entry (empty when valid). */
export function siphonProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  for (const k of Object.keys(e)) if (!FIELDS.includes(k)) p.push(`entry: unknown field ${JSON.stringify(k)}`);
  if (!/^grab-save\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be grab-save|<slug>");
  if (e.ability !== PERSISTENT_SIPHON_ABILITY) p.push(`ability must be ${PERSISTENT_SIPHON_ABILITY}`);
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!SIPHON_KINDS.includes(e.siphonKind)) p.push(`siphonKind must be one of ${SIPHON_KINDS.join("/")}`);
  if (!isStr(e.persistentType)) p.push("persistentType required");
  if (e.siphonKind === "bloodSiphon") {
    if (e.save !== "reflex") p.push("a bloodSiphon entry's save must be reflex");
    if (!posInt(e.dc)) p.push("a bloodSiphon entry's dc must be a positive integer");
    if (!posInt(e.rangeFeet)) p.push("a bloodSiphon entry needs rangeFeet");
    if (!posInt(e.healMultiplier)) p.push("a bloodSiphon entry needs healMultiplier");
    if (e.userTrait !== undefined) p.push("a bloodSiphon entry has no userTrait");
  } else if (e.siphonKind === "woundThief") {
    for (const k of ["save", "dc", "rangeFeet", "healMultiplier"]) if (e[k] !== undefined) p.push(`a woundThief entry has no ${k}`);
    if (typeof e.userTrait !== "string" || !/^[a-z][a-z-]*$/.test(e.userTrait)) p.push("a woundThief entry needs userTrait (the trait the user must have)");
  }
  const v = e.variant;
  if (!isObj(v) || !Number.isInteger(v.cost) || v.cost < 1 || v.cost > 3 || Object.keys(v).some((k) => k !== "cost")) p.push("variant must be { cost: 1-3 }");
  if (e.limitations !== undefined && !(Array.isArray(e.limitations) && e.limitations.every(isStr))) p.push("limitations must be an array of non-empty strings");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const fx = e.fixture;
  if (!isObj(fx) || fx.name !== e.name || fx.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** True when `item` is the item `entry` pins (name and hash checked by the caller): its action cost is the entry's; Blood Siphon's one `@Check` is the entry's basic Reflex DC; Wound Thief has none; neither has `@Damage`. */
export function siphonMatches(item, entry) {
  if (!entry || !SIPHON_KINDS.includes(entry.siphonKind)) return false;
  const html = String(item?.system?.description?.value ?? "");
  if (item?.system?.actions?.value !== entry.variant?.cost || /@Damage\[/.test(html)) return false;
  const checks = [...html.matchAll(/@Check\[([^\]]+)\]/g)].map((m) => m[1].split("|"));
  if (entry.siphonKind === "woundThief") return checks.length === 0;
  if (checks.length !== 1) return false;
  const [type, ...opts] = checks[0];
  return type === entry.save && opts.includes(`dc:${entry.dc}`) && opts.includes("basic");
}

/**
 * The creatures `combatant` can siphon right now: taking persistent damage of the entry's type; Blood Siphon: within `rangeFeet` with line of sight; Wound Thief: adjacent,
 * and only for a user with the entry's `userTrait` (unholy). `pool` is the user's opponents. `deps`: `withinFeet(combatant, target, feet)`, `lineOfSight(combatant, target)`,
 * `adjacent(combatant, target)`. A missing or throwing reader fails closed.
 */
export function siphonTargets({ combatant, entry, pool, deps }) {
  if (!entry || !combatant || !Array.isArray(pool) || !deps || !SIPHON_KINDS.includes(entry.siphonKind)) return [];
  if (entry.siphonKind === "woundThief" && !hasTrait(combatant.actor, entry.userTrait)) return [];
  return pool.filter((target) => {
    if (!target?.actor || target.isDefeated || target.id === combatant.id) return false;
    if (!takingPersistent(target.actor, entry.persistentType)) return false;
    if (entry.siphonKind === "woundThief") return safe(deps.adjacent, combatant, target) === true;
    return safe(deps.withinFeet, combatant, target, entry.rangeFeet) === true && safe(deps.lineOfSight, combatant, target) === true;
  });
}

/** The one-line summary the reasoning model sees for an offered siphon. */
export function describeSiphonOffer(entry, targetName) {
  if (entry.siphonKind === "bloodSiphon") return `${targetName} (taking persistent ${entry.persistentType} damage, within ${entry.rangeFeet} feet): basic Reflex DC ${entry.dc}, it takes its persistent ${entry.persistentType} amount at once and the user regains ${entry.healMultiplier} times the damage dealt`;
  return `${targetName} (adjacent, taking persistent ${entry.persistentType} damage): it takes its persistent ${entry.persistentType} damage now and the user gains that many temporary Hit Points until the start of its next turn`;
}

/** The Wound Thief temporary Hit Points: an effect carrying the system's own TempHP rule (it grants them and takes them away when it ends), until the start of the user's next turn. */
export function woundThiefEffectSource({ name, abilityName, amount }) {
  return {
    name: `Effect: ${abilityName} (temporary Hit Points)`,
    type: "effect",
    img: "icons/svg/aura.svg",
    system: {
      slug: "effect-wound-thief-temp-hp",
      description: { value: `<p>${name ?? "A creature"} took ${amount} damage with ${abilityName}: ${amount} temporary Hit Points until the start of its next turn.</p>` },
      duration: { value: 1, unit: "rounds", expiry: "turn-start", sustained: false },
      rules: [{ key: "TempHP", value: amount }],
      tokenIcon: { show: true },
      traits: { value: [] },
    },
    flags: { [MODULE_ID]: { agentSelfEffect: true, endsWithCombat: true, woundThiefTempHp: { amount } } },
  };
}

async function applyBloodSiphon(ctx, deps) {
  const { combatant, item, entry, target } = ctx;
  const victim = nameOf(target);
  const base = { target: { id: target.id, name: victim } };
  if (!takingPersistent(target.actor, entry.persistentType)) return { performed: false };
  const amount = Number(deps.persistentAmount(target, entry.persistentType)) || 0;
  if (!(amount > 0)) return { performed: false };
  const saved = await deps.rollSave(entry.dc, { save: entry.save, traits: [...(item?.system?.traits?.value ?? [])], rollOptions: [] });
  if (!saved) return { performed: false };
  const multiplier = basicMultiplier(saved.outcome);
  const parts = [`${victim} makes the basic Reflex DC ${entry.dc} save (${saved.outcome})`];
  const notes = [];
  if (multiplier === 0) return { performed: true, tone: "failure", ...base, text: `${parts[0]}; takes no damage` };
  let dealt = null;
  try {
    const res = await deps.applyPersistentAmount(target, { type: entry.persistentType, amount, multiplier });
    dealt = Number.isFinite(res?.taken) ? res.taken : null;
    parts.push(`${victim} takes ${dealt ?? amount * multiplier} ${entry.persistentType} damage at once${multiplier === 2 ? " (doubled)" : multiplier === 0.5 ? " (halved)" : ""}`);
  } catch (err) {
    notes.push(`${victim}: ${item.name}'s damage could not be applied (${err?.message ?? err}); apply ${amount * multiplier} ${entry.persistentType} damage by hand.`);
  }
  if (dealt === null) {
    if (!notes.length) notes.push(`${victim}: the damage ${item.name} dealt could not be read; ${nameOf(combatant)} regains double of it by hand.`);
  } else if (dealt > 0) {
    const hp = combatant.actor?.system?.attributes?.hp ?? {};
    const room = typeof hp.value === "number" && typeof hp.max === "number" ? Math.max(0, hp.max - hp.value) : null;
    const want = dealt * entry.healMultiplier;
    if (room === null) notes.push(`${nameOf(combatant)}: its HP could not be read; apply ${want} HP of healing by hand.`);
    else if (Math.min(want, room) > 0) {
      try {
        const healed = await deps.heal(Math.min(want, room));
        if (healed?.performed) parts.push(`${nameOf(combatant)} regains ${healed.healed ?? Math.min(want, room)} HP`);
        else notes.push(`${nameOf(combatant)}: could not apply ${item.name}'s healing; apply ${Math.min(want, room)} HP by hand.`);
      } catch (err) {
        notes.push(`${nameOf(combatant)}: healing failed (${err?.message ?? err}); apply ${Math.min(want, room)} HP by hand.`);
      }
    }
  }
  return { performed: true, tone: dealt > 0 ? "success" : "failure", ...base, text: parts.join("; "), ...(notes.length ? { gmNote: notes.join("\n") } : {}) };
}

async function applyWoundThief(ctx, deps) {
  const { combatant, item, entry, target } = ctx;
  const victim = nameOf(target);
  const user = nameOf(combatant);
  const base = { target: { id: target.id, name: victim } };
  if (!hasTrait(combatant.actor, entry.userTrait) || !takingPersistent(target.actor, entry.persistentType)) return { performed: false };
  const notes = [];
  let now = null;
  try {
    now = await deps.applyPersistentNow(target, { types: [entry.persistentType] });
  } catch (err) {
    notes.push(`${victim}: ${item.name}'s persistent damage could not be applied (${err?.message ?? err}); apply it by hand.`);
  }
  const total = now?.total ?? 0;
  const parts = [];
  if (now?.ticks?.length) parts.push(`${victim} takes its persistent ${entry.persistentType} damage now (${total})`);
  else if (!notes.length) notes.push(`${victim}: ${item.name}'s persistent damage could not be applied; apply it by hand.`);
  if (total > 0) {
    let made = false;
    try {
      await deps.createEffect(combatant.actor, woundThiefEffectSource({ name: user, abilityName: item.name, amount: total }));
      made = true;
    } catch (err) {
      notes.push(`${user}: the temporary Hit Points effect could not be created (${err?.message ?? err}); they will not end on their own.`);
    }
    try {
      await deps.grantTempHp(total);
      parts.push(`${user} gains ${total} temporary Hit Points until the start of its next turn${made ? "" : " (not timed)"}`);
    } catch (err) {
      notes.push(`${user}: could not apply ${total} temporary Hit Points (${err?.message ?? err}); apply them by hand until the start of its next turn.`);
    }
  }
  return { performed: true, tone: total > 0 ? "success" : "failure", ...base, text: parts.join("; ") || `${user} touches ${victim}`, ...(notes.length ? { gmNote: notes.join("\n") } : {}) };
}

/**
 * Runs the siphon against `ctx.target`. `ctx`: { combatant, item, entry, target }. `deps`: Blood Siphon: persistentAmount(target, type) -> number, rollSave(dc, { save, traits, rollOptions }),
 * applyPersistentAmount(target, { type, amount, multiplier }) -> { taken }, heal(amount) -> { performed, healed }; Wound Thief: applyPersistentNow(target, { types }) -> { ticks, total },
 * createEffect(actor, source), grantTempHp(amount). Returns `{ performed, text?, tone?, target?, gmNote? }`. Never throws; the target must still qualify (re-read now).
 */
export async function applyPersistentSiphon(ctx, deps) {
  if (!ctx?.target?.actor || ctx.target.isDefeated) return { performed: false };
  try {
    return ctx.entry.siphonKind === "bloodSiphon" ? await applyBloodSiphon(ctx, deps) : await applyWoundThief(ctx, deps);
  } catch (err) {
    console.error(`${MODULE_ID} | #3600: ${ctx.item?.name} failed:`, err?.message ?? err);
    return { performed: true, tone: "failure", target: { id: ctx.target.id, name: nameOf(ctx.target) }, text: `${ctx.item?.name ?? "The ability"} could not be completed`, gmNote: `${nameOf(ctx.target)}: ${ctx.item?.name ?? "the ability"} failed (${err?.message ?? err}); resolve it by hand.` };
  }
}
