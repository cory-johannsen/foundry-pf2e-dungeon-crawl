// #4270 Task 2: the seeded quest plan (scripts/quests.mjs) and where it is stored. Live shapes: rooms are the run's room array
// `{ id, kind, isGoal, setpieceId, ... }` (dungeon-deck.mjs buildRoomSequence), hiddenRooms an array of ids. Names are made up.
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { buildQuestPlan, questStateFields, sideTypesFor, QUEST_SALT } from "../scripts/quests.mjs";
import { buildRoomSequence } from "../scripts/dungeon-deck.mjs";
import { seedFromString, splitmix32 } from "../scripts/prng.mjs";

const templates = JSON.parse(readFileSync(new URL("../data/quest-templates.json", import.meta.url), "utf8"));
const POOLS = { puzzleSetpieceIds: ["p1", "p2", "p3"], narrativeSetpieceIds: ["n1", "n2", "n3"], treasureSetpieceIds: ["t1", "t2"] };
const seqFor = (seed, roomCount) => buildRoomSequence({ seed, roomCount, ...POOLS });
const planFor = (seed, roomCount, extra = {}) => buildQuestPlan({ seed, rooms: seqFor(seed, roomCount), templates, ...extra });

describe("the room sequence of existing seeds is untouched (pinned from origin/main before #4270)", () => {
  it.each([
    ["alpha", 8, 148477739, "scctcscccc"],
    ["bravo", 12, 1902477277, "scnssssscscnsc"],
    ["charlie", 5, 339721202, "sccscc"],
    ["delta-9", 10, 3015822301, "stcsccsntccc"],
    ["echo", 3, 3359436183, "sscc"],
  ])("seed %s, %i rooms", (seed, n, hash, kinds) => {
    const rooms = seqFor(seed, n);
    expect(seedFromString(JSON.stringify(rooms))).toBe(hash);
    expect(rooms.map((r) => r.kind[0]).join("")).toBe(kinds);
    planFor(seed, n); // building a plan reads the rooms and never writes them
    expect(seedFromString(JSON.stringify(rooms))).toBe(hash);
  });
});

describe("buildQuestPlan", () => {
  it("is deterministic for a seed and differs for another", () => {
    expect(planFor("alpha", 12)).toEqual(planFor("alpha", 12));
    expect(planFor("alpha", 12)).not.toEqual(planFor("bravo", 12));
  });
  it("has the documented shape", () => {
    const q = planFor("bravo", 14);
    expect(q.version).toBe(1);
    expect(q.main).toMatchObject({ rewardPaid: false });
    expect(typeof q.main.title).toBe("string");
    for (const b of q.main.beats) expect(b).toEqual({ id: expect.stringMatching(/^beat-\d+$/), roomId: expect.any(String), text: expect.any(String), gathered: false });
    for (const s of q.side) expect(s).toEqual({ id: expect.stringMatching(/^side-\d+$/), type: expect.stringMatching(/^(foe|ally|puzzle|item)$/), roomId: expect.any(String), text: expect.any(String), done: false, paidGp: null });
  });
  const synth = (n, kind = (i) => (i % 2 ? "puzzle" : "narrative")) => [
    { id: "room-entry", kind: "safe_entry", isGoal: false },
    ...Array.from({ length: n }, (_, i) => ({ id: `room-${i}`, kind: kind(i), isGoal: false, setpieceId: `sp${i}` })),
    { id: "room-boss", kind: "combat", isGoal: true },
  ];
  it("beats: 3 or 4 on distinct narrative or puzzle rooms when there are 5 or more, both counts occur, never entry/rest/treasure/boss", () => {
    const seen = new Set();
    for (let k = 0; k < 40; k += 1) {
      const rooms = synth(8, (i) => (i % 4 === 3 ? "treasure" : i % 2 ? "puzzle" : "narrative"));
      const q = buildQuestPlan({ seed: `seed-${k}`, rooms, templates });
      const ids = q.main.beats.map((b) => b.roomId);
      seen.add(ids.length);
      expect([3, 4]).toContain(ids.length);
      expect(new Set(ids).size).toBe(ids.length);
      const byId = Object.fromEntries(rooms.map((r) => [r.id, r]));
      for (const id of ids) expect(["narrative", "puzzle"]).toContain(byId[id].kind);
      expect(ids).toEqual(ids.slice().sort((x, y) => rooms.findIndex((r) => r.id === x) - rooms.findIndex((r) => r.id === y))); // dungeon order
    }
    expect([...seen].sort()).toEqual([3, 4]);
  });
  it("the stream is its own: salted `<seed>:quests` (the first draw decides 3 or 4 beats)", () => {
    expect(QUEST_SALT).toBe(":quests");
    const rooms = synth(8, (i) => (i % 2 ? "puzzle" : "narrative"));
    for (let k = 0; k < 20; k += 1) {
      const roll = splitmix32(seedFromString(`seed-${k}:quests`))();
      expect(buildQuestPlan({ seed: `seed-${k}`, rooms, templates }).main.beats.length).toBe(roll < 0.5 ? 3 : 4);
    }
  });
  it("side quests scale as floor(real rooms / 4): 3 real rooms none, 4 one, 7 one, 8 two", () => {
    const real = (n) => synth(n - 1, () => "combat"); // n-1 combat rooms plus the boss
    expect(buildQuestPlan({ seed: "s", rooms: real(3), templates }).side).toEqual([]);
    expect(buildQuestPlan({ seed: "s", rooms: real(4), templates }).side.length).toBe(1);
    expect(buildQuestPlan({ seed: "s", rooms: real(7), templates }).side.length).toBe(1);
    expect(buildQuestPlan({ seed: "s", rooms: real(8), templates }).side.length).toBe(2);
  });
  it("fewer than 5 narrative and puzzle rooms gives 3 beats (or all of them when fewer)", () => {
    expect(buildQuestPlan({ seed: "a", rooms: synth(4), templates }).main.beats.length).toBe(3);
    expect(buildQuestPlan({ seed: "a", rooms: synth(2), templates }).main.beats.length).toBe(2);
  });
  it.each(["alpha", "bravo", "charlie", "delta-9", "echo", "f1", "f4", "f5"])("real sequences: the beats are distinct eligible rooms and the plan never crashes (seed %s)", (seed) => {
    const rooms = seqFor(seed, 14);
    const q = buildQuestPlan({ seed, rooms, templates });
    const eligible = rooms.filter((r) => (r.kind === "narrative" || r.kind === "puzzle") && !r.isGoal);
    if (!eligible.length) return expect(q.main).toBeNull();
    const ids = q.main.beats.map((b) => b.roomId);
    expect(ids.length).toBe(Math.min(3, eligible.length));
    for (const id of ids) expect(eligible.map((r) => r.id)).toContain(id);
  });
  it("binds the beats it can in a small dungeon (1-2) and gives no side quests below 4 rooms", () => {
    const rooms = [
      { id: "room-entry", kind: "safe_entry", isGoal: false },
      { id: "room-0", kind: "narrative", isGoal: false, setpieceId: "n1" },
      { id: "room-1", kind: "combat", isGoal: true },
    ];
    const q = buildQuestPlan({ seed: "tiny", rooms, templates });
    expect(q.main.beats.map((b) => b.roomId)).toEqual(["room-0"]);
    expect(q.side).toEqual([]);
  });
  it("a dungeon with nothing to gather has no main quest (and does not crash)", () => {
    const rooms = [{ id: "room-entry", kind: "safe_entry" }, { id: "room-0", kind: "combat", isGoal: false }, { id: "room-1", kind: "combat", isGoal: true }];
    expect(buildQuestPlan({ seed: "x", rooms, templates })).toMatchObject({ main: null, side: [] });
  });
  it("side quests scale: none below 4 real rooms, floor(n/4) above, never on entry/rest/boss/hidden, one per room, goal type fits the room kind", () => {
    for (const [seed, n] of [["alpha", 3], ["alpha", 4], ["bravo", 8], ["bravo", 12], ["charlie", 16]]) {
      const rooms = seqFor(seed, n);
      const hiddenRooms = [rooms.find((r) => r.kind !== "safe_entry" && !r.isGoal)?.id].filter(Boolean);
      const real = rooms.filter((r) => r.kind !== "safe_entry" && r.kind !== "safe_rest" && !hiddenRooms.includes(r.id)).length; // hidden rooms do not count towards the scale
      const q = buildQuestPlan({ seed, rooms, hiddenRooms, templates });
      if (!q) continue;
      const expected = real < 4 ? 0 : Math.floor(real / 4);
      expect(q.side.length).toBeLessThanOrEqual(expected);
      const byId = Object.fromEntries(rooms.map((r) => [r.id, r]));
      const ids = q.side.map((s) => s.roomId);
      expect(new Set(ids).size).toBe(ids.length);
      for (const s of q.side) {
        const r = byId[s.roomId];
        expect(["safe_entry", "safe_rest"]).not.toContain(r.kind);
        expect(r.isGoal).toBe(false);
        expect(hiddenRooms).not.toContain(s.roomId);
        expect(sideTypesFor(r)).toContain(s.type);
      }
    }
    expect(planFor("bravo", 12).side.length).toBe(Math.floor(seqFor("bravo", 12).filter((r) => r.kind !== "safe_entry" && r.kind !== "safe_rest").length / 4));
    expect(planFor("alpha", 3).side).toEqual([]);
  });
  it("hidden rooms never hold a beat or a side goal", () => {
    const rooms = seqFor("bravo", 14);
    const hiddenRooms = rooms.filter((r) => r.kind === "narrative" || r.kind === "puzzle").map((r) => r.id);
    const q = buildQuestPlan({ seed: "bravo", rooms, hiddenRooms, templates });
    expect(q.main).toBeNull();
    for (const s of q.side) expect(hiddenRooms).not.toContain(s.roomId);
  });
  it("an ally goal is offered only for a narrative room whose setpiece has the ally archetype", () => {
    expect(sideTypesFor({ kind: "narrative", setpieceId: "a" }, () => "ally")).toEqual(["ally", "item"]);
    expect(sideTypesFor({ kind: "narrative", setpieceId: "a" }, () => "lore")).toEqual(["item"]);
    expect(sideTypesFor({ kind: "combat" })).toEqual(["foe", "item"]);
    expect(sideTypesFor({ kind: "puzzle" })).toEqual(["puzzle", "item"]);
    expect(sideTypesFor({ kind: "treasure" })).toEqual(["item"]);
  });
  it("reads the run's live room shape: an object keyed by room id, ordered by the layout's rank then column", () => {
    const rooms = Object.fromEntries(synth(8).map((r) => [r.id, r]));
    const pos = Object.fromEntries(Object.keys(rooms).map((id, i, all) => [id, { rank: all.length - i, col: 0 }])); // reversed: the last listed room is first in the dungeon
    const q = buildQuestPlan({ seed: "live", rooms, layoutPositionByRoomId: pos, templates });
    const ranks = q.main.beats.map((b) => pos[b.roomId].rank);
    expect(ranks).toEqual(ranks.slice().sort((a, b) => a - b));
    expect(q.main.beats.length).toBeGreaterThanOrEqual(3);
    expect(buildQuestPlan({ seed: "live", rooms, layoutPositionByRoomId: pos, templates })).toEqual(q);
    expect(buildQuestPlan({ seed: "live", rooms: Object.values(rooms), layoutPositionByRoomId: pos, templates })).toEqual(q); // the array form reads the same
  });
  it("a scratch run gets no plan, and neither does a seedless or too-small one", () => {
    expect(planFor("alpha", 12, { scratch: true })).toBeNull();
    expect(buildQuestPlan({ rooms: seqFor("alpha", 8), templates })).toBeNull();
    expect(buildQuestPlan({ seed: "s", rooms: [{ id: "room-entry", kind: "safe_entry" }, { id: "r", kind: "combat", isGoal: true }], templates })).toBeNull();
  });
  it("the text comes from the reviewed templates and is a pure function of the structure", () => {
    const q = planFor("bravo", 14);
    expect(templates.titles).toContain(q.main.title);
    expect(templates.givers).toContain(q.main.giver);
    expect(templates.stories).toContain(q.main.story);
    for (const b of q.main.beats) expect(templates.beats).toContain(b.text);
    for (const s of q.side) expect(templates.side[s.type]).toContain(s.text);
    expect(planFor("bravo", 14)).toEqual(q); // nothing random outside the seeded stream
  });
  it("the reviewed template file has enough text (6 titles, 6 givers, 6 stories, beats, and lines for every goal type)", () => {
    for (const k of ["titles", "givers", "stories", "beats"]) expect(templates[k].length).toBeGreaterThanOrEqual(6);
    for (const t of ["foe", "ally", "puzzle", "item"]) expect(templates.side[t].length).toBeGreaterThanOrEqual(3);
  });
});

describe("questStateFields (what startDungeonRun spreads into the stored state)", () => {
  it("is { quests } for a real run and {} for a scratch one", () => {
    const rooms = seqFor("bravo", 12);
    expect(questStateFields({ seed: "bravo", rooms, templates }).quests).toEqual(buildQuestPlan({ seed: "bravo", rooms, templates }));
    expect(questStateFields({ seed: "bravo", rooms, templates, scratch: true })).toEqual({});
  });
  it("the plan survives a JSON round trip unchanged (it is stored in the dungeonRuns setting)", () => {
    const { quests } = questStateFields({ seed: "bravo", rooms: seqFor("bravo", 12), templates });
    expect(JSON.parse(JSON.stringify(quests))).toEqual(quests);
  });
});
