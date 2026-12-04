import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const MODULE_ID = "pf2e-dungeon-crawl";

describe("registerStrategicAssessment (#1109)", () => {
  let hooks, onceHooks, socketHandlers, created, runs;
  beforeEach(() => {
    hooks = {};
    socketHandlers = [];
    created = [];
    runs = { S: { rooms: {} } };
    onceHooks = {};
    globalThis.Hooks = {
      on: (name, fn) => ((hooks[name] ??= []).push(fn), 1),
      once: (name, fn) => ((onceHooks[name] ??= []).push(fn), 1),
    };
    globalThis.ChatMessage = {
      create: vi.fn(async (d) => (created.push(d), { id: "c1" })),
      getWhisperRecipients: () => [{ id: "gm1" }],
    };
    globalThis.fromUuidSync = (u) => ({ "Actor.inv": { uuid: "Actor.inv", name: "Inv", itemTypes: { feat: [{ slug: "strategic-assessment" }] }, testUserPermission: () => false }, "Actor.foe": { uuid: "Actor.foe", name: "Foe", system: { attributes: { weaknesses: [{ type: "fire", value: 5 }] } } } })[u] ?? null;
    globalThis.game = {
      user: { id: "gm1", isGM: true },
      users: { activeGM: { isSelf: true }, filter: () => [], get: (id) => ({ id }) },
      socket: { on: (_c, fn) => socketHandlers.push(fn), emit: vi.fn() },
      combats: { contents: [] },
      settings: {
        get: (_m, k) => (k === "dungeonRuns" ? runs : undefined),
        set: async (_m, _k, v) => { runs = v; },
      },
    };
  });
  afterEach(() => {
    for (const k of ["Hooks", "ChatMessage", "fromUuidSync", "game"]) delete globalThis[k];
  });

  it("registers a createChatMessage handler that reveals, persists and posts the GM card", async () => {
    const { registerStrategicAssessment } = await import("../scripts/strategic-assessment.mjs");
    registerStrategicAssessment();
    expect(hooks.createChatMessage).toHaveLength(1);
    expect(hooks.renderChatMessageHTML).toHaveLength(1);
    // #1568: the socket listener is NOT registered at load, only on `ready`.
    expect(socketHandlers).toHaveLength(0);
    expect(onceHooks.ready).toHaveLength(1);
    for (const fn of onceHooks.ready) fn();
    expect(socketHandlers).toHaveLength(1);
    await hooks.createChatMessage[0]({
      id: "m",
      speaker: { scene: "S", token: "t" },
      flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome: "success", origin: { actor: "Actor.inv" }, target: { actor: "Actor.foe" }, substitutions: [{ slug: "devise-a-stratagem", selected: true }] } } },
    });
    expect(runs.S.assessmentReveals["Actor.inv"]["Actor.foe"][0].key).toBe("fire");
    expect(created).toHaveLength(1);
    expect(created[0].whisper).toEqual(["gm1"]);
    expect(created[0].flags[MODULE_ID].assessment.current).toBe("weakness:fire");
  });

  it("registers without game.socket present (pre-init) and does not throw", async () => {
    delete globalThis.game.socket;
    const { registerStrategicAssessment } = await import("../scripts/strategic-assessment.mjs");
    expect(() => registerStrategicAssessment()).not.toThrow();
  });

  it("the socket handler applies a request from the active GM and ignores other message types", async () => {
    const { registerStrategicAssessment } = await import("../scripts/strategic-assessment.mjs");
    registerStrategicAssessment();
    for (const fn of onceHooks.ready) fn();
    await socketHandlers[0]({ type: "other" }, "u1");
    expect(runs.S.assessmentReveals).toBeUndefined();
    await socketHandlers[0]({ type: "assessment-reveal", sceneId: "S", investigatorUuid: "A", targetUuid: "T", assessment: { kind: "save", key: "will", text: "t" } }, "u1");
    expect(runs.S.assessmentReveals.A.T[0].key).toBe("will");
  });
});
