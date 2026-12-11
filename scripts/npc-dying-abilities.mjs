// scripts/npc-dying-abilities.mjs
// #1064: pure recognition of the two dying-creature NPC abilities -- the soul
// eater's Drain Soul and the demilich's Trap Soul -- their deterministic
// summaries and stakes text. Imports nothing; the npc-self-parse helpers are
// injected so this module never forms a cycle with npc-self-parse.mjs.
// Later tasks add the gem bookkeeping and the soul-return filter.

const strip = (html) =>
  String(html ?? "")
    .replace(/<\/?(?:em|i)\b[^>]*>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// #1680: pf2e 8.7.2 ships id-form links (`Item.yZRUzMqrMmfLu0V1]{Dying}`); earlier
// text used name-form (`Item.Dying]`). A name-form link may omit its label; an
// id-form link must carry the label, which is what pins it to the right item
// (the id itself is not compared, so a future re-keyed pack keeps working).
const ID = "[A-Za-z0-9]{16}";
const itemLink = (pack, name) =>
  String.raw`@UUID\[Compendium\.pf2e\.${pack}\.Item\.(?:${name}\](?:\{${name}\})?|${ID}\]\{${name}\})`;
/** A counted condition link: the braced label (`{Doomed 2}`) is present in both forms. */
const countedLink = (pack, name, n) =>
  String.raw`@UUID\[Compendium\.pf2e\.${pack}\.Item\.(?:${name}|${ID})\]\{${name} (${n})\}`;

const DYING_LINK = itemLink("conditionitems", "Dying");
const UNCONSCIOUS_LINK = itemLink("conditionitems", "Unconscious");
const DOOMED_LINK = itemLink("conditionitems", "Doomed");
const SEIZE_SOUL_LINK = itemLink("spells-srd", "Seize Soul");
const doomedLink = (n) => countedLink("conditionitems", "Doomed", n);
const drainedLink = (n) => countedLink("conditionitems", "Drained", n);

const DRAIN_REQUIREMENT_RE = new RegExp(String.raw`^The soul eater is adjacent to a ${DYING_LINK} creature$`);

const DRAIN_EFFECT_RE = new RegExp(
  String.raw`^The soul eater attempts to devour the dying creature's soul\. ` +
    String.raw`The creature must attempt a @Check\[will\|dc:(\d+)\] save\. ` +
    String.raw`A creature that dies as a result of Drain Soul can't be restored to life except by a spell or ritual of (\d+)(?:st|nd|rd|th) rank or higher\. ` +
    String.raw`If the soul eater that used Drain Soul on a creature is slain within (\d+) feet of that creature's corpse and the creature has been dead no longer than (\d+) minutes?, ` +
    String.raw`the creature's soul returns to its body and is restored to life, leaving the creature ${UNCONSCIOUS_LINK} and dying 1 ` +
    String.raw`but no longer ${DOOMED_LINK}\. ` +
    String.raw`Critical Success The creature is unaffected\. ` +
    String.raw`Success The creature becomes ${doomedLink("\\d+")}, or increases its doomed value by 1 if it was already doomed\. ` +
    String.raw`Failure As success, but ${doomedLink("\\d+")}\. ` +
    String.raw`Critical Failure As success, but ${doomedLink("\\d+")}\.$`,
);

// #1685: Soul Feeding (Shroudwing) -- an adjacent dying creature saves or its dying rises by 1 and the user heals.
const FEED_REQUIREMENT_RE = /^The shroudwing is adjacent to a dying creature$/;
const FEED_EFFECT_RE =
  /^The shroudwing attempts to devour the dying creature['’]s soul\. The creature must attempt a @Check\[will\|dc:(\d+)\] save or their dying condition increases by 1 and the shroudwing regains @Damage\[(\d+d\d+)\[healing\]\] Hit Points\.$/;

const NUMBER_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const OWNER = String.raw`(?:the )?[A-Za-z]+(?: [A-Za-z]+)?`;

const TRAP_EFFECT_RE = new RegExp(
  String.raw`^(${Object.keys(NUMBER_WORDS).join("|")}) blight quartz gemstones on ${OWNER}['’]s skull can trap the souls of the living\. ` +
    String.raw`The Activated gem casts ${SEIZE_SOUL_LINK}\. ` +
    String.raw`This bind soul can target and affect a dying creature instead of a corpse\. ` +
    String.raw`The dying creature can attempt a @Check\[fortitude\|dc:(\d+)\] save; ` +
    String.raw`if it succeeds, it doesn't die and its soul is not trapped but it's ${drainedLink("\\d+")} ` +
    String.raw`\(or is unaffected entirely on a critical success\)\. ` +
    String.raw`When the soul of a creature gets trapped, the creature's body swiftly turns to dust\. ` +
    String.raw`The gemstones work like the black sapphires used in bind soul, except that they can hold creatures of up to (\d+)(?:st|nd|rd|th) level and have a value of \d+ gp apiece\. ` +
    String.raw`${OWNER} can Devour a Soul it has trapped\.$`,
  "i",
);

/**
 * `{ family, params }` for Drain Soul (`dyingDrain`) or Trap Soul
 * (`dyingTrap`), or `null`. All-or-nothing: the whole description must match
 * one closed structure, and the numbers (DC, save, rank, feet, window, drained
 * value, level cap, gem count) are read from the text.
 */
export function recognizeDyingAbility(item, helpers) {
  if (!item || !helpers?.splitAbilityBlocks) return null;
  const html = String(item.system?.description?.value ?? "");
  const blocks = helpers.splitAbilityBlocks(html);
  if (blocks.trigger != null || blocks.other) return null;
  const text = strip(blocks.effect);

  if (blocks.frequency == null && blocks.requirements != null) {
    if (FEED_REQUIREMENT_RE.test(strip(blocks.requirements))) {
      const f = FEED_EFFECT_RE.exec(text);
      return f ? { family: "dyingFeed", params: { save: "will", dc: Number(f[1]), adjacentFeet: 5, dyingIncrease: 1, healFormula: f[2] } } : null;
    }
    if (!DRAIN_REQUIREMENT_RE.test(strip(blocks.requirements))) return null;
    const m = DRAIN_EFFECT_RE.exec(text);
    return m ? buildDrain(m) : null;
  }
  if (blocks.requirements == null && /^once per day per gem$/i.test(strip(blocks.frequency ?? ""))) {
    const m = TRAP_EFFECT_RE.exec(text);
    if (!m) return null;
    const drained = Number(m[3]);
    if (!(drained >= 1 && drained <= 4)) return null;
    return {
      family: "dyingTrap",
      params: { save: "fortitude", dc: Number(m[2]), drained, levelCap: Number(m[4]), gems: NUMBER_WORDS[m[1].toLowerCase()] },
    };
  }
  return null;
}

function buildDrain(m) {
  // m[5..7] are the Doomed values of the success, failure and critical failure degrees.
  const [success, failure, criticalFailure] = [Number(m[5]), Number(m[6]), Number(m[7])];
  const ok = [success, failure, criticalFailure].every((n) => n >= 1 && n <= 3) && success <= failure && failure <= criticalFailure;
  if (!ok) return null;
  return {
    family: "dyingDrain",
    params: {
      save: "will", dc: Number(m[1]), adjacentFeet: 5,
      doomedByDegree: { criticalSuccess: 0, success, failure, criticalFailure },
      restrictRank: Number(m[2]),
      soulReturn: { feet: Number(m[3]), seconds: Number(m[4]) * 60 },
    },
  };
}

/** The deterministic consequences text shown to the reasoning model and in
 * the public announcement. */
export function dyingStakes(descriptor) {
  if (descriptor.family === "dyingFeed") return `raises dying by ${descriptor.params.dyingIncrease} on a failed Will DC ${descriptor.params.dc} save and heals ${descriptor.params.healFormula}`;
  if (descriptor.family === "dyingDrain") return "raises Doomed (death risk) and may cause an unrestorable death";
  return `traps the soul; body turns to dust (Fort DC ${descriptor.params?.dc})`;
}

/** The one-line summary for one dying target. */
export function describeDyingAbility(descriptor, { targetName = "a creature", side = "creature", dying = 1 } = {}) {
  const verb = descriptor.family === "dyingTrap" ? "trap the soul of" : "devour the soul of";
  return `${verb} ${targetName} (${side}, dying ${dying}): ${dyingStakes(descriptor)}`;
}

// --- Trap Soul gems ----------------------------------------------------------

const MODULE_ID = "pf2e-dungeon-crawl";
export const GEMS_FLAG = "trapSoulGems";
const DAY_SECONDS = 86400;

/**
 * The demilich's gem usage `{ used, max, resetAt }` read from its actor flag.
 * The item's own once-per-day frequency is really once per gem, so gems are
 * tracked here: `used` counts gems spent since `resetAt - 86400`, and reads as
 * 0 once the world clock has passed `resetAt` (the daily reset). An unreadable
 * clock or flag reads as nothing spent.
 */
export function readTrapSoulGems(actor, now, max = 10) {
  const raw = actor?.getFlag?.(MODULE_ID, GEMS_FLAG);
  const used = Number(raw?.used);
  const resetAt = Number(raw?.resetAt);
  const live = raw && Number.isFinite(used) && used > 0 && Number.isFinite(resetAt) && Number.isFinite(now) && now < resetAt;
  return { used: live ? used : 0, max, resetAt: live ? resetAt : null };
}

/** Spends one gem (the first use of a day starts the 24 h window). Returns the
 * new `{ used, max, resetAt }`. */
export async function useTrapSoulGem(actor, now, max = 10) {
  const current = readTrapSoulGems(actor, now, max);
  const next = { used: current.used + 1, max, resetAt: current.resetAt ?? now + DAY_SECONDS };
  await actor.setFlag(MODULE_ID, GEMS_FLAG, next);
  return next;
}

/** Rank value of one dying target: higher dying first, a doomed condition
 * breaks ties (no preference by side). */
export const dyingTargetScore = (dying, doomed) => Number(dying) * 10 + Math.min(Number(doomed) || 0, 9);

// --- Soul return -------------------------------------------------------------

/** PF2e distance in feet between two token-like rectangles (every second
 * diagonal square counts double, edge to edge), as dungeon-combat's own
 * pf2eDistanceFeet. */
function rectDistanceFeet(a, b, gridSize, gridDistanceFt) {
  const axis = (aPos, aSize, bPos, bSize) => {
    const aMin = aPos / gridSize;
    const bMin = bPos / gridSize;
    return Math.max(aMin - (bMin + ((bSize ?? 1) - 1)), bMin - (aMin + ((aSize ?? 1) - 1)), 0);
  };
  const dx = axis(a.x, a.width, b.x, b.width);
  const dy = axis(a.y, a.height, b.y, b.height);
  const diagonal = Math.min(dx, dy);
  return (Math.max(dx, dy) - diagonal + diagonal + Math.floor(diagonal / 2)) * gridDistanceFt;
}

/**
 * The drained creatures that return when `soulEaterId` is slain at
 * `soulEaterPos`: records `{ soulDrained: { by, atWorldTime }, position }`
 * whose drainer is that soul eater, that died no more than `params.seconds`
 * ago and whose body lies within `params.feet` of it. `params` also carries
 * `gridSize` and `gridDistanceFt`. An unreadable clock or flag returns none.
 */
export function soulReturnCandidates(records, soulEaterId, soulEaterPos, now, params) {
  if (!Number.isFinite(now)) return [];
  return (records ?? []).filter((r) => {
    const d = r?.soulDrained;
    if (!d || d.by !== soulEaterId || !Number.isFinite(d.atWorldTime) || !r.position) return false;
    if (now - d.atWorldTime > params.seconds) return false;
    return rectDistanceFeet(r.position, soulEaterPos, params.gridSize, params.gridDistanceFt) <= params.feet;
  });
}

// --- #1188: GM confirmation policy for dying player characters ---------------

export const SOUL_MODE_SETTING = "soulAbilitiesOnPcs";
export const SOUL_TIMEOUT_SETTING = "soulAbilityConfirmTimeoutS";
export const SOUL_ALWAYS_ALLOWED_FLAG = "soulAlwaysAllowed";
const SOUL_MODES = new Set(["automatic", "confirm", "never"]);
export const SOUL_TIMEOUT_DEFAULT_S = 120;
export const SOUL_TIMEOUT_MIN_S = 15;
export const SOUL_TIMEOUT_MAX_S = 900;

/**
 * Whether one (ability, target) pair is `"offer"`ed, held for a GM card
 * (`"confirm"`) or `"hide"`den. A non-PC target is never gated; an unknown
 * mode reads as `automatic` (today's behavior).
 */
export function soulAbilityPolicy({ mode, targetIsPc: isPc, gmPresent, alwaysAllowed } = {}) {
  if (!isPc) return "offer";
  if (mode === "never") return "hide";
  if (mode === "confirm") {
    if (!gmPresent) return "hide";
    return alwaysAllowed ? "offer" : "confirm";
  }
  return "offer";
}

/** A player character: a character-type actor in the party (human- or AI-controlled). */
export function targetIsPc(actor, partyMembers) {
  if (!actor || actor.type !== "character" || !partyMembers) return false;
  return Array.from(partyMembers).some(
    (m) => m === actor || (m?.id != null && m.id === actor.id) || (m?.uuid != null && m.uuid === actor.uuid),
  );
}

/** The `soulAbilitiesOnPcs` mode through `getSetting(key)`; anything invalid reads as `automatic`. */
export function readSoulMode(getSetting) {
  try {
    const v = getSetting?.(SOUL_MODE_SETTING);
    return SOUL_MODES.has(v) ? v : "automatic";
  } catch {
    return "automatic";
  }
}

/** The `soulAbilityConfirmTimeoutS` seconds, clamped to 15-900; invalid reads as 120. */
export function readSoulTimeoutS(getSetting) {
  try {
    const raw = getSetting?.(SOUL_TIMEOUT_SETTING);
    const n = Number(raw);
    if (raw == null || raw === "" || !Number.isFinite(n)) return SOUL_TIMEOUT_DEFAULT_S;
    return Math.min(SOUL_TIMEOUT_MAX_S, Math.max(SOUL_TIMEOUT_MIN_S, n));
  } catch {
    return SOUL_TIMEOUT_DEFAULT_S;
  }
}
