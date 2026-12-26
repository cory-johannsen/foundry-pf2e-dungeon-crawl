/**
 * #3377: two abilities whose Requirements accept a willing creature and whose Effect is a card, not a number the module can run:
 *  - the Vargouille's Kiss (pf2e 8.7.2 crown-of-the-kobold-king-bestiary, 3 actions, disease and occult): "Requirements The vargouille is adjacent
 *    to a Paralyzed, Unconscious, or willing humanoid creature. Effect ... the creature must then attempt a saving throw [Fortitude DC 18] or begin
 *    an unsettling transformation into a vargouille ..." The disease itself is the reviewed `vargouilles-kiss` row of data/npc-afflictions.json
 *    (#3562: five 2-hour stages, the sunlight / 3rd-rank light halt, the out-of-combat clock); this ability only decides WHO may be kissed, then hands
 *    the exposure to afflictions.mjs `applyExposure` (which rolls the Fortitude DC 18 save and starts the stage track) through `deps.exposeAffliction`.
 *  - #3698: the Agents of Edgewatch Vargouille (Pathfinder #157) is a second actor in the same pf2e 8.7.2 and a by-name lookup returns IT live. Its "Kiss" is 1 action,
 *    has no @Check and no humanoid or willing clause: "The vargouille kisses an adjacent creature that's asleep, Paralyzed, or Unconscious, exposing it to the vargouille
 *    transformation disease." That is cardKind `expose`: the save, DC and stages are the DISEASE row's (`vargouille-transformation`, the passive "Vargouille Transformation"
 *    item), so the entry carries no save or dc. A sleeping creature is Unconscious in PF2e (no separate "asleep" condition): a creature merely narrated as asleep is not detectable.
 *  - the Xill's Implant (pf2e 8.7.2 pathfinder-bestiary-2, 2 actions, manipulate): "Requirements The xill is adjacent to an Unconscious, willing, or
 *    Paralyzed creature. Effect The xill implants xill eggs in the creature's flesh." #3672: the Xill's own "Xill Eggs" disease item is the reviewed
 *    `xill-eggs` row of data/npc-afflictions.json (the save, stages and bleed), so this is cardKind `implant` with an `exposure`, handed to `applyExposure` through
 *    `deps.exposeAffliction` like the Kiss; the card's gmNote is the cure (a 10-minute operation, the GM's). A throwing exposure is a fallback GM note. An AI-tuning guard keeps the AI from implanting the same creature every turn (a one-day window per target).
 *
 *  - the Knight's and the Hellknight Field-Maralictor's Warding Shift (pf2e 8.7.2 pathfinder-npc-core and hellbreakers-bestiary, 1 action): "Requirements
 *    The knight is adjacent to a willing ally. Effect The knight moves an adjacent willing ally 5 feet in any direction and can Step into the space the
 *    ally vacated." Its targets are the user's ALLIES (the offer's pool is the user's side, not its opponents): an ally on the user's own side counts as
 *    willing (the AI plays it), a player character on its side needs `isWilling`. #3671: it executes: `deps.forcedCell(user, ally)` (forced-move-single.mjs's
 *    `chooseForcedCell`, bound to the scene) names the legal 5-foot destination, `deps.moveCreatureTo` moves the ally, and `deps.shouldStep` (`stepInto`)
 *    decides whether the user Steps into the square the ally left. No legal destination, no offer; a failing write is a GM note (`card.gmNote`).
 *
 * Entries of #2023's grab-save table (data/npc-grab-save-abilities.json, ability `willingCard`, told apart by `cardKind`), pinned by `descriptionHash`.
 * The PURE part npc-grab-save.mjs delegates to (validator, matcher, offer rule, summary) and the executor `applyWillingCard` npc-grab-save-apply.mjs
 * delegates to. Shaped like bore-into-brain.mjs. No Foundry and no dungeon-combat imports; every Foundry step is injected (`deps`).
 *
 * "Willing" is the GM-set flag `isWilling` (#3244), never asked of a player mid-turn. A target must be adjacent (footprint aware, injected).
 */
import { isWilling } from "./willing-signal.mjs"; // #3244
import { troopHasCondition } from "./troop-segments.mjs"; // #3480

export const CARD_ABILITY = "willingCard";
export const CARD_KINDS = Object.freeze(["vargouilleKiss", "expose", "implant", "wardingShift"]);
export const CARD_STATES = Object.freeze(["paralyzed", "unconscious", "willing"]);
const MODULE_ID = "pf2e-dungeon-crawl";
const IMPLANT_WINDOW_SECONDS = 86400;

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const FIELDS = ["key", "ability", "name", "descriptionHash", "cardKind", "states", "targetTraits", "save", "dc", "exposure", "card", "variant", "limitations", "reviewer", "fixture"];
const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "a creature";
const safe = (fn, ...args) => {
  try {
    return typeof fn === "function" ? fn(...args) : undefined;
  } catch {
    return undefined;
  }
};
const list = (v) => (Array.isArray(v) ? v : []);

/** The problems of one willingCard entry (empty when valid). */
export function cardProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  for (const k of Object.keys(e)) if (!FIELDS.includes(k)) p.push(`entry: unknown field ${JSON.stringify(k)}`);
  if (!/^grab-save\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be grab-save|<slug>");
  if (e.ability !== CARD_ABILITY) p.push(`ability must be ${CARD_ABILITY}`);
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!CARD_KINDS.includes(e.cardKind)) p.push(`cardKind must be one of ${CARD_KINDS.join("/")}`);
  if (e.cardKind === "wardingShift") {
    if (e.states !== undefined) p.push("a wardingShift entry has no states (its targets are the user's willing allies)");
  } else if (!(Array.isArray(e.states) && e.states.length > 0 && new Set(e.states).size === e.states.length && e.states.every((s) => CARD_STATES.includes(s)))) p.push(`states must be a non-empty list of ${CARD_STATES.join("/")}`);
  else if (e.cardKind === "expose" && e.states.includes("willing")) p.push("an expose entry's states are conditions only: its text has no willing clause");
  if (e.targetTraits !== undefined && !(Array.isArray(e.targetTraits) && e.targetTraits.every((t) => /^[a-z][a-z-]*$/.test(String(t))))) p.push("targetTraits must be an array of trait slugs");
  if (e.cardKind === "vargouilleKiss") {
    if (e.save !== "fortitude") p.push("a vargouilleKiss entry's save must be fortitude");
    if (!posInt(e.dc)) p.push("a vargouilleKiss entry's dc must be a positive integer");
    const x = e.exposure;
    if (!isObj(x) || !isStr(x.affliction) || !/^[a-z0-9-]+$/.test(String(x.slug)) || Object.keys(x).some((k) => !["affliction", "slug"].includes(k))) p.push("a vargouilleKiss entry needs exposure: { affliction, slug }");
    if (e.card !== undefined) p.push("a vargouilleKiss entry has no card");
  } else if (e.cardKind === "expose") {
    // #3698: the disease row owns the save, DC and stages; this entry only decides who may be exposed.
    for (const k of ["save", "dc", "card"]) if (e[k] !== undefined) p.push(`an expose entry has no ${k}`);
    const x = e.exposure;
    if (!isObj(x) || !isStr(x.affliction) || !/^[a-z0-9-]+$/.test(String(x.slug)) || Object.keys(x).some((k) => !["affliction", "slug"].includes(k))) p.push("an expose entry needs exposure: { affliction, slug }");
  } else if (e.cardKind === "implant" || e.cardKind === "wardingShift") {
    for (const k of e.cardKind === "implant" ? ["save", "dc"] : ["save", "dc", "exposure"]) if (e[k] !== undefined) p.push(`${e.cardKind} entry has no ${k}`);
    if (e.cardKind === "implant") {
      // #3672: the Xill Eggs disease row owns the save, DC and stages; the card is the note around the exposure.
      const x = e.exposure;
      if (!isObj(x) || !isStr(x.affliction) || !/^[a-z0-9-]+$/.test(String(x.slug)) || Object.keys(x).some((k) => !["affliction", "slug"].includes(k))) p.push("an implant entry needs exposure: { affliction, slug }");
    }
    const c = e.card;
    if (!isObj(c) || !isStr(c.text) || !isStr(c.gmNote) || Object.keys(c).some((k) => !["text", "gmNote"].includes(k))) p.push(`${e.cardKind} entry needs card: { text, gmNote }`);
    if (e.cardKind === "wardingShift" && e.targetTraits !== undefined) p.push("a wardingShift entry has no targetTraits");
  }
  const v = e.variant;
  if (!isObj(v) || !Number.isInteger(v.cost) || v.cost < 1 || v.cost > 3 || Object.keys(v).some((k) => k !== "cost")) p.push("variant must be { cost: 1-3 }");
  if (e.limitations !== undefined && !(Array.isArray(e.limitations) && e.limitations.every(isStr))) p.push("limitations must be an array of non-empty strings");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const fx = e.fixture;
  if (!isObj(fx) || fx.name !== e.name || fx.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/**
 * True when `item` is the item `entry` pins (name and hash checked by the caller): its action cost is the entry's, and its `@Check` is the entry's
 * Fortitude DC for the Kiss, or it has none (and no damage) for Implant.
 */
export function cardMatches(item, entry) {
  if (!entry || !CARD_KINDS.includes(entry.cardKind)) return false;
  const html = String(item?.system?.description?.value ?? "");
  if (item?.system?.actions?.value !== entry.variant?.cost) return false; // the action cost is part of what was reviewed
  if (/@Damage\[/.test(html)) return false;
  const checks = [...html.matchAll(/@Check\[([^\]]+)\]/g)].map((m) => m[1].split("|"));
  if (entry.cardKind === "implant" || entry.cardKind === "wardingShift" || entry.cardKind === "expose") return checks.length === 0; // expose: the save is the disease row's, never in the item
  if (checks.length !== 1) return false;
  const [type, ...opts] = checks[0];
  return type === entry.save && opts.includes(`dc:${entry.dc}`) && !opts.includes("basic");
}

/** Whether `actor` carries a marker of the affliction `slug` (the module's own record flag on an effect item). Unreadable: false. */
function afflictedWith(actor, slug) {
  try {
    return Array.from(actor?.itemTypes?.effect ?? []).some((e) => e?.flags?.[MODULE_ID]?.affliction?.slug === slug);
  } catch {
    return false;
  }
}

/** Warding Shift's "willing ally": a creature on the user's side counts as willing (the AI plays it); a player character on its side needs the GM's willing flag. */
const allyRuleHolds = (target) => (target.actor.type === "character" ? isWilling(target.actor) : true);

/** Whether `actor` is in one of the entry's legal states: Paralyzed, Unconscious, or willing (`isWilling`). */
function inLegalState(actor, entry, hasCondition) {
  return entry.states.some((state) => (state === "willing" ? isWilling(actor) : safe(hasCondition, actor, state) === true));
}

/**
 * The creatures `combatant` can use the card ability `entry` on right now (Warding Shift: its adjacent willing allies, `pool` being the user's side): adjacent, in a legal state (Paralyzed, Unconscious or willing, as the entry's
 * `states` say), carrying every trait the entry names (humanoid for the Kiss), and, for the Kiss, not already carrying its disease; for Implant, not
 * within its one-day window. `pool` is the user's opponents. `deps`: `hasCondition(actor, slug)`, `adjacent(combatant, target)`,
 * `targetHasTrait(actor, slug)`, `isImmune(combatant, target)` (Implant's window). A missing or throwing reader fails closed.
 */
export function cardTargets({ combatant, entry, pool, deps }) {
  if (!entry || !combatant || !Array.isArray(pool) || !deps || !CARD_KINDS.includes(entry.cardKind)) return [];
  return pool.filter((target) => {
    if (!target?.actor || target.isDefeated || target.id === combatant.id) return false;
    if (entry.cardKind === "wardingShift") return allyRuleHolds(target) && safe(deps.adjacent, combatant, target) === true && !!safe(deps.forcedCell, combatant, target); // #3671: a legal destination, or no offer
    if (!inLegalState(target.actor, entry, deps.hasCondition)) return false;
    if (!list(entry.targetTraits).every((t) => safe(deps.targetHasTrait, target.actor, t) === true)) return false;
    if ((entry.cardKind === "vargouilleKiss" || entry.cardKind === "expose" || entry.cardKind === "implant") && afflictedWith(target.actor, entry.exposure.slug)) return false;
    if (entry.cardKind === "implant" && safe(deps.isImmune, combatant, target) !== false) return false; // AI tuning: not the same creature every turn; unreadable fails closed
    return safe(deps.adjacent, combatant, target) === true;
  });
}

/** The one-line summary the reasoning model sees for an offered card ability. */
export function describeCardOffer(entry, targetName) {
  const states = (entry.states ?? []).join(", ").replace(/, ([^,]*)$/, " or $1");
  if (entry.cardKind === "vargouilleKiss") return `${targetName} (an adjacent ${list(entry.targetTraits).join(" ")} that is ${states}): Fortitude DC ${entry.dc} or it begins the transformation into a vargouille (${entry.exposure.affliction}: five 2-hour stages, halted in sunlight)`;
  if (entry.cardKind === "expose") return `${targetName} (an adjacent creature that is ${states}): exposed to ${entry.exposure.affliction} (the disease's own save and stages)`;
  if (entry.cardKind === "wardingShift") return `${targetName} (an adjacent willing ally): the user ${entry.card.text}`;
  return `${targetName} (adjacent and ${states}): the user ${entry.card.text}, exposing it to ${entry.exposure.affliction} (the disease's own save and stages)`;
}

/** One scripted placement through `deps.moveCreatureTo(token, cell)`: true when it landed, false when it said no or threw. */
async function placed(deps, token, cell) {
  try {
    return (await deps.moveCreatureTo(token, cell)) === true;
  } catch {
    return false;
  }
}

/**
 * #3671: Warding Shift. The destination is re-read now (`deps.forcedCell(user, ally)`: `{ from, cell, direction }`, null when none is legal: nothing is
 * spent). The ally moves 5 feet; only when it did, the user Steps into the square it left unless `deps.shouldStep(user, from, ally)` says that would worsen its
 * exposure. A move that fails is a GM note naming it (the action was taken). Neither move runs a reaction: nothing here calls the move-reaction path.
 */
async function applyWardingShift(ctx, deps, base) {
  const { combatant, target, entry } = ctx;
  const victim = nameOf(target);
  const user = nameOf(combatant);
  const choice = safe(deps.forcedCell, combatant, target);
  if (!choice?.cell || !choice.from) return { performed: false };
  if (!(await placed(deps, target.token, choice.cell))) {
    return { performed: true, tone: "failure", ...base, text: `${user} uses Warding Shift on ${victim}`, gmNote: `${victim} could not be moved; ${entry.card.gmNote}` };
  }
  const step = safe(deps.shouldStep, combatant, choice.from, target) === true;
  if (step && !(await placed(deps, combatant.token, choice.from))) {
    return { performed: true, tone: "failure", ...base, text: `${user} moves ${victim} 5 ft ${choice.direction}`, gmNote: `${user} could not Step into the space ${victim} left; Step it there by hand.` };
  }
  return { performed: true, tone: "success", ...base, text: `${user} moves ${victim} 5 ft ${choice.direction} and ${step ? "Steps into the space it left" : "stays put"}` };
}

/**
 * Runs the card ability against `ctx.target`. `ctx`: { combatant, item, entry, target }. `deps`: exposeAffliction(target, affliction) -> string (the
 * Kiss: afflictions.mjs applyExposure through the module's affliction deps; it rolls the save and starts the stage track), setImmunityUntil(target,
 * seconds) (Implant's window). Returns `{ performed, text?, tone?, target?, gmNote? }`. Never throws: a failing step is a GM note (the action is
 * spent: it was taken). The target must still qualify (re-read now).
 */
export async function applyWillingCard(ctx, deps) {
  const { combatant, item, entry, target } = ctx;
  const victim = nameOf(target);
  const user = nameOf(combatant);
  const base = { target: { id: target?.id, name: victim } };
  if (!target?.actor || target.isDefeated) return { performed: false };
  const stateOk = entry.cardKind === "wardingShift" ? allyRuleHolds(target) : entry.states.some((state) => (state === "willing" ? isWilling(target.actor) : troopHasCondition(target.actor, state)));
  if (!stateOk) return { performed: false };
  if (entry.cardKind === "wardingShift") return applyWardingShift(ctx, deps, base);
  if (entry.cardKind === "vargouilleKiss" || entry.cardKind === "expose") {
    try {
      const result = await deps.exposeAffliction(target, entry.exposure.affliction);
      return { performed: true, tone: "success", ...base, text: `${user} kisses ${victim}: ${result}` };
    } catch (err) {
      return { performed: true, tone: "failure", ...base, text: `${user} kisses ${victim}`, gmNote: `${victim}: the ${entry.exposure.affliction} exposure could not be applied (${err?.message ?? err}); roll ${entry.cardKind === "expose" ? "the disease's saving throw" : `the Fortitude DC ${entry.dc} save`} and apply the disease by hand.` };
    }
  }
  const notes = [];
  let result;
  try {
    result = await deps.exposeAffliction(target, entry.exposure.affliction);
    notes.push(entry.card.gmNote);
  } catch (err) {
    notes.push(`${victim}: the ${entry.exposure.affliction} exposure could not be applied (${err?.message ?? err}); roll the disease's saving throw (see the item) and track its stages by hand. ${entry.card.gmNote}`);
  }
  try {
    await deps.setImmunityUntil(target, IMPLANT_WINDOW_SECONDS);
  } catch (err) {
    notes.push(`${victim}: the one-day window could not be recorded (${err?.message ?? err}); do not implant ${victim} again for a day.`);
  }
  const exposed = result !== undefined;
  return { performed: true, tone: exposed ? "success" : "failure", ...base, text: `${user} ${entry.card.text} (${victim})${exposed ? `: ${result}` : ""}`, gmNote: notes.join("\n") };
}
