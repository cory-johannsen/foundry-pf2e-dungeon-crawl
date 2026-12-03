import { describe, it, expect, vi } from "vitest";
import { resolveEncounterRoster } from "../scripts/encounter-roster.mjs";
import { buildEnvironmentLookup } from "../scripts/environments.mjs";
import { makeActivityWeigher } from "../scripts/time-of-day.mjs";

// #903: the time-of-day activity weight is a SOFT bias on the pick; nothing
// is excluded, and with no weigher (or a neutral one) the pick is exactly the
// pre-change expression.

const PACK = "pf2e.pathfinder-monster-core";
const mk = (slug, level = 3, extra = {}) => ({
  pack: PACK, id: slug, slug, name: slug, level, traits: [], rarity: "common", ...extra,
});
function stub(pool) {
  return {
    async findCreatures(q) {
      return pool.filter((c) => {
        if (q.packs && !q.packs.includes(c.pack)) return false;
        if ((q.excludePacks ?? []).includes(c.pack)) return false;
        if (c.level < q.minLevel || c.level > q.maxLevel) return false;
        if ((q.traits ?? []).length && !q.traits.some((x) => (c.traits ?? []).includes(x))) return false;
        if (q.requireTrait && !(c.traits ?? []).includes(q.requireTrait)) return false;
        return true;
      });
    },
  };
}
const slots = (n, extra = {}) => ({
  foes: Array.from({ length: n }, (_, i) => ({ id: `s${i}`, kind: "creature", levelOffset: 0, countsAs: 1, ...extra })),
});
const activity = { ghoul: "nocturnal", wight: "nocturnal", eagle: "diurnal" };
const night = makeActivityWeigher({ phase: "night", activity, enabled: true });
const day = makeActivityWeigher({ phase: "day", activity, enabled: true });
// deterministic LCG so the statistical checks never flake
const lcg = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const POOL = [mk("ghoul"), mk("wight"), mk("eagle"), mk("goblin"), mk("orc"), mk("troll")];
const run = (opts) => resolveEncounterRoster({ partyLevel: 3, resolved: slots(1), api: stub(POOL), ...opts });
const tally = async (weigher, n = 600, extra = {}) => {
  const rng = lcg(42);
  const counts = {};
  for (let i = 0; i < n; i++) {
    const r = await run({ rng, activityWeight: weigher, ...extra });
    counts[r.foes[0].name] = (counts[r.foes[0].name] ?? 0) + 1;
  }
  return counts;
};

describe("activityWeight bias in resolveEncounterRoster", () => {
  it("favors nocturnal creatures at night, never excluding any", async () => {
    const biased = await tally(night);
    const plain = await tally(null);
    expect(biased.ghoul + biased.wight).toBeGreaterThan((plain.ghoul + plain.wight) * 1.5);
    expect(biased.eagle ?? 0).toBeLessThan(plain.eagle);
    for (const s of ["ghoul", "wight", "eagle", "goblin", "orc", "troll"]) expect(biased[s]).toBeGreaterThan(0);
  });
  it("favors diurnal creatures by day", async () => {
    const biased = await tally(day);
    const plain = await tally(null);
    expect(biased.eagle).toBeGreaterThan(plain.eagle * 1.5);
    expect(biased.ghoul).toBeLessThan(plain.ghoul);
  });
  it("a pool of only mismatched creatures still fills the roster", async () => {
    const pool = [mk("eagle")];
    const r = await resolveEncounterRoster({
      partyLevel: 3, resolved: slots(3), api: stub(pool), rng: lcg(1), activityWeight: night,
    });
    expect(r.foes).toHaveLength(3);
    expect(r.warnings).toEqual([]);
  });
  it("weights both selection sites: the environment-aware branch too", async () => {
    const pool = [mk("ghoul"), mk("goblin"), mk("orc"), mk("troll"), mk("wolf")];
    const lookup = buildEnvironmentLookup(
      pool.map((c) => ({ id: c.id, pack: c.pack, docId: c.id })),
      { creatures: Object.fromEntries(pool.map((c) => [c.slug, ["forest"]])) },
    );
    const count = async (w) => {
      const rng = lcg(7);
      let n = 0;
      for (let i = 0; i < 400; i++) {
        const r = await resolveEncounterRoster({
          partyLevel: 3, resolved: slots(1), api: stub(pool), rng,
          environment: "forest", environmentLookup: lookup, activityWeight: w,
        });
        if (r.foes[0].name === "ghoul") n++;
      }
      return n;
    };
    expect(await count(night)).toBeGreaterThan((await count(null)) * 1.5);
  });
  it("the cap-aware path also receives the weigher and the XP cap is unchanged", async () => {
    const base = { partyLevel: 3, resolved: slots(4), api: stub(POOL), partySize: 4, rng: lcg(3) };
    const a = await resolveEncounterRoster({ ...base });
    const b = await resolveEncounterRoster({ ...base, rng: lcg(3), activityWeight: night });
    expect(b.foes.length).toBe(a.foes.length);
    expect(b.warnings).toEqual(a.warnings);
    const counts = {};
    for (let i = 0; i < 300; i++) {
      const r = await resolveEncounterRoster({ ...base, resolved: slots(1), rng: lcg(i + 1), activityWeight: night, xpCapOverride: 200 });
      counts[r.foes[0].name] = (counts[r.foes[0].name] ?? 0) + 1;
    }
    expect((counts.ghoul ?? 0) + (counts.wight ?? 0)).toBeGreaterThan(300 * (2 / 6) * 1.3);
  });
  it("REGRESSION: absent or neutral weigher equals the pre-change pick, one rng call per pick", async () => {
    const neutral = makeActivityWeigher({ phase: "dawn", activity, enabled: true });
    const off = makeActivityWeigher({ phase: "night", activity, enabled: false });
    for (const seed of [1, 2, 3, 4, 5]) {
      const old = await resolveEncounterRoster({ partyLevel: 3, resolved: slots(4), api: stub(POOL), rng: lcg(seed) });
      for (const w of [undefined, null, neutral, off]) {
        const calls = vi.fn(lcg(seed));
        const r = await resolveEncounterRoster({
          partyLevel: 3, resolved: slots(4), api: stub(POOL), rng: calls, activityWeight: w,
        });
        expect(r.foes.map((f) => f.name)).toEqual(old.foes.map((f) => f.name));
      }
    }
    // golden: seeded rng 0.5 over a 6-pool picks index 3 as before the change
    const g = await run({ rng: () => 0.5, activityWeight: null });
    expect(g.foes[0].name).toBe("goblin");
  });
  it("a throwing weigher falls back to equal weights and never blocks generation", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const bad = () => { throw new Error("boom"); };
    const r = await run({ rng: () => 0.5, activityWeight: bad });
    expect(r.foes[0].name).toBe("goblin");
  });
});
