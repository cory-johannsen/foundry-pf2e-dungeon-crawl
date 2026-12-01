import { describe, it, expect } from "vitest";
import { recordCorridorLengthFeet } from "../scripts/dungeon-runner.mjs";

function settingsRef() {
  const store = new Map();
  return {
    get: (moduleId, key) => store.get(`${moduleId}.${key}`),
    set: async (moduleId, key, value) => {
      store.set(`${moduleId}.${key}`, value);
    },
  };
}

describe("#785 recordCorridorLengthFeet", () => {
  it("writes corridorLengthFeet onto the target room, leaving other rooms untouched", async () => {
    const ref = settingsRef();
    const rooms = [
      { id: "room-a", kind: "safe_entry" },
      { id: "room-b", kind: "skill_challenge" },
    ];
    await ref.set("pf2e-dungeon-crawl", "dungeonRuns", {
      "scene-1": {
        rooms,
        currentRoomId: "room-a",
        edges: { "room-a": ["room-b"] },
        history: [],
        completed: false,
      },
    });
    const result = await recordCorridorLengthFeet("scene-1", "room-b", 45, { settingsRef: ref });
    expect(result.rooms.find((r) => r.id === "room-b").corridorLengthFeet).toBe(45);
    expect(result.rooms.find((r) => r.id === "room-a").corridorLengthFeet).toBeUndefined();
  });

  it("handles the object-map rooms shape", async () => {
    const ref = settingsRef();
    await ref.set("pf2e-dungeon-crawl", "dungeonRuns", {
      "scene-1": { rooms: { "room-a": { id: "room-a" }, "room-b": { id: "room-b" } }, currentRoomId: "room-a" },
    });
    const result = await recordCorridorLengthFeet("scene-1", "room-b", 30, { settingsRef: ref });
    expect(result.rooms["room-b"].corridorLengthFeet).toBe(30);
    expect(result.rooms["room-a"].corridorLengthFeet).toBeUndefined();
  });

  it("is a no-op returning null when the scene has no run state", async () => {
    const ref = settingsRef();
    const result = await recordCorridorLengthFeet("missing-scene", "room-b", 45, { settingsRef: ref });
    expect(result).toBeNull();
  });

  it("is a no-op returning the unchanged state when roomId isn't in state.rooms", async () => {
    const ref = settingsRef();
    await ref.set("pf2e-dungeon-crawl", "dungeonRuns", {
      "scene-1": { rooms: [{ id: "room-a" }], currentRoomId: "room-a", edges: {}, history: [], completed: false },
    });
    const result = await recordCorridorLengthFeet("scene-1", "no-such-room", 10, { settingsRef: ref });
    expect(result.rooms.find?.((r) => r.id === "no-such-room")).toBeUndefined();
  });
});
