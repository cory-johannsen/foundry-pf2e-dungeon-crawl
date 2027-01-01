// #615 Task 2: the narrative room's own effect key reaches markRoomOutcome as the override from both resolve functions, and only a vocabulary key does.
// markRoomOutcome is the part-1 function (tested in narrative-room-effects.test.mjs); here it is a spy that mimics the override so the whole chain is read.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { isNarrativeEffectKey } from "../scripts/narrative-room-effects.mjs";

const h = vi.hoisted(() => ({ state: null, mark: [], objective: [] }));

vi.mock("../scripts/dungeon-runner.mjs", async (orig) => ({
  ...(await orig()),
  getRunState: () => h.state,
  setObjective: async (_s, text) => { h.objective.push(text); },
  markRoomOutcome: async (args, opts) => {
    h.mark.push({ args, effectOverride: opts?.effectOverride ?? null });
    return { state: h.state, effectKey: null };
  },
}));
vi.mock("../scripts/data-loader.mjs", async (orig) => ({ ...(await orig()), loadDungeonSetpieces: async () => [] }));
vi.mock("../scripts/foundry-api.mjs", async (orig) => ({ ...(await orig()), makeFoundryApi: () => ({ grantPartyXp: async () => {} }) }));

function stubGlobals() {
  globalThis.foundry = { applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (B) => B } }, utils: { escapeHTML: (s) => String(s) } };
  globalThis.ui = { notifications: { info() {}, warn() {}, error() {} } };
  globalThis.game = { i18n: { format: () => "", localize: (k) => k }, scenes: { get: () => ({ id: "s", tokens: [] }) }, actors: {} };
  globalThis.Hooks = { on() {}, once() {}, off() {}, callAll() {} };
}
const narrativeState = (narrative) => ({ currentRoomId: "r1", rooms: { r1: { id: "r1", kind: "narrative", narrative } }, layoutPositionByRoomId: {} });
const OPTIONS = (a, b) => [{ label: "Free them", consequence: "A grateful ally.", effect: a }, { label: "Leave them", consequence: "No new burden.", effect: b }];

describe("narrative room effect at resolve (#615)", () => {
  let app;
  beforeEach(async () => {
    stubGlobals();
    h.mark = []; h.objective = [];
    app = await import("../scripts/ui/dungeon-app.mjs");
  });

  it("Continue on an ally room passes its stored friendly_aid as the override", async () => {
    h.state = narrativeState({ archetype: "ally", effect: "friendly_aid" });
    await app.continueNarrativeRoom("s", "");
    expect(h.mark).toHaveLength(1);
    expect(h.mark[0].args).toEqual({ sceneId: "s", succeeded: true });
    expect(h.mark[0].effectOverride).toBe("friendly_aid");
  });
  it("a room with no stored key (or a lore room) passes no override: the spread's effect applies as before", async () => {
    for (const n of [{ archetype: "ally", effect: null }, { archetype: "lore" }, { archetype: "goal", effect: undefined }]) {
      h.mark = [];
      h.state = narrativeState(n);
      await app.continueNarrativeRoom("s", "");
      expect(h.mark[0].effectOverride).toBeNull();
    }
  });
  it("a stored key outside the vocabulary (a hand-edited state) is ignored", async () => {
    for (const bad of ["lost_gear", "reduced_travel_time", 7, ["treasure"], ""]) {
      h.mark = [];
      h.state = narrativeState({ archetype: "ally", effect: bad });
      await app.continueNarrativeRoom("s", "");
      expect(h.mark[0].effectOverride).toBeNull();
    }
  });
  it("picking a choice option passes THAT option's key and still sets the objective from its consequence", async () => {
    h.state = narrativeState({ archetype: "choice", options: OPTIONS("treasure", "exhaustion") });
    await app.chooseNarrativeOption("s", 0);
    expect(h.mark[0].effectOverride).toBe("treasure");
    expect(h.objective).toEqual(["A grateful ally."]);
    h.mark = []; h.objective = [];
    await app.chooseNarrativeOption("s", 1);
    expect(h.mark[0].effectOverride).toBe("exhaustion");
    expect(h.objective).toEqual(["No new burden."]);
  });
  it("a choice option without a key, or with an invalid one, or no such option, passes no override", async () => {
    h.state = narrativeState({ archetype: "choice", options: OPTIONS(undefined, "lost_gear") });
    for (const i of [0, 1, 5]) { h.mark = []; await app.chooseNarrativeOption("s", i); expect(h.mark[0].effectOverride).toBeNull(); }
  });
  it("the other callers of resolveCurrentRoom pass no override", async () => {
    h.state = narrativeState({ archetype: "ally", effect: "friendly_aid" });
    await app.resolveCurrentRoom(true, { scene: { id: "s", tokens: [] } });
    expect(h.mark[0].effectOverride).toBeNull();
  });
  it("the override goes through the same vocabulary test as the validator (no second list)", () => {
    expect(isNarrativeEffectKey("friendly_aid")).toBe(true);
    expect(isNarrativeEffectKey("lost_gear")).toBe(false);
  });
});
