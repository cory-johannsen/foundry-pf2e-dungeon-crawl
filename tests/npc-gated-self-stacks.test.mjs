// #2266: the `stacks` field of the reviewed gated self table (All Are One), and the `per: "turn"` exemption shared with `per: "round"`
// (the gated-self offer and the recharge write treat both the same way: the use counter is never restored, the module's recharge flag is the limit).
// Pure halves here (validation, counting, the gate, the apply order); the real-path behaviour is tests/npc-all-are-one.test.mjs.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { validateGatedTable, setGatedTable, evaluateGate, liveStacks, usesFlagRecharge, gatedEntryFor } from "../scripts/npc-gated-self.mjs";
import { applyGatedSelf } from "../scripts/npc-gated-self-apply.mjs";
import { wardenSetup, aaoEffect, WARDEN, AAO_EFFECT_UUID, MODULE_ID } from "./helpers/warden-fixture.mjs";
import { IRABEL } from "./helpers/irabel-fixture.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const RAW = load("data/npc-gated-self-abilities.json");
const slice = load("tests/fixtures/npc-gated-self-slice.json");
const TABLE = validateGatedTable(RAW).entries;
const entryOf = (key) => TABLE.find((e) => e.key === key);
const AAO = entryOf("gated-self|all-are-one");

afterEach(() => setGatedTable(null));

describe("validateGatedTable: `stacks`", () => {
  const withStacks = (stacks) => ({ version: 1, entries: [{ ...AAO, stacks }] });
  const problemsOf = (stacks) => validateGatedTable(withStacks(stacks)).problems.join("\n");
  it("accepts { max, feetPerStack, widens } with a positive integer max", () => {
    expect(validateGatedTable(withStacks({ max: 3, feetPerStack: 10, widens: "x" })).problems).toEqual([]);
    expect(validateGatedTable(withStacks({ max: 1, feetPerStack: 5, widens: "x" })).entries).toHaveLength(1);
  });
  it("rejects a non-positive, fractional or non-numeric max, a missing field, an unknown field and a non-object", () => {
    for (const bad of [{ max: 0 }, { max: -1 }, { max: 1.5 }, { max: "3" }, { max: null }, {}, { max: 3, feetPerStack: 0, widens: "x" }, { max: 3, feetPerStack: 10, widens: "" }, { max: 3, feetPerStack: 10, widens: "x", extra: 1 }, 3, null, [], "3"]) {
      const r = validateGatedTable(withStacks(bad));
      expect(r.entries, JSON.stringify(bad)).toEqual([]);
      expect(r.problems.join(), JSON.stringify(bad)).toMatch(/stacks/);
    }
  });
  it("needs an effectUuid, and is not combined with a stance", () => {
    const { effectUuid, stacks, ...noEffect } = AAO;
    const r = validateGatedTable({ version: 1, entries: [{ ...noEffect, heal: "1d6" }] });
    expect(r.problems).toEqual([]);
    const bad = validateGatedTable({ version: 1, entries: [{ ...noEffect, heal: "1d6", stacks: AAO.stacks }] });
    expect(bad.entries).toEqual([]);
    expect(bad.problems.join()).toMatch(/stacks needs an effectUuid/);
    const stance = validateGatedTable({ version: 1, entries: [{ ...AAO, stance: true }] });
    expect(stance.entries).toEqual([]);
    expect(stance.problems.join()).toMatch(/stacks/);
  });
});

describe("liveStacks: the live effects of one ability", () => {
  it("counts the module's own flagged effects and the effects whose source is the entry's effectUuid, each once", () => {
    const effects = [aaoEffect("a", "flag"), aaoEffect("b", "sourceId"), aaoEffect("c", "compendiumSource"), aaoEffect("d", "coreSourceId")];
    expect(liveStacks(effects, AAO)).toBe(4);
    const both = { ...aaoEffect("e", "sourceId"), flags: { [MODULE_ID]: { gatedSelfEffect: "all-are-one" } } };
    expect(liveStacks([both], AAO)).toBe(1);
  });
  it("a same-named effect from another source, another ability's flag, or none counts for nothing", () => {
    const otherAbility = { ...aaoEffect("x", "foreign"), flags: { [MODULE_ID]: { gatedSelfEffect: "wallow" } } };
    expect(liveStacks([aaoEffect("f", "foreign"), otherAbility, { name: "Effect: All Are One", flags: {} }], AAO)).toBe(0);
    expect(liveStacks([], AAO)).toBe(0);
  });
  it("is null (unreadable) for anything that is not a list of effects, never a guess", () => {
    expect(liveStacks(null, AAO)).toBeNull();
    expect(liveStacks(undefined, AAO)).toBeNull();
    expect(liveStacks("x", AAO)).toBeNull();
    expect(liveStacks([null, undefined, aaoEffect("a")], AAO)).toBe(1);
  });
  it("reads an Array and a Foundry collection-like iterable alike", () => {
    expect(liveStacks(new Set([aaoEffect("a"), aaoEffect("b")]), AAO)).toBe(2);
  });
});

describe("evaluateGate: the cap", () => {
  it("holds below the max and fails at or above it", () => {
    for (const [n, ok] of [[0, true], [1, true], [2, true], [3, false], [4, false]]) expect(evaluateGate(AAO, { stacks: n }).ok, String(n)).toBe(ok);
  });
  it("fails closed when the count is unreadable (missing, null, NaN, a string)", () => {
    for (const stacks of [undefined, null, NaN, "1", Infinity]) expect(evaluateGate(AAO, { stacks }).ok, String(stacks)).toBe(false);
    expect(evaluateGate(AAO, undefined).ok).toBe(false);
  });
  it("an entry without `stacks` ignores the fact entirely (Wallow, Swig, Jury-Rig behave as before)", () => {
    const wallow = entryOf("gated-self|wallow");
    expect(evaluateGate(wallow, { stacks: 99 }).ok).toBe(true);
    expect(evaluateGate(wallow, {}).ok).toBe(true);
    expect(evaluateGate(entryOf("gated-self|jury-rig"), { stacks: 99, immune: false }).ok).toBe(true);
  });
});

describe("applyGatedSelf: a `stacks` entry adds, it never replaces", () => {
  const make = (over = {}) => ({
    readFacts: vi.fn(() => ({ stacks: 0 })), prepareEffect: vi.fn(async () => ({ source: true })), consume: vi.fn(async () => true),
    removeStale: vi.fn(async () => {}), createEffect: vi.fn(async () => true), countStacks: vi.fn(() => 1), ...over,
  });
  const item = { name: "All Are One" };
  it("creates one effect and never calls removeStale", async () => {
    const d = make();
    const r = await applyGatedSelf({ item, entry: AAO }, d);
    expect(r.performed).toBe(true);
    expect(d.createEffect).toHaveBeenCalledTimes(1);
    expect(d.removeStale).not.toHaveBeenCalled();
  });
  it("every other gated entry still runs removeStale before it creates (Swig, Wallow, Jury-Rig, Asp Stance and the rest)", async () => {
    for (const entry of TABLE.filter((e) => e.effectUuid && !e.stacks)) {
      const order = [];
      const d = make({
        readFacts: vi.fn(() => ({ items: [{ slug: entry.gate.itemSlug, type: entry.gate.itemType, quantity: 1 }], coinsSp: 99, terrainKinds: new Set(entry.gate.regionKinds ?? []), roomTags: [], immune: false, stanceLive: false })),
        removeStale: vi.fn(async () => { order.push("removeStale"); }), createEffect: vi.fn(async () => { order.push("create"); return true; }),
        rollTotal: vi.fn(async () => 4), grantTempHp: vi.fn(async () => {}), recordImmunity: vi.fn(async () => {}), endOtherStance: vi.fn(async () => true),
        recoverPersistent: vi.fn(async () => null), heal: vi.fn(async () => ({ performed: true, healed: 1 })),
      });
      const r = await applyGatedSelf({ item: { name: entry.name }, entry }, d);
      expect(r.performed, entry.key).toBe(true);
      expect(order, entry.key).toEqual(["removeStale", "create"]);
    }
  });
  it("the text names the stack reached out of the cap, the added feet and what they widen, and says the aura reads this radius", async () => {
    for (const n of [1, 2, 3]) {
      const r = await applyGatedSelf({ item, entry: AAO }, make({ countStacks: vi.fn(() => n) }));
      expect(r.text).toContain(`stack ${n} of 3`);
      expect(r.text).toContain(`+${10 * n} ft`);
      expect(r.text).toContain(AAO.stacks.widens);
      expect(r.text).toMatch(/aura reads this radius/);
    }
  });
  it("an unreadable count after creating still reports the use, without a number", async () => {
    for (const countStacks of [undefined, vi.fn(() => null), vi.fn(() => { throw new Error("x"); })]) {
      const r = await applyGatedSelf({ item, entry: AAO }, make({ countStacks }));
      expect(r.performed).toBe(true);
      expect(r.text).not.toMatch(/stack \d of/);
      expect(r.text).toMatch(/aura reads this radius/);
    }
  });
  it("a failed creation gives the manual note and no stack text; a cap reached since the offer refuses before anything is created", async () => {
    const failed = await applyGatedSelf({ item, entry: AAO }, make({ createEffect: vi.fn(async () => false) }));
    expect(failed.gmNote).toMatch(/could not apply its effect/);
    expect(failed.text).not.toMatch(/stack \d of/);
    const d = make({ readFacts: vi.fn(() => ({ stacks: 3 })) });
    expect(await applyGatedSelf({ item, entry: AAO }, d)).toEqual({ performed: false });
    expect(d.createEffect).not.toHaveBeenCalled();
  });
});

describe("usesFlagRecharge: which frequencies the module's recharge flag limits", () => {
  it("per round and per turn only; every other per value, a missing one and a non-object are not", () => {
    expect(usesFlagRecharge({ per: "round" })).toBe(true);
    expect(usesFlagRecharge({ per: "turn" })).toBe(true);
    for (const per of ["day", "hour", "minute", "PT10M", "P1D", "week", "month", "year", "charges", "", null, undefined, "Turn", "ROUND", "turns", "rounds"]) expect(usesFlagRecharge({ per }), String(per)).toBe(false);
    for (const f of [undefined, null, {}, "turn", 1]) expect(usesFlagRecharge(f)).toBe(false);
  });
});

describe("the `per: turn` exemption is shared code: which table abilities it reaches", () => {
  // EVERY ability in data/npc-gated-self-abilities.json, read from its real pf2e 8.7.2 pack item; a new entry must be added here on purpose.
  const REAL_PER = {
    Swig: undefined, "Silver Sustenance": undefined, Rebuild: undefined, Wallow: "round", "Jury-Rig": undefined,
    "Asp Stance": undefined, "All Are One": "turn",
  };
  const realItems = () => [
    ...slice.entries.map((f) => f.item),
    IRABEL.items.find((i) => i.name === "Asp Stance"),
    WARDEN.items.find((i) => i.name === "All Are One"),
  ];
  it("each table entry's real items carry exactly the per value recorded here; only All Are One has `turn`, only Wallow `round`", () => {
    expect([...new Set(TABLE.map((e) => e.name))].sort()).toEqual(Object.keys(REAL_PER).sort());
    for (const item of realItems()) {
      const entry = gatedEntryFor(item, TABLE);
      expect(entry, item.name).toBeTruthy();
      expect(item.system.frequency?.per, item.name).toBe(REAL_PER[item.name]);
    }
    expect(Object.entries(REAL_PER).filter(([, per]) => per === "turn").map(([n]) => n)).toEqual(["All Are One"]);
    expect(Object.entries(REAL_PER).filter(([, per]) => per === "round").map(([n]) => n)).toEqual(["Wallow"]);
  });
  it("the real Warden is the only holder of a `turn` item among the table's held actors (Irabel's pack item has no frequency)", () => {
    expect(IRABEL.items.find((i) => i.name === "Asp Stance").system.frequency).toBeUndefined();
  });
});

describe("gatedSelfCandidate with a spent use counter: only round and turn are exempt, every other per value refuses as before", () => {
  let api;
  beforeAll(async () => {
    globalThis.fetch = vi.fn(async (url) => ({ ok: true, json: async () => (String(url).includes("npc-gated-self-abilities") ? RAW : { version: 1, entries: [] }) }));
    api = await import("../scripts/dungeon-combat.mjs");
  });
  const wallowItem = (frequency) => {
    const real = slice.entries.find((f) => f.name === "Wallow").item;
    return { ...structuredClone(real), id: "wallow1", slug: "wallow", system: { ...structuredClone(real.system), frequency } };
  };
  const offered = async (frequency, over = {}) => {
    setGatedTable(null);
    const s = wardenSetup();
    s.warden.token.document = { flags: {} };
    const found = await api.gatedSelfCandidate(s.combat, s.warden, wallowItem(frequency));
    return found?.entry?.key ?? null;
  };
  it("a spent counter with per round (Wallow) is offered; per turn is offered; day, hour, minute, none and the rest are refused", async () => {
    expect(await offered({ value: 0, max: 1, per: "round" })).toBe("gated-self|wallow");
    expect(await offered({ value: 0, max: 1, per: "turn" })).toBe("gated-self|wallow");
    for (const per of ["day", "hour", "minute", "PT10M", "P1D", null, undefined]) expect(await offered({ value: 0, max: 1, per }), String(per)).toBeNull();
  });
  it("an unspent counter is offered for every per value, and a frequency with no counter value is offered (compendium shape)", async () => {
    for (const per of ["round", "turn", "day", "hour", undefined]) expect(await offered({ value: 1, max: 1, per }), String(per)).toBe("gated-self|wallow");
    expect(await offered({ max: 1, per: "day" })).toBe("gated-self|wallow");
    expect(await offered(undefined)).toBe("gated-self|wallow");
  });
});

describe("wardenSetup fixture sanity (the live and compendium shapes differ where the live world does)", () => {
  it("live: a Number frequency.value and a Set of item traits; compendium: neither", () => {
    const live = wardenSetup({ live: true });
    const compendium = wardenSetup();
    expect(live.items.aao.system.frequency.value).toBe(1);
    expect(compendium.items.aao.system.frequency).not.toHaveProperty("value");
    expect(live.items.tentacle.traits).toBeInstanceOf(Set);
    expect(compendium.items.tentacle).not.toHaveProperty("traits");
    expect(AAO_EFFECT_UUID).toBe(AAO.effectUuid);
  });
});
