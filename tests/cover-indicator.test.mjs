import { describe, it, expect, vi, afterEach } from "vitest";
import {
  selectCoverBadges,
  createCoverIndicator,
  badgeSpec,
  COVER_BADGE_CAP,
  registerCoverIndicator,
} from "../scripts/cover-indicator.mjs";

// #1441. The cover indicator is a purely visual, client-side badge; every
// number comes from the shared calculator (`compute`), stubbed here.

// disposition -1 = hostile (force "default"), others = party.
const comb = (id, disposition, extra = {}) => ({
  id: `c-${id}`,
  isDefeated: false,
  token: { id, disposition, getFlag: () => undefined },
  ...extra,
});
const ent = (id, gx, gy, disposition = -1, extra = {}) => ({
  id, gx, gy, combatant: comb(id, disposition, extra), placeable: { id },
});
const combat = { getFlag: () => undefined };
const visible = () => true;
const levels = (m) => Object.fromEntries([...m].map(([k, v]) => [k, v.level]));

describe("selectCoverBadges, in combat", () => {
  const attacker = ent("pc", 0, 0, 1);
  const compute = vi.fn((_a, t) => ({ level: t.id.startsWith("g") ? "greater" : "lesser", bonus: t.id.startsWith("g") ? 4 : 1 }));

  it("badges hostile visible tokens only, measured from the current combatant", () => {
    const tokens = [attacker, ent("orc", 3, 0, -1), ent("ally", 1, 0, 1), ent("imp", 2, 0, -1)];
    const m = selectCoverBadges({ mode: "combat", combat, attackerToken: attacker, tokens, canSee: visible, compute });
    expect(levels(m)).toEqual({ orc: "lesser", imp: "lesser" });
  });

  it("allies of the attacker show nothing, even with cover", () => {
    const m = selectCoverBadges({ mode: "combat", combat, attackerToken: attacker, tokens: [attacker, ent("ally", 2, 0, 1)], canSee: visible, compute });
    expect(m.size).toBe(0);
  });

  it("a hostile current combatant badges the party instead", () => {
    const orc = ent("orc", 0, 0, -1);
    const m = selectCoverBadges({ mode: "combat", combat, attackerToken: orc, tokens: [orc, ent("pc", 2, 0, 1)], canSee: visible, compute });
    expect(Object.keys(levels(m))).toEqual(["pc"]);
  });

  it("excludes defeated and tokens the user cannot see", () => {
    const tokens = [attacker, ent("dead", 1, 0, -1, { isDefeated: true }), ent("hid", 2, 0, -1), ent("ok", 3, 0, -1)];
    const m = selectCoverBadges({ mode: "combat", combat, attackerToken: attacker, tokens, canSee: (t) => t.id !== "hid", compute });
    expect(Object.keys(levels(m))).toEqual(["ok"]);
  });

  it("level none shows nothing; noLineOfEffect shows", () => {
    const c = (_a, t) => (t.id === "n" ? { level: "none", bonus: 0 } : { level: "noLineOfEffect", bonus: 0 });
    const m = selectCoverBadges({ mode: "combat", combat, attackerToken: attacker, tokens: [attacker, ent("n", 1, 0), ent("w", 2, 0)], canSee: visible, compute: c });
    expect(levels(m)).toEqual({ w: "noLineOfEffect" });
  });

  it("caps at COVER_BADGE_CAP, nearest first, id tie-break", () => {
    expect(COVER_BADGE_CAP).toBe(40);
    const tokens = [attacker];
    for (let i = 0; i < 50; i += 1) tokens.push(ent(`t${String(i).padStart(2, "0")}`, 1 + i, 0));
    const m = selectCoverBadges({ mode: "combat", combat, attackerToken: attacker, tokens, canSee: visible, compute: () => ({ level: "lesser", bonus: 1 }) });
    expect(m.size).toBe(40);
    expect(m.has("t00")).toBe(true);
    expect(m.has("t39")).toBe(true);
    expect(m.has("t40")).toBe(false);
    const tie = selectCoverBadges({ mode: "combat", combat, attackerToken: attacker, tokens: [attacker, ent("b", 1, 0), ent("a", 0, 1), ent("c", 1, 1)], canSee: visible, compute: () => ({ level: "lesser", bonus: 1 }), cap: 2 });
    expect([...tie.keys()]).toEqual(["a", "b"]);
  });

  it("skips a token whose compute throws and reports once", () => {
    const onError = vi.fn();
    const c = (_a, t) => { if (t.id === "bad" || t.id === "bad2") throw new Error("x"); return { level: "lesser", bonus: 1 }; };
    const m = selectCoverBadges({ mode: "combat", combat, attackerToken: attacker, tokens: [attacker, ent("bad", 1, 0), ent("bad2", 2, 0), ent("ok", 3, 0)], canSee: visible, compute: c, onError });
    expect(Object.keys(levels(m))).toEqual(["ok"]);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("no attacker -> no badges", () => {
    expect(selectCoverBadges({ mode: "combat", combat, attackerToken: null, tokens: [ent("a", 1, 0)], canSee: visible, compute }).size).toBe(0);
  });
});

describe("selectCoverBadges, out of combat", () => {
  const sel = ent("sel", 0, 0, 1);
  const compute = () => ({ level: "standard", bonus: 2 });
  const tokens = [sel, ent("a", 2, 0, 1), ent("b", 3, 0, -1), ent("c", 4, 0, -1)];

  it("only hovered or targeted tokens, from the selected token (allies too)", () => {
    const m = selectCoverBadges({ mode: "explore", combat: null, attackerToken: sel, tokens, hoveredIds: ["a"], targetedIds: ["c"], canSee: visible, compute });
    expect(Object.keys(levels(m)).sort()).toEqual(["a", "c"]);
  });

  it("no selection -> no badges; nothing hovered/targeted -> none (clears)", () => {
    expect(selectCoverBadges({ mode: "explore", combat: null, attackerToken: null, tokens, hoveredIds: ["a"], targetedIds: [], canSee: visible, compute }).size).toBe(0);
    expect(selectCoverBadges({ mode: "explore", combat: null, attackerToken: sel, tokens, hoveredIds: [], targetedIds: [], canSee: visible, compute }).size).toBe(0);
  });

  it("never badges the selected token itself or an unseen token", () => {
    const m = selectCoverBadges({ mode: "explore", combat: null, attackerToken: sel, tokens, hoveredIds: ["sel", "b"], targetedIds: [], canSee: (t) => t.id !== "b", compute });
    expect(m.size).toBe(0);
  });
});

describe("badgeSpec", () => {
  it("maps each level to a distinct glyph/color/label", () => {
    const l = badgeSpec("lesser"), s = badgeSpec("standard"), g = badgeSpec("greater"), n = badgeSpec("noLineOfEffect");
    expect(l).toMatchObject({ glyph: "shieldHalf", label: "+1" });
    expect(s).toMatchObject({ glyph: "shieldHalf", label: "+2" });
    expect(g).toMatchObject({ glyph: "shieldSolid", label: "+4" });
    expect(n).toMatchObject({ glyph: "noLine", label: "" });
    expect(l.color).toBe(s.color);
    expect(g.color).not.toBe(s.color);
    expect(badgeSpec("none")).toBeNull();
    expect(badgeSpec("bogus")).toBeNull();
  });
});

describe("createCoverIndicator manager", () => {
  function make(over = {}) {
    const attacker = ent("pc", 0, 0, 1);
    const state = { mode: "combat", tokens: [attacker, ent("orc", 2, 0)], level: "lesser", ...over };
    const made = [];
    const deps = {
      getMode: () => state.mode,
      getCombat: () => combat,
      getAttacker: () => attacker,
      getEntries: () => state.tokens,
      getHovered: () => [],
      getTargeted: () => [],
      canSee: visible,
      compute: () => ({ level: state.level, bonus: { none: 0, lesser: 1, standard: 2, greater: 4, noLineOfEffect: 0 }[state.level] }),
      createBadge: vi.fn((placeable, info) => {
        const b = { placeable, info, destroyed: false, attached: true, destroy() { this.destroyed = true; }, isAttached() { return this.attached; } };
        made.push(b);
        return b;
      }),
      defer: vi.fn((fn) => fn()),
      onError: vi.fn(),
    };
    return { ind: createCoverIndicator(deps), deps, state, made };
  }

  it("creates, keeps, replaces on level change, and destroys as the selection changes", () => {
    const { ind, state, made } = make();
    ind.refresh();
    expect(ind.badgeCount()).toBe(1);
    expect(made).toHaveLength(1);
    ind.refresh();
    expect(made).toHaveLength(1); // unchanged -> kept
    state.level = "greater";
    ind.refresh();
    expect(made).toHaveLength(2);
    expect(made[0].destroyed).toBe(true);
    state.level = "none";
    ind.refresh();
    expect(ind.badgeCount()).toBe(0);
    expect(made[1].destroyed).toBe(true);
  });

  it("renders the no-line-of-effect badge", () => {
    const { ind, made } = make({ level: "noLineOfEffect" });
    ind.refresh();
    expect(made[0].info.level).toBe("noLineOfEffect");
  });

  it("recreates a detached badge", () => {
    const { ind, made } = make();
    ind.refresh();
    made[0].attached = false;
    ind.refresh();
    expect(made).toHaveLength(2);
    expect(made[0].destroyed).toBe(true);
  });

  it("clears badges for tokens that left the scene", () => {
    const { ind, state, made } = make();
    ind.refresh();
    state.tokens = [state.tokens[0]];
    ind.refresh();
    expect(ind.badgeCount()).toBe(0);
    expect(made[0].destroyed).toBe(true);
  });

  it("clear() and a null mode (combat ended) remove every badge", () => {
    const { ind, state, made } = make();
    ind.refresh();
    state.mode = null;
    ind.refresh();
    expect(ind.badgeCount()).toBe(0);
    expect(made[0].destroyed).toBe(true);
    state.mode = "combat";
    ind.refresh();
    expect(ind.badgeCount()).toBe(1);
    ind.clear();
    expect(ind.badgeCount()).toBe(0);
  });

  it("schedule() coalesces and swallows errors through onError", () => {
    let queued = [];
    const { ind, deps, state } = make();
    deps.defer = vi.fn((fn) => queued.push(fn));
    // rebuild an indicator with the queued defer
    const ind2 = createCoverIndicator({ ...deps, getEntries: () => { throw new Error("boom"); } });
    ind2.schedule(); ind2.schedule(); ind2.schedule();
    expect(queued).toHaveLength(1);
    queued[0]();
    expect(deps.onError).toHaveBeenCalledTimes(1);
    queued = [];
    ind2.schedule();
    expect(queued).toHaveLength(1); // re-armed
    void ind; void state;
  });
});

describe("registerCoverIndicator hooks", () => {
  const saved = {};
  afterEach(() => {
    vi.useRealTimers();
    for (const k of ["Hooks", "canvas", "game"]) {
      if (saved[k] === undefined) delete globalThis[k];
      else globalThis[k] = saved[k];
    }
  });
  it("registers every refresh trigger and clears on combat end", () => {
    for (const k of ["Hooks", "canvas", "game"]) saved[k] = globalThis[k];
    const hooks = {};
    globalThis.Hooks = { on: vi.fn((n, fn) => { (hooks[n] ??= []).push(fn); }) };
    globalThis.canvas = { scene: { id: "s1" }, tokens: { placeables: [], controlled: [] } };
    globalThis.game = { combat: null, user: { targets: new Set() } };
    registerCoverIndicator();
    for (const name of [
      "updateToken", "refreshToken", "updateCombat", "updateCombatant", "createCombatant",
      "deleteCombatant", "createItem", "deleteItem", "updateItem", "updateActor", "hoverToken",
      "targetToken", "controlToken", "canvasReady", "deleteCombat", "canvasTearDown",
    ])
      expect(hooks[name]?.length, name).toBeGreaterThan(0);
  });
});
