// #615 Task 1: the vocabulary + validator leaf, the persistence in applyNarrativeCustomization and the markRoomOutcome override.
// The agent result is untrusted: a wrong-typed or hallucinated `effect` is dropped and the room keeps the spread's effect. Made-up names.
import { describe, it, expect } from "vitest";
import { NARRATIVE_REWARD_EFFECTS, NARRATIVE_COST_EFFECTS, NARRATIVE_EFFECT_KEYS, isNarrativeEffectKey, validateNarrativeEffects } from "../scripts/narrative-room-effects.mjs";
import { createRun, getRunState, markRoomOutcome, ensureNarrativeState, applyNarrativeCustomization } from "../scripts/dungeon-runner.mjs";
import { registerGenerator } from "../scripts/generator-registry.mjs";
import { DefaultGenerator } from "../scripts/default-generator.mjs";

registerGenerator(DefaultGenerator);

describe("vocabulary (#615)", () => {
  it("is exactly the three rewards and the one cost", () => {
    expect(NARRATIVE_REWARD_EFFECTS).toEqual(["treasure", "friendly_aid", "ready_foraging"]);
    expect(NARRATIVE_COST_EFFECTS).toEqual(["exhaustion"]);
    expect(NARRATIVE_EFFECT_KEYS).toEqual(["treasure", "friendly_aid", "ready_foraging", "exhaustion"]);
  });
  it("recognises only those keys", () => {
    for (const k of NARRATIVE_EFFECT_KEYS) expect(isNarrativeEffectKey(k)).toBe(true);
    for (const k of ["lost_gear", "reduced_travel_time", "extra_travel_time", "restless_night", "", 7, null, undefined, ["treasure"], { a: 1 }]) expect(isNarrativeEffectKey(k)).toBe(false);
  });
});

const opts = (a, b) => [{ label: "Free them", consequence: "An ally.", ...(a === undefined ? {} : { effect: a }) }, { label: "Leave them", consequence: "No burden.", ...(b === undefined ? {} : { effect: b }) }];
const effectsOf = (r) => r.options.map((o) => o.effect);

describe("validateNarrativeEffects (#615)", () => {
  it("ally keeps only friendly_aid", () => {
    expect(validateNarrativeEffects("ally", { effect: "friendly_aid" }).effect).toBe("friendly_aid");
    for (const e of ["treasure", "exhaustion", "lost_gear", 7, null, undefined, ["friendly_aid"]]) expect(validateNarrativeEffects("ally", { effect: e }).effect).toBeNull();
  });
  it("choice keeps the pair only when exactly one is a reward and the other a cost, either order", () => {
    for (const [a, b] of [["treasure", "exhaustion"], ["exhaustion", "ready_foraging"], ["friendly_aid", "exhaustion"]]) expect(effectsOf(validateNarrativeEffects("choice", { options: opts(a, b) }))).toEqual([a, b]);
  });
  it("choice drops EVERY option effect for a bad pair and keeps the labels and consequences", () => {
    const bad = [["treasure", "friendly_aid"], ["exhaustion", "exhaustion"], ["treasure", undefined], [undefined, "exhaustion"], ["treasure", "lost_gear"], ["treasure", 7], [undefined, undefined]];
    for (const [a, b] of bad) {
      const r = validateNarrativeEffects("choice", { options: opts(a, b) });
      expect(effectsOf(r)).toEqual([undefined, undefined]);
      expect(r.options.map((o) => o.label)).toEqual(["Free them", "Leave them"]);
      expect(r.options.map((o) => o.consequence)).toEqual(["An ally.", "No burden."]);
    }
  });
  it("choice with three options or a non-array keeps no effect", () => {
    const three = [...opts("treasure", "exhaustion"), { label: "Third", consequence: "x", effect: "treasure" }];
    expect(effectsOf(validateNarrativeEffects("choice", { options: three }))).toEqual([undefined, undefined, undefined]);
    for (const o of ["nope", 5, {}, null, undefined]) expect(validateNarrativeEffects("choice", { options: o }).options).toBeNull();
  });
  it("lore and goal and unknown archetypes keep no effect, top-level or on options", () => {
    for (const a of ["lore", "goal", "mystery", undefined]) {
      const r = validateNarrativeEffects(a, { effect: "friendly_aid", options: opts("treasure", "exhaustion") });
      expect(r.effect).toBeNull();
      expect(effectsOf(r)).toEqual([undefined, undefined]);
    }
  });
  it("never mutates its input and never throws on junk", () => {
    const input = { effect: "friendly_aid", options: opts("treasure", "exhaustion") };
    const copy = JSON.parse(JSON.stringify(input));
    validateNarrativeEffects("choice", input);
    expect(input).toEqual(copy);
    for (const junk of [undefined, null, 5, "x", [], { options: [null, 3] }]) expect(() => validateNarrativeEffects("choice", junk)).not.toThrow();
  });
});

function settingsStub() {
  let store = { dungeonRuns: {} };
  return { get: (_m, k) => (store[k] === undefined ? undefined : JSON.parse(JSON.stringify(store[k]))), set: (_m, k, v) => { store = { ...store, [k]: JSON.parse(JSON.stringify(v)) }; } };
}
const setpiece = (archetype, extra = {}) => ({ id: `the_${archetype}`, kind: "narrative", archetype, name: "The Example", summary: "A beat.", revealText: "Lore.", npcName: "Old Maren", npcHook: "A hook.", options: archetype === "choice" ? opts() : undefined, ...extra });

async function narrativeRoom(archetype) {
  const settingsRef = settingsStub();
  await createRun({ sceneId: "s", roomCount: 5, seed: "fixed" }, { settingsRef });
  const st = getRunState("s", { settingsRef });
  const list = Array.isArray(st.rooms) ? st.rooms : Object.values(st.rooms);
  const room = list.find((r) => r.kind !== "safe_entry" && r.kind !== "safe_rest" && !r.isGoal && r.outcomeSlotId != null);
  const rooms = Object.fromEntries(list.map((r) => [r.id, r]));
  settingsRef.set("pf2e-dungeon-crawl", "dungeonRuns", { s: { ...st, rooms, roomOrder: list.map((r) => r.id), currentRoomId: room.id } });
  await ensureNarrativeState("s", room.id, { setpiece: setpiece(archetype) }, { settingsRef });
  return { settingsRef, roomId: room.id };
}
const stored = (w) => getRunState("s", { settingsRef: w.settingsRef }).rooms[w.roomId].narrative;

describe("applyNarrativeCustomization stores the validated effect (#615)", () => {
  it("an ally room keeps friendly_aid; a lore room drops any effect; a missing effect stays null", async () => {
    const ally = await narrativeRoom("ally");
    await applyNarrativeCustomization("s", ally.roomId, { name: "N", effect: "friendly_aid" }, { settingsRef: ally.settingsRef });
    expect(stored(ally).effect).toBe("friendly_aid");
    const lore = await narrativeRoom("lore");
    await applyNarrativeCustomization("s", lore.roomId, { name: "N", effect: "treasure" }, { settingsRef: lore.settingsRef });
    expect(stored(lore).effect).toBeNull();
    const none = await narrativeRoom("ally");
    await applyNarrativeCustomization("s", none.roomId, { name: "N" }, { settingsRef: none.settingsRef });
    expect(stored(none).effect).toBeNull();
    expect(stored(none).name).toBe("N");
    expect(stored(none).customization).toEqual({ status: "customized" });
  });
  it("a choice room stores the validated options; a bad pair stores none; a wrong-typed effect is dropped", async () => {
    const good = await narrativeRoom("choice");
    await applyNarrativeCustomization("s", good.roomId, { options: opts("treasure", "exhaustion") }, { settingsRef: good.settingsRef });
    expect(stored(good).options.map((o) => o.effect)).toEqual(["treasure", "exhaustion"]);
    const bad = await narrativeRoom("choice");
    await applyNarrativeCustomization("s", bad.roomId, { options: opts("treasure", "treasure") }, { settingsRef: bad.settingsRef });
    expect(stored(bad).options.map((o) => o.effect)).toEqual([undefined, undefined]);
    const typed = await narrativeRoom("ally");
    await applyNarrativeCustomization("s", typed.roomId, { effect: 7 }, { settingsRef: typed.settingsRef });
    expect(stored(typed).effect).toBeNull();
  });
  it("a customization with no options leaves the setpiece's own options untouched (the #167 rule)", async () => {
    const w = await narrativeRoom("choice");
    await applyNarrativeCustomization("s", w.roomId, { name: "N" }, { settingsRef: w.settingsRef });
    expect(stored(w).options).toEqual(opts());
  });
});

function graphState(roomKind = "combat", narrative = true, overrides = {}) {
  return {
    seed: "t", createdAt: 1, traits: [], excludeTraits: [],
    rooms: {
      "room-entry": { id: "room-entry", kind: "safe_entry", isGoal: false, outcomeSlotId: null },
      "start-room": { id: "start-room", kind: roomKind, isGoal: false, outcomeSlotId: "pace", ...(narrative ? { narrative: { archetype: "ally", effect: "friendly_aid" } } : {}) },
      "east-room": { id: "east-room", kind: "combat", isGoal: false, outcomeSlotId: null },
      "shortcut-target": { id: "shortcut-target", kind: "treasure", isGoal: false, outcomeSlotId: null },
    },
    currentRoomId: "start-room",
    edges: { "room-entry": ["start-room"], "start-room": ["east-room"], "east-room": [], "shortcut-target": [] },
    hiddenEdges: { "start-room": ["shortcut-target"] },
    completed: false, history: [],
    physicalSlotByRoomId: { "room-entry": 0, "start-room": 1, "east-room": 2, "shortcut-target": 3 }, nextPhysicalSlot: 4,
    lastAutoEntry: null, previousSceneId: null, objective: null, hostUserId: null, aiControlledActorIds: [],
    ...overrides,
  };
}
async function resolveWith(state, args, extra = {}) {
  const settingsRef = settingsStub();
  await settingsRef.set("pf2e-dungeon-crawl", "dungeonRuns", { s: state });
  return { settingsRef, result: await markRoomOutcome({ sceneId: "s", ...args }, { settingsRef, ...extra }) };
}

describe("markRoomOutcome effectOverride (#615)", () => {
  it("replaces the spread's effect on a narrative room: the key is returned, recorded in history, and nothing is revealed", async () => {
    const { result } = await resolveWith(graphState(), { succeeded: true }, { effectOverride: "exhaustion" });
    expect(result.effectKey).toBe("exhaustion");
    expect(result.state.history[0]).toMatchObject({ roomId: "start-room", kind: "combat", outcome: "succeeded", effectKey: "exhaustion" });
    expect(result.revealedRoomId).toBeNull();
    expect(result.revealedStubId).toBeNull();
    expect(result.state.hiddenEdges).toEqual({ "start-room": ["shortcut-target"] }); // the spread's reveal did NOT happen
    expect(result.state.edges["start-room"]).toEqual(["east-room"]);
  });
  it("without an override the spread's effect still reveals the hidden door (today's path)", async () => {
    const { result } = await resolveWith(graphState(), { succeeded: true });
    expect(result.effectKey).toBe("reduced_travel_time");
    expect(result.revealedRoomId).toBe("shortcut-target");
  });
  it("an unknown override, a non-narrative room, or a failed resolution is the same as no override", async () => {
    const plain = (await resolveWith(graphState(), { succeeded: true })).result;
    const strip = (r) => ({ ...r, state: { ...r.state, history: r.state.history.map(({ resolvedAt, ...h }) => h) } });
    for (const bad of ["lost_gear", "reduced_travel_time", "", 7, null, ["exhaustion"]]) {
      expect(strip((await resolveWith(graphState(), { succeeded: true }, { effectOverride: bad })).result)).toEqual(strip(plain));
    }
    const noNarr = (await resolveWith(graphState("combat", false), { succeeded: true }, { effectOverride: "exhaustion" })).result;
    expect(noNarr.effectKey).toBe("reduced_travel_time");
    const failed = (await resolveWith(graphState(), { succeeded: false }, { effectOverride: "exhaustion" })).result;
    const failedPlain = (await resolveWith(graphState(), { succeeded: false })).result;
    expect(failed.effectKey).toBe(failedPlain.effectKey);
    expect(failed.effectKey).not.toBe("exhaustion");
  });
  it("a second resolve of the same room applies nothing (#152)", async () => {
    const settingsRef = settingsStub();
    await settingsRef.set("pf2e-dungeon-crawl", "dungeonRuns", { s: graphState() });
    await markRoomOutcome({ sceneId: "s", succeeded: true }, { settingsRef, effectOverride: "exhaustion" });
    const again = await markRoomOutcome({ sceneId: "s", succeeded: true }, { settingsRef, effectOverride: "exhaustion" });
    expect(again.effectKey).toBeNull();
    expect(getRunState("s", { settingsRef }).history).toHaveLength(1);
  });
  it("the quest report still fires for an overridden room (the room resolved)", async () => {
    const calls = [];
    await resolveWith(graphState(), { succeeded: true }, { effectOverride: "treasure", applyQuestEvent: async (_s, e) => { calls.push(e.type); return []; } });
    expect(calls).toContain("roomResolved");
  });
});
