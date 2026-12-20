import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { validateGrantTable, allyReactionGrantEntries, executeAllyReactionGrant, grantEntryFor, setGrantTable } from "../scripts/ally-reaction-grants.mjs";
import { grantSetup, realGrantCore, G, MODULE_ID } from "./helpers/ally-reaction-grants-fixture.mjs";

// #1949 Task 3 (execute): what each granted ally does. The user's item is the real pf2e 8.7.2 one; the reaction record is the REAL markReactionUsed
// writing the live `reactionUsed` shape ({ [combatantId]: round }); the Step and the Strike series are scripted fakes that record their arguments.
const { entries } = validateGrantTable(JSON.parse(readFileSync(new URL("../data/npc-ally-reaction-grants.json", import.meta.url), "utf8")));
beforeAll(() => setGrantTable(entries));
beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

const REACH = { reach: 25 };
const run = async (s, { core, calls } = realGrantCore(), which = 0) => {
  const entry = grantEntryFor(s.item, entries);
  const candidate = allyReactionGrantEntries(s.combat, s.user, s.item, entry, 3, core)[which];
  const result = await executeAllyReactionGrant(s.combat, s.user, s.item, candidate, core);
  return { result, calls, core };
};

describe.each([[false], [true]])("I Am the Law!: each chosen ally Strikes at once (live shape %s)", (live) => {
  const board = (extra = {}) => grantSetup({ which: "law", live, foes: [{ id: "foe", gx: 4 }], ...extra });
  it("each chosen ally Strikes the nearest foe in reach with its best Strike at variant 0, a +2 status modifier on that roll only, and its reaction is recorded", async () => {
    const s = board({ allies: [{ id: "a", gx: 3, strikes: ["dagger", "sword"], mod: 9 }, { id: "b", gx: 5 }] });
    s.strikes.a[1].totalModifier = 14; // "sword" is a's best Strike
    const { result, calls, core } = await run(s);
    expect(result.performed).toBe(true);
    expect(calls.series.map((c) => [c.moverId, c.foeId, c.slug, c.variants])).toEqual([["a", "foe", "sword", [0]], ["b", "foe", "longsword", [0]]]);
    expect(core.statusModifier).toHaveBeenCalledWith("i-am-the-law", "I Am the Law!", 2);
    for (const c of calls.series) expect(c.extras.modifiers).toEqual([{ slug: "i-am-the-law", label: "I Am the Law!", modifier: 2, type: "status" }]);
    expect(s.reactionUsed()).toEqual({ a: 1, b: 1 }); // the live record: { combatantId: round }; the user's own reaction is untouched
    expect(calls.order).toEqual(["strike:a", "mark:a", "strike:b", "mark:b"]);
    expect(result.text).toContain("a Strikes foe: hit");
    expect(result.text).toContain("b Strikes foe: hit");
    expect(result.tone).toBe("success");
  });
  it("the bonus rides only on the one Strike: a second use in the same round finds both reactions spent and does nothing", async () => {
    const s = board({ allies: [{ id: "a", gx: 3 }] });
    await run(s);
    const again = grantSetup({ which: "law", live, foes: [{ id: "foe", gx: 4 }], allies: [{ id: "a", gx: 3 }], spent: ["a"] });
    const { result, calls } = await run(again);
    expect(result).toEqual({ performed: false });
    expect(calls.series).toEqual([]);
  });
  it("only the three best are granted; the fourth keeps its reaction", async () => {
    const s = board({ allies: [{ id: "a", gx: 3, mod: 5, ...REACH }, { id: "b", gx: 3, mod: 9, ...REACH }, { id: "c", gx: 3, mod: 7, ...REACH }, { id: "d", gx: 3, mod: 6, ...REACH }] });
    const { calls } = await run(s);
    expect(calls.series.map((c) => c.moverId)).toEqual(["b", "c", "d"]);
    expect(s.reactionUsed()).toEqual({ b: 1, c: 1, d: 1 });
  });
  it("a miss is still a used reaction; the tone is neutral when some miss and failure when none hit", async () => {
    const s = board();
    const { result } = await run(s, realGrantCore({ outcome: "failure" }));
    expect(result.text).toContain("ally Strikes foe: miss");
    expect(result.tone).toBe("failure");
    expect(s.reactionUsed()).toEqual({ ally: 1 });
  });
  it("an ally whose foe is out of reach by the time it acts, or whose reaction was spent since the offer, declines and records nothing; the rest still act", async () => {
    const s = board({ allies: [{ id: "a", gx: 3 }, { id: "b", gx: 5 }] });
    const entry = grantEntryFor(s.item, entries);
    const { core, calls } = realGrantCore();
    const candidate = allyReactionGrantEntries(s.combat, s.user, s.item, entry, 3, core)[0];
    s.combat.getFlag(MODULE_ID, "reactionUsed").a = 1; // a spends its reaction elsewhere between the offer and the use
    const result = await executeAllyReactionGrant(s.combat, s.user, s.item, candidate, core);
    expect(calls.series.map((c) => c.moverId)).toEqual(["b"]);
    expect(s.reactionUsed()).toEqual({ a: 1, b: 1 });
    expect(result.performed).toBe(true);
  });
  it("one failing ally does not stop the rest and adds a GM note; its reaction is not recorded", async () => {
    const s = board({ allies: [{ id: "a", gx: 3 }, { id: "b", gx: 5 }] });
    const { core, calls } = realGrantCore();
    core.npcStrikeSeries.mockImplementationOnce(async () => { throw new Error("roll blew up"); });
    const entry = grantEntryFor(s.item, entries);
    const candidate = allyReactionGrantEntries(s.combat, s.user, s.item, entry, 3, core)[0];
    const result = await executeAllyReactionGrant(s.combat, s.user, s.item, candidate, core);
    expect(result.performed).toBe(true);
    expect(String(result.gmNote)).toMatch(/I Am the Law!.*a: the Strike failed/);
    expect(s.reactionUsed()).toEqual({ b: 1 });
    expect(calls.series.map((c) => c.moverId)).toEqual(["b"]);
  });
  it("when every Strike fails nothing is performed and nothing is recorded", async () => {
    const s = board();
    const { result } = await run(s, realGrantCore({ outcome: "throw" }));
    expect(result.performed).toBe(false);
    expect(String(result.gmNote)).toMatch(/the Strike failed/);
    expect(s.reactionUsed()).toEqual({});
  });
  it("a player-controlled ally that would qualify is not granted a reaction and the card says so", async () => {
    const s = board({ allies: [{ id: "a", gx: 3 }, { id: "pc", gx: 3, name: "Valeros", agent: false }] });
    const { result, calls } = await run(s);
    expect(calls.series.map((c) => c.moverId)).toEqual(["a"]);
    expect(String(result.text)).toMatch(/Valeros.*player-controlled.*not granted/);
    expect(s.reactionUsed()).toEqual({ a: 1 });
  });
  it("with no modifier class the Strike still happens, unbonused, and the GM is told", async () => {
    const s = board();
    const core = realGrantCore({ core: { statusModifier: vi.fn(() => null) } });
    const { result, calls } = await run(s, core);
    expect(calls.series).toHaveLength(1);
    expect(calls.series[0].extras?.modifiers ?? []).toEqual([]);
    expect(String(result.gmNote)).toMatch(/\+2 status bonus not applied/);
  });
  it("re-reads everything: a changed text, no foe, or no qualifying ally performs nothing and records nothing", async () => {
    const s = board();
    const { core, calls } = realGrantCore();
    const entry = grantEntryFor(s.item, entries);
    const candidate = allyReactionGrantEntries(s.combat, s.user, s.item, entry, 3, core)[0];
    s.foes[0].isDefeated = true;
    s.foes[0].token.x = 99 * G;
    expect(await executeAllyReactionGrant(s.combat, s.user, s.item, candidate, core)).toEqual({ performed: false });
    s.foes[0].isDefeated = false;
    s.foes[0].token.x = 4 * G;
    s.item.system.description.value = s.item.system.description.value.replace("Up to three", "Up to four");
    expect(await executeAllyReactionGrant(s.combat, s.user, s.item, candidate, core)).toEqual({ performed: false });
    expect(calls.series).toEqual([]);
    expect(s.reactionUsed()).toEqual({});
  });
  it("only the allies the candidate names act (the offer's own choice), never a newly eligible one", async () => {
    const s = board({ allies: [{ id: "a", gx: 3 }, { id: "b", gx: 5 }] });
    const { core, calls } = realGrantCore();
    const entry = grantEntryFor(s.item, entries);
    const candidate = { ...allyReactionGrantEntries(s.combat, s.user, s.item, entry, 3, core)[0], affectedIds: ["b"] };
    await executeAllyReactionGrant(s.combat, s.user, s.item, candidate, core);
    expect(calls.series.map((c) => c.moverId)).toEqual(["b"]);
  });
});

describe.each([["laslunn"], ["kholo"]])("Bark Orders (%s): each hearing ally Steps (or declines)", (which) => {
  describe.each([[false], [true]])("live shape %s", (live) => {
    const board = (extra = {}) => grantSetup({ which, live, foes: [{ id: "foe", gx: 9 }], ...extra });
    it("each chosen ally takes a 5-foot Step (land Speed, one square, no reactions) toward the nearest foe and its reaction is recorded", async () => {
      const s = board({ allies: [{ id: "a", gx: 3 }, { id: "b", gx: 4 }] });
      const { result, calls } = await run(s);
      expect(result.performed).toBe(true);
      expect(calls.steps.map((c) => [c.moverId, c.posture, c.foeId, c.opts])).toEqual([
        ["b", "approach", "foe", { mode: "land", maxSquares: 1, suppressReactions: true }],
        ["a", "approach", "foe", { mode: "land", maxSquares: 1, suppressReactions: true }],
      ]);
      expect(s.allies.map((a) => [a.id, a.token.x / G])).toEqual([["a", 4], ["b", 5]]);
      expect(s.reactionUsed()).toEqual({ a: 1, b: 1 });
      expect(result.text).toContain("a Steps toward foe");
      expect(result.text).toContain("b Steps toward foe");
      expect(result.tone).toBe("neutral");
    });
    it("an ally with a foe already in reach declines, keeps its reaction and nothing is recorded for it", async () => {
      const s = board({ allies: [{ id: "free", gx: 3 }] });
      const entry = grantEntryFor(s.item, entries);
      const { core, calls } = realGrantCore();
      const candidate = allyReactionGrantEntries(s.combat, s.user, s.item, entry, 3, core)[0];
      s.allies[0].token.x = 8 * G; // free walks next to the foe between the offer and the use
      const result = await executeAllyReactionGrant(s.combat, s.user, s.item, candidate, core);
      expect(calls.steps).toEqual([]);
      expect(result).toEqual({ performed: false });
      expect(s.reactionUsed()).toEqual({});
    });
    it("the executor re-reads the board: a foe that closed in since the offer makes the named ally decline (it does not trust the offer)", async () => {
      const s = board({ allies: [{ id: "free", gx: 3 }] });
      const entry = grantEntryFor(s.item, entries);
      const { core, calls } = realGrantCore();
      const candidate = allyReactionGrantEntries(s.combat, s.user, s.item, entry, 3, core)[0];
      expect(candidate.text ?? JSON.stringify(candidate)).toContain("free");
      s.foes[0].token.x = 4 * G; // the foe walks up next to the ally instead
      const result = await executeAllyReactionGrant(s.combat, s.user, s.item, candidate, core);
      expect(calls.steps).toEqual([]);
      expect(s.reactionUsed()).toEqual({});
      expect(result).toEqual({ performed: false });
    });
    it("one ally already engaged declines while the other Steps: only the Stepper's reaction is recorded", async () => {
      const s = board({ allies: [{ id: "engaged", gx: 3 }, { id: "free", gx: 4 }] });
      const entry = grantEntryFor(s.item, entries);
      const { core, calls } = realGrantCore();
      const candidate = allyReactionGrantEntries(s.combat, s.user, s.item, entry, 3, core)[0];
      s.allies[0].token.x = 8 * G;
      const result = await executeAllyReactionGrant(s.combat, s.user, s.item, candidate, core);
      expect(calls.steps.map((c) => c.moverId)).toEqual(["free"]);
      expect(s.reactionUsed()).toEqual({ free: 1 });
      expect(result.performed).toBe(true);
    });
    it("an ally with no room to Step declines and keeps its reaction; the other still Steps", async () => {
      const s = board({ allies: [{ id: "cramped", gx: 3, noRoom: true }, { id: "free", gx: 4 }] });
      const { result, calls } = await run(s);
      expect(calls.steps.map((c) => c.moverId).sort()).toEqual(["cramped", "free"]);
      expect(s.reactionUsed()).toEqual({ free: 1 });
      expect(result.performed).toBe(true);
      expect(String(result.text)).toMatch(/cramped declines \(no room to Step\)/);
    });
    it("a Step the movement code refuses (a status string) or that throws declines that ally only, with a GM note on a throw", async () => {
      const s = board({ allies: [{ id: "a", gx: 3 }, { id: "b", gx: 4 }] });
      const { core, calls } = realGrantCore();
      core.strideByPosture.mockImplementationOnce(async () => { throw new Error("walk blew up"); });
      const entry = grantEntryFor(s.item, entries);
      const candidate = allyReactionGrantEntries(s.combat, s.user, s.item, entry, 3, core)[0];
      const result = await executeAllyReactionGrant(s.combat, s.user, s.item, candidate, core);
      expect(result.performed).toBe(true);
      expect(String(result.gmNote)).toMatch(/Bark Orders.*the Step failed/);
      expect(s.reactionUsed()).toEqual({ a: 1 });
      void calls;
      const t = board({ allies: [{ id: "a", gx: 3 }] });
      const refused = await run(t, realGrantCore({ stepStatus: "blocked-by-terrain" }));
      expect(refused.result.performed).toBe(false);
      expect(t.reactionUsed()).toEqual({});
    });
    it("when nobody can Step nothing is performed (the action is not spent) and nothing is recorded", async () => {
      const s = board({ allies: [{ id: "a", gx: 3, noRoom: true }] });
      const { result } = await run(s);
      expect(result.performed).toBe(false);
      expect(s.reactionUsed()).toEqual({});
    });
    it("a player-controlled ally that would qualify is not granted a reaction and the card says so", async () => {
      const s = board({ allies: [{ id: "a", gx: 3 }, { id: "pc", gx: 3, name: "Valeros", agent: false }] });
      const { result, calls } = await run(s);
      expect(calls.steps.map((c) => c.moverId)).toEqual(["a"]);
      expect(String(result.text)).toMatch(/Valeros.*player-controlled.*not granted/);
      expect(s.reactionUsed()).toEqual({ a: 1 });
    });
  });
});
