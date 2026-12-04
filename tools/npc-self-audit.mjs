// tools/npc-self-audit.mjs
// #1024: audit helpers for the NPC self-parse coverage ratchet. Pure: no I/O,
// no Foundry globals. `classifyRemainder` says why an ability the self-parse
// grammar does not offer is not offered; the coverage test builds a golden
// file from it (tests/fixtures/npc-self-ability-audit.json).
import { renderPlain, parseSelfAbility, describeNpcSelfAbility, splitAbilityBlocks } from "../scripts/npc-self-parse.mjs";
import { parseSummonAbility } from "../scripts/npc-summon-parse.mjs";
import { parseSaveAbility } from "../scripts/npc-ability-parse.mjs";
import { parseMovementAbility } from "../scripts/npc-move-parse.mjs";
import { parseTrample } from "../scripts/npc-trample.mjs";
import { parseStrikePlusAbility } from "../scripts/npc-strike-shapes.mjs";
import { matchProseEntry } from "../scripts/npc-prose-table.mjs";

const PARSERS = {
  summon: parseSummonAbility,
  save: parseSaveAbility,
  movement: parseMovementAbility,
  trample: parseTrample,
  strikePlus: parseStrikePlusAbility,
};

/** Shapes that are not a capability gap (nothing to ticket). */
export const NON_GAP_SHAPES = Object.freeze(["handledElsewhere", "strikeRider", "notSelfBuff"]);

/** Gap shapes: each needs a ticket naming the missing capability. */
export const GAP_SHAPES = Object.freeze([
  "characterLinkedEffect",
  "statefulResource",
  "requirementPredicate",
  "conditionalRider",
  "multiStep",
  "selfEffectOutsideGrammar",
  "unmodeledTarget",
]);

/** Sorted names of the other NPC ability parsers that claim `item`. A parser
 * that throws counts as not matching. */
export function handlersFor(item, proseEntries) {
  const handlers = [];
  for (const [name, parse] of Object.entries(PARSERS)) {
    try {
      if (parse(item)) handlers.push(name);
    } catch {
      // not matched
    }
  }
  try {
    if (matchProseEntry(proseEntries ?? [], item).entry) handlers.push("prose");
  } catch {
    // not matched
  }
  return handlers.sort();
}

const hasNonHealingDamage = (html) =>
  [...String(html).matchAll(/@Damage\[([^\]]*(?:\[[^\]]*\][^\]]*)*)\]/g)].some((m) => !/healing/i.test(m[1]));

// Ordered pattern table: the first match wins. `blockedBy` names the missing
// capability in one line.
const PATTERNS = [
  {
    shape: "strikeRider",
    blockedBy: null,
    test: (t, html) => /^\s*(<p>)?\s*@Localize\[/.test(html) || /\b(makes?|attempts?|uses?) (?:an? |one |two |three |four |five |six |\d+ )?(?:\w+ ){0,3}Strikes?\b/i.test(t),
  },
  {
    shape: "characterLinkedEffect",
    blockedBy: "a rage/frenzy state with its own temporary HP, damage and AC rider, ended by fatigue (#1105-style linked effect)",
    test: (t, html, item) => /\b(rage|raging|frenzy|frenzied)\b/i.test(t) || /\brage\b/.test((item.system?.traits?.value ?? []).join(" ")),
  },
  {
    shape: "statefulResource",
    blockedBy: "per-creature tracked state (Mythic Points, bonded host, inhabited body, one-off pieces, regeneration) the AI cannot read",
    test: (t) => /\b(Mythic Points?|Bonded with|Inhabiting|regeneration is|on (?:his|her|their|its) person|since the last time|hasn't used this ability|can't (?:Consume|use) [A-Z]\w+ (?:for|again))\b/i.test(t)
      || (/\[healing\]/i.test(html) && /\b(eats?|consumes?|devours?|dunk|draws? in|suitable rock|body of water|cluster|cauldron|wall or floor|can't \w+( \w+)? for \d+ hours)\b/i.test(t)) || /\bcan't [A-Z][\w ]+ for \[\[/.test(t),
  },
  {
    shape: "conditionalRider",
    blockedBy: "a Trigger or a requirement on the previous action/damage dealt, then an effect keyed to it",
    test: (t, html) => {
      const blocks = splitAbilityBlocks(html);
      return blocks.trigger != null || blocks.other || /\b(last|previous|most recent) action\b|\bdamaged a creature\b|\bdealt damage\b|\bnext action\b|\bIf the next\b/i.test(t);
    },
  },
  {
    shape: "requirementPredicate",
    blockedBy: "a Requirements clause outside the closed predicate set (Grabbed/Paralyzed target in reach, corpse, adjacent object, held item)",
    test: (t, html) => splitAbilityBlocks(html).requirements != null,
  },
  {
    shape: "notSelfBuff",
    blockedBy: null,
    test: (t, html) => /@Check\[(?:fortitude|reflex|will)/i.test(html) || hasNonHealingDamage(html) || /\bsaving throw\b/i.test(t),
  },
  {
    shape: "multiStep",
    blockedBy: "a sequence of dependent steps, a die roll that selects the effect, or several actions in one",
    test: (t) => /\b(then|rolling|roll (?:a )?1d\d|\[\[\/r |Determine|in any order|each of the following|one of the following|chooses? one of)\b/i.test(t),
  },
  {
    shape: "selfEffectOutsideGrammar",
    blockedBy: "a self effect (resistance, regeneration, speed, form, spell, reach, AC trade) the closed grammar's effect vocabulary does not express",
    test: (t) => !/\b(allies|ally|another|enemy|enemies|foes?|target|creatures?|opponents?|hazards?|troops?|swarms?|bodyguards?|thralls?)\b/i.test(t),
  },
  {
    shape: "unmodeledTarget",
    blockedBy: "an effect on a designated ally, enemy, or area the self-parse family has no target model for",
    test: () => true,
  },
];

/** Why `parseSelfAbility` does not offer `item`. Ordered: handledElsewhere,
 * then the pattern table; `unclassified` only if nothing matched. */
export function classifyRemainder(item, proseEntries) {
  const handlers = handlersFor(item, proseEntries);
  if (handlers.length) return { shape: "handledElsewhere", blockedBy: null, handlers };
  const html = String(item?.system?.description?.value ?? "");
  const text = renderPlain(html);
  for (const p of PATTERNS) {
    let hit = false;
    try {
      hit = p.test(text, html, item ?? {});
    } catch {
      hit = false;
    }
    if (hit) return { shape: p.shape, blockedBy: p.blockedBy };
  }
  return { shape: "unclassified", blockedBy: null };
}

// auditRow / buildAudit / ratchetViolations: added with Task 2.
export { parseSelfAbility, describeNpcSelfAbility };
