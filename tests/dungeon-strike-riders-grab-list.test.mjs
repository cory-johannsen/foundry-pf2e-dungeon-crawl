// tests/dungeon-strike-riders-grab-list.test.mjs
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  recordGrab,
  clearGrab,
  clearGrabsInvolving,
  grabRecordOf,
  grabEntriesOf,
  currentGrabTarget,
  currentGrabTargets,
  releaseGrab,
  setGrabCarry,
  normalizeGrabRecord,
  handleGrabConditionRemoved,
} from "../scripts/dungeon-strike-riders.mjs";
import { grabHolding, grabLimbOf, heldCreaturesOf } from "../scripts/dungeon-combat.mjs";

// #1865: a grabber's record is a list of targets; an old flat record reads as a list of one and
// converts on the first write. The Combat flag mock applies Foundry's merge (`-=key` markers
// included, arrays replaced) so these tests see what the live document does.

const MID = "pf2e-dungeon-crawl";

function merge(stored, incoming) {
  const out = { ...(stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {}) };
  for (const [k, v] of Object.entries(incoming)) {
    if (k.startsWith("-=")) delete out[k.slice(2)];
    else if (v && typeof v === "object" && !Array.isArray(v) && out[k] && typeof out[k] === "object" && !Array.isArray(out[k])) out[k] = merge(out[k], v);
    else if (v && typeof v === "object" && !Array.isArray(v)) out[k] = merge({}, v);
    else out[k] = v;
  }
  return out;
}

function combatant(id, { conditions = [], elevation = 0 } = {}) {
  const actor = {
    uuid: `Actor.${id}`,
    conditions: conditions.map((slug) => ({ slug })),
    decreaseCondition: vi.fn(async function (slug) {
      this.conditions = this.conditions.filter((c) => c.slug !== slug);
    }),
  };
  const token = { elevation, update: vi.fn(async function (data) { Object.assign(this, data); }) };
  return { id, name: id, isDefeated: false, actor, token };
}

function makeCombat(combatants, seed) {
  const flags = seed ? { grabs: merge({}, seed) } : {};
  return {
    round: 2,
    combatants,
    getFlag: (_m, key) => flags[key],
    setFlag: vi.fn(async (_m, key, value) => {
      flags[key] = value && typeof value === "object" && !Array.isArray(value) ? merge(flags[key], value) : value;
    }),
  };
}
const stored = (combat) => combat.getFlag(MID, "grabs");

beforeEach(() => {
  globalThis.game = { messages: { contents: [] } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [] };
  globalThis.foundry = { utils: { escapeHTML: (v) => v } };
});

describe("normalizeGrabRecord (#1865)", () => {
  it("undefined and malformed values give no targets", () => {
    for (const v of [undefined, null, 5, "x", [], {}, { targets: "no" }]) expect(normalizeGrabRecord(v)).toEqual({ targets: [] });
  });
  it("a flat legacy record is a list of one with the same fields", () => {
    const flat = { targetId: "t", targetActorUuid: "Actor.t", limb: "jaws", round: 3, escapeDc: 20, expiresOnGrabberTurn: true, carry: { mode: "stride" } };
    expect(normalizeGrabRecord(flat)).toEqual({ targets: [flat] });
  });
  it("a list record is returned as is, dropping entries with no targetId", () => {
    const a = { targetId: "a", round: 1 };
    expect(normalizeGrabRecord({ targets: [a, { round: 1 }, null, { targetId: "b" }] })).toEqual({ targets: [a, { targetId: "b" }] });
  });
});

describe("legacy flat records (#1865)", () => {
  const legacy = { roc: { targetId: "pc", targetActorUuid: "Actor.pc", limb: "talon", round: 1 } };
  it("reading never writes", () => {
    const roc = combatant("roc");
    const pc = combatant("pc", { conditions: ["grabbed"] });
    const combat = makeCombat([roc, pc], legacy);
    expect(grabEntriesOf(combat, "roc")).toHaveLength(1);
    expect(grabRecordOf(combat, "roc")).toMatchObject({ targetId: "pc", limb: "talon" });
    expect(currentGrabTarget(combat, roc).target).toBe(pc);
    expect(combat.setFlag).not.toHaveBeenCalled();
  });
  it("the first write converts it and leaves no stale flat keys", async () => {
    const roc = combatant("roc");
    const [pc, two] = [combatant("pc", { conditions: ["grabbed"] }), combatant("two", { conditions: ["grabbed"] })];
    const combat = makeCombat([roc, pc, two], legacy);
    await recordGrab(combat, roc, two, { limb: "claw", single: false });
    const rec = stored(combat).roc;
    expect(Object.keys(rec)).toEqual(["targets"]);
    expect(rec.targets.map((t) => t.targetId)).toEqual(["pc", "two"]);
  });
});

describe("storeGrab single and multi (#1865)", () => {
  it("single (the default) replaces a different target and settles the old carry block", async () => {
    const roc = combatant("roc");
    const [one, two] = [combatant("one", { conditions: ["grabbed"], elevation: 5 }), combatant("two", { conditions: ["grabbed"] })];
    const combat = makeCombat([roc, one, two]);
    await recordGrab(combat, roc, one, { limb: "talon" });
    await setGrabCarry(combat, "roc", { mode: "stride", restoreElevation: 5, encumberedApplied: false });
    one.token.elevation = 30;
    await recordGrab(combat, roc, two, { limb: "talon" });
    expect(grabEntriesOf(combat, "roc").map((e) => e.targetId)).toEqual(["two"]);
    expect(one.token.elevation).toBe(5);
    expect(grabRecordOf(combat, "roc").carry).toBeUndefined();
  });
  it("single:false adds an entry; a second single:false on the same target refreshes it and keeps its carry", async () => {
    const roc = combatant("roc");
    const [one, two] = [combatant("one", { conditions: ["grabbed"] }), combatant("two", { conditions: ["grabbed"] })];
    const combat = makeCombat([roc, one, two]);
    await recordGrab(combat, roc, one, { limb: "talon", single: false });
    await recordGrab(combat, roc, two, { limb: "claw", single: false });
    await setGrabCarry(combat, "roc", { mode: "stride", restoreElevation: 0 }, { targetId: "two" });
    expect(grabEntriesOf(combat, "roc").map((e) => e.targetId)).toEqual(["one", "two"]);
    expect(grabEntriesOf(combat, "roc")[0].carry).toBeUndefined();
    await recordGrab(combat, roc, two, { limb: "maw", single: false });
    const entries = grabEntriesOf(combat, "roc");
    expect(entries).toHaveLength(2);
    expect(entries[1]).toMatchObject({ targetId: "two", limb: "maw", carry: { mode: "stride" } });
  });
  it("keeps a #1038 expiry rule when the same grabber re-records the same target", async () => {
    const roc = combatant("roc");
    const pc = combatant("pc", { conditions: ["grabbed"] });
    const combat = makeCombat([roc, pc]);
    await recordGrab(combat, roc, pc, { expiresOnGrabberTurn: true, escapeDc: 22 });
    combat.round = 4;
    await recordGrab(combat, roc, pc, { single: false });
    expect(grabRecordOf(combat, "roc")).toMatchObject({ expiresOnGrabberTurn: true, escapeDc: 22, round: 2 });
  });
  it("grabRecordOf is the first entry; null when none", async () => {
    const roc = combatant("roc");
    const [one, two] = [combatant("one", { conditions: ["grabbed"] }), combatant("two", { conditions: ["grabbed"] })];
    const combat = makeCombat([roc, one, two]);
    expect(grabRecordOf(combat, "roc")).toBeNull();
    await recordGrab(combat, roc, one, { single: false });
    await recordGrab(combat, roc, two, { single: false });
    expect(grabRecordOf(combat, "roc")).toMatchObject({ targetId: "one" });
  });
});

describe("clearing entries (#1865)", () => {
  async function armyWithTwo() {
    const army = combatant("army");
    const [a, b] = [combatant("a", { conditions: ["restrained"], elevation: 0 }), combatant("b", { conditions: ["restrained"], elevation: 0 })];
    const combat = makeCombat([army, a, b]);
    await recordGrab(combat, army, a, { single: false });
    await recordGrab(combat, army, b, { single: false });
    await setGrabCarry(combat, "army", { mode: "stride", restoreElevation: 0 }, { targetId: "a" });
    await setGrabCarry(combat, "army", { mode: "stride", restoreElevation: 0 }, { targetId: "b" });
    return { army, a, b, combat };
  }
  it("clearGrab with targetId removes one entry, without it all of them", async () => {
    const { combat } = await armyWithTwo();
    await clearGrab(combat, "army", { targetId: "a" });
    expect(grabEntriesOf(combat, "army").map((e) => e.targetId)).toEqual(["b"]);
    await clearGrab(combat, "army");
    expect(stored(combat)).toEqual({});
  });
  it("a defeated carrier clears its whole list and restores every captive's elevation", async () => {
    const { combat, a, b } = await armyWithTwo();
    a.token.elevation = 20;
    b.token.elevation = 20;
    await clearGrabsInvolving(combat, "army");
    expect(stored(combat)).toEqual({});
    expect(a.token.elevation).toBe(0);
    expect(b.token.elevation).toBe(0);
  });
  it("a defeated captive removes only its entry and leaves the other held", async () => {
    const { combat, a, b } = await armyWithTwo();
    a.token.elevation = 20;
    b.token.elevation = 20;
    await clearGrabsInvolving(combat, "a");
    expect(grabEntriesOf(combat, "army").map((e) => e.targetId)).toEqual(["b"]);
    expect(b.token.elevation).toBe(20);
  });
  it("losing Restrained clears only the entry whose actor lost it", async () => {
    const { combat, a } = await armyWithTwo();
    a.actor.conditions = [];
    await handleGrabConditionRemoved({ type: "condition", slug: "restrained", parent: a.actor }, { combats: [combat] });
    expect(grabEntriesOf(combat, "army").map((e) => e.targetId)).toEqual(["b"]);
  });
  it("releaseGrab with targetId frees that captive only; without it, every captive", async () => {
    const { army, combat, a, b } = await armyWithTwo();
    expect(await releaseGrab(combat, army, { targetId: "a" })).toBe(true);
    expect(a.actor.conditions).toEqual([]);
    expect(b.actor.conditions.map((c) => c.slug)).toEqual(["restrained"]);
    expect(grabEntriesOf(combat, "army").map((e) => e.targetId)).toEqual(["b"]);
    expect(await releaseGrab(combat, army)).toBe(true);
    expect(b.actor.conditions).toEqual([]);
    expect(grabEntriesOf(combat, "army")).toEqual([]);
  });
});

describe("list readers (#1865)", () => {
  it("currentGrabTargets skips defeated and no-longer-grabbed targets", async () => {
    const army = combatant("army");
    const [a, b, c] = [combatant("a", { conditions: ["restrained"] }), combatant("b", { conditions: ["grabbed"] }), combatant("c", { conditions: ["restrained"] })];
    const combat = makeCombat([army, a, b, c]);
    for (const t of [a, b, c]) await recordGrab(combat, army, t, { single: false });
    a.isDefeated = true;
    b.actor.conditions = [];
    const live = currentGrabTargets(combat, army);
    expect(live.map((x) => x.target.id)).toEqual(["c"]);
    expect(live[0].record).toMatchObject({ targetId: "c" });
    expect(currentGrabTarget(combat, army).target.id).toBe("c");
    army.isDefeated = true;
    expect(currentGrabTargets(combat, army)).toEqual([]);
  });
  it("grabHolding finds an ally in the second entry, preferring the named grabber", async () => {
    const army = combatant("army");
    const [a, b] = [combatant("a", { conditions: ["restrained"] }), combatant("b", { conditions: ["restrained"] })];
    const combat = makeCombat([army, a, b]);
    await recordGrab(combat, army, a, { limb: "mandibles", single: false });
    await recordGrab(combat, army, b, { limb: "legs", escapeDc: 30, expiresOnGrabberTurn: true, single: false });
    expect(grabHolding(combat, b)).toMatchObject({ grabberId: "army", targetId: "b", escapeDc: 30 });
    expect(grabHolding(combat, b, "army")).toMatchObject({ targetId: "b" });
    expect(grabHolding(combat, combatant("z"))).toBeNull();
  });
  it("the limb comes from the entry for that target", async () => {
    const army = combatant("army");
    const [a, b] = [combatant("a", { conditions: ["restrained"] }), combatant("b", { conditions: ["restrained"] })];
    const combat = makeCombat([army, a, b]);
    await recordGrab(combat, army, a, { limb: "mandibles", single: false });
    await recordGrab(combat, army, b, { limb: "legs", single: false });
    expect(grabLimbOf(combat, "army", "b")).toBe("legs");
    expect(grabLimbOf(combat, "army", "a")).toBe("mandibles");
    expect(grabLimbOf(combat, "nobody", "a")).toBeNull();
  });
  it("heldCreaturesOf lists every live captive as grabbed", async () => {
    const army = combatant("army");
    const [a, b] = [combatant("a", { conditions: ["restrained"] }), combatant("b", { conditions: ["restrained"] })];
    const combat = makeCombat([army, a, b]);
    combat.getFlag = ((orig) => (m, k) => (k === "swallows" ? {} : orig(m, k)))(combat.getFlag);
    await recordGrab(combat, army, a, { single: false });
    await recordGrab(combat, army, b, { single: false });
    expect(heldCreaturesOf(combat, "army").grabbed.map((c) => c.id)).toEqual(["a", "b"]);
  });
});
