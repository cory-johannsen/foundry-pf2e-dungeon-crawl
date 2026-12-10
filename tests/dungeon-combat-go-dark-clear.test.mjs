// tests/dungeon-combat-go-dark-clear.test.mjs
import { describe, it, expect, vi } from "vitest";
import {
  handleGoDarkRevealTokenMoved,
  handleGoDarkRevealInvisibleEnded,
  handleGoDarkRevealGoDarkToggled,
  clearGoDarkRevealsAtCombatEnd,
} from "../scripts/dungeon-combat.mjs";
import { GO_DARK_REVEAL_FLAG } from "../scripts/go-dark-reveal.mjs";

// #1394: the reveal clears when the wisp leaves its cell or elevation, when
// its Invisible ends (Go Dark toggled off: the Invisible is in-memory only, so
// that arrives as an updateItem on the Go Dark item; a real invisible condition
// item arrives as a deleteItem) and at combat end.

const GRID = 100;
const GM = { isActiveGM: () => true };
const NOT_GM = { isActiveGM: () => false };

function wisp({ flag = { gx: 3, gy: 4, elevation: 0, tokenId: "tok" }, invisible = false, optionOn = true, hidden = true } = {}) {
  const conds = new Set([...(hidden ? ["hidden"] : []), ...(invisible ? ["invisible"] : [])]);
  const flags = flag ? { [GO_DARK_REVEAL_FLAG]: flag } : {};
  const actor = {
    id: "wisp",
    name: "Wisp",
    rollOptions: { all: optionOn ? { "go-dark": true } : {} },
    hasCondition: (s) => conds.has(s),
    decreaseCondition: vi.fn(async (s) => { conds.delete(s); }),
    getFlag: vi.fn((_m, k) => flags[k]),
    unsetFlag: vi.fn(async (_m, k) => { delete flags[k]; }),
    _conds: conds,
    _flags: flags,
  };
  return actor;
}
const tokenDoc = (actor, x, y, elevation = 0, id = "tok") => ({ id, actor, x, y, elevation, parent: { grid: { size: GRID } } });
const cleared = (a) => !(GO_DARK_REVEAL_FLAG in a._flags) && !a._conds.has("hidden");
const untouched = (a) => GO_DARK_REVEAL_FLAG in a._flags && a._conds.has("hidden");

describe("handleGoDarkRevealTokenMoved", () => {
  it("a move to another cell clears the reveal", async () => {
    const a = wisp();
    await handleGoDarkRevealTokenMoved(tokenDoc(a, 400, 400), { x: 400 }, GM);
    expect(cleared(a)).toBe(true);
  });
  it("a move of y only, or an elevation change, clears it", async () => {
    const a = wisp();
    await handleGoDarkRevealTokenMoved(tokenDoc(a, 300, 500), { y: 500 }, GM);
    expect(cleared(a)).toBe(true);
    const b = wisp();
    await handleGoDarkRevealTokenMoved(tokenDoc(b, 300, 400, 10), { elevation: 10 }, GM);
    expect(cleared(b)).toBe(true);
  });
  it("a pixel change inside the same cell does not clear", async () => {
    const a = wisp();
    await handleGoDarkRevealTokenMoved(tokenDoc(a, 304, 396), { x: 304, y: 396 }, GM);
    expect(untouched(a)).toBe(true);
  });
  it("an update without position keys does not clear", async () => {
    const a = wisp();
    await handleGoDarkRevealTokenMoved(tokenDoc(a, 900, 900), { hidden: true, name: "x" }, GM);
    expect(untouched(a)).toBe(true);
  });
  it("a different token of the actor than the flagged one does not clear", async () => {
    const a = wisp();
    await handleGoDarkRevealTokenMoved(tokenDoc(a, 900, 900, 0, "other"), { x: 900 }, GM);
    expect(untouched(a)).toBe(true);
  });
  it("no flag: a foreign Hidden is never removed", async () => {
    const a = wisp({ flag: null });
    await handleGoDarkRevealTokenMoved(tokenDoc(a, 900, 900), { x: 900 }, GM);
    expect(a.decreaseCondition).not.toHaveBeenCalled();
    expect(a._conds.has("hidden")).toBe(true);
  });
  it("non-GM clients do nothing; a null token or a throwing actor never throws", async () => {
    const a = wisp();
    await handleGoDarkRevealTokenMoved(tokenDoc(a, 900, 900), { x: 900 }, NOT_GM);
    expect(untouched(a)).toBe(true);
    await expect(handleGoDarkRevealTokenMoved(null, { x: 1 }, GM)).resolves.not.toThrow();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    a.getFlag = () => { throw new Error("x"); };
    await expect(handleGoDarkRevealTokenMoved(tokenDoc(a, 900, 900), { x: 900 }, GM)).resolves.not.toThrow();
    err.mockRestore();
  });
});

describe("handleGoDarkRevealInvisibleEnded (a real invisible condition item is deleted)", () => {
  const cond = (actor, slug = "invisible") => ({ type: "condition", slug, system: { slug }, parent: actor });
  it("deleting the invisible condition clears the reveal", async () => {
    const a = wisp();
    await handleGoDarkRevealInvisibleEnded(cond(a), GM);
    expect(cleared(a)).toBe(true);
  });
  it("deleting another condition does not", async () => {
    const a = wisp();
    await handleGoDarkRevealInvisibleEnded(cond(a, "frightened"), GM);
    expect(untouched(a)).toBe(true);
  });
  it("another Invisible source still on the actor keeps the reveal", async () => {
    const a = wisp({ invisible: true });
    await handleGoDarkRevealInvisibleEnded(cond(a), GM);
    expect(untouched(a)).toBe(true);
  });
  it("a foreign Hidden (no flag) is never removed; non-GM does nothing", async () => {
    const a = wisp({ flag: null });
    await handleGoDarkRevealInvisibleEnded(cond(a), GM);
    expect(a.decreaseCondition).not.toHaveBeenCalled();
    const b = wisp();
    await handleGoDarkRevealInvisibleEnded(cond(b), NOT_GM);
    expect(untouched(b)).toBe(true);
  });
  it("never throws on a missing parent", async () => {
    await expect(handleGoDarkRevealInvisibleEnded({ type: "condition", slug: "invisible" }, GM)).resolves.not.toThrow();
    await expect(handleGoDarkRevealInvisibleEnded(null, GM)).resolves.not.toThrow();
  });
});

describe("handleGoDarkRevealGoDarkToggled (Go Dark turned off: updateItem on the Go Dark item)", () => {
  const goDark = (actor) => ({ type: "action", name: "Go Dark", parent: actor });
  const rules = { system: { rules: [] } };
  it("the option off and no Invisible left clears the reveal", async () => {
    const a = wisp({ optionOn: false, invisible: false });
    await handleGoDarkRevealGoDarkToggled(goDark(a), rules, GM);
    expect(cleared(a)).toBe(true);
  });
  it("switching to the Hidden suboption (go-dark still on, no Invisible) clears it", async () => {
    const a = wisp({ optionOn: true, invisible: false });
    await handleGoDarkRevealGoDarkToggled(goDark(a), rules, GM);
    expect(cleared(a)).toBe(true);
  });
  it("a Go Dark update while the wisp is still Invisible with the option on keeps the reveal", async () => {
    const a = wisp({ optionOn: true, invisible: true });
    await handleGoDarkRevealGoDarkToggled(goDark(a), rules, GM);
    expect(untouched(a)).toBe(true);
  });
  it("an update without a rules change, another item, a foreign Hidden or a non-GM client does nothing", async () => {
    const a = wisp({ optionOn: false });
    await handleGoDarkRevealGoDarkToggled(goDark(a), { name: "x" }, GM);
    await handleGoDarkRevealGoDarkToggled({ type: "action", name: "Other", parent: a }, rules, GM);
    await handleGoDarkRevealGoDarkToggled(goDark(a), rules, NOT_GM);
    expect(untouched(a)).toBe(true);
    const b = wisp({ flag: null, optionOn: false });
    await handleGoDarkRevealGoDarkToggled(goDark(b), rules, GM);
    expect(b.decreaseCondition).not.toHaveBeenCalled();
  });
  it("also reads a flattened system.rules key and never throws", async () => {
    const a = wisp({ optionOn: false });
    await handleGoDarkRevealGoDarkToggled(goDark(a), { "system.rules": [] }, GM);
    expect(cleared(a)).toBe(true);
    await expect(handleGoDarkRevealGoDarkToggled(null, rules, GM)).resolves.not.toThrow();
  });
});

describe("clearGoDarkRevealsAtCombatEnd", () => {
  const combat = (...actors) => ({ combatants: { contents: actors.map((actor) => ({ actor })) } });
  it("clears every revealed actor in the combat and leaves unflagged ones alone", async () => {
    const a = wisp();
    const b = wisp();
    const foreign = wisp({ flag: null });
    await clearGoDarkRevealsAtCombatEnd(combat(a, b, foreign, null), GM);
    expect(cleared(a)).toBe(true);
    expect(cleared(b)).toBe(true);
    expect(foreign.decreaseCondition).not.toHaveBeenCalled();
    expect(foreign._conds.has("hidden")).toBe(true);
  });
  it("non-GM does nothing; one failing actor does not stop the rest, and nothing throws", async () => {
    const a = wisp();
    await clearGoDarkRevealsAtCombatEnd(combat(a), NOT_GM);
    expect(untouched(a)).toBe(true);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const bad = wisp();
    bad.decreaseCondition = vi.fn(async () => { throw new Error("x"); });
    const ok = wisp();
    await expect(clearGoDarkRevealsAtCombatEnd(combat(bad, ok), GM)).resolves.not.toThrow();
    expect(cleared(ok)).toBe(true);
    await expect(clearGoDarkRevealsAtCombatEnd(null, GM)).resolves.not.toThrow();
    err.mockRestore();
  });
});
