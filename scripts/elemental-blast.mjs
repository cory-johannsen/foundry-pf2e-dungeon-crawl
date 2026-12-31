/**
 * #2494: Elemental Blast as an AI action: the ranking (pure), the vocabulary entries and the executor. The system's own
 * `game.pf2e.ElementalBlast` class (verified live: a function; configs shape read by the ops-verifier) does the attack and the
 * damage roll and posts the cards; this module chooses the blast, sets the user's target around the calls (the class reads
 * `game.user.targets.first()`), and applies the rolled damage through the module's own damage seam.
 *
 * PF2e text (Elemental Blast, pf2e 8.7.2 pack): "Choose one of your kinetic elements and a damage type listed for that element,
 * then make a melee or ranged impulse attack against the AC of one creature. Add your Strength modifier to the damage roll for a
 * melee Elemental Blast. If you make a 2-action Elemental Blast, you gain a status bonus to the damage roll equal to your
 * Constitution modifier." Critical Success: "The target takes double damage." Success: "The target takes full damage."
 * Channel Elements puts the kinetic aura up (#1120); no blast is offered without it ("No kinetic gate").
 *
 * FAIL-CLOSED: an unreadable or not-ready config, a throwing factory, a missing handle or a missing aura offers nothing and never
 * throws into the turn. Never imports dungeon-combat.mjs (the defeat and own-event steps arrive through `deps`).
 */
import { nearestSquares } from "./troop-reach.mjs"; // #4441
import { kineticState } from "./kinetic-state.mjs";
import { featGatingTraits, pf2eDistanceFeet } from "./combat-leaves.mjs";
import { getAgentTurnState } from "./combat-leaves-2.mjs";
import { applyDamageWithProtection } from "./combat-leaves-3.mjs";
import { beginDamageBy } from "./combat-primitives.mjs";
import { abortOwnDamage, applyTrackedDamage, withOwnDamage } from "./npc-own-event.mjs";
import { withDialogsSuppressed, DEGREE_OUTCOMES } from "./trap-combat.mjs";
import { withModuleRoll } from "./module-roll-marker.mjs";
import { applyBlastReactions } from "./blast-reactions.mjs"; // #2919
import { blastFlatCheckMisses, withBlastCover, blastFakeOutExtras, withBlastAssist, blastCounterStrikes, blastShieldBlock } from "./blast-attack-parity.mjs"; // #3011

const MODULE_ID = "pf2e-dungeon-crawl";
const TAG = `${MODULE_ID} | #2494:`;

// AI tuning, dispatcher-accepted; adjustable: the vocabulary cap (not rules text)
// so a four-element kineticist does not flood the prompt.
import { vocabularyCap } from "./vocabulary-caps.mjs"; // #3082
export const ELEMENTAL_BLAST_VOCABULARY_CAP = 8;

// AI tuning, dispatcher-accepted; adjustable: the damage-type preference order
// (not rules text): weak, then neutral, then resisted, then immune.
const STANDING_RANK = { weak: 0, neutral: 1, resisted: 2, immune: 3 };

// PF2e RAW (Player Core, damage types): physical damage is bludgeoning, piercing and slashing; energy damage is acid, cold,
// electricity, fire, force, sonic, vitality and void. An IWR entry of "physical" or "energy" covers those types.
const GROUPS = { physical: ["bludgeoning", "piercing", "slashing"], energy: ["acid", "cold", "electricity", "fire", "force", "sonic", "vitality", "void"] };
const entriesOf = (v) => (v instanceof Set ? [...v] : Array.isArray(v) ? v : []);
const typeOf = (e) => (typeof e === "string" ? e : e?.type);
const has = (v, damageType) => entriesOf(v).some((e) => { const t = typeOf(e); return t === damageType || GROUPS[t]?.includes(damageType) === true; });

// Verified live (read by the ops-verifier, v0.134.289): `attributes.weaknesses/resistances/immunities` are Arrays of
// Weakness/Resistance/Immunity class instances with `type`, `exceptions`, `definition`, `source`, `value`, `doubleVs`
// (and a large `typeLabels` map). A Set is accepted for older shapes, `system.attributes` for compendium-shaped actors.
export function damageTypeStanding(targetActor, damageType) {
  const a = targetActor?.attributes ?? targetActor?.system?.attributes;
  if (!a || !damageType) return "neutral";
  if (has(a.immunities, damageType)) return "immune";
  if (has(a.weaknesses, damageType)) return "weak";
  if (has(a.resistances, damageType)) return "resisted";
  return "neutral";
}

// blasts: { element, damageType, dieFaces, melee, cost, rangeFeet, standing }.
// Order: standing, larger die, ranged first unless adjacent (melee first then),
// the 2-action blast first only when exactly 2 actions remain. Stable.
export function rankBlasts(blasts, { adjacent = false, actionsRemaining = 3 } = {}) {
  const key = (x) => [
    STANDING_RANK[x.standing] ?? STANDING_RANK.neutral,
    -(x.dieFaces ?? 0),
    (x.melee ? 1 : 0) * ((x.adjacent ?? adjacent) ? -1 : 1), // a blast may carry its own target's adjacency
    actionsRemaining === 2 ? -(x.cost ?? 1) : (x.cost ?? 1),
  ];
  return blasts
    .map((x, i) => ({ x, i, k: key(x) }))
    .sort((p, q) => {
      for (let n = 0; n < p.k.length; n++) if (p.k[n] !== q.k[n]) return p.k[n] - q.k[n];
      return p.i - q.i;
    })
    .map((p) => p.x);
}

export const dtValue = (d) => (typeof d === "string" ? d : d?.value);
export const rangeMax = (r) => (Number.isFinite(r) ? r : Number.isFinite(r?.max) ? r.max : null);
const finite = (n) => (Number.isFinite(n) ? n : null);

/** `new game.pf2e.ElementalBlast(actor)` (the handle is verified live as a function); null when there is none. */
export function defaultMakeBlast(actor) {
  const C = globalThis.game?.pf2e?.ElementalBlast;
  return typeof C === "function" ? new C(actor) : null;
}

/**
 * #3391: the blast entries as if the kinetic aura were up, each carrying the `auraActive` requirement, for Channel Elements' unlock check
 * (computeKineticAuraEntries): Channel Elements is the only way the aura returns after an overflow impulse, and an Elemental Blast is the main
 * thing it brings back. Never throws; [] with no system class or nothing in range.
 */
export function blastUnlockEntries(actor, opponents, turnState, gridDistanceFt, deps = {}) {
  return blastEntries(actor, opponents, turnState, gridDistanceFt, { ...deps, assumeAura: true }).map((e) => ({ ...e, requires: [{ type: "auraActive" }] }));
}

/** The ready configs of `blast` (an Array of `{ element, ready, dieFaces, range, damageTypes }`), or []. */
export function readyConfigs(blast) {
  return (Array.isArray(blast?.configs) ? blast.configs : []).filter((c) => c && c.ready === true && typeof c.element === "string");
}

/**
 * #3391: the blast configs the Gates WOULD write with the aura up. pf2e builds `ElementalBlast#configs` from
 * `flags.pf2e.kineticist.elementalBlast`, which each Gate sets with an ActiveEffectLike predicated on `self:effect:kinetic-aura`
 * (pf2e 8.7.2 air-gate.json...), so with the aura down the class holds only its not-ready fallback. Read the same rule values from
 * the actor's own Gate items (a rule whose path is `flags.system.kineticist.elementalBlast.<element>` and whose value names an element).
 */
export function gateBlastConfigs(actor) {
  const raw = actor?.items;
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.contents) ? raw.contents : raw && typeof raw[Symbol.iterator] === "function" ? [...raw] : [];
  const out = [];
  for (const item of list) {
    const slug = String(item?.system?.slug ?? item?.slug ?? "");
    if (!/-gate$/.test(slug)) continue;
    for (const rule of Array.isArray(item.system?.rules) ? item.system.rules : []) {
      const v = rule?.value;
      if (rule?.key !== "ActiveEffectLike" || !String(rule.path ?? "").startsWith("flags.system.kineticist.elementalBlast.")) continue;
      if (v && typeof v.element === "string" && Array.isArray(v.damageTypes) && !out.some((c) => c.element === v.element)) out.push({ ...v, ready: true });
    }
  }
  return out;
}

/**
 * The vocabulary entries: one per enemy x ready config x damage type x melee/ranged x affordable cost (1, and 2 with two actions
 * left), best first (`rankBlasts`), capped at ELEMENTAL_BLAST_VOCABULARY_CAP, `preferred` on the first. Never throws.
 * `opponents` are dungeon-combat's featTargetOpponents ({ id, actor, distanceSquares, distanceFeet, hasLineOfSight }).
 * Melee: the enemy is adjacent (`distanceSquares <= 1`); ranged: within the config's `range.max` feet.
 */
export function blastEntries(actor, opponents, turnState, gridDistanceFt, deps = {}) {
  try {
    if (!actor || actor.type !== "character") return [];
    if (!deps.assumeAura && !kineticState(actor).auraActive) return []; // #3391: assumeAura asks "would these be offered if the aura were up" (Channel Elements' unlock check)
    const remaining = Number(turnState?.actionsRemaining) || 0;
    if (remaining < 1) return [];
    const blast = (deps.makeBlast ?? defaultMakeBlast)(actor);
    const item = blast?.item;
    if (!item) return [];
    let configs = readyConfigs(blast);
    if (!configs.length && deps.assumeAura) configs = gateBlastConfigs(actor); // #3391: the class has none while the aura is down
    if (!configs.length) return [];
    const costs = [1, 2].filter((c) => c <= remaining);
    const reach = Number(gridDistanceFt) > 0 ? Number(gridDistanceFt) : 5;
    const blasts = [];
    for (const opp of opponents ?? []) {
      if (!opp?.id || opp.hasLineOfSight === false) continue;
      const adjacent = Number.isFinite(opp.distanceSquares) && opp.distanceSquares <= 1;
      const dist = finite(opp.distanceFeet);
      for (const config of configs) {
        const max = rangeMax(config.range);
        for (const damageType of (Array.isArray(config.damageTypes) ? config.damageTypes : []).map(dtValue).filter(Boolean)) {
          const standing = damageTypeStanding(opp.actor, damageType);
          for (const melee of [false, true]) {
            if (melee ? !adjacent : !(dist !== null && max !== null && dist <= max)) continue;
            for (const cost of costs) {
              blasts.push({ element: config.element, damageType, dieFaces: Number(config.dieFaces) || 0, melee, cost, rangeFeet: melee ? reach : max, standing, adjacent, targetId: opp.id });
            }
          }
        }
      }
    }
    const traits = featGatingTraits(item);
    return rankBlasts(blasts, { actionsRemaining: remaining }).slice(0, vocabularyCap(ELEMENTAL_BLAST_VOCABULARY_CAP)).map((b, i) => ({
      itemId: item.id, slug: `elemental-blast-${b.element}-${b.damageType}-${b.melee ? "melee" : "ranged"}-${b.cost}`, baseSlug: "elemental-blast",
      name: "Elemental Blast", cost: b.cost, targetId: b.targetId, traits, element: b.element, damageType: b.damageType, melee: b.melee,
      rangeFeet: b.rangeFeet, preferred: i === 0,
      effectSummary: `${b.element} ${b.damageType}, ${b.melee ? "melee" : "ranged"}, d${b.dieFaces}, ${b.cost} action${b.cost === 1 ? "" : "s"}${b.standing === "weak" ? ", target is weak to it" : b.standing === "resisted" ? ", target resists it" : b.standing === "immune" ? ", target is immune to it" : ""}`,
    }));
  } catch (err) {
    console.warn(`${TAG} the blast vocabulary failed; offering none:`, err?.message ?? err);
    return [];
  }
}

export const combatantById = (combat, id) => {
  const list = combat?.combatants;
  return list?.get?.(id) ?? [...(list ?? [])].find((c) => c?.id === id) ?? null;
};

/** Sets the user's target to `token` and returns an async restore (unverified live: Token#setTarget with these options). */
async function setUserTargetLive(token) {
  const user = game.user;
  const prev = [...(user.targets ?? [])];
  token.setTarget(true, { user, releaseOthers: true, groupSelection: true });
  return async () => {
    for (const t of [...(user.targets ?? [])]) if (!prev.includes(t)) t.setTarget(false, { user, releaseOthers: false, groupSelection: true });
    for (const t of prev) if (!user.targets?.has?.(t)) t.setTarget(true, { user, releaseOthers: false, groupSelection: true });
  };
}

const OUTCOMES = new Set(["criticalSuccess", "success", "failure", "criticalFailure"]);
/** The attack's outcome: the chat message's own (as the Strike path reads it), else the roll's degree; unreadable is a failure. */
function outcomeOfLive(rolled) {
  const fromMessage = game.messages?.contents?.at(-1)?.flags?.pf2e?.context?.outcome;
  if (OUTCOMES.has(fromMessage)) return fromMessage;
  return DEGREE_OUTCOMES[rolled?.degreeOfSuccess] ?? "failure";
}

/** Applies the system's rolled damage through the module's damage seam (the Strike path's, minus its reactions and riders). */
async function applyBlastDamage({ combat, combatant, target, roll, outcome, melee, shieldBlocked = false }, extra) {
  const tracked = beginDamageBy(combatant, target, roll, "elementalBlast", { melee });
  await withOwnDamage(tracked, async () => {
    await applyTrackedDamage(tracked, () => applyDamageWithProtection(target.actor, { damage: roll, token: target.token, outcome, ...(shieldBlocked ? { shieldBlockRequest: true } : {}) }, null));
    if (extra?.defeat) await extra.defeat(target);
    if (extra?.finish) await extra.finish(combat, tracked, outcome);
    else abortOwnDamage(tracked);
  });
}

export function liveDeps(extra) {
  return {
    makeBlast: defaultMakeBlast,
    mapIncrement: (combat, combatant) => getAgentTurnState(combat, combatant.id).mapIncrement,
    setUserTarget: setUserTargetLive,
    suppressDialogs: withDialogsSuppressed,
    outcomeOf: outcomeOfLive,
    // #2919: the attack message is captured here, right after the roll, because the reactions post further chat messages.
    reactToAttack: (args) => applyBlastReactions({ ...args, attackMessage: args.attackMessage ?? globalThis.game?.messages?.contents?.at(-1) ?? null }),
    // #3011: captured right after the roll, before any reaction posts more chat messages.
    attackMessage: () => globalThis.game?.messages?.contents?.at(-1) ?? null,
    distanceFeet: (combat, a, t) => nearestSquares(a, t, combat.scene?.grid?.size ?? 100, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, combat.scene?.grid?.distance ?? 5)), // #4441
    applyDamage: (args) => applyBlastDamage(args, extra),
  };
}

export const OUTCOME_TEXT = { criticalSuccess: "a critical hit", success: "a hit", failure: "a miss", criticalFailure: "a critical miss" };

/**
 * Rolls the candidate blast through the system's class and applies the damage. Everything is re-derived from the live actor.
 * Returns `{ performed, attacks, text, tone }`; `performed: false` (nothing rolled) spends no action. Never throws.
 * `deps` = { makeBlast, mapIncrement, setUserTarget(token) -> restore, suppressDialogs(run), outcomeOf(rolled), distanceFeet,
 * applyDamage({combat, combatant, target, roll, outcome, melee, shieldBlocked}), reactToAttack({combat, combatant, target, outcome, melee, damageType}) ->
 * { outcome, turnedBy } (#2919: the target's and its allies' AC-bonus reactions after the roll) } over the live defaults; the dispatcher adds { defeat, finish }
 * and, #3011, `parity`: the combat core blast-attack-parity.mjs wraps (flat check, cover, Fake Out, counter-Strikes, Shield Block). With no `parity`
 * the blast runs as before. Order (the Strike path's): flat check; Fake Out; the roll inside the cover wrap; the AC-bonus reactions; counter-Strikes;
 * damage; Shield Block (physical damage types only).
 */
export async function executeElementalBlast(combat, combatant, candidate, deps = {}) {
  const none = { performed: false, attacks: 0 };
  try {
    const d = { ...liveDeps(deps), ...deps };
    const actor = combatant?.actor;
    if (!actor || actor.type !== "character" || !kineticState(actor).auraActive) return none;
    const target = combatantById(combat, candidate?.targetId);
    const token = target?.token?.object ?? null;
    if (!target || !token) return none;
    const blast = d.makeBlast(actor);
    const config = readyConfigs(blast).find((c) => c.element === candidate.element && (Array.isArray(c.damageTypes) ? c.damageTypes : []).map(dtValue).includes(candidate.damageType));
    if (!config) return none;
    const dist = Number(d.distanceFeet(combat, combatant, target));
    const max = rangeMax(config.range);
    const reach = Number(combat?.scene?.grid?.distance) > 0 ? Number(combat.scene.grid.distance) : 5;
    if (!Number.isFinite(dist) || (candidate.melee ? dist > reach : !(max !== null && dist <= max))) return none;
    const melee = candidate.melee === true;
    const mapIncreases = Math.min(2, Math.max(0, Number(d.mapIncrement(combat, combatant)) || 0));
    const base = { element: candidate.element, damageType: candidate.damageType, melee };
    return await withModuleRoll(async () => {
      const core = d.parity ?? null;
      // #3011: a concealed (DC 5) or hidden (DC 11) target needs a flat check first; a failed check is a miss and the action is spent.
      if (await blastFlatCheckMisses(core, combat, combatant, target)) {
        return { performed: true, attacks: 1, tone: "failure", text: `Elemental Blast: ${combatant.name} ${base.element} ${base.damageType} ${melee ? "melee" : "ranged"} blast at ${target.name}: a miss (the flat check against concealment failed)` };
      }
      const restore = await d.setUserTarget(token);
      try {
        let rolled;
        try {
          const extras = await blastFakeOutExtras(core, combat, combatant, target); // #3011: the Fake Out offer, before the roll
          rolled = await d.suppressDialogs(() => withBlastCover(core, combat, combatant, target, () => withBlastAssist(extras, combatant, () => blast.attack({ ...base, mapIncreases }))));
        } catch (err) {
          console.warn(`${TAG} the blast attack failed:`, err?.message ?? err);
          return none;
        }
        if (rolled === null || rolled === undefined) return none;
        const rolledOutcome = d.outcomeOf(rolled);
        const attackMessage = typeof d.attackMessage === "function" ? d.attackMessage() : null; // #3011: before any reaction posts more messages
        // #2919: AC-bonus reactions after the roll, before damage; a hit turned into a miss deals none. Never blocks the blast.
        let reacted = null;
        try { reacted = await d.reactToAttack({ combat, combatant, target, outcome: rolledOutcome, melee, damageType: candidate.damageType, attackMessage }); } catch (err) { console.warn(`${TAG} the blast's reaction check failed:`, err?.message ?? err); }
        const afterAc = OUTCOMES.has(reacted?.outcome) ? reacted.outcome : rolledOutcome;
        // #3011: attack-triggered counter-Strikes (the rows flagged onImpulseAttack), after the AC-bonus reactions as on the Strike path.
        const outcome = await blastCounterStrikes(core, combat, combatant, target, attackMessage, afterAc);
        const turnedBy = outcome !== rolledOutcome ? (outcome !== afterAc ? "a counter-Strike" : (reacted?.turnedBy ?? "a reaction")) : null;
        const hit = outcome === "success" || outcome === "criticalSuccess";
        const what = `${base.element} ${base.damageType} ${melee ? "melee" : "ranged"} blast (${candidate.cost} action${candidate.cost === 1 ? "" : "s"})`;
        let dealt = "";
        if (hit) {
          try {
            // The system's ElementalBlast#damage (unlike Strike#damage, #1284) honours `outcome`: a critical success returns the doubled
            // roll (read live by the ops-verifier: '2 * (2d6 + 4) electricity'). The arguments are built first so the Strike-only
            // source guard (tests/strike-damage-guard.test.mjs) does not mistake this for the #1284 shape.
            const damageArgs = { ...base, outcome, actionCost: candidate.cost };
            const roll = await d.suppressDialogs(() => blast.damage(damageArgs));
            if (roll) {
              const shieldBlocked = await blastShieldBlock(core, combat, combatant, target, roll, candidate.damageType); // #3011: physical types only
              await d.applyDamage({ combat, combatant, target, roll, outcome, melee, shieldBlocked }); // dmg-reaction: dep the blast's own seam already offers reactions
              dealt = Number.isFinite(roll.total) ? `, ${roll.total} ${base.damageType} damage` : ", damage applied";
            } else dealt = ", no damage rolled";
          } catch (err) {
            console.error(`${TAG} the blast damage failed:`, err?.message ?? err);
            dealt = ", but the damage failed (see the console)";
          }
        }
        return { performed: true, attacks: 1, tone: hit ? "success" : "failure", text: `Elemental Blast: ${combatant.name} ${what} at ${target.name}: ${OUTCOME_TEXT[outcome] ?? outcome}${turnedBy ? ` (turned by ${turnedBy})` : ""}${dealt}.` };
      } finally {
        try { await restore?.(); } catch (err) { console.warn(`${TAG} restoring the user's targets failed:`, err?.message ?? err); }
      }
    });
  } catch (err) {
    console.warn(`${TAG} the blast failed:`, err?.message ?? err);
    return none;
  }
}
