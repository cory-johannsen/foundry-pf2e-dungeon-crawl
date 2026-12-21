/**
 * #987: pure recognition for the custom save-ability outcome kinds that
 * #935's condition/penalty grammar cannot express -- no Foundry API surface.
 * `extractOutcomeEffects(text)` consumes the recognized phrases from one
 * degree block's text (dashes already normalized) and returns the
 * `OutcomeEffect[]` plus the text left over, which the caller (npc-ability-
 * parse.mjs) still runs through its own condition/penalty/leftover checks,
 * so the all-or-nothing rule is unchanged: anything not consumed by either
 * grammar keeps the whole ability reportOnly.
 *
 * Effect kinds (a closed, discriminated list):
 *   wasteActions        { n, window: "nextTurn" }
 *   restrictActions     { onlyActions: [{type:"save", save, dc:null}], endsOn: "saveSuccess" }
 *   nextRollModifier    { selector, type, value, windowSeconds, predicate, note }
 *   rollTwiceModifier   { mode: "worse"|"better", scope: "nextOne"|"allWithinWindow", selector, windowSeconds, predicate, note }
 *   damageTypeCurse     { to, durationSeconds, suppressible }
 *   forcedMove          { op: "push"|"pull", feet, directionFrom: "source" }
 *                       #1104 (reviewed area-move table only, never parsed from text):
 *                       { op: "orbit", direction: "clockwise"|"counterclockwise", feet }
 *                       moves the target around the source along the ring it stands on;
 *                       { op: "areaChoice", feet } is the generic Hurricane Blast move whose
 *                       direction the source picks per use (executeAreaMove resolves it to
 *                       a push or an orbit before it is applied).
 *   breath              { holdBreath, suffocating, escape: {save, dc:null}|null }
 *   traitEdit           { resistances[], weaknesses[], immunities[], durationSeconds }
 *   memoryLoss          { scope: "targetMemory" | "lastMinutes:N" }
 *   spellEffect         { spellName, spellUuid, resolvable }  (#988, random-table entries only)
 *   traitCurse          { grantsItem: {uuid, name}|null, tokenFilter: "grayscale"|null, durationSeconds: null (unlimited),
 *                         wishIfTargetTrait: string|null }  (#1096; reviewed override only -- Curse of Darkness.
 *                         The ability's own "temporarily immune" window is the descriptor's immuneSeconds, not an effect field.)
 *   expose              { affliction, source: "sourceItem"|"compendium"|"table", saveOnExposure: true, unconditional?: true }
 *                         (#1103; "exposed to <name>" -- the resolver refines `source`; `unconditional` is the
 *                         "Regardless of the result" form that applies on every degree)
 *   chosenSkillPair     { pick: "targetHighest", magnitude: 1|2, durationSeconds, skill?: slug }
 *                         (#1609; reviewed override only -- Steal Knowledge. A paired status penalty on the
 *                         target and bonus on the actor for the target's highest-modifier core skill;
 *                         `skill` is filled in only in the applied summary.)
 *   unveilSecret        { durationSeconds }
 *                         (#1612; reviewed override only -- Unveil Secret. Creates the module marker effect that
 *                         locks Frightened and lets the dragon reveal the secret; the Frightened 1 itself is the
 *                         degree's ordinary condition.)
 *   flashWeb            { escapeDc }
 *                         (#1663; reviewed override only -- Flash Web. Creates the module marker effect that
 *                         locks Sickened until the creature Escapes (flash-web.mjs); the Sickened 1 itself is the
 *                         degree's ordinary condition.)
 *   cantSpeak           { durationSeconds, restrictsSpeech }
 *                         (#1664; reviewed override only -- Steal Breath. Creates the module marker effect
 *                         "Steal Breath" (steal-breath.mjs): the carrion breath for 1 minute, and when
 *                         `restrictsSpeech` the creature can't speak, so an AI target drops auditory actions
 *                         and a player's auditory rolls are gated.)
 * `dc: null` means "the ability's own DC" (filled in when applied).
 */

const UNIT_SECONDS = { round: 6, minute: 60, hour: 3600, day: 86400 };
const NUMBER_WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const COUNT = `\\d+|${Object.keys(NUMBER_WORDS).join("|")}`;
const UNITS = "rounds?|minutes?|hours?|days?";

function toSeconds(count, unit) {
  const n = /^\d+$/.test(count) ? Number(count) : NUMBER_WORDS[count.toLowerCase()];
  return n * UNIT_SECONDS[unit.toLowerCase().replace(/s$/, "")];
}
const toCount = (count) => (/^\d+$/.test(count) ? Number(count) : NUMBER_WORDS[count.toLowerCase()]);

/** The damage types a curse or edit may name (the system's damage types). */
export const OUTCOME_DAMAGE_TYPES = Object.freeze([
  "acid", "bleed", "bludgeoning", "cold", "electricity", "fire", "force", "mental",
  "piercing", "poison", "slashing", "sonic", "spirit", "vitality", "void",
]);
const DAMAGE_TYPE = OUTCOME_DAMAGE_TYPES.join("|");

/** Roll kinds a next-roll modifier may name -> the system's FlatModifier/
 * RollTwice selector domains. */
const ROLL_SELECTORS = Object.freeze({
  "saving throw": "saving-throw",
  "attack roll": "attack-roll",
  "skill check": "skill-check",
  check: "all",
});
const ROLL = Object.keys(ROLL_SELECTORS).join("|");
/** Effect traits a "against a <trait> effect" qualifier may name. */
const EFFECT_TRAITS = new Set([
  "arcane", "divine", "occult", "primal", "fire", "cold", "acid", "electricity", "sonic", "mental", "poison",
  "fear", "emotion", "illusion", "death", "necromancy", "enchantment", "evocation", "curse", "disease",
  "visual", "auditory", "olfactory", "incapacitation", "light", "darkness", "holy", "unholy",
]);

const WINDOW = `(?:\\s+within the next (?:(${COUNT}) )?(${UNITS}))?`;
const AGAINST = `(?:\\s+against an? ([a-z]+) effect(?:\\s+from ([^.,;]+?)(?=\\s*(?:[.,;]|$)))?)?`;
const SUBJECT = "(?:it|they|the target|the creature)";

const WASTE_RE = new RegExp(`\\b(?:must )?waste (${COUNT}) actions? on (?:its|their) next turn(?:\\s+[a-z]+ing)?`, "i");
const RESTRICT_RE = new RegExp(
  `\\bthe only action ${SUBJECT} can take is to attempt an? (fortitude|reflex|will) save(?: against [^,.]+)?(?:,? which is a single action)?`,
  "i",
);
const NEXT_MODIFIER_RE = new RegExp(
  `(?:takes?|suffers?)\\s+an?\\s+-(\\d+)\\s+(status|circumstance|item)\\s+penalty\\s+to\\s+the\\s+next\\s+(${ROLL})\\s+${SUBJECT}\\s+attempts?${WINDOW}${AGAINST}`,
  "i",
);
const ROLL_TWICE_RE = new RegExp(
  `\\bfor the next (${ROLL}) ${SUBJECT} attempts?${WINDOW}${AGAINST},\\s*${SUBJECT} rolls? twice and takes? the (worse|better) result`,
  "i",
);
const CURSE_RE = new RegExp(
  `(?:is|are) cursed for (${COUNT}) (${UNITS})\\.?\\s*While cursed, any damage (?:the cursed creature|it|they) would deal(?: by any means)? becomes (${DAMAGE_TYPE}) damage(?:,? regardless of the original damage type)?`,
  "i",
);
const SUPPRESS_RE = /\bThe cursed creature can temporarily suppress the curse for 1 round as an action\b/i;
const FORCED_MOVE_RE = new RegExp(
  `\\b(?:is|are) (pushed|pulled) (?:up to )?(\\d+) feet(?: (?:away from|toward|towards) (?:the |this )?[a-z'’-]+(?: (?!and\\b|or\\b|for\\b|until\\b)[a-z'’-]+)?)?`,
  "i",
);
const HOLD_BREATH_RE = /\b(?:is|are) holding (?:its|their) breath\b|\bmust hold (?:its|their) breath or begin suffocating\b/i;
const SUFFOCATING_RE = /\bbegins? suffocating\b/i;
const ESCAPE_RE = new RegExp(
  `If ${SUBJECT} succeeds at (?:its|their) (fortitude|reflex|will) save while suffocating, ${SUBJECT} coughs? up the water and can breathe again`,
  "i",
);
/** Narrative on a mild outcome ("coughs up water"), no mechanical meaning. */
const BREATH_FLAVOR_RE = /\bcoughs? up (?:the )?water\b/i;
const RESISTANCE_RE = new RegExp(
  `\\b(?:gains?|has|have) (resistance|weakness) (\\d+) to (${DAMAGE_TYPE})(?: damage)? for (${COUNT}) (${UNITS})`,
  "i",
);
const IMMUNITY_EDIT_RE = new RegExp(`\\bbecomes? immune to (${DAMAGE_TYPE})(?: damage)? for (${COUNT}) (${UNITS})`, "i");
const MEMORY_RE = /\b(?:the creature|the target|it) loses the target memory\b/i;
/** #988: "The target loses its last 5 minutes of memory". */
const MEMORY_LAST_RE = new RegExp(`\\b(?:the creature|the target|it) loses (?:its|their) last (${COUNT}) (minutes?|hours?) of memory\\b`, "i");

/** #1103: the affliction name of an "exposed to <name>" phrase: lower-case
 * words up to the sentence end, a comma/semicolon or " and" (a following
 * clause). A leading article/pronoun ("the elements") is not an affliction. */
const AFFLICTION_NAME = "(?!(?:the|a|an|its|their|his|her|this|that|these|those)\\b)([a-z][a-z'’-]*(?: [a-z][a-z'’-]*)*?)(?=\\s*(?:[.,;]|$)|\\s+and\\b)";
const REGARDLESS_EXPOSE_RE = new RegExp(
  `\\bregardless of the result(?: of (?:its|their|the) save)?,?\\s+(?:the creature|the target|it) is exposed to ${AFFLICTION_NAME}`,
  "i",
);
const EXPOSE_RE = new RegExp(`\\bexposed to ${AFFLICTION_NAME}`, "i");

/** #1103: consumes the "exposed to <affliction>" phrases from `text`
 * (`{ effects, remaining }`). Exported for the inline-outcome grammar, which
 * allows no other custom kind. */
export function extractExposeEffects(text) {
  const effects = [];
  let remaining = text.replace(REGARDLESS_EXPOSE_RE, (...m) => {
    effects.push({ kind: "expose", affliction: m[1].toLowerCase(), source: "sourceItem", saveOnExposure: true, unconditional: true });
    return " ";
  });
  remaining = remaining.replace(EXPOSE_RE, (...m) => {
    effects.push({ kind: "expose", affliction: m[1].toLowerCase(), source: "sourceItem", saveOnExposure: true });
    return " ";
  });
  return { effects, remaining };
}

/** "a divine warden of Pharasma or worshipper of Pharasma": a deity's
 * servant-creature or follower. pf2e exposes a follower's deity as the origin
 * roll option `origin:deity:slug:<deity>` (a character's primary deity); an
 * NPC has no deity item, so the module marks the servant itself (see
 * `servantMarker` in save-outcome-effects.mjs) when it uses the ability. */
const DEITY_ORIGIN_RE = /^an?\s+[a-z' -]+? of ([a-z]+) or (?:an? )?worshipper of ([a-z]+)$/i;

function qualifier(trait, origin) {
  const predicate = trait && EFFECT_TRAITS.has(trait.toLowerCase()) ? [`item:trait:${trait.toLowerCase()}`] : null;
  const deityMatch = origin ? DEITY_ORIGIN_RE.exec(origin.trim()) : null;
  const deity = deityMatch && deityMatch[1].toLowerCase() === deityMatch[2].toLowerCase() ? deityMatch[1].toLowerCase() : null;
  // A trait outside the closed list, or an origin the roll options cannot
  // test, is carried as a GM-visible note rather than guessed at. A deity
  // origin is enforced (`originDeity`), so it needs no note.
  const note = origin && !deity ? `against a ${trait ?? ""} effect from ${origin.trim()}`.replace(/\s+/g, " ") : null;
  return { predicate, unknownTrait: Boolean(trait) && !predicate, note, originDeity: deity };
}

/**
 * Consumes every recognized custom-outcome phrase from `text`. Returns
 * `{ effects, remaining }`, or `null` when a recognized phrase is malformed
 * (an unknown effect trait: the penalty would apply too widely, so the
 * ability must stay reportOnly).
 */
export function extractOutcomeEffects(text) {
  const effects = [];
  let invalid = false;
  let remaining = text;
  const take = (re, build) => {
    remaining = remaining.replace(re, (...m) => {
      const effect = build(m);
      if (effect === null) invalid = true;
      else effects.push(effect);
      return " ";
    });
  };

  const exposed = extractExposeEffects(remaining);
  effects.push(...exposed.effects);
  remaining = exposed.remaining;
  take(WASTE_RE, (m) => ({ kind: "wasteActions", n: toCount(m[1]), window: "nextTurn" }));
  take(RESTRICT_RE, (m) => ({
    kind: "restrictActions",
    onlyActions: [{ type: "save", save: m[1].toLowerCase(), dc: null }],
    endsOn: "saveSuccess",
  }));
  take(ROLL_TWICE_RE, (m) => {
    const q = qualifier(m[4], m[5]);
    if (q.unknownTrait) return null;
    return {
      kind: "rollTwiceModifier",
      mode: m[6].toLowerCase(),
      scope: "nextOne",
      selector: ROLL_SELECTORS[m[1].toLowerCase()],
      windowSeconds: m[3] ? toSeconds(m[2] ?? "1", m[3]) : null,
      predicate: q.predicate,
      ...(q.originDeity ? { originDeity: q.originDeity } : {}),
      note: q.note,
    };
  });
  take(NEXT_MODIFIER_RE, (m) => {
    const q = qualifier(m[6], m[7]);
    if (q.unknownTrait) return null;
    return {
      kind: "nextRollModifier",
      selector: ROLL_SELECTORS[m[3].toLowerCase()],
      type: m[2].toLowerCase(),
      value: -Number(m[1]),
      windowSeconds: m[5] ? toSeconds(m[4] ?? "1", m[5]) : null,
      predicate: q.predicate,
      ...(q.originDeity ? { originDeity: q.originDeity } : {}),
      note: q.note,
    };
  });
  take(CURSE_RE, (m) => ({
    kind: "damageTypeCurse",
    to: m[3].toLowerCase(),
    durationSeconds: toSeconds(m[1], m[2]),
    suppressible: false,
  }));
  const curse = effects.find((e) => e.kind === "damageTypeCurse");
  if (curse) {
    take(SUPPRESS_RE, () => {
      curse.suppressible = true;
      return { kind: "_consumed" };
    });
  }
  take(FORCED_MOVE_RE, (m) => ({
    kind: "forcedMove",
    op: m[1].toLowerCase() === "pushed" ? "push" : "pull",
    feet: Number(m[2]),
    directionFrom: "source",
  }));
  take(ESCAPE_RE, (m) => ({ kind: "breath", holdBreath: false, suffocating: false, escape: { save: m[1].toLowerCase(), dc: null } }));
  take(HOLD_BREATH_RE, () => ({ kind: "breath", holdBreath: true, suffocating: false, escape: null }));
  take(SUFFOCATING_RE, () => ({ kind: "breath", holdBreath: false, suffocating: true, escape: null }));
  take(BREATH_FLAVOR_RE, () => ({ kind: "_consumed" }));
  take(RESISTANCE_RE, (m) => {
    const entry = { type: m[3].toLowerCase(), value: Number(m[2]) };
    const isResistance = m[1].toLowerCase() === "resistance";
    return {
      kind: "traitEdit",
      resistances: isResistance ? [entry] : [],
      weaknesses: isResistance ? [] : [entry],
      immunities: [],
      durationSeconds: toSeconds(m[4], m[5]),
    };
  });
  take(IMMUNITY_EDIT_RE, (m) => ({
    kind: "traitEdit",
    resistances: [],
    weaknesses: [],
    immunities: [{ type: m[1].toLowerCase() }],
    durationSeconds: toSeconds(m[2], m[3]),
  }));
  take(MEMORY_RE, () => ({ kind: "memoryLoss", scope: "targetMemory" }));
  take(MEMORY_LAST_RE, (m) => ({ kind: "memoryLoss", scope: `lastMinutes:${Math.round(toSeconds(m[1], m[2]) / 60)}` }));

  if (invalid) return null;
  return { effects: mergeBreathEffects(effects.filter((e) => e.kind !== "_consumed")), remaining };
}

/** One degree's breath phrases ("is holding its breath", "begins
 * suffocating", the escape sentence) describe one state: a single effect. */
function mergeBreathEffects(effects) {
  const breath = effects.filter((e) => e.kind === "breath");
  if (breath.length < 2) return effects;
  const merged = {
    kind: "breath",
    holdBreath: breath.some((b) => b.holdBreath),
    suffocating: breath.some((b) => b.suffocating),
    escape: breath.find((b) => b.escape)?.escape ?? null,
  };
  const out = [];
  let placed = false;
  for (const e of effects) {
    if (e.kind !== "breath") out.push(e);
    else if (!placed) {
      out.push(merged);
      placed = true;
    }
  }
  return out;
}

/** "As failure, but the misfortune effect applies to all applicable saving
 * throws" -> the roll-twice scope change, `null` when the suffix is not one. */
export function parseScopeAllSuffix(suffix) {
  return /^the [a-z]+ effect applies to all applicable (?:saving throws|attack rolls|checks|skill checks)$/i.test(suffix.trim())
    ? { scopeAll: true }
    : null;
}

/** "the curse's duration is 1 hour" -> seconds, `null` when not that. */
export function parseCurseDurationSuffix(suffix) {
  const m = new RegExp(`^the curse['’]s duration is (${COUNT}) (${UNITS})$`, "i").exec(suffix.trim());
  return m ? toSeconds(m[1], m[2]) : null;
}

/** A degree's effects with a reference's changes applied: a new duration
 * for curses/edits ("As success, but the curse's duration is 1 hour"), and
 * the all-saves scope for roll-twice ("...applies to all applicable saving
 * throws"). `null` when a scope change has no roll-twice effect to change. */
export function applyEffectsReference(effects, ref) {
  const out = effects.map((e) => ({ ...e }));
  if (ref.scopeAll) {
    if (!out.some((e) => e.kind === "rollTwiceModifier")) return null;
    for (const e of out) if (e.kind === "rollTwiceModifier") e.scope = "allWithinWindow";
  }
  if (ref.durationSeconds != null) {
    for (const e of out) if (e.kind === "damageTypeCurse" || e.kind === "traitEdit") e.durationSeconds = ref.durationSeconds;
  }
  return out;
}

function durationLabel(seconds) {
  for (const [unit, n] of [["day", 86400], ["hour", 3600], ["minute", 60]]) {
    if (seconds % n === 0) return `${seconds / n} ${unit}`;
  }
  return `${Math.max(1, Math.ceil(seconds / 6))} round`;
}

/** The deterministic one-line description of one effect (the reasoning
 * model's and GM card's view of a degree). */
export function describeOutcomeEffect(effect) {
  switch (effect.kind) {
    case "wasteActions": return `waste ${effect.n} action${effect.n === 1 ? "" : "s"} next turn`;
    case "restrictActions": return `only action: ${effect.onlyActions.map((a) => `${a.save} save`).join(" or ")}`;
    case "nextRollModifier":
      return `${effect.value} ${effect.type} penalty to next ${effect.selector}${effect.windowSeconds ? ` (${durationLabel(effect.windowSeconds)})` : ""}`;
    case "rollTwiceModifier":
      return `${effect.scope === "nextOne" ? "next" : "all"} ${effect.selector} roll twice, take ${effect.mode === "worse" ? "worse" : "better"}${effect.windowSeconds ? ` (${durationLabel(effect.windowSeconds)})` : ""}`;
    case "damageTypeCurse":
      return `cursed: damage dealt becomes ${effect.to} (${durationLabel(effect.durationSeconds)})`;
    case "forcedMove":
      // #1104: an orbit moves the target around the source; an areaChoice is
      // moved in whichever direction the source picks.
      if (effect.op === "orbit") return `moved ${effect.feet} ft ${effect.direction === "counterclockwise" ? "counterclockwise" : "clockwise"} around the source`;
      if (effect.op === "areaChoice") return `moved ${effect.feet} ft (away, clockwise or counterclockwise, the source's choice)`;
      return `${effect.op === "push" ? "pushed" : "pulled"} ${effect.feet} ft`;
    case "breath":
      return [effect.holdBreath ? "holding breath" : null, effect.suffocating ? "suffocating" : null, effect.escape ? `escape: ${effect.escape.save} save` : null]
        .filter(Boolean).join(", ") || "breath";
    case "traitEdit":
      return [
        ...effect.resistances.map((r) => `resistance ${r.value} ${r.type}`),
        ...effect.weaknesses.map((r) => `weakness ${r.value} ${r.type}`),
        ...effect.immunities.map((r) => `immune ${r.type}`),
      ].join(", ") + ` (${durationLabel(effect.durationSeconds)})`;
    case "memoryLoss": {
      const what = effect.scope?.startsWith("lastMinutes:")
        ? `loses its last ${effect.scope.slice("lastMinutes:".length)} minutes of memory`
        : "loses the target memory";
      // #1214: a timed marker says when the memory goes.
      return typeof effect.durationSeconds === "number" ? `${what} when the effect ends in ${durationLabel(effect.durationSeconds)}` : what;
    }
    // #1214: a descriptive marker is labeled by its own name.
    case "noteMarker": return effect.name;
    case "spellEffect": return `takes the effects of the ${effect.spellName} spell`;
    // #1102: a compendium effect item granted as the outcome (Mark Target), and Hypnosis's dropped items.
    case "grantEffect": return `gains ${String(effect.name ?? "an effect").replace(/^Effect:\s*/, "")}`;
    // #1610: Corrupt Water queues items; the GM's dialog deletes them.
    case "destroyLiquids": return "liquid magic and alchemical items below the source's level are destroyed (GM confirms)";
    case "dropHeldItems": return "drops the items it is carrying";
    case "traitCurse":
      return `cursed (${effect.durationSeconds == null ? "unlimited" : durationLabel(effect.durationSeconds)}): ${[
        effect.grantsItem?.name ? `gains ${effect.grantsItem.name}` : null,
        effect.tokenFilter === "grayscale" ? "washed out to gray" : null,
      ].filter(Boolean).join(", ") || "no listed trait"}${effect.wishIfTargetTrait ? `; on a ${effect.wishIfTargetTrait} only a Wish removes it` : ""}`;
    case "chosenSkillPair": {
      const skill = effect.skill ? effect.skill[0].toUpperCase() + effect.skill.slice(1) : "the target's highest skill";
      return `Steal Knowledge: -${effect.magnitude}/+${effect.magnitude} to ${skill}`;
    }
    case "cantSpeak": return effect.restrictsSpeech === true ? "can't speak for 1 minute" : "its breath reeks of carrion for 1 minute";
    case "flashWeb": return `can't reduce Sickened until it Escapes (DC ${effect.escapeDc ?? 20})`;
    case "unveilSecret": return "can't reduce Frightened for 1 minute or until the dragon reveals the secret (a reaction: roll twice, take the lower)";
    case "expose": return `exposed to ${effect.affliction}`;
    // #1097: aura-linked save abilities.
    case "auraMarker": return "affected by its nymph's beauty aura";
    case "hostileActionBlock": return effect.scope === "all" ? "can't use hostile actions" : "can't use hostile actions against the source (1 hour)";
    // #1903: a Compendium effect applied as a spell degree's outcome (Calm's -1 attack penalty).
    case "linkedEffect": return "takes the linked spell effect";
    // #3290: Dominate's Controlled (the module's controlled-creature record).
    case "control": return effect.control?.resave ? "controlled by the caster, with a new Will save at the end of each of its turns" : "controlled by the caster (no automatic new save: only on an order against its nature)";
    case "untilVisionRestored": return "blinded until its vision is restored";
    default: return effect.kind;
  }
}
