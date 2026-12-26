// #3653: the basic-burst use frequency gate, on the real pf2e 8.7.2 pack items. The pack frequency has no `value`; a live actor item carries
// a numeric `value` (= max) as pf2e prepares it, so each fixture is built in both shapes, on an unlinked token's synthetic actor with
// `update` spies. The recharge store is a `core` spy over a fake combat whose round advances.
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, afterEach } from "vitest";
import { burstFrequencyOf, burstAvailable, spendBurstFrequency, frequencyLabelOf, rowFrequencyProblem } from "../scripts/burst-frequency.mjs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

const MODULE = "pf2e-dungeon-crawl";
const { packsDir } = requirePf2eDataDir();
const REAL = [
  ["hells-destiny-bestiary/merztorlegon.json", "Arrow Volley"],
  ["lost-omens-bestiary/hellfire-dispatches/fangwood-sentinel-corps.json", "Hail of Thorns"],
  ["lost-omens-bestiary/high-seas/black-powder-crew.json", "Pistol Salvo"],
  ["lost-omens-bestiary/draconic-codex/executor/executor-archdragon.json", "Apocalyptic Roar"],
  ["feybound-bestiary/gremlin-swarm.json", "Grem-a-pult"],
];
const pack = (name) => {
  const [file] = REAL.find((r) => r[1] === name);
  return JSON.parse(readFileSync(`${packsDir}/${file}`, "utf8")).items.find((i) => i.name === name);
};
const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** An item on an unlinked token's synthetic actor: the pack item, `value` numeric as pf2e prepares it, an `update` spy applying the diff. */
function liveItem(name, { value } = {}) {
  const raw = structuredClone(pack(name));
  const item = { ...raw, id: `id-${slugify(name)}`, flags: raw.flags ?? {}, getFlag: (m, k) => item.flags?.[m]?.[k] };
  if (item.system.frequency && value !== null) item.system.frequency.value = value ?? item.system.frequency.max;
  item.update = vi.fn(async (diff) => {
    for (const [k, v] of Object.entries(diff)) {
      const path = k.split(".");
      let o = item;
      for (const p of path.slice(0, -1)) o = o[p] ??= {};
      o[path.at(-1)] = v;
    }
  });
  return item;
}

/** A `core` over a fake combat: the real store semantics of isAbilityRecharged / setAbilityRecharge("1"). */
function makeCore() {
  const store = {};
  const core = {
    store,
    actionItemSlug: (item) => slugify(item.name),
    isAbilityRecharged: vi.fn((combat, id, slug) => {
      const r = store[`${id}|${slug}`];
      return !r || combat.round >= r.availableAtRound;
    }),
    setAbilityRecharge: vi.fn(async (combat, id, slug, formula) => {
      expect(formula).toBe("1");
      store[`${id}|${slug}`] = { availableAtRound: combat.round + 1 };
    }),
  };
  return core;
}
const combatant = { id: "c1" };
const ROW_ROUND = { frequency: { max: 1, per: "round" } };

afterEach(() => vi.restoreAllMocks());

describe("burstFrequencyOf", () => {
  it("uses the row's frequency, else the item's own, else null; the row wins when both exist", () => {
    const merz = liveItem("Arrow Volley");
    expect(burstFrequencyOf(merz, {})).toEqual({ max: 1, per: "round" });
    expect(burstFrequencyOf(merz, { frequency: { max: 2, per: "round" } })).toEqual({ max: 2, per: "round" });
    expect(burstFrequencyOf(liveItem("Grem-a-pult"), {})).toBeNull();
    expect(burstFrequencyOf(liveItem("Grem-a-pult"), ROW_ROUND)).toEqual({ max: 1, per: "round" });
    expect(burstFrequencyOf(null, null)).toBeNull();
    expect(burstFrequencyOf(liveItem("Pistol Salvo"), {})).toEqual({ max: 1, per: "PT10M" });
  });
});

describe("pack text against the structured frequency", () => {
  it("only Grem-a-pult's text disagrees with its (missing) structured frequency", () => {
    const mismatched = [];
    for (const [, name] of REAL) {
      const item = pack(name);
      const text = /<strong>Frequency<\/strong>\s*once per ([^<;]+?)\s*(?:<|;|$)/.exec(item.system.description.value)?.[1];
      const per = { round: "round", day: "day", "10 minutes": "PT10M" }[text];
      expect(per, `${name} text`).toBeDefined();
      const f = item.system.frequency;
      if (!f || f.per !== per || f.max !== 1) mismatched.push(name);
    }
    expect(mismatched).toEqual(["Grem-a-pult"]);
  });
});

describe("per round (the recharge store; the use counter is never touched)", () => {
  for (const [name, entry] of [["Arrow Volley", {}], ["Hail of Thorns", {}], ["Grem-a-pult", ROW_ROUND]]) {
    it(`${name}: a second use in the same round is unavailable, the next round it is available, the counter untouched`, async () => {
      const item = liveItem(name);
      const before = JSON.stringify(item.system.frequency ?? null);
      const core = makeCore();
      const combat = { round: 3 };
      expect(burstAvailable(combat, combatant, item, entry, core, 100)).toBe(true);
      await spendBurstFrequency(combat, combatant, item, entry, core, 100);
      expect(core.setAbilityRecharge).toHaveBeenCalledWith(combat, "c1", slugify(name), "1");
      expect(burstAvailable(combat, combatant, item, entry, core, 100)).toBe(false);
      combat.round = 4;
      expect(burstAvailable(combat, combatant, item, entry, core, 100)).toBe(true);
      expect(item.update).not.toHaveBeenCalled();
      expect(JSON.stringify(item.system.frequency ?? null)).toBe(before);
    });
  }

  it("also gates the compendium shape (no value) without touching it", async () => {
    const item = liveItem("Arrow Volley", { value: null });
    expect(item.system.frequency.value).toBeUndefined();
    const core = makeCore();
    await spendBurstFrequency({ round: 1 }, combatant, item, {}, core, 5);
    expect(burstAvailable({ round: 1 }, combatant, item, {}, core, 5)).toBe(false);
    expect(item.update).not.toHaveBeenCalled();
  });

  it("the row's round frequency wins over a structured day counter on the item", async () => {
    const item = liveItem("Apocalyptic Roar");
    const core = makeCore();
    await spendBurstFrequency({ round: 1 }, combatant, item, ROW_ROUND, core, 5);
    expect(item.update).not.toHaveBeenCalled();
    expect(item.system.frequency.value).toBe(1);
    expect(core.setAbilityRecharge).toHaveBeenCalledTimes(1);
  });
});

describe("per day", () => {
  it("one use leaves value 0, the ability is unavailable, and the world clock never refills it", async () => {
    const item = liveItem("Apocalyptic Roar");
    const core = makeCore();
    const combat = { round: 1 };
    expect(burstAvailable(combat, combatant, item, {}, core, 0)).toBe(true);
    await spendBurstFrequency(combat, combatant, item, {}, core, 0);
    expect(item.update).toHaveBeenCalledWith({ "system.frequency.value": 0 });
    expect(item.system.frequency.value).toBe(0);
    for (const now of [1, 600, 3600, 86400, 10 ** 9]) expect(burstAvailable({ round: 99 }, combatant, item, {}, core, now)).toBe(false);
    expect(core.setAbilityRecharge).not.toHaveBeenCalled();
  });
});

describe("per 10 minutes / minute / hour", () => {
  it("PT10M stamps now+600 and is available again at now+600, not at now+599", async () => {
    const item = liveItem("Pistol Salvo");
    const core = makeCore();
    const combat = { round: 1 };
    await spendBurstFrequency(combat, combatant, item, {}, core, 1000);
    expect(item.update).toHaveBeenCalledWith({ "system.frequency.value": 0, [`flags.${MODULE}.frequencyRefillAt`]: 1600 });
    expect(burstAvailable(combat, combatant, item, {}, core, 1599)).toBe(false);
    expect(burstAvailable(combat, combatant, item, {}, core, 1600)).toBe(true);
  });

  it("PT1M stamps 60 and PT1H 3600", async () => {
    for (const [per, secs] of [["PT1M", 60], ["PT1H", 3600]]) {
      const item = liveItem("Pistol Salvo");
      item.system.frequency.per = per;
      await spendBurstFrequency({ round: 1 }, combatant, item, {}, makeCore(), 10);
      expect(item.update).toHaveBeenCalledWith({ "system.frequency.value": 0, [`flags.${MODULE}.frequencyRefillAt`]: 10 + secs });
    }
  });
});

describe("a row-only frequency", () => {
  it("is enforced for round only; any other per is refused (fails closed) and never spent", async () => {
    const item = liveItem("Grem-a-pult");
    const core = makeCore();
    const day = { frequency: { max: 1, per: "day" } };
    expect(burstAvailable({ round: 1 }, combatant, item, day, core, 0)).toBe(false);
    await spendBurstFrequency({ round: 1 }, combatant, item, day, core, 0);
    expect(core.setAbilityRecharge).not.toHaveBeenCalled();
    expect(item.update).not.toHaveBeenCalled();
    expect(burstAvailable({ round: 1 }, combatant, item, { frequency: { max: 0, per: "round" } }, core, 0)).toBe(false);
  });

  it("rowFrequencyProblem accepts { max: positive integer, per: 'round' } only", () => {
    expect(rowFrequencyProblem({ max: 1, per: "round" })).toBeNull();
    expect(rowFrequencyProblem({ max: 2, per: "round" })).toBeNull();
    for (const bad of [{ max: 1, per: "day" }, { max: 0, per: "round" }, { max: 1.5, per: "round" }, { max: "1", per: "round" }, { per: "round" }, null, [], "round"]) {
      expect(typeof rowFrequencyProblem(bad)).toBe("string");
    }
  });
});

describe("no frequency, and an unreadable counter", () => {
  it("an item with no frequency is always available and spends nothing", async () => {
    const item = liveItem("Grem-a-pult");
    const core = makeCore();
    expect(burstAvailable({ round: 1 }, combatant, item, {}, core, 0)).toBe(true);
    await spendBurstFrequency({ round: 1 }, combatant, item, {}, core, 0);
    expect(core.setAbilityRecharge).not.toHaveBeenCalled();
    expect(item.update).not.toHaveBeenCalled();
  });

  it("a day frequency with a non-numeric value is not gated, warns once per item, and spends nothing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const value of [undefined, "1", null, NaN]) {
      const item = liveItem("Apocalyptic Roar");
      item.system.frequency.value = value;
      const core = makeCore();
      expect(burstAvailable({ round: 1 }, combatant, item, {}, core, 0)).toBe(true);
      expect(burstAvailable({ round: 1 }, combatant, item, {}, core, 0)).toBe(true);
      await spendBurstFrequency({ round: 1 }, combatant, item, {}, core, 0);
      expect(item.update).not.toHaveBeenCalled();
    }
    expect(warn).toHaveBeenCalledTimes(4);
  });

  it("a round frequency is never affected by an unreadable counter and does not warn", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const item = liveItem("Arrow Volley", { value: null });
    expect(burstAvailable({ round: 1 }, combatant, item, {}, makeCore(), 0)).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("frequencyLabelOf", () => {
  it("labels the known pers and leaves anything else a plain 'N per <per>'", () => {
    expect(frequencyLabelOf({ max: 1, per: "round" })).toBe("once per round");
    expect(frequencyLabelOf({ max: 1, per: "day" })).toBe("once per day");
    expect(frequencyLabelOf({ max: 1, per: "PT10M" })).toBe("once per 10 minutes");
    expect(frequencyLabelOf({ max: 1, per: "PT1M" })).toBe("once per minute");
    expect(frequencyLabelOf({ max: 1, per: "PT1H" })).toBe("once per hour");
    expect(frequencyLabelOf({ max: 2, per: "round" })).toBe("2 per round");
    expect(frequencyLabelOf({ max: 3, per: "P1W" })).toBe("3 per P1W");
    expect(frequencyLabelOf(null)).toBe("");
  });
});
