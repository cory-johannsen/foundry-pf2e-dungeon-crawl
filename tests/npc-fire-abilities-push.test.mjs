import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { computeNpcSelfEntries, executeNpcSelfCandidate } from "../scripts/dungeon-combat.mjs";
import { validateFireTable, setFireTable, fireEntryFor } from "../scripts/npc-fire-abilities.mjs";
import { G, installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { TABLE, dataOf, fontItem, selfWorld, saveFoe, installDamageRoll } from "./helpers/totum-font-fixture.mjs";

// #1980: Overflowing Tide (the real item): "Elemental waves surge around the font, creating a torrential Elemental
// Eruption and pushing creatures in the area 20 feet (or 10 feet on a successful saving throw)", gated by water.
const WATER = ["elemental-attunement:water"];
let applied;
beforeEach(() => {
  installGlobals();
  installDamageRoll();
  setFireTable(TABLE);
  applied = [];
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
});
afterEach(() => setFireTable(null));

const items = () => [fontItem("Overflowing Tide", "ot1"), fontItem("Elemental Eruption", "eru1")];
const world = ({ foes, options = WATER, its = items() } = {}) => selfWorld({ items: its, foes, options });
const offered = async (w, remaining = 3) => (await computeNpcSelfEntries(w.combat, w.mover, remaining)).filter((e) => e.family === "eruptionPush");
const candidateOf = (entry) => ({ type: "npcSelf", family: "eruptionPush", itemId: "ot1", targetId: null, affectedIds: entry?.affectedIds ?? [] });
const use = async (w) => {
  const [entry] = await offered(w);
  return executeNpcSelfCandidate(w.combat, w.mover, candidateOf(entry));
};
const foe = (id, gx, gy, outcome) => saveFoe(id, gx, gy, { outcome, applied });

describe("Overflowing Tide is offered only to a water-attuned font with a creature in the 20 ft emanation (#1980)", () => {
  it("is a 2-action entry listing the creatures within 20 feet", async () => {
    const w = world({ foes: [foe("f1", 2, 1), foe("f2", 4, 1), foe("far", 6, 1)] });
    expect(await offered(w)).toEqual([expect.objectContaining({ family: "eruptionPush", name: "Overflowing Tide", cost: 2, itemId: "ot1", affectedIds: ["f1", "f2"] })]);
  });
  it("is not offered unattuned, attuned to another element, with unreadable options, with no creature in range, or without 2 actions", async () => {
    const foes = () => [foe("f1", 2, 1)];
    expect(await offered(world({ foes: foes(), options: [] }))).toEqual([]);
    expect(await offered(world({ foes: foes(), options: ["elemental-attunement:fire"] }))).toEqual([]);
    expect(await offered(world({ foes: foes(), options: null }))).toEqual([]);
    expect(await offered(world({ foes: [foe("far", 6, 1)] }))).toEqual([]);
    expect(await offered(world({ foes: foes() }), 1)).toEqual([]);
  });
  it("is not offered for a changed description, nor without a readable Elemental Eruption", async () => {
    const changed = items();
    changed[0].system.description = { value: changed[0].system.description.value.replace("20 feet", "30 feet") };
    expect(await offered(world({ foes: [foe("f1", 2, 1)], its: changed }))).toEqual([]);
    expect(await offered(world({ foes: [foe("f1", 2, 1)], its: [items()[0]] }))).toEqual([]);
    const garbled = items();
    garbled[1].system.description = { value: "<p>The font explodes.</p>" };
    expect(await offered(world({ foes: [foe("f1", 2, 1)], its: garbled }))).toEqual([]);
  });
});

describe("using Overflowing Tide (#1980)", () => {
  it("a failed save: bludgeoning damage and a 20 ft push straight away from the font", async () => {
    const f1 = foe("f1", 2, 1, "failure");
    const w = world({ foes: [f1] });
    expect(await use(w)).toMatchObject({ performed: true });
    expect(applied).toEqual([{ id: "f1", formula: "(9d6)[bludgeoning]", outcome: "failure" }]);
    expect(f1.token.x).toBe(6 * G);
    expect(f1.token.y).toBe(1 * G);
  });
  it("a successful save: half damage and a 10 ft push; a critical failure still 20 ft; a critical success 10 ft and no damage", async () => {
    const s = foe("s", 2, 1, "success");
    const cf = foe("cf", 2, 3, "criticalFailure");
    const cs = foe("cs", 0, 3, "criticalSuccess");
    const w = world({ foes: [s, cf, cs] });
    await use(w);
    expect(s.token.x).toBe(4 * G);
    expect(cf.token.x).toBe(5 * G); // diagonal: 20 ft of PF2e movement is 3 squares (5 + 10 + 5)
    expect(cf.token.y).toBe(6 * G);
    expect(cs.token.y).toBe(5 * G);
    expect(applied.map((a) => a.id).sort()).toEqual(["cf", "s"]);
  });
  it("a wall 5 ft along the push stops the creature there", async () => {
    const f1 = foe("f1", 2, 1, "failure");
    const w = world({ foes: [f1] });
    w.combat.scene.walls.contents = [{ move: 20, door: 0, c: [4 * G, 1 * G, 4 * G, 2 * G] }];
    await use(w);
    expect(f1.token.x).toBe(3 * G);
  });
  it("a creature beyond 20 feet is neither rolled nor moved", async () => {
    const near = foe("near", 2, 1, "failure");
    const far = foe("far", 5, 1, "failure");
    const w = world({ foes: [near, far] });
    await use(w);
    expect(far.actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(far.token.x).toBe(5 * G);
  });
  it("uses the Eruption's own save DC 36 and posts the ability card", async () => {
    const f1 = foe("f1", 2, 1, "failure");
    const w = world({ foes: [f1] });
    await use(w);
    expect(f1.actor.saves.reflex.roll.mock.calls[0][0]).toMatchObject({ dc: { value: 36 } });
    expect(w.mover.actor.items[0].toMessage).toHaveBeenCalledTimes(1);
  });
  it("refuses, spending nothing, when the creature set is gone or the attunement changed since the offer", async () => {
    const f1 = foe("f1", 2, 1, "failure");
    const w = world({ foes: [f1] });
    const [entry] = await offered(w);
    w.mover.actor.getRollOptions = () => ["elemental-attunement:air"];
    expect(await executeNpcSelfCandidate(w.combat, w.mover, candidateOf(entry))).toMatchObject({ performed: false });
    expect(f1.token.x).toBe(2 * G);
    expect(applied).toEqual([]);
  });
  it("tells the GM about allies in the area (opponents only)", async () => {
    const w = world({ foes: [foe("f1", 2, 1, "failure")] });
    const out = await use(w);
    expect(JSON.stringify(out)).toMatch(/ally/);
  });
});

describe("the eruptionPush table entry (#1980)", () => {
  const raw = () => JSON.parse(readFileSync(new URL("../data/npc-fire-abilities.json", import.meta.url), "utf8"));
  it("is the reviewed entry for the real item", () => {
    expect(TABLE.find((e) => e.name === "Overflowing Tide")).toEqual({
      family: "eruptionPush", name: "Overflowing Tide", descriptionHash: "1d599948ce9e5b", requiresRollOption: "elemental-attunement:water",
      then: { itemSlug: "elemental-eruption" }, push: { feet: 20, successFeet: 10 },
    });
    expect(fireEntryFor(dataOf("Overflowing Tide"), TABLE)).toBe(TABLE.find((e) => e.name === "Overflowing Tide"));
  });
  it.each([
    ["no gate", (e) => { delete e.requiresRollOption; }, /requiresRollOption/],
    ["no follow-up item", (e) => { delete e.then; }, /then/],
    ["a success push longer than the failure push", (e) => { e.push.successFeet = 30; }, /push/],
    ["a zero push", (e) => { e.push = { feet: 0, successFeet: 0 }; }, /push/],
  ])("rejects %s", (_n, mutate, message) => {
    const r = raw();
    mutate(r.entries.find((e) => e.name === "Overflowing Tide"));
    const out = validateFireTable(r);
    expect(out.entries.some((e) => e.name === "Overflowing Tide")).toBe(false);
    expect(out.problems.join("\n")).toMatch(message);
  });
});
