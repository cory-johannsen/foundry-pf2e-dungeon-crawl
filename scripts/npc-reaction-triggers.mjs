/**
 * #961: pure trigger/effect recognition for the "other" NPC reaction
 * families (attack-triggered counters, proximity, grab, damage-taken /
 * hit-reactive) -- no Foundry API surface. A closed grammar of Trigger
 * phrasings yields one of nine kinds; the Effect text is accepted only when
 * every sentence fits a recognized shape (all-or-nothing: any unconsumed
 * sentence makes the reaction `null`, never partially modeled).
 *
 * Grammar patterns were written against the real Monster Core / Bestiary
 * 1-3 / adventure-bestiary reaction text in the pf2e system packs (see
 * tests/fixtures/npc-other-reaction-audit.json for the measured yield).
 *
 * Only `counterStrike` is executable today, and only for triggers whose
 * event the module emits (`WIRED_TRIGGERS`); everything else is recognized
 * (so the audit can count it) but never offered.
 */
import { findReactionOverride } from "./npc-reaction-overrides.mjs";
import { stripHtml } from "./npc-reaction-text.mjs";

export { stripHtml };

/** Trigger kinds the module emits events for (dungeon-combat.mjs). */
export const WIRED_TRIGGERS = Object.freeze([
  "allyAttacked",
  "attackedInReach",
  // #1403: a creature in reach Strikes or attempts a skill check (the Strike half is emitted
  // from the attack-reaction path; Tail Lash, Wrappings Lash)
  "actionInReach",
  // #1403: the reactor itself Grabs a creature (Deadly Mandibles; emitted from the recordGrab observer)
  "reactorGrabs",
  "reactorHit",
  // #1893: a creature the reactor holds critically fails a skill check to Escape (a createChatMessage handler)
  "escapeCritFail",
  // #1402: a creature took damage (emitted from the actor-update damage detector)
  "reactorDamaged",
  // #1344: proximity (approach / end of turn / start of turn)
  "proximityApproach",
  "proximityEndTurn",
  "proximityStartTurn",
  // #2312: the reactor's own Strike hit and dealt damage (Beheaded Bison Toss; emitted by finishOwnDamage)
  "ownStrikeHit",
]);

/** Effect shapes the module can execute. */
export const EXECUTABLE_SHAPES = Object.freeze(["counterStrike", "saveCondition", "saveDamage", "saveEffectWithDamage", "useAbility", "strideStrike", "shoveReaction", "tossMove"]);

const always = () => true;

/** The Trigger sentence and the Effect sentence(s) of a reaction item, as
 * plain text. A reaction with no `<strong>Trigger</strong>` block yields a
 * `null` trigger (the override table may still cover it). */
export function splitReactionText(html) {
  const text = String(html ?? "");
  const triggerMatch = /<strong>\s*Trigger\s*<\/strong>([\s\S]*?)(?:<\/p>|<hr)/i.exec(text);
  const effectMatch = /<strong>\s*Effect\s*<\/strong>([\s\S]*?)(?:<\/p>|<hr|$)/i.exec(text);
  return {
    trigger: triggerMatch ? stripHtml(triggerMatch[1]).replace(/[.\s]+$/, "") : null,
    effect: effectMatch ? stripHtml(effectMatch[1]) : null,
    hasSaveOrDamage: /@Check\[|@Damage\[/.test(text),
  };
}

const THE = String.raw`(?:the |The )?`;
const POSS = String.raw`[A-Za-z' -]+?'s`;

export function parseReactionTrigger(item) {
  if (item?.system?.actionType?.value !== "reaction") return null;
  const { trigger } = splitReactionText(item.system?.description?.value);
  if (!trigger) return null;
  let m;

  // "A creature within [the] reach of the witchwarg's jaws attacks one of the witchwarg's allies"
  if ((m = new RegExp(String.raw`^A creature within (?:the )?reach of ${THE}${POSS} ([a-z ]+?) attacks one of ${THE}${POSS} allies$`, "i").exec(trigger))) {
    return { kind: "allyAttacked", params: { limb: m[1].toLowerCase(), rangeFeet: null } };
  }
  // "A creature within 10 feet damages the feathered bear's ally with a melee attack" is a damage trigger, not wired.
  // "An enemy damages the archon's ally and both are within 15 feet of the archon"
  if ((m = /^(?:An enemy|A creature [a-z ]*?) damages (?:an ally of |one of |the |[a-z' ]+'s )?[a-z' -]*?ally\b.*?(?:both .*?within (\d+) feet)?/i.exec(trigger)) && /\bdamages\b/i.test(trigger) && /\bally\b/i.test(trigger)) {
    const range = /within (\d+) feet/i.exec(trigger);
    return { kind: "enemyDamagesAlly", params: { rangeFeet: range ? Number(range[1]) : null } };
  }
  // "A creature within reach of the dragon's tail takes|uses an action to Strike or attempt a skill check"
  // (#1403: with the skill-check clause this is actionInReach; "... to Strike" alone stays attackedInReach.)
  // Bog dragons word it "makes a Strike or attempts a skill check as part of an attack action", which
  // limits the skill-check half to attack actions (attackActionOnly). Venexus's chosen names its limb "tail Strike".
  if (
    (m = new RegExp(
      String.raw`^A creature within (?:the )?reach of ${THE}${POSS} ([a-z ]+?) (?:(?:takes|uses) an action to Strike( or attempt a skill check)?|makes a Strike or attempts a skill check( as part of an attack action))$`,
      "i",
    ).exec(trigger))
  ) {
    const limb = m[1].toLowerCase().replace(/ strike$/, "");
    if (m[2] || m[3]) return { kind: "actionInReach", params: { limb, strike: true, skillCheck: true, attackActionOnly: !!m[3] } };
    return { kind: "attackedInReach", params: { limb, melee: false, targetsReactor: false, rangeFeet: null } };
  }
  // "A creature within 10 feet makes|attempts a melee Strike against the peluda"
  if ((m = /^A creature within (\d+) feet (?:makes|attempts) a melee Strike against (?:the |The )?[A-Za-z' -]+$/i.exec(trigger))) {
    return { kind: "attackedInReach", params: { limb: null, melee: true, targetsReactor: true, rangeFeet: Number(m[1]) } };
  }
  // "A creature adjacent to the dragon turtle targets it with a melee attack"
  if (/^An? (?:creature|enemy) adjacent to (?:the |The )?[A-Za-z' -]+? targets (?:it|them|him|her) with a melee attack$/i.test(trigger)) {
    return { kind: "attackedInReach", params: { limb: null, melee: true, targetsReactor: true, rangeFeet: null } };
  }
  // "The taunting skull is attacked by a creature within their reach"
  if (/^(?:The )?[A-Za-z' -]+? is attacked by a creature within (?:its|their|his|her) reach$/i.test(trigger)) {
    return { kind: "attackedInReach", params: { limb: null, melee: false, targetsReactor: true, rangeFeet: null } };
  }
  // "A creature approaches within 10 feet of the poltergeist"
  if ((m = /^A creature approaches within (\d+) feet\b/i.exec(trigger))) {
    return { kind: "proximityApproach", params: { rangeFeet: Number(m[1]) } };
  }
  // "A creature ends its turn adjacent to the medusa" / "ends its movement adjacent to the viper"
  if (/^A creature ends (?:its|their) (?:turn|movement) adjacent to\b/i.test(trigger)) {
    return { kind: "proximityEndTurn", params: { adjacent: true } };
  }
  // "A creature within 30 feet that the basilisk can see starts its turn"
  if ((m = /^A creature within (\d+) feet that [A-Za-z' -]+? can (?:see|perceive) starts (?:its|their) turn$/i.exec(trigger))) {
    return { kind: "proximityStartTurn", params: { rangeFeet: Number(m[1]) } };
  }
  // "The worm grabs a creature" / "the mantis grabs a creature with its leg"
  if ((m = /^(?:The |the )?[A-Za-z' -]+? grabs a creature(?: with (?:its|their) ([a-z ]+))?$/i.exec(trigger))) {
    return { kind: "reactorGrabs", params: { limb: m[1]?.toLowerCase() ?? null } };
  }
  // "The dragon is critically hit with a melee attack" / "is hit or critically hit by an attack made by a creature the dragon can see"
  if ((m = /^(?:The )?[A-Za-z' -]+? is (critically )?hit(?: or critically hit)?(?: with a (melee) attack| by an attack made by a creature [A-Za-z' -]+? can see)?$/i.exec(trigger))) {
    return { kind: "reactorHit", params: { crit: !!m[1], melee: !!m[2], seen: /can see/i.test(trigger) } };
  }
  // "The blob takes damage from any source" / "takes damage from a creature 20 feet or further away"
  if ((m = /^(?:The )?[A-Za-z' -]+? takes damage from (?:any source|a creature (\d+) feet or further away)$/i.exec(trigger))) {
    return { kind: "reactorDamaged", params: { minDistanceFeet: m[1] ? Number(m[1]) : null } };
  }
  return null;
}

/**
 * #3011: whether a reaction's own TRIGGER text fires on an impulse attack (the AI Elemental Blast). RAW decides by the trigger's words: a text
 * that says "attack" ("attacks one of its allies", "targets it with a melee attack", "is attacked by", "critically fails a melee attack",
 * "is critically hit with a melee attack") applies to any attack roll, an impulse included; a text that makes the creature "Strike"
 * ("uses an action to Strike", "makes a Strike", "attempts a melee Strike", "critically fails a Strike") needs a Strike and does not.
 * A limb named "jaws Strike" in "within reach of an adlet's jaws Strike attacks one of ..." is a name, not the trigger's verb.
 * Reviewed against the pf2e 8.7.2 trigger texts of every row `collectOtherTriggeredOptions` offers (tests/npc-reaction-impulse.test.mjs
 * pins each); default off: no text, or no "attack" word, is false. `text` is the Trigger sentence (or the prose of a reaction with none).
 */
const STRIKE_VERB = /\bto Strike\b|\b(?:makes?|attempts?|fails?|takes?) (?:a|an) (?:melee |ranged )?Strike\b/i;
export function triggerFiresOnImpulseAttack(text) {
  const t = String(text ?? "");
  if (!t || STRIKE_VERB.test(t)) return false;
  return /\battack(?:s|ed)?\b/i.test(t);
}

/** The trigger sentence of a reaction item for `triggerFiresOnImpulseAttack`: its Trigger block, else the prose before "can spend its reaction" (Avenging Bite's one-sentence form). */
export function triggerTextOf(item) {
  const html = item?.system?.description?.value;
  const { trigger } = splitReactionText(html);
  if (trigger) return trigger;
  const plain = stripHtml(html);
  return plain.split(/,\s*the [A-Za-z' -]+ can spend its reaction/i)[0];
}

const TARGET = String.raw`(?:the )?(?:triggering creature|triggering opponent|attacker|attacking creature|that creature|creature)`;
const RETRO_RE = /^If it hits, the creature takes a (-\d+) (status|circumstance) penalty to the triggering roll$/i;

/**
 * The Effect text as a recognized shape, or `null`. Today only
 * `counterStrike` is recognized: "<Reactor> makes a <limb> Strike against
 * the triggering creature", or "<Reactor> Strikes with its <limb> at the
 * triggering creature [at a -N penalty]" (#1344: "against the creature" is
 * accepted too -- Biting Snakes' wording), optionally followed by "If it hits,
 * the creature takes a -N circumstance penalty to the triggering roll" (Tail
 * Lash). Effects that carry a save/damage block, invoke another ability or
 * have any other sentence are `null`.
 */
export function parseReactionEffect(item, trigger) {
  if (!trigger) return null;
  const { effect, hasSaveOrDamage } = splitReactionText(item?.system?.description?.value);
  if (!effect || hasSaveOrDamage) return null;
  const sentences = effect.split(/(?<=\.)\s+/).map((s) => s.replace(/\.$/, "").trim()).filter(Boolean);
  if (!sentences.length || sentences.length > 2) return null;
  let m = new RegExp(String.raw`^[A-Za-z' -]{2,40}? makes an? (?:([a-z]+(?: [a-z]+)?) )?Strike against ${TARGET}$`, "i").exec(sentences[0]);
  let limb = null;
  let penalty = null;
  if (m) {
    limb = m[1]?.toLowerCase() ?? null;
  } else if (
    (m = new RegExp(String.raw`^[A-Za-z' -]{2,40}? Strikes with (?:its|their) ([a-z ]+?) at ${TARGET}(?: at an? (-\d+) penalty)?$`, "i").exec(sentences[0]))
  ) {
    limb = m[1].toLowerCase();
    penalty = m[2] ? Number(m[2]) : null;
  } else {
    return null;
  }
  let onHitRetroactivePenalty = null;
  if (sentences[1]) {
    const r = RETRO_RE.exec(sentences[1]);
    if (!r) return null;
    onHitRetroactivePenalty = { type: r[2].toLowerCase(), value: Number(r[1]), target: "triggeringRoll" };
  }
  return { shape: "counterStrike", params: { limb, penalty, onHitRetroactivePenalty } };
}

/** The parsed `{trigger, effect}` for one reaction item (override first), or
 * null when either half does not parse. `executable` says whether the
 * module can run it now (wired trigger + executable shape). */
export function classifyReactionItem(item) {
  const override = findReactionOverride(item);
  const trigger = override ? override.trigger : parseReactionTrigger(item);
  if (!trigger) return { trigger: null, effect: null, executable: false, override: !!override };
  const effect = override ? override.effect : parseReactionEffect(item, trigger);
  if (!effect) return { trigger, effect: null, executable: false, override: !!override };
  const executable =
    override?.executable !== false &&
    WIRED_TRIGGERS.includes(trigger.kind) &&
    EXECUTABLE_SHAPES.includes(effect.shape);
  return { trigger, effect, executable, override: !!override };
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** #961: one registry-shaped def (`{id, label, match, triggers, kind,
 * priority, policy}` plus the derived params) per actor reaction item that
 * parses on both halves AND is executable. Built fresh on every call (an
 * actor's reaction items can change over a combat). `itemId` pins a def to
 * its item so two reactions with similar names never swap. */
export function buildDerivedReactionDefs(actor) {
  const defs = [];
  for (const item of Array.from(actor?.items ?? [])) {
    if (item?.type !== "action" || item?.system?.actionType?.value !== "reaction") continue;
    let classified;
    try {
      classified = classifyReactionItem(item);
    } catch {
      continue;
    }
    if (!classified.executable) continue;
    const { trigger, effect } = classified;
    defs.push({
      id: `derived-${item.id}`,
      label: item.name,
      match: new RegExp(`^${escapeRegExp(item.name ?? "")}$`, "i"),
      itemId: item.id,
      triggers: [trigger.kind],
      kind: "strike",
      priority: 5,
      policy: always,
      derived: true,
      limb: effect.params.limb ?? trigger.params.limb ?? null,
      penalty: effect.params.penalty ?? null,
      retroactivePenalty: effect.params.onHitRetroactivePenalty ?? null,
      triggerParams: trigger.params,
      // #1646: the saveCondition shape carries its params onto the def.
      ...(effect.shape === "saveCondition" ? { shape: "saveCondition", saveCondition: effect.params } : {}),
      // #1402: the saveDamage shape (Boiling Blood, Hell's Sting) likewise; a
      // counterStrike's reviewed riders (disruptOnCrit, shiftFirst, ...) ride along.
      ...(effect.shape === "saveDamage" ? { shape: "saveDamage", saveDamage: effect.params } : {}),
      // #1888: the saveEffectWithDamage shape (Trip Up) likewise.
      ...(effect.shape === "saveEffectWithDamage" ? { shape: "saveEffectWithDamage", saveEffectWithDamage: effect.params } : {}),
      // #1898: the strideStrike shape (Opportune Dodge) likewise.
      ...(effect.shape === "strideStrike" ? { shape: "strideStrike", strideStrike: effect.params } : {}),
      // #2312: the Toss shapes (Long-horned shove, Beheaded move) carry their params.
      ...(effect.shape === "shoveReaction" ? { shape: "shoveReaction", shoveReaction: effect.params } : {}),
      ...(effect.shape === "tossMove" ? { shape: "tossMove", tossMove: effect.params } : {}),
      // #1421: the useAbility shape (Fast Swallow runs Swallow Whole) carries its ability key.
      ...(effect.shape === "useAbility" ? { shape: "useAbility", useAbility: effect.params } : {}),
      riders: effect.params.riders ?? null,
      // #3011: whether the trigger's own wording fires on an impulse attack (an Elemental Blast); default off.
      onImpulseAttack: triggerFiresOnImpulseAttack(triggerTextOf(item)),
    });
  }
  return defs;
}
