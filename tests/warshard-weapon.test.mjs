import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  MODULE_ID,
  WARSHARD_FLAG,
  defaultWarshardWeapon,
  isWarshardWeapon,
  setWarshardWeapon,
  handleWarshardHud,
} from "../scripts/warshard-weapon.mjs";
import { __test__npcSelfRequirementHolds as holds } from "../scripts/dungeon-combat.mjs";

// #1858 Task 3: the warshard weapon's rank formula (mirrors pf2e getWeaponProficiencyRank, minus the
// `definition` regex proficiencies and CONFIG.PF2E.equivalentWeapons) and the GM Token HUD action.

let n = 0;
function weapon({ flag, rank, category = "martial", group = "sword", base = "longsword", held = true, failSet = false, failUnset = false } = {}) {
  const w = {
    id: `w${++n}`,
    type: "weapon",
    name: `W${n}`,
    flags: flag === undefined ? {} : { [MODULE_ID]: { [WARSHARD_FLAG]: flag } },
    system: { category, group, baseItem: base, range: null, usage: { value: "held-in-one-hand" }, equipped: { carryType: held ? "held" : "worn", handsHeld: held ? 1 : 0 } },
  };
  if (rank !== undefined) w.proficiencyRank = rank;
  w.getFlag = (m, k) => w.flags[m]?.[k];
  w.setFlag = vi.fn(async (m, k, v) => {
    if (failSet) throw new Error("set failed");
    w.flags[m] = { ...(w.flags[m] ?? {}), [k]: v };
  });
  w.unsetFlag = vi.fn(async (m, k) => {
    if (failUnset) throw new Error("unset failed");
    if (w.flags[m]) delete w.flags[m][k];
  });
  return w;
}
const attacks = (map) => ({ system: { proficiencies: { attacks: Object.fromEntries(Object.entries(map).map(([k, rank]) => [k, { rank }])) } } });
function actorOf(weapons, { dedication = true, prof = null } = {}) {
  const actor = {
    id: "a1",
    type: "character",
    items: weapons,
    itemTypes: { weapon: weapons, feat: dedication ? [{ slug: "warshard-warrior-dedication" }] : [] },
    ...(prof ? attacks(prof) : {}),
  };
  for (const w of weapons) w.actor = actor;
  return actor;
}

describe("expert rank by pf2e's own formula", () => {
  it("expert via category", () => {
    const w = weapon();
    expect(defaultWarshardWeapon(actorOf([w], { prof: { martial: 2 } }))).toBe(w);
  });
  it("expert via weapon group", () => {
    const w = weapon({ group: "spear" });
    expect(defaultWarshardWeapon(actorOf([w], { prof: { martial: 1, "weapon-group-spear": 3 } }))).toBe(w);
  });
  it("expert via base item", () => {
    const w = weapon({ base: "glaive" });
    expect(defaultWarshardWeapon(actorOf([w], { prof: { martial: 1, "weapon-base-glaive": 2 } }))).toBe(w);
  });
  it("trained only does not qualify; neither does no proficiency data", () => {
    expect(defaultWarshardWeapon(actorOf([weapon()], { prof: { martial: 1, "weapon-group-sword": 1 } }))).toBeNull();
    expect(defaultWarshardWeapon(actorOf([weapon()], { prof: { simple: 3 } }))).toBeNull();
    expect(defaultWarshardWeapon(actorOf([weapon()], { prof: {} }))).toBeNull();
  });
  it("the actor's expert in a different group does not count", () => {
    expect(defaultWarshardWeapon(actorOf([weapon({ group: "sword" })], { prof: { martial: 1, "weapon-group-spear": 2 } }))).toBeNull();
  });
  it("falls back to a numeric weapon.proficiencyRank when there is no actor data", () => {
    const w = weapon({ rank: 2 });
    expect(defaultWarshardWeapon(actorOf([w]))).toBe(w);
  });
});

describe("setWarshardWeapon", () => {
  it("flags the chosen weapon and clears every other, including a stale default", async () => {
    const a = weapon({ flag: true });
    const b = weapon({ flag: "default" });
    const c = weapon();
    const actor = actorOf([a, b, c]);
    await setWarshardWeapon(actor, c);
    expect(c.flags[MODULE_ID][WARSHARD_FLAG]).toBe(true);
    expect(a.flags[MODULE_ID][WARSHARD_FLAG]).toBeUndefined();
    expect(b.flags[MODULE_ID][WARSHARD_FLAG]).toBeUndefined();
    expect([a, b, c].filter((w) => w.getFlag(MODULE_ID, WARSHARD_FLAG) === true)).toHaveLength(1);
  });
  it("a GM choice replaces a default; a default never replaces a GM choice", async () => {
    const d = weapon({ flag: "default", rank: 2 });
    const x = weapon({ rank: 2 });
    const actor = actorOf([d, x]);
    await setWarshardWeapon(actor, x);
    expect(isWarshardWeapon(x, { actor, isAi: false })).toBe(true);
    expect(isWarshardWeapon(d, { actor, isAi: true })).toBe(false);
    expect(defaultWarshardWeapon(actor)).toBeNull();
  });
  it("a failed update leaves the previous flags, logs, and does not throw", async () => {
    const prev = weapon({ flag: true });
    const next = weapon({ failSet: true });
    const actor = actorOf([prev, next]);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(setWarshardWeapon(actor, next)).resolves.toBeUndefined();
    expect(prev.flags[MODULE_ID][WARSHARD_FLAG]).toBe(true);
    expect(next.flags[MODULE_ID]?.[WARSHARD_FLAG]).toBeUndefined();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
  it("a failed clear rolls the chosen weapon back", async () => {
    const prev = weapon({ flag: true, failUnset: true });
    const next = weapon();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await setWarshardWeapon(actorOf([prev, next]), next);
    expect(prev.flags[MODULE_ID][WARSHARD_FLAG]).toBe(true);
    expect(next.flags[MODULE_ID]?.[WARSHARD_FLAG]).toBeUndefined();
    err.mockRestore();
  });
});

describe("handleWarshardHud", () => {
  function fakeHud() {
    const children = [];
    const col = { append: (el) => children.push(el) };
    const root = { querySelector: (sel) => (sel === ".col.right" ? col : sel === 'button[data-action="pf2edc-set-warshard-weapon"]' ? (children.at(-1) ?? null) : null) };
    return { root, children };
  }
  beforeEach(() => {
    globalThis.document = {
      createElement: () => {
        const el = { dataset: {}, listeners: {}, attrs: {}, remove() { el.removed = true; }, addEventListener(t, f) { el.listeners[t] = f; }, setAttribute(k, v) { el.attrs[k] = v; } };
        return el;
      },
    };
  });
  const app = (actor) => ({ object: { document: { actor } } });
  const exp = () => ({ martial: 2 });

  it("adds one button for the Dedication holder on a GM client; click runs the choice; replaces a stale one", () => {
    globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => k } };
    const { root, children } = fakeHud();
    const run = vi.fn();
    const actor = actorOf([weapon()], { prof: exp() });
    handleWarshardHud(app(actor), root, { run });
    expect(children).toHaveLength(1);
    const first = children[0];
    handleWarshardHud(app(actor), root, { run });
    expect(first.removed).toBe(true);
    expect(children).toHaveLength(2);
    children[1].listeners.click({ preventDefault() {} });
    expect(run).toHaveBeenCalledTimes(1);
  });
  it("adds none for a player, a non-holder, or an actor with no expert weapon", () => {
    globalThis.game = { user: { isGM: false }, i18n: { localize: (k) => k } };
    const a = fakeHud();
    handleWarshardHud(app(actorOf([weapon()], { prof: exp() })), a.root, { run: vi.fn() });
    expect(a.children).toHaveLength(0);
    globalThis.game.user.isGM = true;
    const b = fakeHud();
    handleWarshardHud(app(actorOf([weapon()], { prof: exp(), dedication: false })), b.root, { run: vi.fn() });
    expect(b.children).toHaveLength(0);
    const c = fakeHud();
    handleWarshardHud(app(actorOf([weapon()], { prof: { martial: 1 } })), c.root, { run: vi.fn() });
    expect(c.children).toHaveLength(0);
    handleWarshardHud({ object: { document: {} } }, fakeHud().root, { run: vi.fn() });
  });
});

describe("the AI default path through npcSelfRequirementHolds", () => {
  const p = { type: "wieldingWarshardWeapon" };
  const combatFor = (actor, ai) => [{ combatants: [{ actor, getFlag: (m, k) => (ai && m === MODULE_ID && k === "agentControlled" ? true : undefined) }] }];
  it("an AI-controlled Dedication holder's expert wielded weapon counts; a human's does not", () => {
    const w = weapon();
    const actor = actorOf([w], { prof: { martial: 2 } });
    globalThis.game = { combats: combatFor(actor, true) };
    expect(holds(p, actor, [])).toBe(true);
    globalThis.game = { combats: combatFor(actor, false) };
    expect(holds(p, actor, [])).toBe(false);
    globalThis.game = { combats: [] };
    expect(holds(p, actor, [])).toBe(false);
  });
});
