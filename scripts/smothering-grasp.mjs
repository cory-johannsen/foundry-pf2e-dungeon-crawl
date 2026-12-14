/**
 * #2371: the Omox Slime Pool's Smothering Grasp (pf2e 8.7.2, 1 action): "Requirements The omox slime pool has a creature Grabbed or
 * Restrained. Effect Omox slime flows onto the creature, completely covering it. The creature must then succeed at a Fortitude DC 38 save
 * or it becomes Blinded and must hold its breath or begin suffocating. These effects last as long as the omoxes have the creature grabbed
 * or restrained." One reviewed entry of #2023's grab-save table (data/npc-grab-save-abilities.json), pinned by `descriptionHash`.
 *
 * This is the PURE part, delegated to from npc-grab-save.mjs (validator, matcher, offer rule, summary) and npc-grab-save-apply.mjs (the
 * resolution): no Foundry imports. The live steps (the Blinded effect, the system's own Remaining Air, "does this creature breathe") are
 * injected; smothering-grasp-live.mjs builds them. The hold ending is while-grabbed.mjs.
 *
 * Out of scope: the plural "omoxes" (effects lasting while ANY omox holds the creature) is #1917's several-captive model; the hold here is
 * "any Grabbed or Restrained condition on the creature".
 */
import { variantMatches } from "./npc-drain-variants.mjs";
import { conditionItemUuid as conditionUuid } from "./condition-uuid.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const GRASP_ABILITY = "smotheringGrasp";
/** `saveOutcome.kind` of the Blinded effect (found by `findSaveOutcomeEffects(actor, BLINDED_KIND)`). */
export const BLINDED_KIND = "smotheringBlind";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const FIELDS = ["key", "ability", "name", "descriptionHash", "requires", "save", "dc", "blinded", "holdBreath", "limitations", "reviewer", "fixture"];
const HELD_CONDITIONS = Object.freeze(["grabbed", "restrained"]);

/** The problems of one Smothering Grasp entry (empty when valid). */
export function graspProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  for (const k of Object.keys(e)) if (!FIELDS.includes(k)) p.push(`entry: unknown field ${JSON.stringify(k)}`);
  if (!/^grab-save\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be grab-save|<slug>");
  if (e.ability !== GRASP_ABILITY) p.push(`ability must be ${GRASP_ABILITY}`);
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (e.requires !== "heldGrabbedOrRestrained") p.push("smotheringGrasp requires heldGrabbedOrRestrained");
  if (e.save !== "fortitude") p.push("save must be fortitude");
  if (!posInt(e.dc)) p.push("dc must be a positive integer");
  for (const k of ["blinded", "holdBreath"]) {
    if (!isObj(e[k]) || e[k].whileGrabbed !== true || Object.keys(e[k]).length !== 1) p.push(`${k} must be { whileGrabbed: true }`);
  }
  if (e.limitations !== undefined && !(Array.isArray(e.limitations) && e.limitations.every(isStr))) p.push("limitations must be an array of non-empty strings");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/**
 * True when `item` is the item `entry` pins: name and description hash equal, the item's own Fortitude `@Check` (NOT basic) carries the
 * entry's DC, and the text has no `@Damage` (this ability deals none). A changed text drops the entry.
 */
export function graspMatches(item, entry) {
  return variantMatches(item, entry);
}

/**
 * The creatures `combatant` can use Smothering Grasp on right now: held by THIS user (the live grab record), still Grabbed or Restrained,
 * within reach, and not already Blinded by this ability (`deps.hasBlindEffect(actor)`). `deps`: `heldIds(combatant) -> id[]`,
 * `hasCondition(actor, slug)`, `inReach(combatant, target)`, `hasBlindEffect(actor)`. Every missing or throwing reader fails closed.
 */
export function graspTargets({ combatant, entry, pool, deps }) {
  if (!entry || !combatant || !Array.isArray(pool) || !deps) return [];
  const safe = (fn, ...args) => {
    try {
      return typeof fn === "function" ? fn(...args) : undefined;
    } catch {
      return undefined;
    }
  };
  const held = new Set(safe(deps.heldIds, combatant) ?? []);
  return pool.filter((target) => {
    if (!target?.actor || target.isDefeated || target.id === combatant.id) return false;
    if (!held.has(target.id)) return false;
    if (!HELD_CONDITIONS.some((slug) => safe(deps.hasCondition, target.actor, slug) === true)) return false;
    if (safe(deps.hasBlindEffect, target.actor) !== false) return false; // a second use on a Blinded-by-this creature is not offered; unreadable: not offered
    return safe(deps.inReach, combatant, target) === true;
  });
}

/** The one-line summary the reasoning model sees for an offered Smothering Grasp. */
export function describeGraspOffer(entry, targetName) {
  return `${targetName} rolls Fortitude DC ${entry.dc} (not basic); on a failure or critical failure it becomes Blinded and must hold its breath (Remaining Air: 5 + its Constitution modifier rounds), suffocating when the air runs out; both end when it is no longer Grabbed or Restrained`;
}

/**
 * The Blinded effect: an `effect` item granting Blinded in memory (the `GrantItem` + `inMemoryOnly` pattern of the other module effects), no
 * duration, flagged `saveOutcome { kind: "smotheringBlind", whileGrabbed: true, sourceActorId }` (the same `whileGrabbed` flag the air
 * effect carries, so while-grabbed.mjs ends both together).
 */
export function smotheringBlindSource({ sourceActor, itemName }) {
  return {
    name: "Effect: Smothering Grasp (Blinded)",
    type: "effect",
    img: "icons/svg/blind.svg",
    system: {
      slug: "effect-smothering-grasp-blinded",
      description: { value: `<p>Blinded: covered by the slime of ${itemName ?? "Smothering Grasp"}. This lasts as long as the creature stays Grabbed or Restrained.</p>` },
      duration: { value: -1, unit: "unlimited", sustained: false, expiry: null },
      rules: [{ key: "GrantItem", uuid: conditionUuid("blinded"), inMemoryOnly: true }],
      tokenIcon: { show: true },
      traits: { value: [] },
    },
    flags: { [MODULE_ID]: { agentSelfEffect: true, saveOutcome: { kind: BLINDED_KIND, whileGrabbed: true, sourceActorId: sourceActor?.id ?? null } } },
  };
}

/**
 * `ctx`: { combatant, item, entry, target }. `deps`: rollSave(dc) -> { outcome } | null; createBlinded(target, source) -> boolean;
 * createAir(target) -> { created, rounds? } | { created: false, reason }; breathes(actor) -> boolean; hasBlindEffect(actor) -> boolean.
 * Success changes nothing; failure and critical failure are the same (the text has no worse degree). Returns
 * `{ performed, text?, tone?, target?, gmNote? }`; `performed: false` only when no save could be rolled. Never throws.
 */
export async function applySmotheringGrasp(ctx, deps) {
  const { combatant, item, entry, target } = ctx;
  const victim = target?.name ?? target?.actor?.name ?? target?.id ?? "a creature";
  const base = { target: { id: target?.id, name: victim } };
  try {
    if (deps.hasBlindEffect?.(target.actor) === true) return { performed: false }; // already smothered by this ability
    const saved = await deps.rollSave(entry.dc);
    if (!saved) return { performed: false };
    if (saved.outcome !== "failure" && saved.outcome !== "criticalFailure") return { performed: true, tone: "failure", ...base, text: `${victim} resists the slime` };

    const parts = [];
    const notes = [];
    let blinded = false;
    try {
      blinded = (await deps.createBlinded(target, smotheringBlindSource({ sourceActor: combatant?.actor, itemName: item?.name }))) === true;
      if (!blinded) notes.push(`${victim}: the Blinded effect did not take; add Blinded by hand until it is released.`);
    } catch (err) {
      notes.push(`${victim}: could not apply the Blinded effect (${err?.message ?? err}); add Blinded by hand until it is released.`);
    }
    if (blinded) parts.push(`${victim} is covered in slime and becomes Blinded`);

    let breathes = null;
    try {
      breathes = deps.breathes(target.actor);
    } catch {
      breathes = null;
    }
    if (breathes === false) {
      parts.push(`${victim} does not breathe (Blinded only)`);
    } else if (breathes === true) {
      try {
        const air = await deps.createAir(target);
        if (air?.created) parts.push(`${victim} holds its breath (${air.rounds} rounds of air)`);
        else parts.push(`${victim}: ${air?.reason ?? "already tracking its air"} (its air count is kept)`);
      } catch (err) {
        notes.push(`${victim}: Remaining Air could not be created (${err?.message ?? err}); add the Remaining Air effect by hand.`);
      }
    } else {
      notes.push(`${victim}: whether it breathes could not be read; add Remaining Air by hand if it does.`);
    }
    if (blinded || breathes !== null) parts.push("these end when the hold ends (the Unconscious from suffocation stays)");

    return { performed: true, tone: "success", ...base, text: parts.join("; "), ...(notes.length ? { gmNote: notes.join("\n") } : {}) };
  } catch (err) {
    console.error(`${MODULE_ID} | #2371: Smothering Grasp failed:`, err?.message ?? err);
    return { performed: false };
  }
}
