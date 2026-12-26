#!/usr/bin/env node
/**
 * #3481: audits the NPC actions that are a basic-save burst ("a burst, distance 10 within 50 feet that deals 3d6 bludgeoning ... with a Reflex
 * DC 22 basic save; when the troop is reduced to 2 or fewer segments, this area decreases to a burst, distance 5") and says which texts the
 * reviewed table data/npc-basic-burst-saves.json (scripts/npc-basic-burst.mjs) covers FULLY. A row is written only for a text the audit marks
 * covered: a text with a condition on a failure, a rider, a persistent line, a second damage line that no trait limits, or a sentence the parser
 * does not understand stays "not covered" with the reason (nothing is half-modeled).
 *
 *   PF2E_DATA_PACKS_DIR=~/pf2e-data/packs/pf2e node tools/audit-basic-burst-saves.mjs [--json]
 *
 * The pure `parseBurstAbility(html)`, `classify(parsed)` and `auditBasicBursts(actors)` are exported for the unit test; the CLI half only runs
 * when this file is the entry point. The data directory is checked by tools/lib/pf2e-data-dir.mjs (pf2e 8.7.2).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { pf2eDataDirOrExit } from "./lib/pf2e-data-dir.mjs";

const SAVES = ["fortitude", "reflex", "will"];
/** A damage line limited to a creature trait ("... damage to undead"): the words the audit knows, mapped to the live `system.traits.value` slug. */
const LIMIT_WORDS = Object.freeze({ undead: "undead", fiend: "fiend", fiends: "fiend", construct: "construct", constructs: "construct", fey: "fey", demons: "demon", devils: "devil" });
const CONDITION_RE = /\b(?:blinded|clumsy|confused|controlled|dazzled|deafened|doomed|drained|dying|enfeebled|fascinated|fatigued|fleeing|frightened|grabbed|immobilized|off-guard|paralyzed|petrified|prone|quickened|restrained|sickened|slowed|stunned|stupefied|unconscious|knocked|pushed|pulled|persistent|poison|poisoned|ignite|ignites|catch(?:es)? on fire|inflict|inflicts|critical(?:ly)?|fail(?:s)?)\b/i;

/** #3647: the rider sentences the table models, each read to the row field it fills. A sentence that matches none of these (and no other rule) stays in `rest`. */
const RIDER_SENTENCES = Object.freeze([
  ["recharge", /^(?:The|They|[A-Za-z ]+?) can't use [^.]+? again for (\d+d\d+) rounds\.?$/i, (m) => ({ dice: m[1] })],
  ["gmNote", /^All non-magical fire in the (?:radius|area) is extinguished\.?$/i, () => "extinguishFire"],
  ["precision", /^If the [a-z]+ are (?:Hidden|hidden) or undetected, this deals an additional (\d+d\d+) precision damage\.?$/, (m) => ({ formula: m[1] })],
  ["saveModifier", /^In areas of bright light, such as outside during the day, the targets take an? [\u2013\u2212-](\d+) (circumstance|status|item) penalty to the save\.?$/i, (m) => ({ value: -Number(m[1]), type: m[2].toLowerCase(), when: "targetInBrightLight" })], // #3650
  ["effectLink", /^@UUID\[Compendium\.pf2e\.bestiary-effects\.Item\.Effect: [^\]]+\]$/, () => true], // #3650: the pack's own effect item for the same penalty (the row's saveModifier replaces it)
  ["rangeBonus", /^The range increases by (\d+) feet if the [a-z-]+ are above their targets\.?$/i, (m) => ({ feet: Number(m[1]), when: "userAbove" })],
]);
/**
 * #3649: the failure-rider sentences the table models, each read to `[list, rider]` pairs (`fail` / `criticalFailure`, scripts/burst-riders.mjs) or
 * `["gmNote", id]`. The conditions are the words of the pack text ("Deafened", "Clumsy 1", "Prone"); a sentence off these shapes stays in `rest`.
 */
const COND = "([A-Z][a-z]+)(?: (\\d+))?";
const condRider = (name, value, extra = {}) => ({ condition: { slug: name.toLowerCase(), ...(value ? { value: Number(value) } : {}), ...extra } });
const FAILURE_SENTENCES = Object.freeze([
  // "A creature who critically fails the save is Deafened for 1 minute." / "A creature that critically fails is knocked Prone."
  [new RegExp(`^A creature (?:who|that) critically fails(?: the| this| its)?(?: save)? (?:is|becomes) (?:knocked )?${COND}(?: for (\\d+) (round|minute)s?)?\\.?$`), (m) => [["criticalFailure", condRider(m[1], m[2], m[3] ? { [`${m[4]}s`]: Number(m[3]) } : {})]]],
  // "Creatures that fail the saving throw are Clumsy 1 until the start of the vordine legion's next turn (Clumsy 2 on a critical failure)."
  [new RegExp(`^Creatures (?:that|who) fail the saving throw are ${COND} until the start of the [a-z ]+?'s? next turn \\(\\1 (\\d+) on a critical failure\\)\\.?$`), (m) => [["fail", condRider(m[1], m[2], { untilSourceTurn: true })], ["criticalFailure", condRider(m[1], m[3], { untilSourceTurn: true })]]],
  // "On a failure, a creature also takes a -10-foot circumstance penalty to its Speeds for 1 round."
  [/^On a failure, a creature also takes an? [\u2013\u2212-](\d+)-foot (circumstance|status|item) penalty to its Speeds for (\d+) rounds?\.?$/, (m) => [["fail", { penalty: { type: m[2], value: -Number(m[1]), selectors: ["all-speeds"], rounds: Number(m[3]) } }]]],
  // "On a critical failure, a creature also gains the Immobilized condition ()." / "... condition ({E:25})." (#3828: the text's own `[[/act escape dc=25]]`)
  [/^On a critical failure, a creature also gains the ([A-Z][a-z]+) condition(?: \((?:\{E:(\d+)\})?\))?\.?$/, (m) => [["criticalFailure", condRider(m[1], null, m[2] ? { escapeDc: Number(m[2]) } : {})]]],
  // "On a critical failure, a creature is also Deafened for 1 round."
  [new RegExp(`^On a critical failure, a creature is also ${COND} for (\\d+) (round|minute)s?\\.?$`), (m) => [["criticalFailure", condRider(m[1], m[2], { [`${m[4]}s`]: Number(m[3]) })]]],
  // "Creatures that fail the save also take 4d6 persistent fire damage."
  [/^Creatures (?:that|who) fail the save also take \{D:\?:(\d+d\d+)\[persistent,([a-z]+)\]\} damage\.?$/, (m) => [["fail", { persistent: { formula: m[1], type: m[2] } }]]],
  // #3797: "A creature that fails its save is also Dazzled for 1 round." (a failure AND a critical failure, RAW "on a failure" includes the worse degree)
  [new RegExp(`^A creature (?:who|that) fails(?: the| this| its)?(?: save)? (?:is|becomes) also ${COND} for (\\d+) (round|minute)s?\\.?$`), (m) => [["fail", condRider(m[1], m[2], { [`${m[4]}s`]: Number(m[3]) })]]],
  // #3797: "A creature who critically fails the save is also Clumsy 1 for 1 round."
  [new RegExp(`^A creature (?:who|that) critically fails(?: the| this| its)?(?: save)? (?:is|becomes) also ${COND} for (\\d+) (round|minute)s?\\.?$`), (m) => [["criticalFailure", condRider(m[1], m[2], { [`${m[4]}s`]: Number(m[3]) })]]],
  // #3797: "A creature that critically fails this save becomes partially buried in mounds of paper sheets and is Slowed 1 for 1 round." (the flavor words are the condition's story)
  [new RegExp(`^A creature (?:who|that) critically fails(?: the| this| its)?(?: save)? becomes [a-z ]+? and is ${COND} for (\\d+) (round|minute)s?\\.?$`), (m) => [["criticalFailure", condRider(m[1], m[2], { [`${m[4]}s`]: Number(m[3]) })]]],
  // #3797: "The gremlin swarm then loses {D:1d4:healing} Hit Points as the gremlin scuttles back injured." (HP loss of the user, once per use; the pack tags the roll healing)
  [/^The [a-z ]+? then loses \{D:(\d+d\d+):healing\} Hit Points(?: as [a-z ]+)?\.?$/, (m) => [["always", { selfHpLoss: { formula: m[1] } }]]],
  // "Earth and stone in the area is difficult terrain until the start of the mountain guardian's next turn."
  [/^Earth and stone in the area is difficult terrain until the start of the [a-z ]+?'s? next turn\.?$/, () => [["gmNote", "tremorTerrain"]]],
]);
/**
 * #3726: "Each creature uses the weaker of its resistance or immunity to piercing or bludgeoning damage[, and any that critically fails its save takes an
 * additional 10 piercing damage after doubling]." (Pistol Salvo). The override is the row's `iwr`; the extra flat damage is no rider shape the table has
 * (burst-riders.mjs has no typed immediate damage), so it is the row's `criticalFailureExtraDamage` GM note, applied by hand.
 */
const WEAKER_OF_RE = /^Each creature uses the weaker of its resistance or immunity to (piercing|bludgeoning|slashing)(?: or (piercing|bludgeoning|slashing))? damage(, and any that critically fails (?:its|the) save takes an additional \{D:\d+:[a-z]+\} damage after doubling)?\.?$/;
/**
 * #3650: "either a burst, distance 15 within 200 feet that deals 4d8 piercing damage or a burst, distance 10 within 100 feet that deals 6d8 piercing
 * damage. Either effect has a Reflex DC 29 basic save. When the troop is reduced to 2 segments, both areas are reduced by 5 feet."
 */
/** #3652: "The damage is either acid, fire, or electricity damage, depending on which type of bombs the battalion used." */
const CHOICE_SENTENCE_RE = /^The damage is either ([a-z]+), ([a-z]+),? or ([a-z]+) damage, depending on which type of [a-z ]+ used\.?$/;
/** #3652: "Creatures adjacent to the burst take 1d4 splash fire damage." (the ring just outside the burst). */
const SPLASH_RE = /^Creatures adjacent to the burst take (\d+d\d+) splash ([a-z]+) damage\.?$/;
const ALTERNATIVES_RE = /either a \{T:burst:(\d+)\} within (\d+) feet that deals \{D:(\d+d\d+):([a-z]+)\} damage or a \{T:burst:(\d+)\} within (\d+) feet that deals \{D:(\d+d\d+):([a-z]+)\} damage\. Either effect has an? \{C:(fortitude|reflex|will):(\d+):basic\} save\./;
const BOTH_AREAS_RE = /^When [^.]*? reduced to (\d+) segments?, both areas are reduced by (\d+) feet\.?$/;
/** The movement clause ending a burst sentence ("then the troop either Steps or Strides up to 15 feet toward the area they attacked"). */
const MOVE_RE = /,? then the [a-z]+ either Steps or Strides up to (\d+) feet toward the area they attacked/i;
/** #3647: abilities that stay a GM card, with the reason the audit gives. */
const NOT_COVERED_REASONS = Object.freeze({
  "Acid Rain": "its amnesia venom has no affliction row",
  "Tine and Tide": "needs the Cloak of High Tide state (a cone or burst, larger while the cloak is active)",
  "Fire Shortbows!": "damage by actions spent with two damage lines no trait limits (#3651)",
  "Windstorm": "needs forced movement (#3671)",
  "Fire in the Hole!": "its burst sentence (satchel charges, \"to all creatures in the area\") is not read yet; the Deafened critical-failure rider is (#3649)",
});

/**
 * #3718: Take Root's own sentences (the reviewed text of Lomori Sprout; any other wording stays uncovered): the requirement and planting, the hold clause at the
 * end of the burst sentence (its Escape DC is the `[[/act escape dc=N]]` enricher, read by `tokenize` as `{E:N}`), and the timed difficult terrain whose end frees
 * every creature still held. The hold needs the zone sentence (its subject, "the roots", and the Region that ends it).
 */
const PLANTS_SENTENCE_RE = /^Requirements The [a-z ]+ is on the ground Effect The [a-z ]+ plants themself in the ground\.?$/;
const HOLD_CLAUSE_RE = /(?: to creatures in the area)?;? on a failed save, a creature gains the Immobilized condition until it \{E:(\d+)\}\.?$/;
const ZONE_SENTENCE_RE = /^The (roots) also make the area difficult terrain for (\d+) minutes?, after which they decompose into fertile mulch; the area is no longer difficult terrain, and any creatures still immobilized by the \1 automatically Escape\.?$/;
const SECONDS_PER_MINUTE = 60;

/** #3650: mechanisms the table supports with no shipped row yet (tests with synthetic rows only); the first rows wait on the named tickets. */
export const MECHANISM_ONLY = Object.freeze({
  "cone mode": "first row: Tine and Tide (needs the Cloak of High Tide state)",
  damageByActions: "first row: Fire Shortbows! (needs #3651's two damage lines)",
});

/** #3653: the item frequencies scripts/burst-frequency.mjs enforces (a round one by the recharge store, the others by the use counter and refill stamp). */
const ENFORCED_PER = Object.freeze(["round", "day", "PT10M", "PT1M", "PT1H"]);
const frequencyEnforced = (f) => Number.isInteger(f?.max) && f.max >= 1 && ENFORCED_PER.includes(f.per);

const clean = (s) => s.replace(/\s+/g, " ").trim();

/** Splits at top-level `sep` (outside brackets). */
function splitTop(text, sep) {
  const out = [];
  let depth = 0;
  let cur = "";
  for (const ch of text) {
    if (ch === "[") depth++;
    else if (ch === "]") depth--;
    if (ch === sep && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

/** The text with each enricher turned into a token: `{T:burst:10}`, `{D:3d6:bludgeoning}` (one per line; `{D:?:raw}` when not plain dice), `{C:reflex:22:basic}`. */
export function tokenize(html) {
  let text = String(html ?? "");
  text = text.replace(/@Damage\[((?:[^\[\]]|\[[^\]]*\])*)\](?:\{[^}]*\})?/g, (_m, body) => {
    const [lines] = splitTop(body, "|");
    return splitTop(lines, ",")
      .map((line) => {
        const m = /^\(?(\d+d\d+(?:\+\d+)?|[1-9]\d*)\)?\[([^\]]*)\]$/.exec(line.trim()); // #3652: a flat whole number is a line too
        return m && !/persistent/.test(m[2]) ? `{D:${m[1]}:${m[2]}}` : `{D:?:${line.trim().replace(/[{}]/g, "")}}`;
      })
      .join(" ");
  });
  text = text.replace(/@Template\[([^\]]*)\](?:\{[^}]*\})?/g, (_m, body) => {
    const type = /(?:^|\|)(?:type:)?(burst|cone|line|emanation)(?=\||$)/.exec(body)?.[1] ?? "?";
    const dist = /distance:(\d+)/.exec(body)?.[1] ?? "?";
    return `{T:${type}:${dist}}`;
  });
  text = text.replace(/@Check\[([^\]]*)\](?:\{[^}]*\})?/g, (_m, body) => {
    const parts = body.split("|");
    const type = parts[0];
    const dc = /(?:^|\|)dc:(\d+)(?=\||$)/.exec(body)?.[1] ?? "?";
    const basic = parts.includes("basic");
    const flags = /options:([^|]*)/.exec(body)?.[1] ?? "";
    return `{C:${type}:${dc}:${basic ? "basic" : "plain"}${/inflicts:/.test(flags) ? ":inflicts" : ""}}`;
  });
  text = text.replace(/\[\[\/act escape dc=(\d+)\]\]\{[^}]*\}/g, "{E:$1}"); // #3718: a labelled Escape link keeps its DC (an unlabelled one reads as before)
  text = text.replace(/@UUID\[[^\]]*\]\{([^}]*)\}/g, "$1").replace(/@UUID\[[^\]]*\/([^/\]]+)\]/g, "$1").replace(/@UUID\[[^\]]*\.([A-Za-z-]+)\]/g, "$1"); // #3647: a bare compendium uuid ("...conditionitems.Item.Hidden") reads as its name
  text = text.replace(/\[\[\/act escape dc=(\d+)\]\](?:\{[^}]*\})?/g, "{E:$1}"); // #3828: the Escape DC the text states, kept as a token
  text = text.replace(/\[\[\/[^\]]*\]\](?:\{([^}]*)\})?/g, "$1").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ");
  return clean(text);
}

const sentencesOf = (text) => text.split(/(?<=[.!?])\s+(?=[A-Z{@])/).map((s) => s.trim()).filter(Boolean);
const SQUARES_RE = /reduced to \d+ (?:or fewer )?squares/i;
// #3648: "reduced to 8 or fewer squares" is the same shrink: a troop segment is 4 squares (Troop Defenses glossary), so N squares = N / 4 segments.
const SQUARES_SHRINK_RE = /^(?:When|Once|If) [^.]*?(?:reduced|reduces|is reduced)[^.]*? to (\d+)(?: or fewer)? squares,? (?:this|the|that)(?: area| burst)? (?:decreases|is reduced|shrinks|becomes|changes) to (?:a |an )?\{T:burst:(\d+)\}\.?$/i;
const SQUARES_PER_SEGMENT = 4;
/** `{ feet, whenSegmentsAtMost }` from a segments or a squares shrink sentence, or null (a squares count off a segment boundary is not read). */
function shrinkOf(s) {
  const seg = SHRINK_RE.exec(s);
  if (seg) return { feet: Number(seg[2]), whenSegmentsAtMost: Number(seg[1]) };
  const sq = SQUARES_SHRINK_RE.exec(s);
  if (sq && Number(sq[1]) > 0 && Number(sq[1]) % SQUARES_PER_SEGMENT === 0) return { feet: Number(sq[2]), whenSegmentsAtMost: Number(sq[1]) / SQUARES_PER_SEGMENT };
  return null;
}
const SHRINK_RE = /^(?:When|Once|If) [^.]*?(?:reduced|reduces|is reduced)[^.]*? to (\d+)(?: or fewer)? segments?,? (?:this|the|that) (?:area|burst) (?:decreases|is reduced|shrinks|becomes|changes) to (?:a |an )?\{T:burst:(\d+)\}\.?$/i;

/** #3650: the text with two alternative burst areas. `modes` carries each area; `rangeFeet`, `burstFeet` and `damage` are the first area's (for the table print). */
function parseAlternatives(text, sentences, alt) {
  const both = sentences.map((s) => BOTH_AREAS_RE.exec(s)).find(Boolean);
  const mode = (burst, range, dice, type) => ({ rangeFeet: Number(range), burstFeet: Number(burst), damage: [{ formula: dice, type }] });
  const modes = [mode(alt[1], alt[2], alt[3], alt[4]), mode(alt[5], alt[6], alt[7], alt[8])];
  const segmentShrink = both ? { reduceBy: Number(both[2]), whenSegmentsAtMost: Number(both[1]) } : null;
  const rest = sentences.filter((s) => !/either a \{T:burst:/.test(s) && !/^Either effect/.test(s) && !BOTH_AREAS_RE.test(s) && (/\{[TDC]:/.test(s) || CONDITION_RE.test(s))).join(" ");
  return { rangeFeet: modes[0].rangeFeet, burstFeet: modes[0].burstFeet, save: { type: alt[9], dc: Number(alt[10]) }, damage: modes[0].damage, modes, segmentShrink, rest };
}

/**
 * Reads the one text shape: flavor sentence(s), then ONE sentence naming `{T:burst:N} within M feet`, its damage line(s) and one basic save, then
 * optionally one segment-shrink sentence. Returns `{ rangeFeet, burstFeet, save: { type, dc }, damage: [{ formula, type, onlyTraits? }],
 * segmentShrink: { feet, whenSegmentsAtMost } | null, rest }`, or null when the text is not a basic-save burst at all. `rest` is every sentence
 * the shape does not account for (a rider, a condition on a failure); `classify` reads it.
 */
export function parseBurstAbility(html) {
  const text = tokenize(html);
  const sentences = sentencesOf(text);
  const alt = ALTERNATIVES_RE.exec(text);
  if (alt) return parseAlternatives(text, sentences, alt); // #3650
  const burstSentence = sentences.find((s) => /\{T:burst:\d+\} within \d+ feet/.test(s));
  if (!burstSentence) return null;
  const burst = /\{T:burst:(\d+)\} within (\d+) feet/.exec(burstSentence);
  const areas = sentences.filter((s) => !shrinkOf(s) && !SQUARES_RE.test(s)).join(" ").match(/\{T:/g).length;
  const wholeCheck = /\{C:(fortitude|reflex|will):(\d+|\?):basic/.exec(text);
  if (areas > 1 && wholeCheck && /\{D:/.test(text)) {
    // Two areas (alternatives, or an extra template): the table models one burst, so this is listed, never covered.
    return { rangeFeet: Number(burst[2]), burstFeet: Number(burst[1]), save: { type: wholeCheck[1], dc: wholeCheck[2] === "?" ? null : Number(wholeCheck[2]) }, damage: [], segmentShrink: null, rest: "", reasons: ["more than one area (alternative or extra burst/template)"] };
  }
  const check = /\{C:(fortitude|reflex|will):(\d+|\?):basic(:inflicts)?\}/.exec(burstSentence);
  if (!check || !/\{D:/.test(burstSentence)) return null;
  const burstIndex = sentences.indexOf(burstSentence);
  // #3718: Take Root's hold clause is read only beside its zone sentence; the clause is then not part of the burst sentence's unread tail.
  const zoneSentence = sentences.map((s, i) => [ZONE_SENTENCE_RE.exec(s), i]).find(([m, i]) => m && i > burstIndex);
  const holdClause = zoneSentence ? HOLD_CLAUSE_RE.exec(burstSentence) : null;
  const burstBody = holdClause ? burstSentence.replace(HOLD_CLAUSE_RE, ".") : burstSentence;
  const damage = [];
  const reasons = [];
  for (const m of burstBody.matchAll(/\{D:([^:}]*):([^}]*)\}(?: damage)?(?: to ([a-z]+))?/g)) {
    const [, formula, type, limit] = m;
    const persistent = formula === "?" ? /^(\d+d\d+|[1-9]\d*)\[persistent,([a-z]+)\]$/.exec(type) : null; // #3652: "1d4[persistent,fire]"
    if (persistent) {
      damage.push({ formula: persistent[1], type: persistent[2], persistent: true });
      continue;
    }
    if (formula !== "?" && type === "bleed") { // #3652: bleed damage is persistent damage
      damage.push({ formula, type, persistent: true });
      continue;
    }
    const choiceFlag = /^@item\.flags\.system\.rulesSelections\.([A-Za-z]+)$/.exec(type)?.[1];
    if (choiceFlag && /^\d+d\d+$/.test(formula)) { // #3652: a type chosen at use; the sentence naming the choices fills `typeChoices`
      damage.push({ formula, choiceFlag });
      continue;
    }
    if (formula === "?" || !/^[a-z]+$/.test(type)) {
      reasons.push(`a damage line that is not plain dice and one plain type, or is persistent (${type})`);
      continue;
    }
    const line = { formula, type };
    if (LIMIT_WORDS[limit]) line.onlyTraits = [LIMIT_WORDS[limit]];
    damage.push(line);
  }
  let segmentShrink = null;
  let choices = null; // #3652
  let splash = null; // #3652
  const rest = [];
  const riders = {}; // #3647
  const failureRiders = {}; // #3649: { fail?, criticalFailure? }
  let zone = null; // #3718
  let iwr = null; // #3726
  if (zoneSentence && holdClause) {
    zone = { difficult: true, durationSeconds: Number(zoneSentence[0][2]) * SECONDS_PER_MINUTE };
    (failureRiders.fail ??= []).push({ hold: { condition: "immobilized", escapeDC: Number(holdClause[1]), subject: `the ${zoneSentence[0][1]}` } });
  }
  sentences.forEach((s, i) => {
    if (i === burstIndex) return;
    if (zone && i === zoneSentence[1]) return; // #3718: read above, with its hold clause
    if (i < burstIndex && PLANTS_SENTENCE_RE.test(s)) { // #3718
      riders.gmNote = "plantsItself";
      return;
    }
    const shrink = shrinkOf(s);
    if (shrink && !segmentShrink && i > burstIndex) {
      segmentShrink = shrink;
      return;
    }
    if (i > burstIndex) {
      const choice = CHOICE_SENTENCE_RE.exec(s); // #3652
      if (choice) {
        choices = [choice[1], choice[2], choice[3]];
        return;
      }
      const splashed = SPLASH_RE.exec(s); // #3652
      if (splashed) {
        splash = [{ formula: splashed[1], type: splashed[2], feet: 5 }];
        return;
      }
      const weakerOf = WEAKER_OF_RE.exec(s); // #3726
      if (weakerOf && !iwr) {
        iwr = { weakerOf: [...new Set([weakerOf[1], weakerOf[2]].filter(Boolean))] };
        if (weakerOf[3]) riders.gmNote = "criticalFailureExtraDamage";
        return;
      }
      const failure = FAILURE_SENTENCES.map(([re, read]) => [re.exec(s), read]).find(([m]) => m);
      if (failure) {
        for (const [list, rider] of failure[1](failure[0])) {
          if (list === "gmNote") riders.gmNote = rider;
          else (failureRiders[list] ??= []).push(rider);
        }
        return;
      }
      const rider = RIDER_SENTENCES.find(([key, re]) => !riders[key] && re.test(s));
      if (rider) {
        riders[rider[0]] = rider[2](rider[1].exec(s));
        return;
      }
    }
    // A sentence before the burst sentence is flavor when it carries no mechanics.
    if (i < burstIndex && !/\{[TDC]:/.test(s) && !CONDITION_RE.test(s.replace(/\bpoisoned bolts\b/gi, "bolts"))) return; // #3651: "poisoned bolts" is flavor, not the condition
    rest.push(s);
  });
  // The burst sentence itself: its words before the burst are flavor (no condition word); from the burst on, only the matched pieces and filler
  // ("that deals", "damage", "with a ... save", "to undead") may remain. Anything else ("and exposing any creature to venom", "then the troop
  // Steps", "inflicts: deafened") is a rider the table does not model.
  const at = burstBody.indexOf("{T:burst:");
  const moveMatch = MOVE_RE.exec(burstBody);
  if (moveMatch) riders.move = { feet: Number(moveMatch[1]), toward: "burstCenter" };
  for (const line of damage) {
    if (!line.choiceFlag) continue;
    if (choices) line.typeChoices = choices;
    else reasons.push(`a damage type chosen at use that the text does not list (${line.choiceFlag})`);
  }
  const tail = burstBody
    .slice(at)
    .replace(MOVE_RE, " ")
    .replace(/\{[TDC]:[^}]*\}/g, " ")
    .replace(/\bwithin \d+ feet\b/gi, " ")
    .replace(/\bof (?:the|this|their|its) (?:(?!and\b|then\b|also\b|or\b)[a-z'-]+ ?){1,3}(?=takes?\b|deals?\b|\{|[,.()]|$)/gi, " ")
    .replace(/\b(?:that |which )?(?:deals|dealing|deal|takes|take)\b|\bdamage\b|\bplus\b|\bsaving throw\b|\bsave\b|\bwith an?\b|\bin an?\b|\bto (?:undead|fiends?|constructs?|fey|demons|devils)\b|\band\b/gi, " ")
    .replace(/[\s,.()]+/g, " ")
    .trim();
  if (tail || (/inflicts/.test(burstSentence) && !Object.keys(failureRiders).length) || CONDITION_RE.test(burstBody.slice(0, at).replace(/\{[TDC]:[^}]*\}/g, " "))) rest.push(burstSentence);
  return {
    rangeFeet: Number(burst[2]),
    burstFeet: Number(burst[1]),
    save: { type: check[1], dc: check[2] === "?" ? null : Number(check[2]) },
    damage,
    ...(splash ? { splash } : {}), // #3652
    segmentShrink,
    ...(Object.keys(riders).length ? { riders } : {}),
    ...(Object.keys(failureRiders).length ? { failureRiders } : {}), // #3649
    ...(zone ? { zone } : {}), // #3718
    ...(iwr ? { iwr } : {}), // #3726
    rest: rest.join(" "),
    ...(reasons.length ? { reasons } : {}),
  };
}

/** `{ covered, reason }`: covered only when the table models every part of the text. */
export function classify(parsed) {
  if (!parsed) return { covered: false, reason: "not a basic-save burst" };
  if (SQUARES_RE.test(parsed.rest)) return { covered: false, reason: "the area shrinks by squares left, not by segments" };
  if (parsed.reasons?.length) return { covered: false, reason: parsed.reasons[0] };
  if (!SAVES.includes(parsed.save.type) || parsed.save.dc == null) return { covered: false, reason: "the save has no fixed DC" };
  if (!parsed.damage.length) return { covered: false, reason: "no damage line" };
  if (parsed.damage[0].onlyTraits) return { covered: false, reason: "the first damage line is trait-limited" };
  if (parsed.damage[0].persistent) return { covered: false, reason: "the first damage line is persistent" }; // #3652
  if (parsed.rest) {
    const m = CONDITION_RE.exec(parsed.rest);
    if (m && /critical|fail|inflict|prone|knocked|slowed|stunned|blinded|deafened|clumsy|dazzled|frightened|sickened|enfeebled|grabbed|restrained|paralyzed|persistent|ignite|fire|poison/i.test(m[0])) {
      return { covered: false, reason: `a condition or effect on a failure (${m[0]}): ${parsed.rest.slice(0, 90)}` };
    }
    return { covered: false, reason: `a rider or an unparsed sentence: ${parsed.rest.slice(0, 90)}` };
  }
  return { covered: true, reason: null };
}

/** Rows `{ creature, ability, pack, actions, frequency, parsed, covered, reason, descriptionHash }` for every action of `actors`
 * (`{ name, items, pack? }`) that is a basic-save burst, sorted by ability then creature. An action with a frequency the gate does not enforce (#3653), or
 * that is not 1-3 actions, is never covered (the cost is read from the item). */
export function auditBasicBursts(actors) {
  const rows = [];
  for (const actor of actors) {
    for (const item of actor.items ?? []) {
      if (item.type !== "action") continue;
      const html = item.system?.description?.value;
      const parsed = parseBurstAbility(html);
      if (!parsed) continue;
      let { covered, reason } = classify(parsed);
      if (!covered && NOT_COVERED_REASONS[item.name]) reason = NOT_COVERED_REASONS[item.name];
      const actions = item.system?.actions?.value ?? null;
      if (covered && item.system?.frequency && !frequencyEnforced(item.system.frequency)) ({ covered, reason } = { covered: false, reason: "the ability has a use frequency the gate does not enforce (scripts/burst-frequency.mjs)" }); // #3653
      if (covered && !(item.system?.actionType?.value === "action" && Number.isInteger(actions) && actions >= 1 && actions <= 3)) ({ covered, reason } = { covered: false, reason: "not a 1-3 action activity" });
      rows.push({ creature: actor.name, ability: item.name, pack: actor.pack ?? null, actions, frequency: item.system?.frequency ?? null, parsed, covered, reason, descriptionHash: descriptionHash(html) });
    }
  }
  const key = (r) => `${r.ability}\u0000${r.creature}\u0000${r.descriptionHash}`;
  return rows.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

function* actorFiles(dir) {
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* actorFiles(path);
    else if (name.endsWith(".json")) yield path;
  }
}

function main() {
  const dir = pf2eDataDirOrExit();
  const actors = [];
  for (const file of actorFiles(dir)) {
    let actor;
    try { actor = JSON.parse(readFileSync(file, "utf8")); } catch { continue; }
    if (actor?.type === "npc" && Array.isArray(actor.items)) actors.push({ name: actor.name, items: actor.items, pack: relative(dir, file) });
  }
  const rows = auditBasicBursts(actors);
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify(rows, null, 1));
    return;
  }
  const names = new Map();
  for (const r of rows) {
    const k = `${r.ability}|${r.descriptionHash}`;
    if (!names.has(k)) names.set(k, r);
  }
  const distinct = [...names.values()];
  console.log("| ability | creature | range | burst | shrink | save | damage | verdict |\n|---|---|---|---|---|---|---|---|");
  for (const r of distinct) {
    const p = r.parsed;
    const dmg = p.damage.map((d) => `${d.formula} ${d.type}${d.onlyTraits ? ` (${d.onlyTraits})` : ""}`).join(" + ");
    const shrink = p.segmentShrink ? `${p.segmentShrink.feet} at <=${p.segmentShrink.whenSegmentsAtMost}` : "";
    console.log(`| ${r.ability} | ${r.creature} | ${p.rangeFeet} | ${p.burstFeet} | ${shrink} | ${p.save.type} ${p.save.dc} | ${dmg} | ${r.covered ? "covered" : `not covered: ${r.reason}`} |`);
  }
  console.error(`mechanism only, no shipped row yet: ${Object.entries(MECHANISM_ONLY).map(([k, v]) => `${k} (${v})`).join("; ")}`);
  console.error(`${rows.length} actions, ${distinct.length} distinct texts, ${distinct.filter((r) => r.covered).length} covered, ${distinct.filter((r) => !r.covered).length} not covered`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
