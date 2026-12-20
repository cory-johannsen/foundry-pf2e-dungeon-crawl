// #1917 Task 2: a hold belongs to a limb. Real recordGrab/storeGrab on a live-shaped (Collection, merge-on-write) Combat.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { recordGrab, grabEntriesOf, convertToImpaled } from "../scripts/dungeon-strike-riders.mjs";
import { liveCombat, liveCombatant, heldBy, slugsOf } from "./helpers/live-grab-combat.mjs";

beforeEach(() => {
  globalThis.game = { messages: { contents: [] } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [] };
  globalThis.foundry = { utils: { escapeHTML: (v) => v } };
});

const setup = () => {
  const snake = liveCombatant("snake");
  const [a, b, c] = ["a", "b", "c"].map((id) => liveCombatant(id, { conditions: ["grabbed"] }));
  return { snake, a, b, c, combat: liveCombat([snake, a, b, c]) };
};
const grab = (combat, snake, target, limb, extra = {}) => recordGrab(combat, snake, target, { limb, single: false, holdsByLimb: true, condition: "grabbed", ...extra });

describe("a Grab with a free limb adds a captive (#1917)", () => {
  it("Jaws on a, Tail on b: both are held and both stay Grabbed", async () => {
    const { snake, a, b, combat } = setup();
    await grab(combat, snake, a, "jaws");
    await grab(combat, snake, b, "tail");
    expect(heldBy(combat, "snake")).toEqual(["a", "b"]);
    expect(slugsOf(a.actor)).toEqual(["grabbed"]);
    expect(slugsOf(b.actor)).toEqual(["grabbed"]);
  });
});

describe("a Grab with an occupied limb releases that captive (#1917)", () => {
  it("Jaws on a then Jaws on b: a's record and Grabbed go, b is held", async () => {
    const { snake, a, b, combat } = setup();
    await grab(combat, snake, a, "jaws");
    await grab(combat, snake, b, "jaws");
    expect(heldBy(combat, "snake")).toEqual(["b"]);
    expect(slugsOf(a.actor)).toEqual([]);
    expect(slugsOf(b.actor)).toEqual(["grabbed"]);
  });
  it("the limb is compared lower-cased", async () => {
    const { snake, a, b, combat } = setup();
    await grab(combat, snake, a, "Jaws");
    await grab(combat, snake, b, "jaws");
    expect(heldBy(combat, "snake")).toEqual(["b"]);
  });
  it("the other limb's captive is untouched", async () => {
    const { snake, a, b, c, combat } = setup();
    await grab(combat, snake, a, "jaws");
    await grab(combat, snake, b, "tail");
    await grab(combat, snake, c, "jaws");
    expect(heldBy(combat, "snake").sort()).toEqual(["b", "c"]);
    expect(slugsOf(b.actor)).toEqual(["grabbed"]);
    expect(slugsOf(a.actor)).toEqual([]);
  });
  it("the released captive keeps its Grabbed when a second grabber still holds it", async () => {
    const { snake, a, b, combat } = setup();
    const ogre = liveCombatant("ogre");
    combat.combatants.set("ogre", ogre);
    await grab(combat, ogre, a, "fist");
    await grab(combat, snake, a, "jaws");
    await grab(combat, snake, b, "jaws");
    expect(slugsOf(a.actor)).toEqual(["grabbed"]);
    expect(heldBy(combat, "ogre")).toEqual(["a"]);
  });
  it("a Restrained captive loses Restrained when its limb is taken", async () => {
    const { snake, b, combat } = setup();
    const a = liveCombatant("ra", { conditions: ["restrained"] });
    combat.combatants.set("ra", a);
    await grab(combat, snake, a, "jaws", { condition: "restrained" });
    await grab(combat, snake, b, "jaws");
    expect(slugsOf(a.actor)).toEqual([]);
  });
  it("a replaced captive's carry block is settled once", async () => {
    const { snake, a, b, combat } = setup();
    a.token.elevation = 10;
    await grab(combat, snake, a, "jaws");
    const entries = grabEntriesOf(combat, snake.id);
    await combat.setFlag("pf2e-dungeon-crawl", "grabs", { snake: { targets: entries.map((e) => ({ ...e, carry: { restoreElevation: 0 } })) } });
    await grab(combat, snake, b, "jaws");
    expect(a.token.update).toHaveBeenCalledTimes(1);
    expect(a.token.elevation).toBe(0);
  });
});

describe("re-grabbing the same creature refreshes (#1917)", () => {
  it("round refreshed, carry block kept, one entry", async () => {
    const { snake, a, combat } = setup();
    await grab(combat, snake, a, "jaws");
    await combat.setFlag("pf2e-dungeon-crawl", "grabs", { snake: { targets: grabEntriesOf(combat, "snake").map((e) => ({ ...e, carry: { restoreElevation: 0 } })) } });
    combat.round = 5;
    await grab(combat, snake, a, "jaws");
    expect(grabEntriesOf(combat, "snake")).toHaveLength(1);
    expect(grabEntriesOf(combat, "snake")[0]).toMatchObject({ round: 5, carry: { restoreElevation: 0 } });
    expect(slugsOf(a.actor)).toEqual(["grabbed"]);
  });
});

describe("re-grabbing keeps the list order (#1917)", () => {
  it("refreshing the first captive leaves it first", async () => {
    const { snake, a, b, combat } = setup();
    await grab(combat, snake, a, "jaws");
    await grab(combat, snake, b, "tail");
    await grab(combat, snake, a, "jaws");
    expect(heldBy(combat, "snake")).toEqual(["a", "b"]);
  });
});

describe("an impaled hold is never dropped by another grab (#1917)", () => {
  it("a Jaws grab over an impaled tail entry and over one converted by Diabolic Impalement keeps both", async () => {
    const { snake, a, b, c, combat } = setup();
    await recordGrab(combat, snake, a, { limb: "jaws", escapeDc: 30, impaled: true, single: false, condition: "grabbed" });
    await grab(combat, snake, b, "tail");
    await convertToImpaled(combat, "snake", "b", { escapeDc: 25 });
    await grab(combat, snake, c, "jaws");
    expect(heldBy(combat, "snake").sort()).toEqual(["a", "b", "c"]);
    expect(slugsOf(a.actor)).toEqual(["grabbed"]);
    expect(slugsOf(b.actor)).toEqual(["grabbed"]);
  });
});

describe("a limb-less Grapple replaces only limb-less holds (#1917)", () => {
  it("replaces the earlier limb-less captive (and releases it), keeps limb-held and impaled ones", async () => {
    const { snake, a, b, c, combat } = setup();
    const d = liveCombatant("d", { conditions: ["grabbed"] });
    combat.combatants.set("d", d);
    await grab(combat, snake, a, "jaws");
    await recordGrab(combat, snake, b, { limb: null, condition: "grabbed" });
    await recordGrab(combat, snake, c, { limb: null, condition: "grabbed" });
    expect(heldBy(combat, "snake").sort()).toEqual(["a", "c"]);
    expect(slugsOf(b.actor)).toEqual([]);
    expect(slugsOf(a.actor)).toEqual(["grabbed"]);
  });
  it("a Strike Grab does not release a Grapple-action captive", async () => {
    const { snake, a, b, combat } = setup();
    await recordGrab(combat, snake, a, { limb: null, condition: "grabbed" });
    await grab(combat, snake, b, "jaws");
    expect(heldBy(combat, "snake").sort()).toEqual(["a", "b"]);
  });
});

describe("single-creature callers that pass no limb keep today's replacement", () => {
  it("a default recordGrab of a second creature releases the first", async () => {
    const { snake, a, b, combat } = setup();
    await recordGrab(combat, snake, a, { condition: "grabbed" });
    await recordGrab(combat, snake, b, { condition: "grabbed" });
    expect(heldBy(combat, "snake")).toEqual(["b"]);
    expect(slugsOf(a.actor)).toEqual([]);
  });
});
