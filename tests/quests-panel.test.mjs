// #4270 Task 5: the quest panel view, the public chat cards and their wiring. Live shapes: state.quests as stored (plain JSON), state.history
// `[{ roomId, kind, outcome }]`, state.currentRoomId. Players see only what they have found. Made-up names.
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { questPanelView, questCards, questTrackerContext } from "../scripts/quests.mjs";
import { postQuestCards, postQuestGiven } from "../scripts/quest-cards.mjs";
import { handleQuestChanges } from "../scripts/quest-rewards.mjs";

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
const plan = () => ({
  version: 1,
  main: { title: "The Lantern Below", giver: "a cartographer named Ilvane", story: "Follow the marks.", beats: [
    { id: "beat-0", roomId: "room-1", text: "A clue about the first door.", gathered: true },
    { id: "beat-1", roomId: "room-3", text: "A clue the party has not reached.", gathered: false },
    { id: "beat-2", roomId: "room-5", text: "A clue in the room the party stands in.", gathered: false },
  ], rewardPaid: false },
  side: [
    { id: "side-0", type: "foe", roomId: "room-2", text: "Bring down the stalker.", done: false, paidGp: null },
    { id: "side-1", type: "item", roomId: "room-4", text: "Recover the keepsake.", done: false, paidGp: null },
    { id: "side-2", type: "puzzle", roomId: "room-6", text: "Master the mechanism.", done: true, paidGp: 20 },
  ],
});
const found = ["room-1", "room-2", "room-5", "room-6"]; // entered or resolved

describe("questPanelView (#4270)", () => {
  it("lists the main quest: title, each beat gathered or not, counts; an unfound room's beat text is not shown", () => {
    const v = questPanelView(plan(), { foundRoomIds: found });
    expect(v.main).toMatchObject({ title: "The Lantern Below", gatheredCount: 1, total: 3 });
    expect(v.main.beats).toEqual([
      { text: "A clue about the first door.", gathered: true },
      { text: null, gathered: false }, // room-3 not found yet
      { text: "A clue in the room the party stands in.", gathered: false }, // found, not yet gathered
    ]);
  });
  it("a side quest shows open or done once its room is found; an undiscovered one is only 'a rumour' with no room or goal", () => {
    const v = questPanelView(plan(), { foundRoomIds: found });
    expect(v.side).toEqual([
      { text: "Bring down the stalker.", done: false },
      { rumour: true },
      { text: "Master the mechanism.", done: true },
    ]);
    const blob = JSON.stringify(v);
    expect(blob).not.toContain("room-4");
    expect(blob).not.toContain("keepsake");
    expect(blob).not.toContain("room-3");
    expect(blob).not.toContain("not reached");
  });
  it("an empty, missing or old plan gives an empty view (no panel block)", () => {
    for (const q of [undefined, null, {}, { version: 1, main: null, side: [] }]) expect(questPanelView(q, { foundRoomIds: found })).toEqual({ main: null, side: [], any: false });
    expect(questPanelView(plan(), { foundRoomIds: found }).any).toBe(true);
    expect(questPanelView({ version: 1, main: null, side: plan().side }, {}).any).toBe(true);
  });
  it("never leaks a GM-only field (the view carries text and flags only)", () => {
    const blob = JSON.stringify(questPanelView(plan(), { foundRoomIds: found }));
    for (const secret of ["roomId", "paidGp", "rewardPaid", "beat-0", "side-0", "giver"]) expect(blob).not.toContain(secret);
  });
});

describe("questTrackerContext (#4270)", () => {
  const state = () => ({ quests: plan(), history: [{ roomId: "room-1", kind: "narrative", outcome: "succeeded" }, { roomId: "room-2", kind: "combat", outcome: "failed" }], currentRoomId: "room-5", objective: null });
  it("found = resolved rooms plus the current one; the main title is the objective line when no narrative objective was set", () => {
    const c = questTrackerContext(state());
    expect(c.objective).toBe("The Lantern Below");
    expect(c.quests.side[0]).toEqual({ text: "Bring down the stalker.", done: false }); // room-2 was resolved (failed) but found
    expect(c.quests.side[2]).toEqual({ rumour: true }); // room-6 is not found in THIS state
    expect(c.quests.main.beats[2].text).toBe("A clue in the room the party stands in.");
  });
  it("a narrative objective that is already set wins over the quest title", () => {
    expect(questTrackerContext({ ...state(), objective: "Find the sealed door" }).objective).toBe("Find the sealed door");
  });
  it("a run with no plan keeps exactly the old objective (null or the narrative one) and an empty view", () => {
    expect(questTrackerContext({ history: [], currentRoomId: "a", objective: null })).toEqual({ quests: { main: null, side: [], any: false }, objective: null });
    expect(questTrackerContext({ history: [], currentRoomId: "a", objective: "X" }).objective).toBe("X");
    expect(questTrackerContext(undefined).objective).toBeNull();
  });
});

describe("questCards (#4270)", () => {
  const format = (key, d) => `${key}|${JSON.stringify(d)}`;
  const esc = (s) => String(s);
  it("a beat gathered card names the clue and the count; a side complete card names the goal; the given card names title, giver and story", () => {
    const cards = questCards([{ kind: "beat", id: "beat-0" }, { kind: "side", id: "side-2" }, { kind: "given" }], plan(), { format, escape: esc });
    expect(cards).toHaveLength(3);
    expect(cards[0].html).toContain("PF2EDC.Dungeon.Quest.BeatGathered");
    expect(cards[0].html).toContain('"text":"A clue about the first door."');
    expect(cards[0].html).toContain('"gathered":1');
    expect(cards[0].html).toContain('"total":3');
    expect(cards[1].html).toContain("PF2EDC.Dungeon.Quest.SideComplete");
    expect(cards[1].html).toContain("Master the mechanism.");
    expect(cards[2].html).toContain("PF2EDC.Dungeon.Quest.Given");
    expect(cards[2].html).toContain("The Lantern Below");
    expect(cards[2].html).toContain("a cartographer named Ilvane");
  });
  it("is public-safe: no room ids, no ids, no gp figures, no undiscovered goal", () => {
    const blob = questCards([{ kind: "beat", id: "beat-0" }, { kind: "side", id: "side-2" }, { kind: "given" }], plan(), { format, escape: esc }).map((c) => c.html).join("");
    for (const secret of ["room-", "paidGp", "beat-0", "side-2", "keepsake", "not reached"]) expect(blob).not.toContain(secret);
  });
  it("the reward change draws no card here (its card is posted with the payment), and an unknown change or missing plan draws none", () => {
    expect(questCards([{ kind: "main", id: "boss" }, { kind: "nope" }, { kind: "beat", id: "missing" }], plan(), { format, escape: esc })).toEqual([]);
    expect(questCards([{ kind: "beat", id: "beat-0" }], null, { format, escape: esc })).toEqual([]);
  });
  it("escapes what it interpolates", () => {
    const q = plan(); q.main.beats[0].text = "<script>x</script>";
    const [c] = questCards([{ kind: "beat", id: "beat-0" }], q, { format, escape: (s) => String(s).replace(/</g, "&lt;") });
    expect(c.html).not.toContain("<script>");
  });
});

describe("posting (#4270)", () => {
  beforeEach(() => {
    globalThis.game = { i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}` } };
    globalThis.foundry = { utils: { escapeHTML: (s) => String(s).replace(/</g, "&lt;") } };
  });
  it("postQuestCards posts one public message per card, never throws, and a failing post does not stop the next", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const post = vi.fn().mockRejectedValueOnce(new Error("chat down")).mockResolvedValue(undefined);
    await expect(postQuestCards([{ kind: "beat", id: "beat-0" }, { kind: "side", id: "side-2" }], plan(), { post })).resolves.toBeUndefined();
    expect(post).toHaveBeenCalledTimes(2);
    expect(err.mock.calls.flat().join(" ")).toContain("#4270");
    err.mockRestore();
  });
  it("postQuestGiven posts the given card once for a run with a main quest and nothing for one without", async () => {
    const post = vi.fn(async () => {});
    await postQuestGiven(plan(), { post });
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0]).toContain("PF2EDC.Dungeon.Quest.Given");
    post.mockClear();
    await postQuestGiven({ version: 1, main: null, side: [] }, { post });
    await postQuestGiven(undefined, { post });
    expect(post).not.toHaveBeenCalled();
  });
});

describe("handleQuestChanges posts the cards after paying (#4270)", () => {
  it("pays first, then posts the beat and side cards for the same changes", async () => {
    const order = [];
    const deps = { lootGp: () => 100, partyLevel: async () => 1, addCoins: vi.fn(async () => order.push("coins")), post: vi.fn(async () => order.push("reward-card")), postCard: vi.fn(async () => order.push("quest-card")) };
    globalThis.game = { actors: { party: { id: "p" } }, i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}` } };
    globalThis.foundry = { utils: { escapeHTML: (s) => String(s) } };
    const { createRun, replaceRunState, getRunState } = await import("../scripts/dungeon-runner.mjs");
    const { registerGenerator } = await import("../scripts/generator-registry.mjs");
    const { DefaultGenerator } = await import("../scripts/default-generator.mjs");
    registerGenerator(DefaultGenerator);
    let store = { dungeonRuns: {} };
    const settingsRef = { get: (_m, k) => JSON.parse(JSON.stringify(store[k] ?? null)), set: (_m, k, v) => { store = { ...store, [k]: JSON.parse(JSON.stringify(v)) }; } };
    await createRun({ sceneId: "s", roomCount: 6, seed: "fixed" }, { settingsRef });
    const st = getRunState("s", { settingsRef });
    const rooms = Array.isArray(st.rooms) ? st.rooms : Object.values(st.rooms);
    const real = rooms.filter((r) => r.kind !== "safe_entry" && r.kind !== "safe_rest" && !r.isGoal);
    const q = { version: 1, main: { title: "T", giver: "G", story: "S", beats: [{ id: "beat-0", roomId: real[0].id, text: "clue", gathered: true }], rewardPaid: false }, side: [{ id: "side-0", type: "item", roomId: real[1].id, text: "goal", done: true, paidGp: null }] };
    await replaceRunState("s", { ...st, quests: q, maxRank: 5, layoutPositionByRoomId: Object.fromEntries(rooms.map((r, i) => [r.id, { rank: i, col: 0 }])) }, { settingsRef });
    await handleQuestChanges("s", [{ kind: "beat", id: "beat-0" }, { kind: "side", id: "side-0" }], { ...deps, settingsRef });
    expect(order[0]).toBe("coins");
    expect(order.filter((x) => x === "quest-card")).toHaveLength(2);
    expect(order.indexOf("coins")).toBeLessThan(order.indexOf("quest-card"));
  });
});

describe("panel wiring (#4270)", () => {
  it("_prepareContext spreads questTrackerContext(state) (replacing the plain objective read)", () => {
    const src = read("scripts/ui/dungeon-app.mjs");
    expect(src).toMatch(/\.\.\.questTrackerContext\(state\),/);
    expect(src).not.toMatch(/objective: state\.objective \?\? null,/);
    expect(src).toContain('import { questStateFields, questTrackerContext } from "../quests.mjs";');
  });
  it("startDungeonRun posts the quest-given card once the state is persisted, for a real run", () => {
    const src = read("scripts/ui/dungeon-app.mjs");
    const i = src.indexOf("await replaceRunState(scene.id, state);");
    expect(i).toBeGreaterThan(0);
    const after = src.slice(i, i + 400);
    expect(after).toContain("postQuestGiven(state.quests)");
  });
  it("the template renders the quest block from the view, every key exists in lang, and the block has a class in the stylesheet", () => {
    const hbs = read("templates/dungeon-tracker.hbs");
    const lang = JSON.parse(read("lang/en.json"));
    const css = read("styles/dungeon.css");
    expect(hbs).toContain("{{#if quests.any}}");
    expect(hbs).toContain("pf2edc-dungeon__quests");
    for (const m of hbs.matchAll(/"(PF2EDC\.Dungeon\.Quest\.[A-Za-z.]+)"/g)) expect(lang[m[1]], m[1]).toBeTruthy();
    for (const k of ["Given", "BeatGathered", "SideComplete", "MainRewardPaid", "SideRewardPaid", "Panel.Title", "Panel.Clues", "Panel.Side", "Panel.Rumour", "Panel.UnfoundClue", "Panel.Done", "Panel.Open"]) expect(lang[`PF2EDC.Dungeon.Quest.${k}`], k).toBeTruthy();
    expect(css).toContain(".pf2edc-dungeon__quests");
  });
});
