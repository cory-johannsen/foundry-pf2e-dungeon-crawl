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

/** Gap shapes whose abilities have each been screened (#1584): every ability
 * in one needs an `abilityTickets` owner or a `neverOffered` reason. */
export const SCREENED_SHAPES = Object.freeze(["characterLinkedEffect", "statefulResource"]);

/** #1584: the per-ability owners for the characterLinkedEffect screen (spec
 * docs/superpowers/specs/2026-12-04-character-linked-effect-screen-design.md).
 * Used by the regenerate path when the golden carries no map yet. */
export const SCREEN_ABILITY_TICKETS = Object.freeze({
  Rage: 1668,
  "Tainted Rage": 1668,
  "Drunken Rage": 1668,
  "Celestial Rage": 1668,
  "Armag's Rage": 1668,
  "Badger Rage": 1668,
  "Ruinous Rage": 1668,
  "Tempest Rage": 1668,
  "Renewed Vigor": 1668,
  "Fanatical Frenzy": 1668,
  "Divine Frenzy": 1668,
  "Scent of Blood": 1668,
  "Blood Frenzy": 1669,
  "Poison Frenzy": 1669,
  "Stoke the Fervent": 1590,
  "Bully's Rage": 1586,
  // #1585: the statefulResource screen (spec
  // docs/superpowers/specs/2026-12-04-stateful-resource-screen-design.md).
  "Forced Regeneration": 1671,
  "Stitch Skin": 1672,
  Interpose: 1673,
  "Abandon Body": 1674,
  "Undying Myth": 1675,
  "Chromatic Aegis": Object.freeze({
    neverOffered: "a unique, GM-narrated adventure-ending scene (destroys a hazard, becomes immune, vanishes)",
  }),
});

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
    test: (t) => /\b(Mythic Points?|Bonded with|Inhabiting|regeneration is|on (?:his|her|their|its) person|since the last time|hasn't used this ability)\b/i.test(t)
      || (/\[healing\]/i.test(html) && !/@Check\[/.test(html) && /\b(eats?|consumes?|devours?|dunk|draws? in|suitable rock|body of water|cluster|cauldron|wall or floor|can't \w+( \w+)? for \d+ hours)\b/i.test(t)) || /\bcan't [A-Z][\w ]+ for \[\[/.test(t),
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

/** One golden-audit row for a slice entry. Offered rows carry the family and
 * the deterministic summary the reasoning model sees; not-offered rows carry
 * the classifier's shape (and handlers, when another parser claims them). */
export function auditRow(entry, proseEntries) {
  const descriptor = parseSelfAbility(entry.item);
  const base = { creature: entry.actor, ability: entry.name };
  if (descriptor) return { ...base, family: descriptor.family, summary: describeNpcSelfAbility(descriptor) };
  const { shape, blockedBy, handlers } = classifyRemainder(entry.item, proseEntries);
  return { ...base, family: null, summary: null, shape, blockedBy, ...(handlers ? { handlers } : {}) };
}

const sortedObject = (obj) => Object.fromEntries(Object.entries(obj).sort(([a], [b]) => a.localeCompare(b)));

/** The golden audit: counts, the ranked remainder grouped by ability name,
 * and the shape -> ticket map. `tickets` is echoed for shapes present.
 * `abilityTickets` (#1584) maps an ability name to a ticket number (overrides
 * the shape ticket for that ability) or `{ neverOffered: reason }` (no
 * ticket, the reason instead); echoed for abilities in the remainder. */
export function buildAudit(rows, tickets = {}, abilityTickets = {}) {
  const offered = rows.filter((r) => r.family);
  const familyCounts = {};
  for (const r of offered) familyCounts[r.family] = (familyCounts[r.family] ?? 0) + 1;
  const shapeCounts = {};
  const groups = new Map();
  for (const r of rows) {
    if (r.family) continue;
    shapeCounts[r.shape] = (shapeCounts[r.shape] ?? 0) + 1;
    const g = groups.get(r.ability) ?? { ability: r.ability, creatureCount: 0, shape: r.shape, blockedBy: r.blockedBy ?? null };
    g.creatureCount += 1;
    groups.set(r.ability, g);
  }
  const ranked = [...groups.values()]
    .sort((a, b) => b.creatureCount - a.creatureCount || a.ability.localeCompare(b.ability))
    .map((g) => {
      const own = abilityTickets[g.ability];
      if (typeof own === "number") return { ...g, ticket: own };
      if (typeof own?.neverOffered === "string") return { ...g, neverOffered: own.neverOffered };
      return tickets[g.shape] != null ? { ...g, ticket: tickets[g.shape] } : g;
    });
  return {
    offeredCount: offered.length,
    notOfferedCount: rows.length - offered.length,
    familyCounts: sortedObject(familyCounts),
    shapeCounts: sortedObject(shapeCounts),
    remainder: { ranked },
    shapeTickets: sortedObject(Object.fromEntries(Object.entries(tickets).filter(([shape]) => shape in shapeCounts))),
    abilityTickets: sortedObject(Object.fromEntries(Object.entries(abilityTickets).filter(([ability]) => groups.has(ability)))),
    rows,
  };
}

/** What the ratchet fails on: an offered row that was lost or silently
 * re-meant, and an offered total below the floor. */
export function ratchetViolations(liveRows, goldenRows, floor) {
  const violations = [];
  // A creature can carry two same-named abilities with different text
  // (Orc Commander's Battle Cry), so rows pair by creature+ability+ordinal.
  const keyed = (rows) => {
    const seen = new Map();
    return rows.map((r) => {
      const base = `${r.creature}::${r.ability}`;
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      return [`${base}#${n}`, r];
    });
  };
  const live = new Map(keyed(liveRows));
  for (const [key, golden] of keyed(goldenRows)) {
    if (!golden.family) continue;
    const row = live.get(key);
    if (!row?.family) violations.push(`lost: ${golden.creature}: ${golden.ability}`);
    else if (row.summary !== golden.summary) violations.push(`changed: ${golden.creature}: ${golden.ability}`);
  }
  const offeredCount = liveRows.filter((r) => r.family).length;
  if (offeredCount < floor) violations.push(`offered count ${offeredCount} < ${floor}`);
  return violations;
}
