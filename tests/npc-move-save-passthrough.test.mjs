import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { planNpcMove } from "../scripts/dungeon-combat.mjs";
import { validateMoveSaveTable, moveSaveDescriptor, setMoveSaveTable } from "../scripts/npc-move-save.mjs";
import { G, installGlobals, makeCombatant, makeCombat } from "./helpers/feat-execution-fixture.mjs";

// #2380 (dispatcher pins): which move-save rows may move THROUGH creature spaces, by the pack text. RAW: a move may not pass through
// an enemy's space unless the ability grants it. Eight rows grant it: Heavy Stride (Medium and smaller), Ravenous Void (Huge or
// smaller) and, with no size limit in the text, Devour All x2, Choking Swoop, Wailing Dive x2 and Whilring Slice. Awful Approach,
// Burning Rush, Rainbow Flight and Captivating Dance move normally. A move may pass through but must never END in an occupied space.
const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const { entries } = validateMoveSaveTable(read("data/npc-move-save-abilities.json"));
const slice = read("tests/fixtures/npc-move-save-slice.json").entries;
const itemFor = (hash) => { const f = slice.find((s) => s.descriptionHash === hash); return { f, item: Object.assign(structuredClone({ ...f.item, id: "ab1" }), { slug: null }) }; };
const creature = (id, gx, gy, size, cells) => { const c = makeCombatant({ id, gx, gy, disposition: 1 }); c.actor.system.traits.size.value = size; c.token.width = cells; c.token.height = cells; c.token.elevation = 0; return c; };

/** A 4-row board; a hostile of `size` fills `cells` x `cells` squares at (3..), the target stands past it. */
function route(hash, { size, cells, speed = 60, target = [10, 1] }) {
  const { item } = itemFor(hash);
  const mover = makeCombatant({ id: "npc", gx: 1, gy: 1, disposition: -1, action: [item], speed });
  mover.actor.system.movement.speeds = { land: { value: speed }, fly: { value: speed }, swim: { value: speed } };
  const blocker = creature("blocker", 3, 0, size, cells);
  const far = creature("far", target[0], target[1], "med", 1);
  const combat = makeCombat(mover, [blocker, far], { picks: [], width: 16, actionsRemaining: 3, mapIncrement: 0 });
  combat.scene.height = 4 * G;
  combat.turns = [mover, blocker, far];
  const descriptor = moveSaveDescriptor(mover, item);
  return { planned: planNpcMove(combat, mover, descriptor, "approach", far), mover, combat, descriptor };
}
/** Whether the planned walk enters any square of the blocker's footprint (a straight-line walk stops short instead of failing). */
const crosses = (planned, from = 3, size = 4) => planned.ok && planned.walk.waypoint.steps.some((c) => c.gx >= from && c.gx < from + size && c.gy >= 0 && c.gy < size);
const THROUGH_ANY = ["065811d756f270", "07e99fd976c345", "1f0f67de88f90c", "0d209b26a2d71c", "127c2c9f4e39be", "1534de18fa1b40"];
const NORMAL = ["09d97e556897ae", "03b161fa285405", "11c4e9c987dd51", "1d9129a6f0ed47", "1dc8171909e858", "1e062d2879040a", "0bf22660066473", "1cfe8b5b5cbf65"];

beforeEach(() => { installGlobals(); setMoveSaveTable(entries); });
afterEach(() => { setMoveSaveTable(null); vi.restoreAllMocks(); });

describe("the rows that grant pass-through with no size limit", () => {
  it.each(THROUGH_ANY)("%s: a route past a Gargantuan hostile that fills the board's width exists, and it walks through it", (hash) => {
    const { planned } = route(hash, { size: "grg", cells: 4 });
    expect(planned.ok).toBe(true);
    expect(crosses(planned)).toBe(true);
  });
});

describe("the rows that move normally stay blocked by a creature in the way", () => {
  it.each(NORMAL)("%s: a Gargantuan hostile across the board leaves no route", (hash) => {
    expect(crosses(route(hash, { size: "grg", cells: 4 }).planned)).toBe(false);
  });
  it.each(NORMAL)("%s: even a Medium creature blocks a one-wide corridor", (hash) => {
    const { item } = itemFor(hash);
    const mover = makeCombatant({ id: "npc", gx: 1, gy: 0, disposition: -1, action: [item], speed: 60 });
    mover.actor.system.movement.speeds = { land: { value: 60 }, fly: { value: 60 } };
    const mid = creature("mid", 3, 0, "med", 1), far = creature("far", 9, 0, "med", 1);
    const combat = makeCombat(mover, [mid, far], { picks: [], width: 16 });
    combat.scene.height = G;
    combat.turns = [mover, mid, far];
    const planned = planNpcMove(combat, mover, moveSaveDescriptor(mover, item), "approach", far);
    expect(planned.ok ? planned.walk.waypoint.steps.some((c) => c.gx === 3) : false).toBe(false);
  });
});

describe("the size caps", () => {
  it("Heavy Stride: Medium and smaller pass, a Large creature does not", () => {
    expect(crosses(route("0d3f871c774d6f", { size: "med", cells: 1 }).planned, 3, 1)).toBe(true);
    expect(crosses(route("0d3f871c774d6f", { size: "sm", cells: 1 }).planned, 3, 1)).toBe(true);
    expect(crosses(route("0d3f871c774d6f", { size: "lg", cells: 4 }).planned)).toBe(false);
  });
  it("Ravenous Void: Huge and smaller pass, a Gargantuan creature does not", () => {
    expect(crosses(route("0ad9c1e4f5a633", { size: "huge", cells: 3, speed: 60 }).planned, 3, 3)).toBe(true);
    expect(crosses(route("0ad9c1e4f5a633", { size: "grg", cells: 4, speed: 60 }).planned)).toBe(false);
  });
});

describe("a move may pass through creature spaces but must not END in one", () => {
  it("a Heavy Stride whose budget ends exactly on a Medium creature's square does not land on it", () => {
    // a one-wide corridor: the 3-square budget (15 ft) would end on (4,0), where a creature stands, with the target beyond
    const { item } = itemFor("0d3f871c774d6f");
    const mover = makeCombatant({ id: "npc", gx: 1, gy: 0, disposition: -1, action: [item], speed: 15 });
    const mid = creature("mid", 3, 0, "med", 1), end = creature("end", 4, 0, "med", 1), far = creature("far", 9, 0, "med", 1);
    const combat = makeCombat(mover, [mid, end, far], { picks: [], width: 16 });
    combat.scene.height = G;
    combat.turns = [mover, mid, end, far];
    const planned = planNpcMove(combat, mover, moveSaveDescriptor(mover, item), "approach", far);
    const last = planned.ok ? planned.walk.waypoint.steps.at(-1) : null;
    expect(last).not.toEqual({ gx: 4, gy: 0 });
    expect(last).not.toEqual({ gx: 3, gy: 0 });
  });
});
