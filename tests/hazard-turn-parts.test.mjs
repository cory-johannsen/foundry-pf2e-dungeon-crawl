import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { hazardTurn, routineFor, validateRoutineTable, routineTargets } from "../scripts/hazard-turn.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { mannequins } from "./helpers/hazard-parts-fixture.mjs";
import { packHazard } from "./helpers/hazard-pack.mjs";

// #3451 Task 2: the `perPart` step through the real hazardTurn -> runRoutine path, with the REAL Malevolent Mannequins row of
// data/hazard-routines.json and the real pack item. Live shape: one hazard actor, three UNLINKED tokens (own synthetic actor, same actor id, own
// HP), module-room tile, ONE Combatant (the anchor, t-b); creatures are combatants with tokens.
const savedConst = globalThis.CONST;
beforeAll(() => { globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } }; });
afterAll(() => { globalThis.CONST = savedConst; });

const TABLE = JSON.parse(readFileSync(new URL("../data/hazard-routines.json", import.meta.url), "utf8"));
const ROW = TABLE.entries.find((e) => e.name === "Malevolent Mannequins");
const PACK_ROUTINE = packHazard("malevolent-mannequins").system.details.routine;

const mkToken = (id, x, y) => ({ id, x, y, width: 1, height: 1, update: vi.fn() });
const mkPc = (id, x, y) => ({ id, name: id, actor: { id: `a-${id}`, type: "character", name: id }, token: mkToken(`tok-${id}`, x, y), isDefeated: false, getFlag: () => undefined });
const hazardCombatant = (anchor) => ({ id: "hz", name: anchor.actor.name, actor: anchor.actor, token: anchor, isDefeated: false, getFlag: (m, k) => (k === "hazardCombatant" ? true : undefined) });
const wall = (x1, y1, x2, y2) => ({ c: [x1, y1, x2, y2], move: 20, door: 0, ds: 0 });
const moveInPlace = () => vi.fn(async (token, { x, y }) => { token.x = x; token.y = y; });
const mkDeps = (extra = {}) => ({ trigger: vi.fn(async () => "success"), whisper: vi.fn(), post: vi.fn(), gmActive: () => true, endTurn: vi.fn(async () => {}), moveToken: moveInPlace(), table: TABLE.entries, ...extra });

/** The three mannequins stand at x = 100 (t-b, the anchor), 300 (t-a), 500 (t-c) on y = 100; one PC 700 px south of each, so each part ends next to its own PC. */
function setup({ fixture = {}, pcs, walls = [] } = {}) {
  const m = mannequins(fixture);
  const people = (pcs ?? [["pc-b", 100, 800], ["pc-a", 300, 800], ["pc-c", 500, 800]]).map(([id, x, y]) => mkPc(id, x, y));
  const anchor = hazardCombatant(m.anchor);
  const combat = { id: "cb", scene: { ...m.scene, walls: { contents: walls } }, combatants: { contents: [anchor, ...people] } };
  return { ...m, anchor: m.anchor, combatant: anchor, people, combat };
}
const triggers = (deps) => deps.trigger.mock.calls.map(([actor, target, d]) => ({ actor, pc: target.actor.id.replace(/^a-/, ""), hazardToken: d.hazardToken.id, variant: d.variant }));

describe("the shipped Malevolent Mannequins row", () => {
  it("is pinned to the real pack text (hash computed, not typed), validates, and is the three-part perPart row", () => {
    expect(ROW).toBeTruthy();
    expect(ROW.descriptionHash).toBe(descriptionHash(PACK_ROUTINE));
    expect(validateRoutineTable(TABLE).problems).toEqual([]);
    expect(ROW.parts).toEqual({ count: 3, name: "Malevolent Mannequin" });
    expect(ROW.steps).toHaveLength(1);
    expect(ROW.steps[0].action).toBe("perPart");
    expect(ROW.steps[0].steps).toEqual([{ action: "move", feet: 50, direction: "towardNearest" }, { action: "trigger", targets: "nearestAdjacentCreature" }, { action: "trigger", targets: "nearestAdjacentCreature" }]);
  });
  it("the numbers come from the pack: 9 actions, 3 per mannequin, Stride 50 feet, two Strikes, own multiple attack penalty", () => {
    const text = PACK_ROUTINE.replace(/<[^>]+>/g, "");
    expect(text).toMatch(/\(9 actions\)/);
    expect(text).toMatch(/three of the haunt's actions/);
    expect(text).toMatch(/Stride up to 50 feet/);
    expect(text).toMatch(/remaining two actions to make clockwork fist Strikes/);
    expect(text).toMatch(/own separate multiple attack penalty/);
  });
  it("a live-shaped actor (a token's synthetic actor) matches the row; a changed text matches none", () => {
    const { tokens } = mannequins();
    expect(routineFor(tokens[0].actor, TABLE.entries)).toBe(ROW);
    const changed = { ...tokens[0].actor, system: { ...tokens[0].actor.system, details: { ...tokens[0].actor.system.details, routine: `${PACK_ROUTINE} Also more.` } } };
    expect(routineFor(changed, TABLE.entries)).toBeNull();
  });
});

describe("three live parts: three Stride-plus-two-Strike sequences from each part's own token", () => {
  it("runs 3 moves and 6 triggers in token order (anchor, then by id), each from that part's own token and its own actor", async () => {
    const s = setup();
    const deps = mkDeps();
    expect(await hazardTurn(s.combat, s.combatant, deps)).toEqual({ ran: true });
    expect(deps.moveToken).toHaveBeenCalledTimes(3);
    expect(deps.moveToken.mock.calls.map((c) => c[0].id)).toEqual(["t-b", "t-a", "t-c"]);
    for (const c of deps.moveToken.mock.calls) expect(c[1]).toMatchObject({ y: 700 }); // the PC is 7 squares south of the part: it stops next to the PC (6 squares, 30 ft, inside the 50 ft Stride)
    expect(triggers(deps).map((t) => [t.hazardToken, t.pc])).toEqual([["t-b", "pc-b"], ["t-b", "pc-b"], ["t-a", "pc-a"], ["t-a", "pc-a"], ["t-c", "pc-c"], ["t-c", "pc-c"]]);
    deps.trigger.mock.calls.forEach(([actor, , d]) => expect(actor).toBe(s.tokens.find((t) => t.id === d.hazardToken.id).actor));
    expect(deps.endTurn).toHaveBeenCalledTimes(1);
    expect(deps.whisper).not.toHaveBeenCalled();
  });
  it("each part's Strikes carry variant 0 then 1, and the next part restarts at 0", async () => {
    const s = setup();
    const deps = mkDeps();
    await hazardTurn(s.combat, s.combatant, deps);
    expect(triggers(deps).map((t) => t.variant)).toEqual([0, 1, 0, 1, 0, 1]);
  });
  it("the card says how many of the parts act and the action budget", async () => {
    const s = setup({ fixture: { hps: [70, 0, 70] } });
    const deps = mkDeps();
    await hazardTurn(s.combat, s.combatant, deps);
    const cards = deps.post.mock.calls.map((c) => c[0]).join("\n");
    expect(cards).toMatch(/2 of 3/);
    expect(cards).toMatch(/6 actions/);
  });
});

describe("lost parts", () => {
  it("two live parts run two sequences (a part at 0 HP on its OWN token actor is skipped)", async () => {
    const s = setup({ fixture: { hps: [70, 0, 70] } });
    const deps = mkDeps();
    await hazardTurn(s.combat, s.combatant, deps);
    expect(deps.moveToken.mock.calls.map((c) => c[0].id)).toEqual(["t-b", "t-c"]);
    expect(triggers(deps).map((t) => t.hazardToken)).toEqual(["t-b", "t-b", "t-c", "t-c"]);
  });
  it("a GM-disabled part (hazardPartDisabled flag) is skipped", async () => {
    const s = setup({ fixture: { flags: [{}, { hazardPartDisabled: true }, {}] } });
    const deps = mkDeps();
    await hazardTurn(s.combat, s.combatant, deps);
    expect(deps.moveToken.mock.calls.map((c) => c[0].id)).toEqual(["t-b", "t-c"]);
    expect(deps.trigger).toHaveBeenCalledTimes(4);
  });
  it("a destroyed and a disabled part leave one sequence; the anchor itself may be the lost one", async () => {
    const s = setup({ fixture: { hps: [0, 70, 70], flags: [{}, {}, { hazardPartDisabled: true }] } });
    const deps = mkDeps();
    expect(await hazardTurn(s.combat, s.combatant, deps)).toEqual({ ran: true });
    expect(deps.moveToken.mock.calls.map((c) => c[0].id)).toEqual(["t-a"]);
    expect(deps.trigger).toHaveBeenCalledTimes(2);
  });
  it("all parts lost: the turn ends with nothing run", async () => {
    const s = setup({ fixture: { hps: [0, 0, 0] } });
    const deps = mkDeps();
    expect(await hazardTurn(s.combat, s.combatant, deps)).toEqual({ ran: true });
    expect(deps.moveToken).not.toHaveBeenCalled();
    expect(deps.trigger).not.toHaveBeenCalled();
  });
});

describe("whole-or-nothing and the GM card", () => {
  it("two tokens when the row says three stay a GM card with nothing applied", async () => {
    const s = setup({ fixture: { n: 2 } });
    const deps = mkDeps();
    const res = await hazardTurn(s.combat, s.combatant, deps);
    expect(res.ran).toBe(false);
    expect(res.reason).toBe("noArea");
    expect(deps.moveToken).not.toHaveBeenCalled();
    expect(deps.trigger).not.toHaveBeenCalled();
    expect(deps.whisper).toHaveBeenCalledTimes(1);
    expect(deps.whisper.mock.calls[0][0]).toMatch(/parts/);
    expect(deps.endTurn).not.toHaveBeenCalled();
  });
  it("a changed routine text matches no row: a GM card, nothing runs", async () => {
    const s = setup();
    for (const t of s.tokens) t.actor.system.details = { ...t.actor.system.details, routine: `${PACK_ROUTINE}<p>changed</p>` };
    const deps = mkDeps();
    expect(await hazardTurn(s.combat, s.combatant, deps)).toEqual({ ran: false, reason: "gmCard" });
    expect(deps.moveToken).not.toHaveBeenCalled();
    expect(deps.trigger).not.toHaveBeenCalled();
  });
  it("with no token writer wired the row stays a GM card (the nested move needs it)", async () => {
    const s = setup();
    const deps = mkDeps({ moveToken: undefined });
    expect((await hazardTurn(s.combat, s.combatant, deps)).reason).toBe("gmCard");
    expect(deps.trigger).not.toHaveBeenCalled();
  });
});

describe("a part's own reach", () => {
  it("a part with no creature in reach still moves and runs no Strikes, without error", async () => {
    const s = setup({ pcs: [["far", 100, 2500]] });
    const deps = mkDeps();
    expect(await hazardTurn(s.combat, s.combatant, deps)).toEqual({ ran: true });
    expect(deps.moveToken).toHaveBeenCalledTimes(3);
    expect(deps.moveToken.mock.calls.map((c) => c[0].id)).toEqual(["t-b", "t-a", "t-c"]);
    expect(deps.trigger).not.toHaveBeenCalled();
  });
  it("a part blocked from Striding by a wall still Strikes the creature next to it", async () => {
    const s = setup({ pcs: [["pc-b", 100, 200], ["pc-a", 300, 800], ["pc-c", 500, 800]], walls: [wall(100, 200, 200, 200)] });
    const deps = mkDeps();
    await hazardTurn(s.combat, s.combatant, deps);
    expect(s.anchor.y).toBe(100); // blocked at once (the PC's square and the wall)
    expect(triggers(deps).filter((t) => t.hazardToken === "t-b").map((t) => [t.pc, t.variant])).toEqual([["pc-b", 0], ["pc-b", 1]]);
  });
  it("a Strike picks ONE creature, the nearest in reach, not every adjacent creature", async () => {
    const s = setup({ pcs: [["near", 100, 200], ["alsoNear", 200, 200], ["pc-a", 300, 800], ["pc-c", 500, 800]] });
    const deps = mkDeps();
    await hazardTurn(s.combat, s.combatant, deps);
    const mine = triggers(deps).filter((t) => t.hazardToken === "t-b");
    expect(mine).toHaveLength(2);
    expect(new Set(mine.map((t) => t.pc)).size).toBe(1);
  });
  it("another part's token blocks a Stride (a part never ends on another hazard token)", async () => {
    const s = setup({ pcs: [["pc", 100, 800]] });
    s.tokens[1].x = 100; s.tokens[1].y = 400; // t-a stands in t-b's way south
    const deps = mkDeps();
    await hazardTurn(s.combat, s.combatant, deps);
    expect(s.anchor.y).toBe(300);
  });
});

describe("validation: the perPart step and the parts field", () => {
  const row = (extra) => ({ ...ROW, ...extra });
  const bad = (r) => validateRoutineTable({ entries: [r] }).problems.join("|");
  it("accepts the shipped row", () => expect(bad(ROW)).toBe(""));
  it("rejects a perPart with no steps or empty steps", () => {
    expect(bad(row({ steps: [{ action: "perPart" }] }))).toMatch(/perPart.*steps/);
    expect(bad(row({ steps: [{ action: "perPart", steps: [] }] }))).toMatch(/perPart.*steps/);
  });
  it("rejects a nested perPart", () => {
    expect(bad(row({ steps: [{ action: "perPart", steps: [{ action: "perPart", steps: ROW.steps[0].steps }] }] }))).toMatch(/nested perPart/);
  });
  it("rejects a parts.count below 1, a non-integer, and a missing name", () => {
    for (const count of [0, -1, 2.5, "3", undefined]) expect(bad(row({ parts: { count, name: "M" } })), String(count)).toMatch(/parts\.count/);
    expect(bad(row({ parts: { count: 3 } }))).toMatch(/parts\.name/);
  });
  it("a perPart step needs the row's parts field, and parts without a perPart step is rejected", () => {
    const { parts, ...noParts } = ROW;
    expect(bad(noParts)).toMatch(/parts/);
    expect(bad(row({ steps: [{ action: "trigger", targets: "adjacentCreatures" }] }))).toMatch(/parts.*perPart/);
  });
  it("validates nested steps with the SAME rules as the top level (a bad move, an unknown trigger target, an unmodelled action)", () => {
    const wrap = (steps) => row({ steps: [{ action: "perPart", steps }] });
    expect(bad(wrap([{ action: "move", feet: 7, direction: "towardNearest" }]))).toMatch(/steps\[0\]: steps\[0\]: .*feet/);
    expect(bad(wrap([{ action: "move", feet: 50, direction: "up" }]))).toMatch(/direction/);
    expect(bad(wrap([{ action: "trigger", targets: "everyone" }]))).toMatch(/steps\[0\]: steps\[0\]: targets/);
    expect(bad(wrap([{ action: "heal", amount: 5 }]))).toMatch(/perPart.*move.*trigger/);
  });
  it("routineTargets: nearestAdjacentCreature is one creature (the nearest by centre, list order on a tie), none when nobody is adjacent", () => {
    const s = setup({ pcs: [["p1", 200, 200], ["p2", 100, 200], ["far", 900, 900]] });
    const targets = routineTargets(s.combat, { ...s.combatant, token: s.anchor }, "nearestAdjacentCreature", {});
    expect(targets.map((c) => c.id)).toEqual(["p2"]);
    expect(routineTargets(setup({ pcs: [["far", 900, 900]] }).combat, s.combatant, "nearestAdjacentCreature", {})).toEqual([]);
  });
});

// #3581 Task 2: the towardDesignated move direction (a perPart move toward the part's ONE designated creature).
describe("towardDesignated move (#3581)", () => {
  const mv = { action: "move", feet: 200, direction: "towardDesignated" };
  const cr = (id, x, y) => ({ id, name: id, actor: { id: `a-${id}` }, token: mkToken(`tok-${id}`, x, y), isDefeated: false });
  const run = async (designated, creatures, token = mkToken("part", 0, 0)) => {
    const { runMoveStep } = await import("../scripts/hazard-routine-move.mjs");
    const deps = { moveToken: moveInPlace(), post: vi.fn(), designated, creatures };
    const part = { id: "hz", name: "Cloud 1", actor: { id: "x" }, token, isDefeated: false };
    const n = await runMoveStep({ scene: { grid: { size: 100 }, walls: { contents: [] }, tokens: { contents: [] } }, combatants: { contents: [] } }, part, mv, deps);
    return { n, deps, token };
  };
  it("heads for the designated creature, not the nearer one, and stops beside it", async () => {
    const near = cr("near", 0, 300);
    const far = cr("far", 1000, 0);
    const { n, deps, token } = await run(far, [near, far]);
    expect(n).toBe(1);
    expect(deps.moveToken).toHaveBeenCalledTimes(1);
    expect(token.x).toBe(900); // east, next to the designated creature, 9 squares (45 ft) inside the 200 ft
    expect(token.y).toBe(0);
  });
  it("moves at most the step's feet (200 ft = 40 squares)", async () => {
    const far = cr("far", 8000, 0);
    const { token } = await run(far, [far]);
    expect(token.x).toBe(4000);
  });
  it("an unaligned designated creature is walked to square by square, not past it, and the card reports the feet moved (#3581)", async () => {
    const tgt = cr("tg", 1400, 800);
    const { n, deps, token } = await run(tgt, [tgt], mkToken("part", 600, 600));
    expect(n).toBe(1);
    expect(Math.max(Math.abs(token.x - 1400), Math.abs(token.y - 800))).toBe(100);
    expect(token.x).toBeLessThanOrEqual(1300);
    expect(deps.post.mock.calls[0][0]).toMatch(/heads toward its designated creature and moves 40 ft\./);
  });
  it("no designated creature posts the existing 'no creature to head for' line and does not move", async () => {
    const { n, deps } = await run(null, [cr("pc", 500, 0)]);
    expect(n).toBe(0);
    expect(deps.moveToken).not.toHaveBeenCalled();
    expect(deps.post.mock.calls[0][0]).toMatch(/no creature to head for/);
  });
  it("a designated creature on the part's own centre is unreachable: the same line", async () => {
    const { n, deps } = await run(cr("on", 0, 0), []);
    expect(n).toBe(0);
    expect(deps.post.mock.calls[0][0]).toMatch(/no creature to head for/);
  });
});
