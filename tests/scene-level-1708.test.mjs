import { describe, it, expect, vi } from "vitest";
import { sceneLevelIds, withSceneLevel, createSceneTokens, repairTokenLevels } from "../scripts/scene-level.mjs";
import { placePartyNearCell } from "../scripts/dungeon-scene.mjs";

const realScene = (extra = {}) => ({
  id: "enc",
  // Embedded-document SOURCE data keys its id as `_id` (never `id`); the real
  // Level documents in `scene.levels` expose `id`. The first #1708 fix read
  // `_source.levels[].id`, found nothing and silently did nothing live.
  _source: { levels: [{ _id: "g1sgOdHKRuae8OSE" }] },
  levels: { contents: [{ id: "g1sgOdHKRuae8OSE" }] },
  tokens: [],
  createEmbeddedDocuments: vi.fn(async (_t, list) => list.map((d, i) => ({ id: `t${i}`, ...d }))),
  updateEmbeddedDocuments: vi.fn(async () => []),
  ...extra,
});

describe("scene level helpers (#1708)", () => {
  it("reads level ids from source data, falling back to the collection", () => {
    expect(sceneLevelIds(realScene())).toEqual(["g1sgOdHKRuae8OSE"]);
    expect(sceneLevelIds({ levels: { contents: [{ id: "a" }, { id: "b" }] } })).toEqual(["a", "b"]);
    expect(sceneLevelIds({})).toEqual([]);
    expect(sceneLevelIds({ _source: { levels: [{ _id: "s1" }] } })).toEqual(["s1"]);
  });

  it("replaces a stale level with the scene's own", () => {
    expect(withSceneLevel({ name: "Badoink", level: "defaultLevel0000" }, realScene()).level).toBe("g1sgOdHKRuae8OSE");
    expect(withSceneLevel({ name: "x" }, realScene()).level).toBe("g1sgOdHKRuae8OSE");
  });

  it("keeps a level the scene already has, and leaves level-less scenes alone", () => {
    const d = { level: "g1sgOdHKRuae8OSE" };
    expect(withSceneLevel(d, realScene())).toBe(d);
    const legacy = { level: "whatever" };
    expect(withSceneLevel(legacy, {})).toBe(legacy);
  });

  it("createSceneTokens pins every token", async () => {
    const scene = realScene();
    await createSceneTokens(scene, [{ level: "defaultLevel0000" }, { level: "g1sgOdHKRuae8OSE" }]);
    const sent = scene.createEmbeddedDocuments.mock.calls[0][1];
    expect(sent.map((d) => d.level)).toEqual(["g1sgOdHKRuae8OSE", "g1sgOdHKRuae8OSE"]);
  });

  it("repairTokenLevels fixes only stale tokens and reports the count", async () => {
    const scene = realScene({
      tokens: [
        { id: "a", level: "defaultLevel0000" },
        { id: "b", level: "g1sgOdHKRuae8OSE" },
      ],
    });
    const log = { warn: vi.fn(), error: vi.fn() };
    expect(await repairTokenLevels(scene, log)).toBe(1);
    expect(scene.updateEmbeddedDocuments).toHaveBeenCalledWith("Token", [{ _id: "a", level: "g1sgOdHKRuae8OSE" }]);
  });

  it("repairTokenLevels does nothing when all are fine and never throws", async () => {
    const ok = realScene({ tokens: [{ id: "b", level: "g1sgOdHKRuae8OSE" }] });
    expect(await repairTokenLevels(ok, { warn: vi.fn(), error: vi.fn() })).toBe(0);
    expect(ok.updateEmbeddedDocuments).not.toHaveBeenCalled();
    const boom = realScene({ tokens: [{ id: "a", level: "x" }], updateEmbeddedDocuments: vi.fn(async () => { throw new Error("no"); }) });
    expect(await repairTokenLevels(boom, { warn: vi.fn(), error: vi.fn() })).toBe(0);
  });
});

describe("placePartyNearCell pins the first token's level (#1708)", () => {
  it("creates party tokens on the target scene's level even when getTokenDocument returns a stale one", async () => {
    globalThis.game = { scenes: [], actors: { party: { members: [] } } };
    const scene = realScene();
    const actor = (id) => ({
      id,
      getTokenDocument: vi.fn(async () => ({ toObject: () => ({ actorId: id, level: "defaultLevel0000" }) })),
    });
    await placePartyNearCell(scene, { gx: 0, gy: 0, gw: 4, gh: 4 }, { gx: 1, gy: 1 }, [actor("a"), actor("b")]);
    expect(scene.createEmbeddedDocuments).toHaveBeenCalledTimes(2);
    for (const call of scene.createEmbeddedDocuments.mock.calls) {
      expect(call[1][0].level).toBe("g1sgOdHKRuae8OSE");
    }
  });
});
