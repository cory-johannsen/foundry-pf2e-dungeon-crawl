/**
 * #959: pure parsing/geometry for death-triggered NPC reactions (the
 * `reducedToZero` trigger): Ferocity (and Mortic Ferocity's rider), the
 * limb a Strike-before-dying reaction is restricted to, and Self-Destruct's
 * delayed area blast. No Foundry access -- the executors live in
 * dungeon-combat.mjs next to the machinery they drive.
 */

import { itemLink } from "./pack-links.mjs";
import { POWER_SOURCES, readPowerSource } from "./power-source.mjs"; // #4353

/** The only riders a Ferocity variant may carry (all-or-nothing: a variant
 * with any sentence this grammar cannot consume is not offered). */
const RIDER_CONDITIONS = new Set(["concealed", "frightened", "stunned", "slowed", "sickened"]);
const RIDER_TAIL = String.raw` until the end of (?:their|its) next turn\b`;
/** One matcher per rider condition: its link in either form (#2819: pf2e 8.7.2 text uses id links with labels). */
const RIDER_LINK_RES = [...RIDER_CONDITIONS].map((slug) => [
  slug,
  new RegExp(String.raw`\bbecoming ${itemLink("conditionitems", slug[0].toUpperCase() + slug.slice(1))}${RIDER_TAIL}`, "i"),
]);
const RIDER_WORD_RE = new RegExp(String.raw`\bbecoming ([A-Za-z]+)${RIDER_TAIL}`, "i");
const GLOSSARY_RE = /@Localize\[PF2E\.NPC\.Abilities\.Glossary\.Ferocity\]/i;

function stripHtml(html) {
  return String(html)
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Whether `item` is a Ferocity reaction (by name: "Ferocity" or a
 * "<name> Ferocity" variant). Ferocity's own text is a bare glossary token,
 * so it is matched by name, never parsed. */
export function matchesFerocity(item) {
  return /\bferocity\b/i.test(item?.name ?? "");
}

/**
 * The rider a Ferocity variant adds ahead of the glossary token.
 * `null`: no rider (base Ferocity). `undefined`: a rider sentence exists but
 * the grammar cannot consume it (the variant is not offered). Otherwise
 * `{ slug, duration: "untilNextTurn" }` (the reactor's own next turn).
 */
export function parseFerocityRider(item) {
  const html = item?.system?.description?.value ?? "";
  const before = html.split(GLOSSARY_RE)[0];
  const plain = stripHtml(before);
  if (!plain) return null;
  const slug = RIDER_WORD_RE.exec(before)?.[1].toLowerCase() ?? RIDER_LINK_RES.find(([, re]) => re.test(before))?.[0];
  if (!slug || !RIDER_CONDITIONS.has(slug)) return undefined;
  return { slug, duration: "untilNextTurn" };
}

/** Whether a Ferocity variant is offerable: no rider, or a parseable one. */
export function ferocityOffered(item) {
  return matchesFerocity(item) && parseFerocityRider(item) !== undefined;
}

/** The named limb a Strike-before-dying reaction is restricted to (null:
 * any Strike), or `undefined` for a name that is not one. */
export function dyingStrikeLimb(name) {
  const n = String(name ?? "");
  if (/^Death Frenzy\b/i.test(n)) return "claw";
  if (/^Death Slam\b/i.test(n)) return "tail";
  if (/^Final Spite\b/i.test(n)) return null;
  return undefined;
}

/** Death Slam targets a random creature within reach; the others the first
 * legal target. */
export function dyingStrikeIsRandom(name) {
  return /^Death Slam\b/i.test(String(name ?? ""));
}

const MUST_USE_PREAMBLE_RE = /\ba clockwork [a-z]+ must use this reaction unless specifically programmed otherwise by its creator\.?\s*/i;

/**
 * #4343: the cancel clause, `{ statistic, dc }` or null. Two shapes exist in the pf2e packs: the older
 * `@Check[thievery|dc:N|traits:action:disable-a-device]` (it names the statistic) and pf2e 8.7.2's
 * `[[/act disable-device dc=N]]` (it does not; the enricher's slug is `disable-device`). Disable a Device is a Thievery action (Player Core), and the 8.7.2 texts
 * say "a DC N Thievery check", so the /act form's statistic is `thievery`. A /act without `dc=` is not a cancel clause.
 */
function parseCancelClause(html) {
  const check = /@Check\[([a-z]+)\|dc:(\d+)\|traits:action:disable-a-device\]/i.exec(html);
  if (check) return { statistic: check[1].toLowerCase(), dc: Number(check[2]) };
  const act = /\[\[\/act disable-device\b[^\]]*?\bdc=(\d+)[^\]]*\]\]/i.exec(html);
  return act ? { statistic: "thievery", dc: Number(act[1]) } : null;
}

/**
 * Self-Destruct's parameters from the item's structured enrichers, or null
 * when any required piece is missing (not offered). The "must use this
 * reaction" preamble is the basis of the always-automatic policy and is
 * discarded.
 */
export function parseDelayedBlast(item) {
  const html = (item?.system?.description?.value ?? "").replace(MUST_USE_PREAMBLE_RE, "");
  const damage = /@Damage\[\(?(\d+d\d+(?:[+-]\d+)?)\)?\[(?:([a-z]+)|@actor\.flags\.system\.powerSource)\]/i.exec(html);
  const template = /@Template\[(?:type:)?emanation\|distance:(\d+)\]/i.exec(html);
  const save = /@Check\[(reflex|fortitude|will)\|dc:(\d+)\|basic/i.exec(html);
  const cancel = parseCancelClause(html);
  if (!damage || !template || !save || !cancel) return null;
  return {
    damageFormula: damage[1],
    damageType: damage[2] ? damage[2].toLowerCase() : null,
    ...(damage[2] ? {} : { damageTypeFrom: "powerSource" }), // #4348: the Juggernaut's type is the actor's, resolved before arming
    distanceFeet: Number(template[1]),
    save: save[1].toLowerCase(),
    dc: Number(save[2]),
    cancel,
  };
}

/** #4348: the damage types a Juggernaut's Power Source item offers (its four suboptions). */
export const POWER_SOURCE_TYPES = POWER_SOURCES;

/**
 * #4348: `params` with a literal damage type. Params without `damageTypeFrom` come back as the same object; the power-source form reads the actor's
 * `flags.system.powerSource` (pf2e aliases `flags.system` to `flags.pf2e`; both are read), lower-cased and checked against the four allowed types.
 * Null when the flag is missing or not one of them: the blast must not arm with a guessed type.
 */
export function resolveBlastDamageType(params, actor) {
  if (!params?.damageTypeFrom) return params;
  const type = readPowerSource(actor); // #4353: the shared reader (flags.system, then flags.pf2e; lower-cased; the four types)
  if (!type) return null;
  const { damageTypeFrom: _from, ...rest } = params;
  return { ...rest, damageType: type };
}

/** A token's rectangle in grid squares: `{x, y, w, h}`. */
export function squareRect(token, gridSize) {
  return {
    x: (token.x ?? 0) / gridSize,
    y: (token.y ?? 0) / gridSize,
    // #4545: a Tiny token (width/height 0.5) occupies its whole square for every emanation / adjacency measure (as #2899 does for footprintGapSquares)
    w: Math.max(token.width ?? 1, 1),
    h: Math.max(token.height ?? 1, 1),
  };
}

/**
 * Distance in squares between the nearest squares of two rectangles using
 * PF2e's 5-10-5 diagonal counting (adjacent, diagonals included, is 1;
 * overlapping is 0).
 */
export function squareDistance(a, b) {
  const delta = (ca, cb, wa, wb) => {
    const gap = Math.abs(ca + wa / 2 - (cb + wb / 2)) - (wa + wb) / 2;
    return gap < -1e-6 ? 0 : Math.round(gap) + 1;
  };
  const dx = delta(a.x, b.x, a.w, b.w);
  const dy = delta(a.y, b.y, a.h, b.h);
  const max = Math.max(dx, dy);
  const min = Math.min(dx, dy);
  return max + Math.floor(min / 2);
}

/** Whether `b` is inside an emanation of `radiusFeet` from `a`'s space. */
export function inEmanation(a, b, radiusFeet, feetPerSquare = 5) {
  return squareDistance(a, b) * feetPerSquare <= radiusFeet;
}

/** Whether `b` is adjacent to `a` (within one square, diagonals included). */
export function isAdjacent(a, b) {
  return squareDistance(a, b) <= 1;
}

/** Whether the pending blast's cancel check succeeded: a Disable a Device
 * skill-check message by an adjacent creature meeting the cancel DC. */
export function isCancelCheck(message, cancelDc) {
  const context = message?.flags?.pf2e?.context ?? {};
  const options = context.options ?? [];
  if (!options.includes("action:disable-a-device")) return false;
  const total = message?.rolls?.[0]?.total;
  if (typeof total === "number") return total >= cancelDc;
  return context.outcome === "success" || context.outcome === "criticalSuccess";
}

// --- #1019: other-creature death reactions --------------------------------

/** Traits that make a creature not "living" (Preserve Prey's and Reawaken!'s
 * "a living creature"): undead and constructs plainly are not, and spirits
 * have no living body. */
const NOT_LIVING_TRAITS = new Set(["undead", "construct", "spirit"]);

/** Whether an actor's traits (the system array and/or the `traits` set)
 * describe a living creature. */
export function isLivingActor(actor) {
  const traits = [...(actor?.system?.traits?.value ?? []), ...Array.from(actor?.traits ?? [])].map(String);
  return !traits.some((t) => NOT_LIVING_TRAITS.has(t));
}

/**
 * Evaluates a registry row's `subject` filter against facts the caller has
 * already measured (no Foundry access here): `{ sameSide, subjectAlive,
 * squares, distanceFt, canSee, canSense, isSelf }`. `perception: "sense"` needs
 * `canSense` (the reactor's lifesense reaching the subject); #1699 adds
 * `killedByReactor`, `subjectLevel`, `reactorLevel`, `wasLiving`.
 */
export function subjectMatches(filter, facts) {
  return firstFailingSubjectClause(filter, facts) === null; // #4514: one implementation, so the explainer and the offer cannot drift
}

/** #4514: the first clause of `filter` the `facts` fail, in the order the offer checks them, or null when every clause holds. */
export function firstFailingSubjectClause(filter, facts) {
  if (!filter) return "no subject filter";
  // #1156: `self` answers only the reactor's own event (facts.isSelf).
  if (filter.relation === "self" && !facts.isSelf) return "relation";
  if (filter.relation === "ally" && !facts.sameSide) return "relation";
  if (filter.relation === "enemy" && facts.sameSide) return "relation";
  if (filter.alive && !facts.subjectAlive) return "alive";
  // #1699: the reactor's own kill, the victim's level, and whether it was living.
  if (filter.killedByReactor && !facts.killedByReactor) return "killedByReactor";
  if (typeof filter.levelAtLeast === "number" && !(facts.subjectLevel >= filter.levelAtLeast)) return "levelAtLeast";
  if (filter.levelAtLeastReactor && !(facts.subjectLevel >= facts.reactorLevel)) return "levelAtLeastReactor";
  if (filter.wasLiving && !facts.wasLiving) return "wasLiving";
  if (filter.within === "adjacent" && !(facts.squares <= 1)) return "within";
  if (filter.within?.feet != null && !(facts.distanceFt <= filter.within.feet)) return "within";
  if (filter.perception === "see" && !facts.canSee) return "perception";
  if (filter.perception === "sense" && !facts.canSense) return "perception";
  return null;
}

/** The healing formula of an item's `@Damage[2d8[healing]]` enricher, or
 * null (Soul Feast is not offered without one). */
export function parseHealingFormula(item) {
  const html = item?.system?.description?.value ?? "";
  const match = /@Damage\[\(?(\d+d\d+(?:[+-]\d+)?)\)?\[healing\]/i.exec(html);
  return match ? match[1] : null;
}

/** The range in feet of the actor's lifesense, or null when it has none. */
export function lifesenseRangeFeet(actor) {
  const senses = actor?.system?.perception?.senses;
  const list = Array.isArray(senses) ? senses : Array.from(senses?.values?.() ?? []);
  const sense = list.find((s) => (s?.type ?? s?.slug) === "lifesense");
  if (!sense) return null;
  return Number.isFinite(Number(sense.range)) ? Number(sense.range) : 0;
}

/** Whether `scene` is tagged as the Shadow Plane (the module's own scene
 * flag `plane`); generated dungeons carry no plane, so Material Leap is
 * only ever offered on scenes a GM tagged. */
export function sceneIsShadowPlane(scene, moduleId = "pf2e-dungeon-crawl") {
  return scene?.getFlag?.(moduleId, "plane") === "shadow" || scene?.flags?.[moduleId]?.plane === "shadow";
}
