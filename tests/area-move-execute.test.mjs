// tests/area-move-execute.test.mjs
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { executeAreaMove, resolveForcedMoveHazards, fallDamage } from "../scripts/area-move.mjs";
import { parseSaveAbility } from "../scripts/npc-ability-parse.mjs";

// #1104: executing Hurricane Blast -- the save per creature, the forced move,
// the Djinni's Prone rider, hazards and falls, and the once-per-round limit.

const { entries: slice } = JSON.parse(readFileSync(new URL("./fixtures/npc-save-ability-slice.json", import.meta.url), "utf8"));
const itemOf = (creature, { value = 1 } = {}) => {
  const e = slice.find((x) => x.actor === creature && x.name === "Hurricane Blast");
  return { id: "hb1", name: "Hurricane Blast", type: "action", system: { ...e.item.system, frequency: { ...e.item.system.frequency, value } }, toMessage: vi.fn(async () => {}) };
};
const mk = (id) => ({ id, name: id, token: {}, actor: {} });

function harness({ creature = "Djinni", outcomes = {}, members = [mk("a"), mk("b")], notes = [], value = 1, throwOn = null } = {}) {
  const item = itemOf(creature, { value });
  const combatant = { id: "src", name: "src", actor: { type: "npc" } };
  const calls = { spend: [], applied: [], rolled: [], whispers: [] };
  const deps = {
    findItem: (c, id) => (id === item.id ? item : null),
    parse: (i) => parseSaveAbility(i),
    affectedSet: () => ({ members, notes }),
    rollSave: vi.fn(async (_c, target) => {
      calls.rolled.push(target.id);
      if (throwOn === target.id) throw new Error("save blew up");
      return outcomes[target.id] ?? "failure";
    }),
    applyDegree: vi.fn(async (_combat, _c, _item, target, degree) => {
      calls.applied.push({ id: target.id, effects: degree.effects ?? [], conditions: (degree.conditions ?? []).map((c) => c.slug), none: !!degree.none });
      const parts = [
        ...(degree.conditions ?? []).map((c) => c.slug),
        ...(degree.effects ?? []).map((e) => (e.op === "orbit" ? `moved ${e.feet} of ${e.feet} ft ${e.direction}` : `pushed ${e.feet} of ${e.feet} ft`)),
      ];
      return parts.join(", ") || "no effect";
    }),
    spendUse: vi.fn(async (i) => { calls.spend.push(i.id); }),
    postCard: vi.fn(async () => {}),
    whisper: vi.fn(async (html) => { calls.whispers.push(html); }),
  };
  const candidate = { itemId: item.id, option: "orbit-cw", type: "areaMove" };
  return { item, combatant, deps, candidate, calls, run: (over = {}) => executeAreaMove({ round: 1 }, combatant, { ...candidate, ...over }, deps) };
}

describe("executeAreaMove (#1104)", () => {
  beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));

  it("success: no move; failure: the chosen move; critical failure: move plus Prone (Djinni)", async () => {
    const h = harness({ outcomes: { a: "success", b: "failure", c: "criticalFailure", d: "criticalSuccess" }, members: ["a", "b", "c", "d"].map(mk) });
    const r = await h.run();
    expect(r.performed).toBe(true);
    const by = Object.fromEntries(h.calls.applied.map((a) => [a.id, a]));
    expect(by.a).toBeUndefined(); // a success applies nothing
    expect(by.d).toBeUndefined();
    expect(by.b.effects).toEqual([{ kind: "forcedMove", op: "orbit", direction: "clockwise", feet: 20 }]);
    expect(by.b.conditions).toEqual([]);
    // The move is applied first, then the rider (conditions) in a separate block.
    const cApplied = h.calls.applied.filter((a) => a.id === "c");
    expect(cApplied).toHaveLength(2);
    expect(cApplied[0]).toMatchObject({ conditions: [], effects: [{ op: "orbit" }] });
    expect(cApplied[1]).toMatchObject({ conditions: ["prone"], effects: [] });
    expect(r.results.find((x) => x.targetId === "a")).toMatchObject({ outcome: "success", applied: "avoids being moved" });
    expect(r.results.find((x) => x.targetId === "c").applied).toMatch(/moved 20 of 20 ft clockwise.*prone/);
  });

  it("Jaathoom has no Prone rider on a critical failure", async () => {
    const h = harness({ creature: "Jaathoom", outcomes: { a: "criticalFailure" }, members: [mk("a")] });
    await h.run();
    expect(h.calls.applied).toHaveLength(1);
    expect(h.calls.applied[0].conditions).toEqual([]);
  });

  it("each option resolves to its concrete forced move: push is straight, orbits carry the direction", async () => {
    const effects = {};
    for (const option of ["push", "orbit-cw", "orbit-ccw"]) {
      const h = harness({ members: [mk("a")] });
      await h.run({ option });
      effects[option] = h.calls.applied[0].effects[0];
    }
    expect(effects.push).toEqual({ kind: "forcedMove", op: "push", feet: 20, directionFrom: "source", straight: true });
    expect(effects["orbit-cw"]).toMatchObject({ op: "orbit", direction: "clockwise", feet: 20 });
    expect(effects["orbit-ccw"]).toMatchObject({ op: "orbit", direction: "counterclockwise", feet: 20 });
  });

  it("a throwing save on one creature does not stop the others; each result is reported", async () => {
    const h = harness({ members: ["a", "b", "c"].map(mk), throwOn: "b", outcomes: { a: "failure", c: "failure" } });
    const r = await h.run();
    expect(r.performed).toBe(true);
    expect(r.results.map((x) => x.targetId)).toEqual(["a", "b", "c"]);
    expect(r.results[1].text).toMatch(/resolve by hand/);
    expect(h.calls.applied.map((a) => a.id)).toEqual(["a", "c"]);
  });

  it("a missing save result is reported, not guessed", async () => {
    const h = harness({ members: [mk("a")] });
    h.deps.rollSave = vi.fn(async () => null);
    const r = await h.run();
    expect(r.results[0].text).toMatch(/no save result/);
    expect(h.calls.applied).toEqual([]);
  });

  it("a blocked move is reported as moved 0 of 20 ft (wall), not an error", async () => {
    const h = harness({ members: [mk("a")] });
    h.deps.applyDegree = vi.fn(async () => "moved 0 of 20 ft (wall)");
    const r = await h.run();
    expect(r.results[0].applied).toBe("moved 0 of 20 ft (wall)");
    expect(r.performed).toBe(true);
  });

  it("spends the use, posts the ability card, and says what the GM needs to know", async () => {
    const h = harness({ members: [mk("a")], notes: ["Odd skipped: its size could not be read"] });
    const r = await h.run();
    expect(h.calls.spend).toEqual(["hb1"]);
    expect(h.deps.postCard).toHaveBeenCalledOnce();
    expect(r.gmNote).toMatch(/fortitude DC 21/);
    expect(r.gmNote).toMatch(/orbit clockwise/);
    expect(r.gmNote).toMatch(/Odd skipped/);
  });

  it("once per round: a second use is refused before anything is rolled or spent (the use counter is 0)", async () => {
    const h = harness({ value: 0 });
    const r = await h.run();
    expect(r).toEqual({ performed: false });
    expect(h.deps.rollSave).not.toHaveBeenCalled();
    expect(h.calls.spend).toEqual([]);
    expect(h.calls.whispers.join(" ")).toMatch(/once per round/i);
  });

  it("refuses an option the ability does not offer, an empty aura, and an unknown item", async () => {
    const h = harness();
    expect(await h.run({ option: "sideways" })).toEqual({ performed: false });
    expect(await h.run({ itemId: "nope" })).toEqual({ performed: false });
    const empty = harness({ members: [] });
    expect(await empty.run()).toEqual({ performed: false });
    expect(empty.calls.spend).toEqual([]);
  });

  it("regression: a plain area save ability is not an area-move and is left to the generic executor", async () => {
    const h = harness();
    const plain = { id: "x", name: "Terrifying Display", type: "action", system: { actionType: { value: "action" }, actions: { value: 2 }, traits: { value: [] }, frequency: null, description: { value: '<p>Creatures within @Template[emanation|distance:50]{50 feet} must attempt a @Check[will|dc:27] save.</p><hr /><p><strong>Success</strong> unaffected.</p><p><strong>Failure</strong> The creature is frightened 1.</p>' } } };
    h.deps.findItem = () => plain;
    expect(await h.run()).toEqual({ performed: false });
  });
});

describe("fallDamage (#1104)", () => {
  it("more than 5 ft: bludgeoning damage equal to half the distance, and the creature lands Prone (Falling, gm-screen)", () => {
    expect(fallDamage(20)).toEqual({ formula: "10", damage: 10, damageType: "bludgeoning", prone: true });
    expect(fallDamage(10)).toMatchObject({ damage: 5, prone: true });
    expect(fallDamage(30)).toMatchObject({ damage: 15 });
  });
  it("5 ft or less: no damage and no Prone", () => {
    expect(fallDamage(5)).toEqual({ formula: null, damage: 0, damageType: "bludgeoning", prone: false });
    expect(fallDamage(0)).toMatchObject({ damage: 0, prone: false });
  });
});

describe("fallDamage reduction argument (#2592)", () => {
  it("no second argument, an empty one and a zero reduction all equal today's result", () => {
    for (const feet of [0, 5, 6, 20, 30]) {
      expect(fallDamage(feet, {})).toEqual(fallDamage(feet));
      expect(fallDamage(feet, { reduction: 0, landsOnFeet: false })).toEqual(fallDamage(feet));
    }
    expect(fallDamage(30)).toEqual({ formula: "15", damage: 15, damageType: "bludgeoning", prone: true });
  });
  it("a reduction shortens the fall before the 5 ft threshold and the halving", () => {
    expect(fallDamage(15, { reduction: 10 })).toEqual({ formula: null, damage: 0, damageType: "bludgeoning", prone: false });
    expect(fallDamage(30, { reduction: 10 })).toEqual({ formula: "10", damage: 10, damageType: "bludgeoning", prone: true });
    expect(fallDamage(5, { reduction: 50 })).toMatchObject({ damage: 0, prone: false });
  });
  it("landsOnFeet: no damage and not Prone at any distance", () => {
    expect(fallDamage(200, { landsOnFeet: true })).toEqual({ formula: null, damage: 0, damageType: "bludgeoning", prone: false });
  });
});

describe("resolveForcedMoveHazards (#1104)", () => {
  const target = { id: "t", name: "Tom", token: {}, actor: {} };
  const base = (over = {}) => ({
    dropOffs: () => [],
    isHazardousCell: () => false,
    untriggeredTrapsAt: () => [],
    isPartyActor: () => false,
    applyFall: vi.fn(async () => {}),
    ...over,
  });
  const steps = [{ gx: 1, gy: 1 }, { gx: 2, gy: 1 }, { gx: 3, gy: 1 }];
  beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));

  it("a plain move does nothing (plain movement)", async () => {
    const deps = base();
    expect(await resolveForcedMoveHazards({}, target, steps, deps)).toEqual([]);
    expect(deps.applyFall).not.toHaveBeenCalled();
  });

  it("an empty path (nothing moved) does nothing", async () => {
    expect(await resolveForcedMoveHazards({}, target, [], base({ dropOffs: () => [{ gx: 1, gy: 1, feet: 20 }] }))).toEqual([]);
  });

  it("entering a drop-off applies half-distance bludgeoning damage and Prone", async () => {
    const deps = base({ dropOffs: () => [{ gx: 2, gy: 1, feet: 20 }] });
    const notes = await resolveForcedMoveHazards({}, target, steps, deps);
    expect(deps.applyFall).toHaveBeenCalledWith(target, { formula: "10", damage: 10, damageType: "bludgeoning", prone: true }, { feet: 20, cell: { gx: 2, gy: 1 } });
    expect(notes.join(" ")).toMatch(/Tom falls 20 ft: 10 bludgeoning damage and lands Prone/);
  });

  it("a short drop (5 ft) is a note only", async () => {
    const deps = base({ dropOffs: () => [{ gx: 3, gy: 1, feet: 5 }] });
    const notes = await resolveForcedMoveHazards({}, target, steps, deps);
    expect(deps.applyFall).not.toHaveBeenCalled();
    expect(notes.join(" ")).toMatch(/falls 5 ft: no damage/);
  });

  it("only the first drop-off on the path counts", async () => {
    const deps = base({ dropOffs: () => [{ gx: 2, gy: 1, feet: 10 }, { gx: 3, gy: 1, feet: 40 }] });
    await resolveForcedMoveHazards({}, target, steps, deps);
    expect(deps.applyFall).toHaveBeenCalledTimes(1);
    expect(deps.applyFall.mock.calls[0][1].damage).toBe(5);
  });

  it("a hazardous terrain region on the path is reported to the GM (its own behaviours fire from the move itself)", async () => {
    const deps = base({ isHazardousCell: (c) => c.gx === 3 });
    const notes = await resolveForcedMoveHazards({}, target, steps, deps);
    expect(notes.join(" ")).toMatch(/Tom was moved into a hazardous region/);
  });

  it("a trap on the path: party tokens trigger it through the movement hook; for anyone else the GM is told", async () => {
    const traps = (c) => (c.gx === 2 ? ["Pit Trap"] : []);
    const npcNotes = await resolveForcedMoveHazards({}, target, steps, base({ untriggeredTrapsAt: traps }));
    expect(npcNotes.join(" ")).toMatch(/Pit Trap/);
    const partyNotes = await resolveForcedMoveHazards({}, target, steps, base({ untriggeredTrapsAt: traps, isPartyActor: () => true }));
    expect(partyNotes).toEqual([]);
  });

  it("a hazard error is logged and reported, never thrown; the move stands", async () => {
    const deps = base({ dropOffs: () => [{ gx: 2, gy: 1, feet: 20 }], applyFall: vi.fn(async () => { throw new Error("no damage api"); }) });
    const notes = await resolveForcedMoveHazards({}, target, steps, deps);
    expect(console.error).toHaveBeenCalled();
    expect(notes.join(" ")).toMatch(/Tom falls 20 ft.*resolve by hand/);
  });

  it("an unreadable dropOffs list is ignored", async () => {
    const deps = base({ dropOffs: () => { throw new Error("bad flag"); } });
    expect(await resolveForcedMoveHazards({}, target, steps, deps)).toEqual([]);
  });
});

describe("#2587: the push/pull save carries the forced-movement roll option", () => {
  it("rollSave receives the descriptor with `forced-movement` added to its rollOptions, the original untouched", async () => {
    const descriptor = { family: "areaMove", areaMove: { kind: "hurricaneBlast", choice: ["push", "pull"], feet: 10 }, save: "Fortitude", dc: 20, degrees: {}, rollOptions: ["area-effect"], frequency: null };
    const rollSave = vi.fn(async () => null);
    const deps = {
      findItem: () => ({ id: "i", name: "Hurricane Blast" }), parse: () => descriptor, affectedSet: () => ({ members: [{ id: "t1" }], notes: [] }),
      rollSave, applyDegree: vi.fn(), spendUse: vi.fn(async () => {}), postCard: vi.fn(async () => {}), whisper: vi.fn(async () => {}),
    };
    await executeAreaMove({}, { id: "c", name: "Djinni" }, { itemId: "i", option: "push" }, deps);
    expect(rollSave.mock.calls[0][3].rollOptions).toEqual(["area-effect", "forced-movement"]);
    expect(descriptor.rollOptions).toEqual(["area-effect"]);
  });
});
