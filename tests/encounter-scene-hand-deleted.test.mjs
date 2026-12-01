import { describe, it, expect, vi } from "vitest";
import { returnAfterHandDeletedCombat, markResolving, clearResolving } from "../scripts/encounter-scene.mjs";

function scene(flag) {
  return {
    id: "sx",
    flags: { "pf2e-dungeon-crawl": { encounterScene: flag } },
    getFlag: (_m, k) => (k === "encounterScene" ? flag : undefined),
    delete: vi.fn(async () => {}),
  };
}
function env() {
  globalThis.game = { combats: [], scenes: { get: () => ({ activate: vi.fn(async () => {}) }) } };
}
describe("returnAfterHandDeletedCombat (#1296)", () => {
  it("returns a flagged scene that is not resolving", async () => {
    const sc = scene({ originSceneId: "o" });
    env();
    expect(await returnAfterHandDeletedCombat({ scene: sc })).toBe("returned");
    expect(sc.delete).toHaveBeenCalled();
  });
  it("passes the deleted combat's id so it does not block the return", async () => {
    const sc = scene({ originSceneId: "o" });
    env();
    globalThis.game.combats = [{ id: "cx", scene: { id: "sx" } }];
    expect(await returnAfterHandDeletedCombat({ id: "cx", scene: sc })).toBe("returned");
  });
  it("does nothing while resolving", async () => {
    const sc = scene({ originSceneId: "o" });
    env();
    markResolving("sx");
    expect(await returnAfterHandDeletedCombat({ scene: sc })).toBe("kept");
    clearResolving("sx");
    expect(sc.delete).not.toHaveBeenCalled();
  });
  it("ignores an unflagged scene", async () => {
    const sc = scene(undefined);
    env();
    expect(await returnAfterHandDeletedCombat({ scene: sc })).toBe("kept");
    expect(sc.delete).not.toHaveBeenCalled();
  });
});
