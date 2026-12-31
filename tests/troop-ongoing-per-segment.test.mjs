import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { validateOngoingTable, setOngoingTable } from "../scripts/npc-ongoing-effects.mjs";
import { executeOngoing, ONGOING_FAMILY } from "../scripts/npc-ongoing-execute.mjs";
import { board } from "./helpers/ongoing-fixture.mjs";

// #4393: an ongoing-effect ability with an AREA (an emanation, a cone, a line: Fiddle, Beckoning Call, Wrath of Fate, Spray Pollen) affects EVERY SEGMENT of a troop in the area, with a save for each
// segment (NPC Core p. 231, Troop Defenses). It used to save once for the troop, from its lead token alone.
const TABLE = validateOngoingTable(JSON.parse(readFileSync(new URL("../data/npc-ongoing-effects.json", import.meta.url), "utf8"))).entries;
beforeEach(() => setOngoingTable(TABLE));
afterEach(() => { setOngoingTable(null); vi.restoreAllMocks(); });

const entryOf = (b) => TABLE.find((e) => e.name === b.item.name && e.save.dc === Number(/dc:(\d+)/.exec(b.item.system.description.value)[1]));
const run = (b, targetId) => executeOngoing(b.combat, b.src, b.item, { type: "npcSelf", family: ONGOING_FAMILY, itemId: b.item.id, targetId, cost: entryOf(b).cost }, b.core);

/** The board's target `t1` turned into a live-shaped two-segment troop: its own token at `leadGx`, a second segment token at `otherGx` (a squares-by-100 grid, row 1). */
function troopBoard(ability, { leadGx, otherGx, degrees = { t1: "failure" } }) {
  const b = board({ ability, live: true, targets: [{ id: "t1", gx: leadGx, type: "npc", traits: ["troop"] }], degrees });
  const c = b.byId("t1");
  const mkActor = (id) => ({ id, uuid: `Actor.${id}`, name: "Troop", type: "npc", system: { traits: { value: ["troop"] } }, itemTypes: { effect: [], condition: [] }, getCondition: () => null, increaseCondition: vi.fn(async () => {}), createEmbeddedDocuments: vi.fn(async function (_t, s) { const made = s.map((x, i) => ({ ...x, id: `${id}-${i}-${this.itemTypes.effect.length}`, type: "effect" })); this.itemTypes.effect = [...this.itemTypes.effect, ...made]; return made; }), deleteEmbeddedDocuments: vi.fn(async () => []) });
  const second = { id: "t1-seg2", x: otherGx * 100, y: 100, width: 1, height: 1, actor: mkActor("a2"), flags: { pf2e: { troop: { id: "tr", linked: false } } } };
  c.token.id ??= "t1-seg1";
  c.token.flags = { pf2e: { troop: { id: "tr", linked: false } } };
  const lead = c.token;
  Object.defineProperty(c, "tokens", { get: () => [lead, lead, second] });
  c.flags = { pf2e: { troop: "tr" } };
  c.actor.otherSegments = [second.actor];
  second.actor.otherSegments = [c.actor];
  const saved = [];
  const real = b.core.rollSave;
  b.core.rollSave = vi.fn(async (cb, target, item, d) => { saved.push(target.segmentTokenId ?? null); return real(cb, target, item, d); });
  return { b, c, saved, lead, second };
}

describe("an ongoing-effect area ability saves once per segment of a troop (#4393)", () => {
  it("an emanation: a troop whose lead token is out of range but another segment is in range is caught, by that segment alone", async () => {
    const { b, saved, second } = troopBoard("fiddle", { leadGx: 10, otherGx: 2 }); // Fiddle: a 30-foot emanation; the lead segment is 50 feet out, the other 10 feet
    const r = await run(b, "t1");
    expect(r.performed).toBe(true);
    expect(saved).toEqual([second.id]);
  });
  it("an emanation catches a segment only when FULLY within (far-edge rule, NPC Core p. 231; #4431, added late)", async () => {
    const inside = troopBoard("fiddle", { leadGx: 10, otherGx: 5 });
    inside.second.width = 2; inside.second.height = 2; // squares 5-6: far edge 30 ft = in
    await run(inside.b, "t1");
    expect(inside.saved).toEqual([inside.second.id]);
    const half = troopBoard("fiddle", { leadGx: 10, otherGx: 6 });
    half.second.width = 2; half.second.height = 2; // squares 6-7: near edge 25 ft in, far edge 35 ft out
    await run(half.b, "t1");
    expect(half.saved).toEqual([]);
  });
  it("an emanation: both segments in range save separately, each result line labelled", async () => {
    const { b, saved, lead, second, c } = troopBoard("fiddle", { leadGx: 1, otherGx: 2 });
    const r = await run(b, "t1");
    expect(saved).toEqual([lead.id, second.id]);
    expect(r.text).toContain("segment 1 of 2:");
    expect(r.text).toContain("segment 2 of 2:");
    expect(c.id).toBe("t1");
  });
  it("a cone: the placement's recorded segments each save", async () => {
    const { b, saved, lead, second } = troopBoard("wrath", { leadGx: 2, otherGx: 3 });
    b.core.computeConePlacements = vi.fn(async () => [{ centerType: "opponent", centerId: "t1", affected: [{ id: "t1", name: "t1", segmentTokenIds: [lead.id, second.id] }], affectedAllies: [] }]);
    await run(b, "t1");
    expect(saved).toEqual([lead.id, second.id]);
  });
  it("one record per troop, however many segments fail: and the record the first segment made (copied onto EVERY segment, as live) never reads as 'already affected' to the next segment", async () => {
    const { b, saved, lead, second } = troopBoard("fiddle", { leadGx: 1, otherGx: 2 });
    const realCreate = b.core.createEffect;
    b.core.createEffect = vi.fn(async (...args) => {
      const made = await realCreate(...args);
      // live: createTimedEffectFromRules copies the effect onto every segment's actor
      const [, , target] = args;
      for (const a of target.actor.otherSegments ?? []) a.itemTypes.effect = [...a.itemTypes.effect, { ...made, actor: a, parent: a }];
      return made;
    });
    const r = await run(b, "t1");
    expect(saved).toEqual([lead.id, second.id]); // the second segment still saves (Fiddle gives no new save to a creature ALREADY fiddled at)
    expect(b.core.createEffect).toHaveBeenCalledTimes(1); // one record for the troop
    expect(b.core.applyDegree).toHaveBeenCalledTimes(2); // each segment its own degree
    expect(r.text).not.toContain("still affected");
    expect(second.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled(); // the copy of the record the first segment made is not dropped as 'stale'
  });
  it("each segment's own degree: one fails and one passes", async () => {
    const { b, second } = troopBoard("fiddle", { leadGx: 1, otherGx: 2 });
    let n = 0;
    b.core.rollSave = vi.fn(async () => (n++ === 0 ? "failure" : "success"));
    await run(b, "t1");
    expect(b.core.applyDegree.mock.calls.map((c) => [c[3].segmentTokenId != null, c[4].none])).toEqual([[true, false], [true, true]]);
    expect(second.id).toBe("t1-seg2");
  });
  it("the pack effect a cone grants (Wrath of Fate) is on each segment actor ONCE, not once per segment view", async () => {
    const { b, lead, second, c } = troopBoard("wrath", { leadGx: 2, otherGx: 3 });
    b.core.computeConePlacements = vi.fn(async () => [{ centerType: "opponent", centerId: "t1", affected: [{ id: "t1", name: "t1", segmentTokenIds: [lead.id, second.id] }], affectedAllies: [] }]);
    await run(b, "t1");
    const granted = (a) => a.itemTypes.effect.filter((e) => e.name === "Effect: Wrath of Fate").length;
    expect([granted(c.actor), granted(second.actor)]).toEqual([1, 1]);
  });
});
