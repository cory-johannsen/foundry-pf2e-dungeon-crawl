/**
 * #1069: pure stat derivation for spell-derived summoned creatures (the
 * graveknight's Phantom Mount) -- no Foundry API surface.
 *
 * Phantom Mount summons a steed "as Marvelous Mount heightened to a rank equal
 * to half the graveknight's level"; the steed's AC and saving throw bonuses are
 * 4 lower than the summoner's and it has one-third the summoner's Hit Points
 * (rounded down). Speeds come from the spell's heightening table (the
 * pf2e.spells-srd "Marvelous Mount" text): 2nd Speed 40; 3rd + walk on water;
 * 4th Speed 60; 5th + fly 60; 6th Speed and fly 80.
 *
 * The spell has no heightening above 6th, so ranks above 6 keep the 6th-rank
 * speeds (the clamp below); the steed's other statistics do not depend on rank.
 */

/**
 * The stock creature a Phantom Mount steed is built from: the bestiary's War
 * Horse (a common Large animal, level 1, Speed 40; pf2e Monster Core), resolved
 * by exact name at summon time. Every statistic is then overwritten with the
 * derived values (HP, AC, saves, size, Speeds), so only its token art, its
 * Strikes (never used: the mount takes no turn) and its skills survive.
 */
export const PHANTOM_MOUNT_BASE = Object.freeze({ pack: "pf2e.pathfinder-monster-core", name: "War Horse" });

const MIN_RANK = 2;
const MAX_RANK = 6;

const finite = (n) => typeof n === "number" && Number.isFinite(n);

/** Half the summoner's level, within the spell's heightening range. */
export function mountRankFor(level) {
  return Math.min(MAX_RANK, Math.max(MIN_RANK, Math.floor(Number(level) / 2) || MIN_RANK));
}

export function speedsForRank(rank) {
  const r = Math.min(MAX_RANK, Math.max(MIN_RANK, Math.floor(Number(rank)) || MIN_RANK));
  if (r === 2) return { land: 40, fly: null, walkOnWater: false };
  // #3471: the 3rd-rank text alone adds "must end its turn on solid ground or sink" (4th drops it).
  if (r === 3) return { land: 40, fly: null, walkOnWater: true, endsOnGround: true };
  if (r === 4) return { land: 60, fly: null, walkOnWater: true };
  // #3614: the 5th-rank text alone adds "must end its turn on a surface or fall" (the 4th and 6th drop it).
  if (r === 5) return { land: 60, fly: 60, walkOnWater: true, endsOnSurface: true };
  return { land: 80, fly: 80, walkOnWater: true };
}

/**
 * @param {{ summoner: { level:number, hp:{max:number}, ac:number, fortitude:number, reflex:number, will:number },
 *   spellRank?:number, offsets?:{ac:number,save:number}, hpDivisor?:number }} input
 * @throws {TypeError} when a needed summoner statistic is missing (the caller
 *   treats that as "not offered").
 */
export function deriveMountStats({
  summoner,
  spellRank,
  offsets = { ac: -4, save: -4 },
  hpDivisor = 3,
} = {}) {
  const need = [
    ["level", summoner?.level], ["hp.max", summoner?.hp?.max], ["ac", summoner?.ac],
    ["fortitude", summoner?.fortitude], ["reflex", summoner?.reflex], ["will", summoner?.will],
  ];
  for (const [name, value] of need) {
    if (!finite(value)) throw new TypeError(`deriveMountStats: summoner.${name} is not a finite number`);
  }
  if (!finite(hpDivisor) || hpDivisor <= 0) throw new TypeError("deriveMountStats: bad hpDivisor");
  const rank = spellRank ?? mountRankFor(summoner.level);
  const speeds = speedsForRank(rank);
  return {
    rank,
    level: summoner.level,
    size: "lg",
    hp: { max: Math.floor(summoner.hp.max / hpDivisor) },
    ac: summoner.ac + offsets.ac,
    saves: {
      fortitude: summoner.fortitude + offsets.save,
      reflex: summoner.reflex + offsets.save,
      will: summoner.will + offsets.save,
    },
    speeds,
    walkOnWater: speeds.walkOnWater,
    walkOnWaterEndsOnGround: speeds.endsOnGround === true,
    flyEndsOnSurface: speeds.endsOnSurface === true, // #3614
    traits: ["summoned", "minion"],
  };
}

/** The summoner's prepared statistics at summon time, or null when any is not a finite number. */
export function summonerStatsOf(actor) {
  const sys = actor?.system;
  const out = {
    level: sys?.details?.level?.value,
    hp: { max: sys?.attributes?.hp?.max },
    ac: sys?.attributes?.ac?.value,
    fortitude: actor?.saves?.fortitude?.mod,
    reflex: actor?.saves?.reflex?.mod,
    will: actor?.saves?.will?.mod,
  };
  const ok = [out.level, out.hp.max, out.ac, out.fortitude, out.reflex, out.will].every(finite);
  return ok ? out : null;
}
