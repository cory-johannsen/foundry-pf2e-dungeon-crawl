/**
 * #1120: spellshape (metamagic) state -- the closed modification kinds, their
 * validation, and the audit classifier that decides which spellshape feats'
 * text reduces to one of them. A spellshape feat modifies the NEXT spell its
 * caster casts ("If your next action is to Cast a Spell ..."); the pending
 * record lives on the per-turn agent state (`pendingSpellshape`). Pure; no
 * Foundry API surface.
 *
 * Rules basis (verified in #1120 against the pf2e 8.5.0 feats pack, trait
 * `spellshape`): 1 action, `concentrate`; the modification applies only to the
 * next action if it is a Cast a Spell meeting the feat's own condition, and is
 * lost otherwise.
 */
import { splitAbilityBlocks, renderPlain } from "./npc-self-parse.mjs";
import { KNOWN_CONDITION_SLUGS } from "./npc-ability-parse.mjs";
import { descriptionHash } from "./npc-prose-table.mjs";
import { EXTRA_TARGET_MODES, CHAOTIC_SPELL_MODIFICATION, isChaoticModification, ENERGY_ABLATION_MODIFICATION, isEnergyAblationModification } from "./spellshape-pending.mjs";

export const MODIFICATION_KINDS = Object.freeze(["addDamageType", "changeDamageType", "extraTargets", "extendRange", "addRider", "extraDice", "selfResistance"]);

const CONDITIONS = new Set(KNOWN_CONDITION_SLUGS);
const DAMAGE_TYPES = new Set(["acid", "bludgeoning", "cold", "electricity", "fire", "force", "mental", "piercing", "poison", "slashing", "sonic", "spirit", "vitality", "void"]);
const SAVES = new Set(["fortitude", "reflex", "will"]);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isPosInt = (v) => Number.isInteger(v) && v >= 1;
const DICE_RE = /^[1-9]\d?d(?:4|6|8|10|12)$/;

function validRider(r) {
  return isObj(r) && typeof r.slug === "string" && CONDITIONS.has(r.slug) && (r.value === undefined || isPosInt(r.value)) && (r.durationRounds === undefined || isPosInt(r.durationRounds));
}

function validAppliesTo(a) {
  if (a === undefined) return true;
  if (!isObj(a)) return false;
  for (const [k, v] of Object.entries(a)) {
    if (k === "hasRange" || k === "singleTarget") {
      if (typeof v !== "boolean") return false;
    } else if (k === "save") {
      if (!SAVES.has(v)) return false;
    } else return false;
  }
  return true;
}

/** Whether `mod` is a well-formed closed modification (one of MODIFICATION_KINDS). */
export function validateModification(mod) {
  try {
    if (!isObj(mod) || !MODIFICATION_KINDS.includes(mod.kind) || !validAppliesTo(mod.appliesTo)) return false;
    switch (mod.kind) {
      case "extendRange":
        return isPosInt(mod.feet) && (mod.touchFeet === undefined || isPosInt(mod.touchFeet));
      case "extraTargets":
        return mod.count === 1 && EXTRA_TARGET_MODES.includes(mod.mode); // #2162: only the two reviewed pairs
      case "extraDice":
      case "addDamageType":
        return typeof mod.dice === "string" && DICE_RE.test(mod.dice) && DAMAGE_TYPES.has(mod.damageType);
      case "changeDamageType":
        if (mod.table !== undefined) return isChaoticModification(mod); // #2163: the table variant is the one reviewed table, nothing else
        return Array.isArray(mod.from) && mod.from.length > 0 && mod.from.every((t) => DAMAGE_TYPES.has(t)) && DAMAGE_TYPES.has(mod.to);
      case "selfResistance":
        return isEnergyAblationModification(mod); // #4038: the one reviewed record, nothing else
      case "addRider":
        return (mod.onFailure !== undefined || mod.onCriticalFailure !== undefined) && [mod.onFailure, mod.onCriticalFailure].every((r) => r === undefined || validRider(r));
      default:
        return false;
    }
  } catch {
    return false;
  }
}

// --- audit classification ---------------------------------------------------

const plain = (html) => renderPlain(html).replace(/\s+/g, " ").trim();
const sentencesOf = (text) => text.split(/(?<=[.!?])\s+(?=[A-Z(])/).map((s) => s.trim()).filter(Boolean);
/** Leading prose with no rules vocabulary (the feat's flavor). */
function isFlavor(sentence) {
  if (/\d|@|\bStrike\b/.test(sentence)) return false;
  return !/\b(?:check|DC|saves?|saving throw|bonus|penalty|damage|turn|round|feet|reaction|condition|choose|select|next action|cast a spell)\b/i.test(sentence);
}

// The closed spellshape templates. Each is the feat's whole mechanical text.
const REACH_RE = /^if the next action you use is to cast a spell that has a range, increase that spell's range by (\d+) feet\.$/i;
const REACH_TOUCH_RE = /^as is standard for increasing spell ranges, if the spell normally has a range of touch, you extend its range to (\d+) feet\.$/i;
const RIDER_RE = /^if your next action is to cast a spell that requires an? (fortitude|reflex|will) saving throw and targets a single creature, the target is ([a-z]+) (\d+) for (\d+) rounds? if it fails its saving throw \(or \2 (\d+) on a critical failure\)\.$/i;

/** #2162: the two reviewed texts of pf2e 8.7.2, pinned by the `descriptionHash` of the whole feat text (a changed text is not
 * classified, so its allowlist entry is disabled). Split Shot (sorcerer 4) and Split Hex (witch 18). */
export const EXTRA_TARGETS_PINS = Object.freeze({
  "04149f2531b1d0": Object.freeze({ slug: "split-shot", modification: Object.freeze({ kind: "extraTargets", count: 1, mode: "singleRollHalf" }) }),
  "06509937b035b7": Object.freeze({ slug: "split-hex", modification: Object.freeze({ kind: "extraTargets", count: 1, mode: "lowerRank" }) }),
});

/** #2163: the reviewed Chaotic Spell text of pf2e 8.7.2, pinned by the `descriptionHash` of the whole feat text (a changed text is
 * not classified, so its allowlist entry is disabled). */
export const CHAOTIC_SPELL_PIN_HASH = "0201b4c8f4d0f0";

/** #4038: the reviewed Energy Ablation text of pf2e 8.7.2, pinned by the `descriptionHash` of the whole feat text (generated once from the pack text by a
 * throwaway script, never typed; a changed text is not classified, so its allowlist entry is disabled). */
export const ENERGY_ABLATION_PIN_HASH = "19da8b19b7ab47";

/**
 * Re-evaluates a `spellshape` audit entry: `{ outcome: "parses-with-modification",
 * modification }` when its text is exactly one of the closed templates (1 action,
 * no Frequency/Trigger/Requirements/other block), else `{ outcome: "spellshape",
 * reason }`. All-or-nothing: any sentence beyond the template keeps it out.
 */
export function classifySpellshape(entry) {
  const out = (reason) => ({ outcome: "spellshape", reason });
  try {
    if (entry.actions !== 1 || entry.actionType !== "action") return out("not a 1-action feat (#1120)");
    const pinned = EXTRA_TARGETS_PINS[descriptionHash(entry.description)]; // #2162
    if (pinned) return { outcome: "parses-with-modification", modification: { ...pinned.modification } };
    if (descriptionHash(entry.description) === CHAOTIC_SPELL_PIN_HASH) return { outcome: "parses-with-modification", modification: JSON.parse(JSON.stringify(CHAOTIC_SPELL_MODIFICATION)) }; // #2163
    if (descriptionHash(entry.description) === ENERGY_ABLATION_PIN_HASH) return { outcome: "parses-with-modification", modification: JSON.parse(JSON.stringify(ENERGY_ABLATION_MODIFICATION)) }; // #4038
    const blocks = splitAbilityBlocks(String(entry.description ?? ""));
    if (blocks.frequency != null || blocks.trigger != null || blocks.requirements != null || blocks.other) return out("has a Frequency/Trigger/Requirements/other block (#1120)");
    const lines = sentencesOf(plain(blocks.effect));
    const first = lines.findIndex((s) => !isFlavor(s));
    if (first < 0) return out("no mechanical sentence");
    const body = lines.slice(first);
    let modification = null;
    const reach = REACH_RE.exec(body[0]);
    if (reach && body.length === 2) {
      const touch = REACH_TOUCH_RE.exec(body[1]);
      if (touch) modification = { kind: "extendRange", feet: Number(reach[1]), touchFeet: Number(touch[1]), appliesTo: { hasRange: true } };
    }
    const rider = body.length === 1 ? RIDER_RE.exec(body[0]) : null;
    if (rider) {
      const [, save, slug, value, rounds, critValue] = rider;
      modification = {
        kind: "addRider",
        appliesTo: { save: save.toLowerCase(), singleTarget: true },
        onFailure: { slug: slug.toLowerCase(), value: Number(value), durationRounds: Number(rounds) },
        onCriticalFailure: { slug: slug.toLowerCase(), value: Number(critValue), durationRounds: Number(rounds) },
      };
    }
    if (!modification || !validateModification(modification)) return out("text does not reduce to a closed modification kind (#1120)");
    return { outcome: "parses-with-modification", modification };
  } catch {
    return out("unreadable");
  }
}

// The runtime half lives in spellshape-pending.mjs (import-free, see its header).
export * from "./spellshape-pending.mjs";
import { modificationRunnable } from "./spellshape-pending.mjs";
/** Strict: a well-formed closed modification (validateModification) the executors can honor. */
export const modificationExecutable = (mod) => validateModification(mod) && modificationRunnable(mod);
