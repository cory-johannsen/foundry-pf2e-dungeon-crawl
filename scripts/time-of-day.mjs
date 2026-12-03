/**
 * #903: time of day (dawn / day / dusk / night) from the PF2e World Clock,
 * and the soft, curated-creature-activity bias built on it.
 *
 * Everything here that touches Foundry (`currentHour`, `currentPhase`,
 * `isTimeOfDayEnabled`, `weigherForNow`) degrades to "no effect": an
 * unreadable clock or a disabled setting yields a null phase / neutral
 * weigher, and every consumer treats that as today's behaviour.
 *
 * DISCOVERY (pf2e 8.5.0, /srv/foundry/data/Data/systems/pf2e/pf2e.mjs):
 * the World Clock app is `game.pf2e.worldClock` (class WorldClock). Its
 * `worldTime` getter is `worldCreatedOn.plus({ seconds: game.time.worldTime })`
 * where `worldCreatedOn` is `DateTime.fromISO(settings.worldCreatedOn).toUTC()`,
 * i.e. a luxon DateTime in UTC. PF2e has no time-zone option: the clock
 * face shows `worldTime.toFormat("HH:mm:ss")` (or a 12h locale string,
 * `timeConvention`, display only) and its darkness sync uses
 * `worldTime.diff(worldTime.startOf("day"))`, so the hour of day is
 * `worldTime.hour + worldTime.minute / 60`. Fallback when the app is not
 * present: the `pf2e.worldClock` setting's `worldCreatedOn` ISO string plus
 * `game.time.worldTime` seconds, computed in UTC. If neither is readable the
 * hour is null.
 *
 * SEED SLUGS (data/creature-activity.json) resolved against the installed
 * bestiary packs (`system.slug`, or the sluggified name when unset):
 *   found, kept: ghoul, ghast (Bestiary), wight, wraith, shadow, giant-bat,
 *   giant-eagle (Monster Core), specter (Bestiary 2);
 *   NOT found, dropped: vampire-spawn, bat-swarm;
 *   equivalents added: vampire-bat-swarm, vampire-servitor, banshee,
 *   nightmare (nocturnal -- undead, bats and night-bound fey/fiends),
 *   eagle, zephyr-hawk (diurnal -- daytime raptors).
 * Entries are deliberately obvious-only; the owner extends the file.
 */

/** [start, end) hours; night wraps past midnight. */
export const PHASES = Object.freeze({
  dawn: [5, 7],
  day: [7, 18],
  dusk: [18, 20],
  night: [20, 5],
});

/** Soft-bias weights: a match is favored, a mismatch disfavored, nothing excluded. */
export const ACTIVITY_WEIGHTS = Object.freeze({ match: 3, mismatch: 1 / 3, neutral: 1 });

const ACTIVITY_VALUES = new Set(["nocturnal", "diurnal", "either"]);

/** Maps a fractional hour in [0, 24) to a phase; anything else -> null. */
export function phaseFromHour(hour) {
  if (typeof hour !== "number" || !Number.isFinite(hour) || hour < 0 || hour >= 24) return null;
  if (hour >= PHASES.night[0] || hour < PHASES.night[1]) return "night";
  for (const name of ["dawn", "day", "dusk"]) {
    const [from, to] = PHASES[name];
    if (hour >= from && hour < to) return name;
  }
  return null;
}

const defaultHourOf = (seconds) => (((seconds / 3600) % 24) + 24) % 24;

/** Pure: world seconds -> phase, through `hourOf(seconds) -> hour`. Unreadable -> null. */
export function timeOfDay(worldTimeSeconds, { hourOf = defaultHourOf } = {}) {
  if (typeof worldTimeSeconds !== "number" || !Number.isFinite(worldTimeSeconds)) return null;
  try {
    return phaseFromHour(hourOf(worldTimeSeconds));
  } catch {
    return null;
  }
}

/** The World Clock's current hour of day (see DISCOVERY above); null when unreadable. */
export function currentHour() {
  try {
    const dt = globalThis.game?.pf2e?.worldClock?.worldTime;
    if (dt && Number.isFinite(dt.hour) && Number.isFinite(dt.minute)) {
      return dt.hour + dt.minute / 60;
    }
    const created = globalThis.game?.settings?.get?.("pf2e", "worldClock")?.worldCreatedOn;
    const base = Date.parse(created ?? "");
    const secs = globalThis.game?.time?.worldTime;
    if (Number.isFinite(base) && Number.isFinite(secs)) {
      const ms = base + secs * 1000;
      const d = new Date(ms);
      return d.getUTCHours() + d.getUTCMinutes() / 60;
    }
  } catch {
    /* fall through */
  }
  return null;
}

/** The current phase from the World Clock, or null. */
export function currentPhase() {
  return phaseFromHour(currentHour());
}

/** Weight for one creature's activity in a phase. Dawn, dusk and null phase are neutral. */
export function activityWeight({ phase, activity } = {}) {
  const { match, mismatch, neutral } = ACTIVITY_WEIGHTS;
  if (phase === "night") {
    if (activity === "nocturnal") return match;
    if (activity === "diurnal") return mismatch;
  } else if (phase === "day") {
    if (activity === "diurnal") return match;
    if (activity === "nocturnal") return mismatch;
  }
  return neutral;
}

/** Builds `(creature) => number`; `isNeutral` is true when no bias can apply. */
export function makeActivityWeigher({ phase = null, activity = null, enabled = true } = {}) {
  const biased = enabled && (phase === "night" || phase === "day");
  if (!biased) {
    const neutral = () => ACTIVITY_WEIGHTS.neutral;
    neutral.isNeutral = true;
    return neutral;
  }
  const map = activity && typeof activity === "object" ? activity : {};
  const weigher = (creature) => {
    const slug = creature?.slug;
    const a = typeof slug === "string" && Object.hasOwn(map, slug) ? map[slug] : undefined;
    return activityWeight({ phase, activity: a });
  };
  weigher.isNeutral = false;
  return weigher;
}

let warnedBadWeight = false;

/**
 * Picks from `pool` with exactly one `rng()` call. With all weights equal it
 * is exactly the old `pool[Math.floor(rng() * pool.length)]`; otherwise a
 * cumulative-weight pick. No candidate is ever removed (weights are > 0); a
 * throwing / non-finite / non-positive weight counts as 1 (logged once).
 */
export function pickWeighted(pool, rng, weightOf = null) {
  const n = pool.length;
  if (!n) return undefined;
  let weights = null;
  if (typeof weightOf === "function" && weightOf.isNeutral !== true) {
    weights = pool.map((c) => {
      let w;
      try {
        w = weightOf(c);
      } catch {
        w = NaN;
      }
      if (typeof w === "number" && Number.isFinite(w) && w > 0) return w;
      if (!warnedBadWeight) {
        warnedBadWeight = true;
        console.warn("pf2e-dungeon-crawl | time-of-day weight invalid; using 1");
      }
      return 1;
    });
    if (weights.every((w) => w === weights[0])) weights = null;
  }
  if (!weights) return pool[Math.floor(rng() * n)];
  const total = weights.reduce((a, b) => a + b, 0);
  let target = rng() * total;
  for (let i = 0; i < n; i++) {
    target -= weights[i];
    if (target < 0) return pool[i];
  }
  return pool[n - 1];
}

export const TIME_OF_DAY_SETTING = "timeOfDayAffectsEncounters";

/** The world setting (default on); an unreadable setting counts as off. */
export function isTimeOfDayEnabled() {
  try {
    return globalThis.game?.settings?.get?.("pf2e-dungeon-crawl", TIME_OF_DAY_SETTING) === true;
  } catch {
    return false;
  }
}

/** The phase to tell the customization agent: null when the setting is off or the clock unreadable. */
export function timeOfDayForAgent() {
  return isTimeOfDayEnabled() ? currentPhase() : null;
}

/**
 * The weigher for the current moment: biased at day/night when the setting is
 * on and the clock is readable, neutral otherwise. `loadActivity` is injected
 * (callers pass `loadCreatureActivity`) so this module stays loader-free; any
 * failure yields the neutral weigher and never blocks generation.
 */
export async function weigherForNow({ loadActivity } = {}) {
  try {
    const enabled = isTimeOfDayEnabled();
    const phase = enabled ? currentPhase() : null;
    const activity = enabled && phase ? await loadActivity() : null;
    return makeActivityWeigher({ phase, activity, enabled });
  } catch {
    return makeActivityWeigher({ enabled: false });
  }
}

/** Valid `{ slug: "nocturnal"|"diurnal"|"either" }` entries only; anything else -> {}. */
export function normalizeActivity(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [slug, value] of Object.entries(raw)) {
    if (slug === "__proto__") continue;
    if (typeof value === "string" && ACTIVITY_VALUES.has(value)) out[slug] = value;
  }
  return out;
}
