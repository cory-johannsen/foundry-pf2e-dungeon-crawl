import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { hazardTurn, routineFor, validateRoutineTable } from "../scripts/hazard-turn.mjs";
import { validateMoveStep, rollDirectionRoll, teleportToken } from "../scripts/hazard-routine-move.mjs";
import { validateDegrees } from "../scripts/hazard-routine-save.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #3447 capability D: the `move` step through the real hazardTurn -> runRoutine path.
// Live shapes (hazard-area.mjs, dungeon-follow.mjs, combat-primitives.mjs): the hazard actor is `type: "hazard"` with `system.details.routine` HTML;
// a Combatant carries `token` (a TokenDocument: numeric x/y in pixels, width/height in squares, `update`) and `actor`; `combat.combatants` and
// `scene.walls` / `scene.tokens` are Collections (`.contents`); the module's own flags are read with getFlag(scope, key); a WallDocument has
// `c: [x1,y1,x2,y2]`, `move`, `door`, `ds`. The plain shape ({x1..y2} walls, arrays) is covered in hazard-move.test.mjs.
const savedConst = globalThis.CONST;
beforeAll(() => { globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } }; });
afterAll(() => { globalThis.CONST = savedConst; });

const SPB_TEXT = "<p>(3 actions) pillar routine text</p>";
const hazardActor = (name, routine) => ({ id: `a-${name}`, name, type: "hazard", system: { details: { isComplex: true, routine } } });
const mkToken = (id, x, y, w = 1, h = 1) => ({ id, x, y, width: w, height: h, update: vi.fn() });
const mkHazard = (name, routine, x = 500, y = 500) => {
  const token = mkToken(`tok-${name}`, x, y);
  return { id: "hz", name, actor: hazardActor(name, routine), token, isDefeated: false, getFlag: (scope, key) => (scope === "pf2e-dungeon-crawl" && key === "hazardCombatant" ? true : undefined) };
};
const mkPc = (id, x, y) => ({ id, name: id, actor: { id: `a-${id}`, type: "character", name: id }, token: mkToken(`tok-${id}`, x, y), isDefeated: false, getFlag: () => undefined });
const wall = (x1, y1, x2, y2) => ({ c: [x1, y1, x2, y2], move: 20, door: 0, ds: 0 });
const mkCombat = (combatants, walls = []) => ({ id: "cb", scene: { id: "sc", grid: { size: 100, distance: 5 }, walls: { contents: walls }, tokens: { contents: combatants.map((c) => c.token) }, tiles: { contents: [] } }, combatants: { contents: combatants } });

const moveInPlace = () => vi.fn(async (token, { x, y }) => { token.x = x; token.y = y; });
const row = (name, routine, steps) => ({ name, descriptionHash: descriptionHash(routine), reviewer: "x", fixture: { name, descriptionHash: descriptionHash(routine) }, steps });
const mkDeps = (extra = {}) => ({ trigger: vi.fn(async () => {}), whisper: vi.fn(), post: vi.fn(), gmActive: () => true, endTurn: vi.fn(async () => {}), moveToken: moveInPlace(), rollDirection: () => 3, ...extra });

const SBP_STEPS = [{ action: "trigger", targets: "adjacentCreatures" }, { action: "move", feet: 10, direction: "randomCardinal" }, { action: "trigger", targets: "adjacentCreatures" }];

describe("validateMoveStep and the routine table", () => {
  const good = { action: "move", feet: 10, direction: "randomCardinal" };
  it("accepts a good move step, with and without a path save", () => {
    expect(validateMoveStep(good)).toEqual([]);
    const save = { save: { type: "reflex", dc: 33 }, damage: { formula: "2d10+10", type: "slashing" }, degrees: { criticalSuccess: { damageMultiplier: 0 }, success: { damageMultiplier: 0.5 }, failure: { damageMultiplier: 1 }, criticalFailure: { damageMultiplier: 2 } } };
    expect(validateMoveStep({ action: "move", feet: 30, direction: "towardNearest", saveOnPath: save })).toEqual([]);
  });
  it("rejects a missing or bad feet, an unknown direction and a saveOnPath that fails validateSaveStep", () => {
    expect(validateMoveStep({ action: "move", direction: "randomCardinal" }).join("|")).toMatch(/feet/);
    for (const feet of [0, -5, 7, "10", 2.5]) expect(validateMoveStep({ ...good, feet }).join("|"), String(feet)).toMatch(/feet/);
    expect(validateMoveStep({ ...good, direction: "up" }).join("|")).toMatch(/direction/);
    expect(validateMoveStep({ ...good, saveOnPath: { save: { type: "reflex", dc: 33 } } }).join("|")).toMatch(/saveOnPath/);
    expect(validateMoveStep({ ...good, saveOnPath: "x" }).join("|")).toMatch(/saveOnPath/);
  });
  it("validateRoutineTable carries it: a bad move row is dropped with the step index, the rest load", () => {
    const ok = row("A", "<p>a</p>", [good]);
    const bad = row("B", "<p>b</p>", [{ action: "move", feet: 10, direction: "up" }]);
    const { entries, problems } = validateRoutineTable({ entries: [ok, bad] });
    expect(entries.map((e) => e.name)).toEqual(["A"]);
    expect(problems.join("|")).toMatch(/entries\[1\] \(B\): steps\[0\].*direction/);
  });
});

describe("a degree's riders: persistent damage and a condition increase (Flensing Blades' bleed and Wounded)", () => {
  const base = { criticalSuccess: { damageMultiplier: 0 }, success: { damageMultiplier: 0.5 }, failure: { damageMultiplier: 1 }, criticalFailure: { damageMultiplier: 2 } };
  it("accepts persistent { formula, type } and increaseConditions [slug]; rejects a bad shape", () => {
    expect(validateDegrees({ ...base, failure: { damageMultiplier: 1, persistent: { formula: "1d10", type: "bleed" } }, criticalFailure: { damageMultiplier: 2, persistent: { formula: "1d10", type: "bleed" }, increaseConditions: ["wounded"] } })).toEqual([]);
    expect(validateDegrees({ ...base, failure: { damageMultiplier: 1, persistent: { formula: "1d10" } } }).join("|")).toMatch(/persistent/);
    expect(validateDegrees({ ...base, failure: { damageMultiplier: 1, persistent: { formula: "hello", type: "bleed" } } }).join("|")).toMatch(/persistent/);
    expect(validateDegrees({ ...base, failure: { damageMultiplier: 1, increaseConditions: ["nonsense"] } }).join("|")).toMatch(/increaseConditions/);
    expect(validateDegrees({ ...base, failure: { damageMultiplier: 1, increaseConditions: "wounded" } }).join("|")).toMatch(/increaseConditions/);
  });
});

describe("Spinning Blade Pillar shape: Strike adjacent, move random, Strike adjacent (#3447)", () => {
  it("Strikes who is adjacent BEFORE the move, moves (teleport path, 1d4 roll 3 = south), then Strikes who is adjacent AFTER it", async () => {
    const pillar = mkHazard("Spinning Blade Pillar", SPB_TEXT);
    const before = mkPc("before", 600, 500); // adjacent at (500,500), not at (500,700)
    const after = mkPc("after", 600, 800); // adjacent only once the pillar stands at (500,700)
    const combat = mkCombat([pillar, before, after]);
    const deps = mkDeps({ table: [row("Spinning Blade Pillar", SPB_TEXT, SBP_STEPS)] });
    expect(await hazardTurn(combat, pillar, deps)).toEqual({ ran: true });
    expect(deps.trigger.mock.calls.map((c) => c[1].actor.id)).toEqual(["a-before", "a-after"]);
    expect(deps.moveToken).toHaveBeenCalledTimes(1);
    expect(deps.moveToken.mock.calls[0][1]).toEqual({ x: 500, y: 700 });
    expect(pillar.token).toMatchObject({ x: 500, y: 700 });
    const cards = deps.post.mock.calls.map((c) => c[0]).join("\n");
    expect(cards).toMatch(/1d4/);
    expect(cards).toMatch(/3/);
    expect(cards).toMatch(/south/);
    expect(deps.endTurn).toHaveBeenCalledTimes(1);
    expect(deps.whisper).not.toHaveBeenCalled();
  });
  it("each 1d4 roll heads a different way (1 north, 2 east, 3 south, 4 west) and the card names the direction", async () => {
    for (const [roll, dir, expected] of [[1, "north", { x: 500, y: 300 }], [2, "east", { x: 700, y: 500 }], [3, "south", { x: 500, y: 700 }], [4, "west", { x: 300, y: 500 }]]) {
      const pillar = mkHazard("Spinning Blade Pillar", SPB_TEXT);
      const deps = mkDeps({ rollDirection: () => roll, table: [row("Spinning Blade Pillar", SPB_TEXT, SBP_STEPS)] });
      await hazardTurn(mkCombat([pillar]), pillar, deps);
      expect(pillar.token, dir).toMatchObject(expected);
      expect(deps.post.mock.calls.map((c) => c[0]).join(" "), dir).toContain(dir);
    }
  });
  it("a move stops at a wall (the card still posts and the later Strike round still runs)", async () => {
    const pillar = mkHazard("Spinning Blade Pillar", SPB_TEXT);
    const pc = mkPc("pc", 600, 500);
    const deps = mkDeps({ rollDirection: () => 2, table: [row("Spinning Blade Pillar", SPB_TEXT, SBP_STEPS)] });
    await hazardTurn(mkCombat([pillar, pc], [wall(600, 500, 600, 600)]), pillar, deps); // wall on the east edge at once
    expect(pillar.token).toMatchObject({ x: 500, y: 500 });
    expect(deps.trigger).toHaveBeenCalledTimes(2); // both Strike rounds ran: the pc is adjacent both times
    expect(deps.endTurn).toHaveBeenCalledTimes(1);
    expect(deps.post.mock.calls.map((c) => c[0]).join(" ")).toMatch(/east/);
  });
  it("a move stops before a creature (no overlap) and before another hazard", async () => {
    const pillar = mkHazard("Spinning Blade Pillar", SPB_TEXT);
    const pc = mkPc("pc", 700, 500);
    const deps = mkDeps({ rollDirection: () => 2, table: [row("Spinning Blade Pillar", SPB_TEXT, SBP_STEPS)] });
    await hazardTurn(mkCombat([pillar, pc]), pillar, deps);
    expect(pillar.token).toMatchObject({ x: 600, y: 500 });
    const other = { ...mkHazard("Other Trap", "<p>o</p>", 700, 500), id: "hz2" };
    const p2 = mkHazard("Spinning Blade Pillar", SPB_TEXT);
    await hazardTurn(mkCombat([p2, other]), p2, mkDeps({ rollDirection: () => 2, table: [row("Spinning Blade Pillar", SPB_TEXT, SBP_STEPS)] }));
    expect(p2.token).toMatchObject({ x: 600, y: 500 });
  });
  it("a hazard whose scene has no walls data still moves", async () => {
    const pillar = mkHazard("Spinning Blade Pillar", SPB_TEXT);
    const combat = mkCombat([pillar]);
    delete combat.scene.walls;
    const deps = mkDeps({ rollDirection: () => 2, table: [row("Spinning Blade Pillar", SPB_TEXT, SBP_STEPS)] });
    expect(await hazardTurn(combat, pillar, deps)).toEqual({ ran: true });
    expect(pillar.token.x).toBe(700);
  });
  it("a changed routine text matches no row and stays a GM card (no move)", async () => {
    const pillar = mkHazard("Spinning Blade Pillar", "<p>(3 actions) changed</p>");
    const deps = mkDeps({ table: [row("Spinning Blade Pillar", SPB_TEXT, SBP_STEPS)] });
    expect(await hazardTurn(mkCombat([pillar]), pillar, deps)).toEqual({ ran: false, reason: "gmCard" });
    expect(deps.moveToken).not.toHaveBeenCalled();
  });
  it("with no way to move the token or roll the direction wired, the row stays a GM card", async () => {
    for (const drop of ["moveToken", "rollDirection"]) {
      const pillar = mkHazard("Spinning Blade Pillar", SPB_TEXT);
      const deps = mkDeps({ [drop]: undefined, table: [row("Spinning Blade Pillar", SPB_TEXT, SBP_STEPS)] });
      expect((await hazardTurn(mkCombat([pillar]), pillar, deps)).reason, drop).toBe("gmCard");
      expect(deps.trigger).not.toHaveBeenCalled();
    }
  });
  it("a failing move leaves the token, skips nothing else, and never throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const pillar = mkHazard("Spinning Blade Pillar", SPB_TEXT);
    const pc = mkPc("pc", 600, 500);
    const deps = mkDeps({ moveToken: vi.fn(async () => { throw new Error("no"); }), table: [row("Spinning Blade Pillar", SPB_TEXT, SBP_STEPS)] });
    expect((await hazardTurn(mkCombat([pillar, pc]), pillar, deps)).ran).toBe(true);
    expect(deps.trigger).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});

describe("Flensing Blades shape: three 30 ft moves toward the nearest creature, each with a Reflex DC 33 path save (#3447)", () => {
  const FB_TEXT = "<p>(3 actions) tornado text</p>";
  const degrees = {
    criticalSuccess: { damageMultiplier: 0 },
    success: { damageMultiplier: 0.5 },
    failure: { damageMultiplier: 1, persistent: { formula: "1d10", type: "bleed" } },
    criticalFailure: { damageMultiplier: 2, persistent: { formula: "1d10", type: "bleed" }, increaseConditions: ["wounded"] },
  };
  const fbMove = { action: "move", feet: 30, direction: "towardNearest", saveOnPath: { save: { type: "reflex", dc: 33 }, damage: { formula: "2d10+10", type: "slashing" }, degrees } };
  const FB_STEPS = [fbMove, fbMove, fbMove];
  const mkCore = (outcomeFor = () => "failure") => {
    const calls = { saves: [], damage: [], persistent: [], rolls: 0 };
    return {
      calls,
      core: {
        rollSave: vi.fn(async (_c, target, _i, d) => { calls.saves.push({ id: target.id, d }); return outcomeFor(target.id, calls.saves.length); }),
        applyDegree: vi.fn(async () => "applied"),
        applyBasicSaveDamage: vi.fn(async (roll, scale, target) => { calls.damage.push({ id: target.id, scale }); }), // not-area: a test double, no pf2e damage is applied
        getImmunityUntil: () => 0,
        rollDamage: vi.fn(async () => { calls.rolls += 1; return { total: 25 }; }),
        addPersistent: vi.fn(async (actor, spec) => { calls.persistent.push({ actor: actor.id, spec }); }),
      },
    };
  };
  it("saves only the creatures a move crosses, once per move action, damage rolled once per move; a creature in two moves saves twice", async () => {
    const tornado = mkHazard("Flensing Blades", FB_TEXT);
    const hit = mkPc("hit", 700, 500); // 2 squares east: every sweep along y=500 crosses it
    const clear = mkPc("clear", 500, 100); // never on the path
    const { core, calls } = mkCore();
    const deps = mkDeps({ saveCore: core, table: [row("Flensing Blades", FB_TEXT, FB_STEPS)] });
    expect(await hazardTurn(mkCombat([tornado, hit, clear]), tornado, deps)).toEqual({ ran: true });
    expect(deps.moveToken.mock.calls.map((c) => c[1])).toEqual([{ x: 1100, y: 500 }, { x: 500, y: 500 }, { x: 1100, y: 500 }]);
    expect(calls.saves.map((s) => s.id)).toEqual(["hit", "hit", "hit"]);
    expect(calls.saves[0].d).toMatchObject({ save: "reflex", dc: 33 });
    expect(calls.rolls).toBe(3);
    expect(calls.damage).toEqual([{ id: "hit", scale: "failure" }, { id: "hit", scale: "failure" }, { id: "hit", scale: "failure" }]);
  });
  it("a move that crosses nobody rolls no save and no damage; a creature the move was blocked short of is not crossed", async () => {
    const tornado = mkHazard("Flensing Blades", FB_TEXT);
    const far = mkPc("far", 500, 100);
    const { core, calls } = mkCore();
    const deps = mkDeps({ saveCore: core, table: [row("Flensing Blades", FB_TEXT, [fbMove])] });
    await hazardTurn(mkCombat([tornado, far]), tornado, deps); // heads north, 100px up = 4 squares, the creature at y=100 is 4 squares up: crossed
    expect(calls.saves.map((s) => s.id)).toEqual(["far"]);
    const t2 = mkHazard("Flensing Blades", FB_TEXT);
    const c2 = mkCore();
    const d2 = mkDeps({ saveCore: c2.core, table: [row("Flensing Blades", FB_TEXT, [fbMove])] });
    await hazardTurn(mkCombat([t2, mkPc("walled", 700, 500)], [wall(600, 500, 600, 600)]), t2, d2); // wall at once on the east edge
    expect(d2.moveToken).not.toHaveBeenCalled(); // 0 squares: the token is not written
    expect(t2.token).toMatchObject({ x: 500, y: 500 });
    expect(c2.calls.saves).toEqual([]);
    expect(c2.calls.rolls).toBe(0);
  });
  it("with no creature to head for the move is a no-op that says so, and the turn still ends", async () => {
    const tornado = mkHazard("Flensing Blades", FB_TEXT);
    const { core } = mkCore();
    const deps = mkDeps({ saveCore: core, table: [row("Flensing Blades", FB_TEXT, FB_STEPS)] });
    expect(await hazardTurn(mkCombat([tornado]), tornado, deps)).toEqual({ ran: true });
    expect(deps.moveToken).not.toHaveBeenCalled();
    expect(deps.endTurn).toHaveBeenCalledTimes(1);
  });
  it("the degrees: critical success unaffected, success half, failure full + 1d10 bleed, critical failure double + 1d10 bleed + Wounded +1", async () => {
    const outcomes = { cs: "criticalSuccess", s: "success", f: "failure", cf: "criticalFailure" };
    const tornado = mkHazard("Flensing Blades", FB_TEXT);
    const woundedBy = {};
    // all four stand on the east path (x 700..1000), so one 30 ft sweep crosses them and each saves with its own outcome
    const combatants = [tornado, ...Object.keys(outcomes).map((id, i) => {
      const pc = mkPc(id, 700 + i * 100, 500);
      woundedBy[id] = vi.fn(async () => {});
      pc.actor.increaseCondition = woundedBy[id];
      return pc;
    })];
    const { core, calls } = mkCore((id) => outcomes[id]);
    const deps = mkDeps({ saveCore: core, table: [row("Flensing Blades", FB_TEXT, [fbMove])] });
    await hazardTurn(mkCombat(combatants), tornado, deps);
    expect(calls.saves.map((s) => s.id).sort()).toEqual(["cf", "cs", "f", "s"]);
    expect(Object.fromEntries(calls.damage.map((d) => [d.id, d.scale]))).toEqual({ s: "success", f: "failure", cf: "criticalFailure" });
    expect(calls.persistent.map((p) => p.actor).sort()).toEqual(["a-cf", "a-f"]);
    expect(calls.persistent[0].spec).toEqual({ formula: "1d10", type: "bleed" });
    expect(woundedBy.cf).toHaveBeenCalledTimes(1);
    expect(woundedBy.cf).toHaveBeenCalledWith("wounded");
    for (const id of ["cs", "s", "f"]) expect(woundedBy[id], id).not.toHaveBeenCalled();
  });
});

describe("the defaults the runtime wires: the 1d4 roll and the teleport move", () => {
  it("rollDirectionRoll rolls 1d4, posts it to chat and returns the total", async () => {
    const toMessage = vi.fn(async () => {});
    const saved = globalThis.Roll;
    globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 4; return this; } toMessage = toMessage; };
    try {
      expect(await rollDirectionRoll()).toBe(4);
      expect(toMessage).toHaveBeenCalledTimes(1);
      expect(toMessage.mock.calls[0][0].flavor).toMatch(/Direction/);
    } finally { globalThis.Roll = saved; }
  });
  it("teleportToken updates x and y with the scripted marker (never a wall-constrained update, #141/#87)", async () => {
    const token = { update: vi.fn(async () => {}) };
    await teleportToken(token, { x: 700, y: 900 });
    expect(token.update).toHaveBeenCalledWith({ x: 700, y: 900 }, { pf2edcScripted: true });
  });
  it("hazard-turn-runtime.mjs hands hazardTurn both defaults, and the new modules never import dungeon-combat.mjs (#2388)", () => {
    const src = (f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8");
    expect(src("hazard-turn-runtime.mjs")).toMatch(/rollDirection: rollDirectionRoll,/);
    expect(src("hazard-turn-runtime.mjs")).toMatch(/moveToken: teleportToken,/);
    for (const f of ["hazard-move.mjs", "hazard-routine-move.mjs"]) expect(src(f)).not.toMatch(/^import .*dungeon-combat/m);
    expect(src("hazard-move.mjs").match(/^import .*$/gm)).toEqual(['import { blockedEdgesFromWalls, wallBlocksMovement } from "./pathfinding.mjs";', 'import { footprint, overlaps } from "./placement.mjs";', 'import { troopTokens } from "./troop-segments.mjs"; // #4432']); // #4432: a hazard's path test reads every troop segment token
  });
});

describe("the shipped rows against the pack's own routine text", () => {
  const pack = checkPf2eDataDir();
  const table = JSON.parse(readFileSync(new URL("../data/hazard-routines.json", import.meta.url), "utf8"));
  const { entries } = validateRoutineTable(table);
  const packItem = (name) => JSON.parse(readFileSync(`${pack.packsDir}/hazards/${name.toLowerCase().replace(/ /g, "-")}.json`, "utf8"));
  it.skipIf(!pack.ok)("both rows are hash-pinned to the pack text and found from a live-shaped actor", () => {
    for (const [name, hash] of [["Spinning Blade Pillar", "0bb4f722b9e907"], ["Flensing Blades", "19c1ea7e41e4dd"]]) {
      const item = packItem(name);
      expect(descriptionHash(item.system.details.routine), name).toBe(hash);
      expect(routineFor({ name, type: "hazard", system: { details: { isComplex: true, routine: item.system.details.routine } } }, entries)?.descriptionHash, name).toBe(hash);
    }
  });
  it.skipIf(!pack.ok)("Spinning Blade Pillar: the routine names Strike adjacent, move straight in a random direction (1d4), Strike adjacent, no MAP; the row is exactly that", () => {
    const text = packItem("Spinning Blade Pillar").system.details.routine;
    expect(text).toMatch(/first action to make a spinning blade Strike against each adjacent creature, its second action to move straight in a random direction \(roll \[\[\/gmr 1d4 #Direction\]\]/);
    expect(text).toMatch(/third to make a spinning blade Strike against each adjacent creature\. This trap doesn't take a multiple attack penalty/);
    expect(entries.find((e) => e.name === "Spinning Blade Pillar").steps).toEqual([
      { action: "trigger", targets: "adjacentCreatures" }, { action: "move", feet: 10, direction: "randomCardinal" }, { action: "trigger", targets: "adjacentCreatures" },
    ]);
  });
  it.skipIf(!pack.ok)("Flensing Blades: three 30 ft moves, each saving the creatures in its path (Reflex DC 33, (2d10+10) slashing, the pack's four degrees)", () => {
    const text = packItem("Flensing Blades").system.details.routine;
    expect(text).toMatch(/uses 3 actions to move, traveling up to 30 feet with each action and dealing @Damage\[\(2d10\+10\)\[slashing\]\] damage\. Each creature in its path must attempt a @Check\[reflex\|dc:33\]/);
    const e = entries.find((x) => x.name === "Flensing Blades");
    expect(e.steps).toHaveLength(3);
    for (const s of e.steps) {
      expect(s).toMatchObject({ action: "move", feet: 30, direction: "towardNearest" });
      expect(s.saveOnPath).toMatchObject({ save: { type: "reflex", dc: 33 }, damage: { formula: "2d10+10", type: "slashing" } });
      expect(s.saveOnPath.degrees).toEqual({
        criticalSuccess: { damageMultiplier: 0 },
        success: { damageMultiplier: 0.5 },
        failure: { damageMultiplier: 1, persistent: { formula: "1d10", type: "bleed" } },
        criticalFailure: { damageMultiplier: 2, persistent: { formula: "1d10", type: "bleed" }, increaseConditions: ["wounded"] },
      });
    }
    expect(e.reviewer).toMatch(/Whirling Blades.*GM/);
    expect(e.reviewer).toMatch(/disable.*30 feet.*GM/);
  });
});
