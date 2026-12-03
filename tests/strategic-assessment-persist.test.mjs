import { describe, it, expect, vi } from "vitest";
import {
  getAssessmentReveals,
  setAssessmentReveals,
  ensureAiHistoryId,
  abandonRun,
  getRunState,
} from "../scripts/dungeon-runner.mjs";
import { persistReveal, handleRevealRequest, revealedKeys } from "../scripts/strategic-assessment.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
function fakeSettingsRef(initial) {
  let value = initial;
  const set = vi.fn(async (_m, _k, v) => {
    value = v;
  });
  return { get: (_m, k) => (k === "dungeonRuns" ? value : undefined), set };
}
const a = { kind: "weakness", key: "fire", text: "highest weakness: fire 5" };
const b = { kind: "save", key: "will", text: "lowest saving throw: Will (+3)" };

describe("run-state reveals (#1109)", () => {
  it("get returns {} without a run or reveals", () => {
    expect(getAssessmentReveals("s", { settingsRef: fakeSettingsRef({}) })).toEqual({});
    expect(getAssessmentReveals("s", { settingsRef: fakeSettingsRef({ s: {} }) })).toEqual({});
  });

  it("set writes only assessmentReveals and leaves the rest of the run alone", async () => {
    const settingsRef = fakeSettingsRef({ s: { seed: "x", aiHistoryId: "h1", rooms: { r: 1 } }, other: { seed: "o" } });
    await setAssessmentReveals("s", { "A.1": { "T.1": [{ kind: "weakness", key: "fire", text: "t", at: 1 }] } }, { settingsRef });
    const all = settingsRef.get(MODULE_ID, "dungeonRuns");
    expect(all.s).toMatchObject({ seed: "x", aiHistoryId: "h1", rooms: { r: 1 } });
    expect(all.s.assessmentReveals["A.1"]["T.1"]).toHaveLength(1);
    expect(all.other).toEqual({ seed: "o" });
    expect(await ensureAiHistoryId("s", { settingsRef })).toBe("h1");
  });

  it("set is a no-op (false) for a scene with no run", async () => {
    const settingsRef = fakeSettingsRef({});
    expect(await setAssessmentReveals("s", { x: {} }, { settingsRef })).toBe(false);
    expect(settingsRef.set).not.toHaveBeenCalled();
  });

  it("survives a second encounter in the run and is dropped when the run ends", async () => {
    const settingsRef = fakeSettingsRef({ s: { rooms: {} } });
    await setAssessmentReveals("s", { "A.1": { "T.1": [{ kind: "weakness", key: "fire", text: "t", at: 1 }] } }, { settingsRef });
    // a later encounter reads the same target actor uuid
    expect(revealedKeys({ assessmentReveals: getAssessmentReveals("s", { settingsRef }) }, "A.1", "T.1")).toEqual(["weakness:fire"]);
    await abandonRun({ sceneId: "s" }, { settingsRef, deleteHistoryJournals: async () => 0 });
    expect(getRunState("s", { settingsRef })).toBeNull();
    expect(getAssessmentReveals("s", { settingsRef })).toEqual({});
  });
});

describe("persistReveal (#1109)", () => {
  const req = { sceneId: "s", investigatorUuid: "A.1", targetUuid: "T.1", assessment: a };

  it("the GM client writes directly", async () => {
    let store = {};
    const deps = { isGM: true, getReveals: () => store, setReveals: vi.fn(async (_s, r) => { store = r; return true; }), emit: vi.fn(), now: () => 7 };
    await persistReveal(req, deps);
    expect(store["A.1"]["T.1"]).toEqual([{ kind: "weakness", key: "fire", text: a.text, at: 7 }]);
    expect(deps.emit).not.toHaveBeenCalled();
  });

  it("a swap replaces the recorded entry", async () => {
    let store = { "A.1": { "T.1": [{ kind: "weakness", key: "fire", text: a.text, at: 1 }] } };
    const deps = { isGM: true, getReveals: () => store, setReveals: async (_s, r) => { store = r; return true; }, emit: vi.fn(), now: () => 9 };
    await persistReveal({ ...req, assessment: b, replaceKey: "weakness:fire" }, deps);
    expect(store["A.1"]["T.1"]).toEqual([{ kind: "save", key: "will", text: b.text, at: 9 }]);
  });

  it("throws when the write is refused (the caller keeps the original pick)", async () => {
    const deps = { isGM: true, getReveals: () => ({}), setReveals: async () => false, emit: vi.fn() };
    await expect(persistReveal(req, deps)).rejects.toThrow();
  });

  it("serializes concurrent writes so none is lost", async () => {
    let store = {};
    const deps = {
      isGM: true,
      getReveals: () => store,
      setReveals: async (_s, r) => { await new Promise((res) => setTimeout(res, 5)); store = r; return true; },
      emit: vi.fn(),
    };
    await Promise.all([
      persistReveal({ ...req, targetUuid: "T.1" }, deps),
      persistReveal({ ...req, targetUuid: "T.2" }, deps),
    ]);
    expect(Object.keys(store["A.1"]).sort()).toEqual(["T.1", "T.2"]);
  });

  it("a non-GM client emits the socket message and does not write", async () => {
    const deps = { isGM: false, getReveals: vi.fn(), setReveals: vi.fn(), emit: vi.fn() };
    await persistReveal(req, deps);
    expect(deps.setReveals).not.toHaveBeenCalled();
    expect(deps.emit).toHaveBeenCalledWith({ type: "assessment-reveal", ...req });
  });
});

describe("handleRevealRequest (GM receiver, #1109)", () => {
  const good = { type: "assessment-reveal", sceneId: "s", investigatorUuid: "A.1", targetUuid: "T.1", assessment: a };
  const mk = () => {
    let store = {};
    return {
      store: () => store,
      deps: {
        isActiveGM: true,
        hasRun: () => true,
        getReveals: () => store,
        setReveals: vi.fn(async (_s, r) => { store = r; return true; }),
        now: () => 3,
      },
    };
  };

  it("validates and applies a well-formed message", async () => {
    const { deps, store } = mk();
    expect(await handleRevealRequest(good, deps)).toBe(true);
    expect(store()["A.1"]["T.1"][0].key).toBe("fire");
  });

  it.each([
    ["wrong type", { ...good, type: "x" }],
    ["missing scene", { ...good, sceneId: "" }],
    ["bad uuid", { ...good, targetUuid: 5 }],
    ["bad kind", { ...good, assessment: { ...a, kind: "bogus" } }],
    ["no assessment", { ...good, assessment: null }],
    ["non-object", null],
  ])("ignores a malformed message (%s)", async (_n, msg) => {
    const { deps } = mk();
    expect(await handleRevealRequest(msg, deps)).toBe(false);
    expect(deps.setReveals).not.toHaveBeenCalled();
  });

  it("ignores a message on a client that is not the active GM, or for a scene without a run", async () => {
    const m1 = mk();
    expect(await handleRevealRequest(good, { ...m1.deps, isActiveGM: false })).toBe(false);
    const m2 = mk();
    expect(await handleRevealRequest(good, { ...m2.deps, hasRun: () => false })).toBe(false);
  });
});
