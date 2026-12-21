import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { followTroop, isReshaping, setReshaping, handleReshapeHud, clearReshapeAtTurnEnd, registerTroopMovementHooks, clearFollowState, RESHAPE_FLAG } from "../scripts/troop-movement.mjs";
import { clearArrivals } from "../scripts/token-destination.mjs";

// #3512: the GM-only reshape toggle. Same live shapes as troop-movement-follow.test.mjs: token `flags.pf2e.troop` an OBJECT, combat flags via
// getFlag/setFlag/unsetFlag, the combat flag `troopReshape` an Array of troop ids.
const MOD = "pf2e-dungeon-crawl";
const G = 100;

function combatFor() {
  const store = {};
  const combat = {
    id: "cb", started: true, scene: { id: "sc" },
    getFlag: (m, k) => store[`${m}.${k}`],
    setFlag: vi.fn(async (m, k, v) => { store[`${m}.${k}`] = v; return combat; }),
    unsetFlag: vi.fn(async (m, k) => { delete store[`${m}.${k}`]; return combat; }),
  };
  return combat;
}

function followWorld(combat) {
  const scene = { id: "sc", grid: { size: G }, width: 3000, height: 3000, walls: { contents: [] }, tokens: null };
  const actor = { id: "oprak", name: "Oprak", type: "npc", system: { traits: { value: ["troop"] } }, statuses: new Set() };
  const mk = (id, gx, gy) => ({ id, parent: scene, x: gx * G, y: gy * G, width: 2, height: 2, actor, flags: { pf2e: { troop: { id: "oprak-1", linked: false } } }, update: vi.fn(async function (d) { Object.assign(this, d); }) });
  const segs = [mk("seg1", 5, 5), mk("seg2", 7, 5), mk("seg3", 5, 7), mk("seg4", 7, 7)];
  scene.tokens = segs;
  const combatant = { id: "c1", sceneId: "sc", flags: { pf2e: { troop: "oprak-1" } }, tokens: segs, token: segs[0], actor, name: "Oprak" };
  combat.combatants = [combatant];
  combat.scene = scene;
  return { scene, segs, deps: { isActiveGm: () => true, isModuleCombat: () => true, getCombat: () => combat, whisperGm: vi.fn(), log: { error: vi.fn() } } };
}

beforeEach(() => { clearArrivals(); clearFollowState(); globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0 }, WALL_DOOR_TYPES: { NONE: 0 }, WALL_DOOR_STATES: { OPEN: 1 } }; });
afterEach(() => { delete globalThis.CONST; delete globalThis.game; delete globalThis.document; });

describe("setReshaping / isReshaping", () => {
  it("the flag name is troopReshape", () => expect(RESHAPE_FLAG).toBe("troopReshape"));

  it("a GM turns a troop's reshape on and off; the flag holds an Array of troop ids", async () => {
    const combat = combatFor();
    expect(isReshaping(combat, "oprak-1")).toBe(false);
    expect(await setReshaping(combat, "oprak-1", true, { isGM: () => true })).toBe(true);
    expect(combat.setFlag).toHaveBeenCalledWith(MOD, "troopReshape", ["oprak-1"]);
    expect(isReshaping(combat, "oprak-1")).toBe(true);
    expect(isReshaping(combat, "other")).toBe(false);
    await setReshaping(combat, "other", true, { isGM: () => true });
    expect(isReshaping(combat, "oprak-1") && isReshaping(combat, "other")).toBe(true);
    expect(await setReshaping(combat, "oprak-1", false, { isGM: () => true })).toBe(true);
    expect(isReshaping(combat, "oprak-1")).toBe(false);
    expect(isReshaping(combat, "other")).toBe(true);
    await setReshaping(combat, "other", false, { isGM: () => true });
    expect(combat.unsetFlag).toHaveBeenCalledWith(MOD, "troopReshape");
  });

  it("turning it on twice does not duplicate the id", async () => {
    const combat = combatFor();
    await setReshaping(combat, "oprak-1", true, { isGM: () => true });
    await setReshaping(combat, "oprak-1", true, { isGM: () => true });
    expect(combat.getFlag(MOD, "troopReshape")).toEqual(["oprak-1"]);
  });

  it("a non-GM gets false and nothing is written", async () => {
    const combat = combatFor();
    expect(await setReshaping(combat, "oprak-1", true, { isGM: () => false })).toBe(false);
    expect(combat.setFlag).not.toHaveBeenCalled();
    expect(isReshaping(combat, "oprak-1")).toBe(false);
  });

  it("reads the game user by default; never throws on junk or a failing write", async () => {
    globalThis.game = { user: { isGM: false } };
    expect(await setReshaping(combatFor(), "oprak-1", true)).toBe(false);
    expect(await setReshaping(null, "oprak-1", true, { isGM: () => true, log: { error: vi.fn() } })).toBe(false);
    const combat = combatFor();
    combat.setFlag.mockRejectedValueOnce(new Error("boom"));
    expect(await setReshaping(combat, "oprak-1", true, { isGM: () => true, log: { error: vi.fn() } })).toBe(false);
    expect(isReshaping(undefined, "x")).toBe(false);
    expect(isReshaping({ getFlag: () => { throw new Error("x"); } }, "x")).toBe(false);
    expect(isReshaping({ getFlag: () => "oprak-1" }, "oprak-1")).toBe(false); // a non-Array flag is not a list of ids
  });
});

describe("followTroop with the reshape flag", () => {
  it("moves nobody while the troop is reshaping, and follows again once it is cleared", async () => {
    const combat = combatFor();
    const w = followWorld(combat);
    await setReshaping(combat, "oprak-1", true, { isGM: () => true });
    const off = await followTroop(w.segs[0], { x: 8 * G, y: 5 * G }, {}, w.deps);
    expect(off).toMatchObject({ moved: 0, reason: "reshaping" });
    expect(w.segs.some((s) => s.update.mock.calls.length)).toBe(false);
    await setReshaping(combat, "oprak-1", false, { isGM: () => true });
    clearFollowState();
    clearArrivals();
    expect((await followTroop(w.segs[0], { x: 8 * G, y: 5 * G }, {}, w.deps)).moved).toBe(3);
  });

  it("another troop's reshape does not stop this one", async () => {
    const combat = combatFor();
    const w = followWorld(combat);
    await setReshaping(combat, "elsewhere", true, { isGM: () => true });
    expect((await followTroop(w.segs[0], { x: 8 * G, y: 5 * G }, {}, w.deps)).moved).toBe(3);
  });
});

describe("handleReshapeHud", () => {
  function fakeHud() {
    const children = [];
    const col = { append(el) { children.push(el); } };
    const root = {
      querySelector(sel) {
        if (sel === ".col.right") return col;
        if (sel === 'button[data-action="pf2edc-troop-reshape-toggle"]') return children[children.length - 1] ?? null;
        return null;
      },
    };
    return { root, children };
  }
  beforeEach(() => {
    globalThis.document = {
      createElement: () => {
        const el = { dataset: {}, attrs: {}, listeners: {}, classList: { toggle() {} }, remove() { el.removed = true; }, addEventListener(t, f) { el.listeners[t] = f; }, setAttribute(k, v) { el.attrs[k] = v; } };
        return el;
      },
    };
    globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => k } };
  });
  const troopDoc = { id: "seg1", flags: { pf2e: { troop: { id: "oprak-1", linked: false } } } };
  const appFor = (doc) => ({ object: { document: doc } });
  const base = (combat) => ({ getCombat: () => combat, isModuleCombat: () => true });

  it("a GM sees one labelled button on a troop segment, aria-pressed matching the flag", async () => {
    const combat = combatFor();
    const { root, children } = fakeHud();
    handleReshapeHud(appFor(troopDoc), root, { ...base(combat), run: vi.fn() });
    expect(children).toHaveLength(1);
    expect(children[0].attrs["aria-label"]).toBe("PF2EDC.TroopMovement.ReshapeButton");
    expect(children[0].attrs["aria-pressed"]).toBe("false");
    await setReshaping(combat, "oprak-1", true, { isGM: () => true });
    const on = fakeHud();
    handleReshapeHud(appFor(troopDoc), on.root, { ...base(combat), run: vi.fn() });
    expect(on.children[0].attrs["aria-pressed"]).toBe("true");
  });

  it("none for a player, a non-troop token, a missing document, or no module combat", () => {
    const combat = combatFor();
    globalThis.game.user.isGM = false;
    let h = fakeHud();
    handleReshapeHud(appFor(troopDoc), h.root, { ...base(combat), run: vi.fn() });
    expect(h.children).toHaveLength(0);
    globalThis.game.user.isGM = true;
    h = fakeHud();
    handleReshapeHud(appFor({ id: "gob", flags: { pf2e: {} } }), h.root, { ...base(combat), run: vi.fn() });
    handleReshapeHud(appFor(null), h.root, { ...base(combat), run: vi.fn() });
    handleReshapeHud(appFor(troopDoc), h.root, { getCombat: () => null, isModuleCombat: () => true, run: vi.fn() });
    handleReshapeHud(appFor(troopDoc), h.root, { getCombat: () => combat, isModuleCombat: () => false, run: vi.fn() });
    expect(h.children).toHaveLength(0);
  });

  it("removes a stale button before re-adding", () => {
    const combat = combatFor();
    const { root, children } = fakeHud();
    handleReshapeHud(appFor(troopDoc), root, { ...base(combat), run: vi.fn() });
    handleReshapeHud(appFor(troopDoc), root, { ...base(combat), run: vi.fn() });
    expect(children[0].removed).toBe(true);
    expect(children).toHaveLength(2);
  });

  it("a click flips the flag (the opposite of the current value) and the pressed state", async () => {
    const combat = combatFor();
    const { root, children } = fakeHud();
    handleReshapeHud(appFor(troopDoc), root, { ...base(combat), isGM: () => true });
    await children[0].listeners.click({ preventDefault() {} });
    await new Promise((r) => setTimeout(r, 0));
    expect(isReshaping(combat, "oprak-1")).toBe(true);
    expect(children[0].attrs["aria-pressed"]).toBe("true");
    await children[0].listeners.click({ preventDefault() {} });
    await new Promise((r) => setTimeout(r, 0));
    expect(isReshaping(combat, "oprak-1")).toBe(false);
    expect(children[0].attrs["aria-pressed"]).toBe("false");
  });

  it("never throws on a junk element", () => {
    expect(() => handleReshapeHud(undefined, undefined, {})).not.toThrow();
    expect(() => handleReshapeHud(appFor(troopDoc), {}, { ...base(combatFor()) })).not.toThrow();
  });
});

describe("clearReshapeAtTurnEnd", () => {
  const dep = { isActiveGm: () => true, isModuleCombat: () => true };

  it("a turn change clears every reshaping troop; a round change too; the next move follows again", async () => {
    const combat = combatFor();
    await setReshaping(combat, "a", true, { isGM: () => true });
    await setReshaping(combat, "b", true, { isGM: () => true });
    expect(await clearReshapeAtTurnEnd(combat, { turn: 1 }, dep)).toBe(2);
    expect(isReshaping(combat, "a") || isReshaping(combat, "b")).toBe(false);
    await setReshaping(combat, "a", true, { isGM: () => true });
    expect(await clearReshapeAtTurnEnd(combat, { round: 2 }, dep)).toBe(1);
    const w = followWorld(combat);
    await setReshaping(combat, "oprak-1", true, { isGM: () => true });
    await clearReshapeAtTurnEnd(combat, { turn: 2 }, dep);
    expect((await followTroop(w.segs[0], { x: 8 * G, y: 5 * G }, {}, w.deps)).moved).toBe(3);
  });

  it("other combat updates, a non-GM client, a non-module combat and an empty flag clear nothing", async () => {
    const combat = combatFor();
    await setReshaping(combat, "a", true, { isGM: () => true });
    expect(await clearReshapeAtTurnEnd(combat, { active: true }, dep)).toBe(0);
    expect(await clearReshapeAtTurnEnd(combat, { turn: 1 }, { ...dep, isActiveGm: () => false })).toBe(0);
    expect(await clearReshapeAtTurnEnd(combat, { turn: 1 }, { ...dep, isModuleCombat: () => false })).toBe(0);
    expect(isReshaping(combat, "a")).toBe(true);
    const empty = combatFor();
    expect(await clearReshapeAtTurnEnd(empty, { turn: 1 }, dep)).toBe(0);
    expect(empty.unsetFlag).not.toHaveBeenCalled(); // nothing to clear, nothing written
  });

  it("never throws", async () => {
    expect(await clearReshapeAtTurnEnd(undefined, { turn: 1 }, dep)).toBe(0);
    const bad = { getFlag: () => ["a"], unsetFlag: async () => { throw new Error("x"); } };
    expect(await clearReshapeAtTurnEnd(bad, { turn: 1 }, { ...dep, log: { error: vi.fn() } })).toBe(0);
  });
});

describe("registration and the lang key", () => {
  it("registers updateToken, renderTokenHUD and updateCombat", () => {
    const handlers = {};
    registerTroopMovementHooks({ on: (n, f) => { (handlers[n] ??= []).push(f); } }, { isActiveGm: () => true, isModuleCombat: () => true });
    expect(handlers.updateToken).toHaveLength(1);
    expect(handlers.renderTokenHUD).toHaveLength(1);
    expect(handlers.updateCombat).toHaveLength(1);
    expect(() => handlers.renderTokenHUD[0](undefined, undefined)).not.toThrow();
    expect(() => handlers.updateCombat[0](undefined, { turn: 1 })).not.toThrow();
  });

  it("en.json carries PF2EDC.TroopMovement.ReshapeButton, and only en.json", () => {
    const en = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    expect(en["PF2EDC.TroopMovement.ReshapeButton"]).toBe("Reshape troop (no follow)");
  });
});
