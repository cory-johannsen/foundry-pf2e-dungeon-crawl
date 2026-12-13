// #2151: the Drainberry Bush's berry clusters: each lasts a day, expired ones drop on every read, Consume Berries uses the soonest-expiring
// one, the first read rolls 1d6+3, an old integer counter migrates without renewing, and growBerries is ready for Drain Blood (#2369).
// The flag store is Foundry-faithful (tests/helpers/foundry-flag-store.mjs: objects merge, an Array replaces wholesale).
import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { foundrySetFlag } from "./helpers/foundry-flag-store.mjs";
import {
  COUNTER_FLAG, BERRY_LIFETIME_SECONDS, liveClusters, readCounter, ensureCounter, spendCounter, growBerries,
} from "../scripts/npc-heal-records.mjs";
import { validateOwnStateTable } from "../scripts/npc-own-state.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

const MOD = "pf2e-dungeon-crawl";
const DAY = 86400;
const TEXT = "<p>text</p>";
const spec = { key: "blood-berries", rollFormula: "1d6+3", sourceItem: { name: "Blood Berries", descriptionHash: descriptionHash(TEXT) } };
const deps = (over = {}) => ({ roll: vi.fn(async () => 7), itemText: TEXT, now: 1000, ...over });

function actorWithFlags(initial = {}, { failWrites = false, failReads = false } = {}) {
  const store = structuredClone(initial);
  return {
    store,
    getFlag: (m, k) => { if (failReads) throw new Error("read"); return m === MOD ? store[k] : undefined; },
    setFlag: vi.fn(async (m, k, v) => { if (failWrites) throw new Error("write"); foundrySetFlag(store, k, v); }),
  };
}
const clusters = (a) => a.store[COUNTER_FLAG]?.["blood-berries"];

describe("liveClusters (#2151)", () => {
  it("keeps the finite entries above now, soonest first, and drops junk and expired ones", () => {
    expect(BERRY_LIFETIME_SECONDS).toBe(DAY);
    expect(liveClusters([500, 300, 100, 900], 400)).toEqual([500, 900]);
    expect(liveClusters([400, 401], 400)).toEqual([401]); // expired when expiry <= now
    expect(liveClusters([NaN, "a", -5, 100, null, Infinity], 50)).toEqual([100]);
    expect(liveClusters("x", 0)).toEqual([]);
    expect(liveClusters(undefined, 0)).toEqual([]);
  });
});

describe("first read and expiry (#2151)", () => {
  it("rolls 1d6+3 once, stores that many clusters each expiring a day on, and a read a day later counts none", async () => {
    const a = actorWithFlags();
    const d = deps();
    expect(await ensureCounter(a, spec, d)).toBe(7);
    expect(clusters(a)).toEqual(Array(7).fill(1000 + DAY));
    expect(d.roll).toHaveBeenCalledWith("1d6+3");
    expect(readCounter(a, "blood-berries", 1000 + DAY - 1)).toBe(7);
    expect(readCounter(a, "blood-berries", 1000 + DAY)).toBe(0);
    expect(await ensureCounter(a, spec, deps({ now: 1000 + DAY + 5 }))).toBe(0); // expired, not re-rolled
    expect(d.roll).toHaveBeenCalledTimes(1);
  });
  it("uses the entry's lifetimeSeconds when it has one", async () => {
    const a = actorWithFlags();
    await ensureCounter(a, { ...spec, lifetimeSeconds: 600 }, deps());
    expect(clusters(a)[0]).toBe(1600);
  });
  it("an unpinned or missing source item stores nothing and reads 0", async () => {
    const a = actorWithFlags();
    expect(await ensureCounter(a, spec, deps({ itemText: "<p>changed</p>" }))).toBe(0);
    expect(await ensureCounter(a, spec, deps({ itemText: undefined }))).toBe(0);
    expect(a.store[COUNTER_FLAG]).toBeUndefined();
  });
  it("an unreadable or junk flag reads without throwing", () => {
    expect(readCounter(actorWithFlags({}, { failReads: true }), "blood-berries", 0)).toBe(0);
    expect(readCounter(actorWithFlags({ [COUNTER_FLAG]: "junk" }), "blood-berries", 0)).toBe(0);
    expect(readCounter(actorWithFlags({ [COUNTER_FLAG]: { "blood-berries": "x" } }), "blood-berries", 0)).toBe(0);
    expect(readCounter(actorWithFlags({ [COUNTER_FLAG]: { "blood-berries": [NaN, "a", -5, 100] } }), "blood-berries", 50)).toBe(1);
    expect(readCounter(actorWithFlags(), "blood-berries", 0)).toBeNull();
  });
});

describe("spendCounter (#2151)", () => {
  it("removes the soonest-expiring live cluster, not the first stored, and drops expired entries in the same write", async () => {
    const a = actorWithFlags({ [COUNTER_FLAG]: { "blood-berries": [9000, 100, 5000, 7000] } });
    expect(await spendCounter(a, "blood-berries", 200)).toBe(true);
    expect(clusters(a)).toEqual([7000, 9000]);
  });
  it("with none live it changes nothing and returns false", async () => {
    const a = actorWithFlags({ [COUNTER_FLAG]: { "blood-berries": [100, 150] } });
    expect(await spendCounter(a, "blood-berries", 200)).toBe(false);
    expect(a.setFlag).not.toHaveBeenCalled();
    const none = actorWithFlags();
    expect(await spendCounter(none, "blood-berries", 200)).toBe(false);
  });
  it("a failed write logs and returns false, never throws", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const a = actorWithFlags({ [COUNTER_FLAG]: { "blood-berries": [9000] } }, { failWrites: true });
    expect(await spendCounter(a, "blood-berries", 200)).toBe(false);
    err.mockRestore();
  });
  it("a legacy integer spends one of its clusters", async () => {
    const a = actorWithFlags({ [COUNTER_FLAG]: { "blood-berries": 3 } });
    expect(await spendCounter(a, "blood-berries", 1000)).toBe(true);
    expect(clusters(a)).toEqual([1000 + DAY, 1000 + DAY]);
  });
});

describe("spendCounter's lifetime for a legacy integer (#2151)", () => {
  it("counts an integer's clusters as expiring the entry's own lifetime on", async () => {
    const a = actorWithFlags({ [COUNTER_FLAG]: { "blood-berries": 3 } });
    expect(await spendCounter(a, "blood-berries", 1000, { lifetimeSeconds: 600 })).toBe(true);
    expect(clusters(a)).toEqual([1600, 1600]);
  });
});

describe("migrating an old integer counter (#2151)", () => {
  it("readCounter counts the integer without writing; ensureCounter rewrites it once, and a later read does not renew it", async () => {
    const a = actorWithFlags({ [COUNTER_FLAG]: { "blood-berries": 3 } });
    expect(readCounter(a, "blood-berries", 1000)).toBe(3);
    expect(a.setFlag).not.toHaveBeenCalled();
    expect(await ensureCounter(a, spec, deps())).toBe(3);
    expect(clusters(a)).toEqual([1000 + DAY, 1000 + DAY, 1000 + DAY]);
    expect(await ensureCounter(a, spec, deps({ now: 1100 }))).toBe(3);
    expect(clusters(a)).toEqual([1000 + DAY, 1000 + DAY, 1000 + DAY]); // not renewed
    expect(a.setFlag).toHaveBeenCalledTimes(1);
  });
  it("an integer 0 stays empty and an invalid integer reads 0", async () => {
    const a = actorWithFlags({ [COUNTER_FLAG]: { "blood-berries": 0 } });
    expect(await ensureCounter(a, spec, deps())).toBe(0);
    expect(readCounter(actorWithFlags({ [COUNTER_FLAG]: { "blood-berries": -2 } }), "blood-berries", 0)).toBe(0);
  });
});

describe("growBerries (#2151)", () => {
  it("on a bush never read, rolls the initial clusters first and then adds the new ones, each a day on", async () => {
    const a = actorWithFlags();
    expect(await growBerries(a, 2, { spec, ...deps() })).toBe(2);
    expect(clusters(a)).toEqual([...Array(7).fill(1000 + DAY), 1000 + DAY, 1000 + DAY]);
  });
  it("keeps the live clusters and drops the expired ones", async () => {
    const a = actorWithFlags({ [COUNTER_FLAG]: { "blood-berries": [500, 5000] } });
    expect(await growBerries(a, 1, { spec, ...deps({ now: 1000 }) })).toBe(1);
    expect(clusters(a)).toEqual([5000, 1000 + DAY]);
  });
  it("a count below 1 or not an integer adds nothing", async () => {
    const a = actorWithFlags({ [COUNTER_FLAG]: { "blood-berries": [5000] } });
    for (const n of [0, -1, 1.5, NaN, "2"]) expect(await growBerries(a, n, { spec, ...deps() })).toBe(0);
    expect(a.setFlag).not.toHaveBeenCalled();
  });
  it("a rejecting write returns 0 and logs", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const a = actorWithFlags({ [COUNTER_FLAG]: { "blood-berries": [5000] } }, { failWrites: true });
    expect(await growBerries(a, 1, { spec, ...deps() })).toBe(0);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe("the table's lifetimeSeconds (#2151)", () => {
  const raw = JSON.parse(readFileSync(new URL("../data/npc-own-state-abilities.json", import.meta.url), "utf8"));
  const entry = raw.entries.find((e) => e.key === "own-state|consume-berries");
  it("the shipped entry carries 86400 and validates", () => {
    expect(entry.effect.spendsCounter.lifetimeSeconds).toBe(86400);
    expect(validateOwnStateTable(raw).problems).toEqual([]);
  });
  it("rejects 0 and a word", () => {
    for (const bad of [0, "day", 1.5, -5]) {
      const copy = structuredClone(raw);
      copy.entries.find((e) => e.key === entry.key).effect.spendsCounter.lifetimeSeconds = bad;
      const out = validateOwnStateTable(copy);
      expect(out.entries.some((e) => e.key === entry.key), String(bad)).toBe(false);
      expect(out.problems.join(" ")).toMatch(/lifetimeSeconds/);
    }
  });
});
