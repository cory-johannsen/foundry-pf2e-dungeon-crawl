import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { explainCombatantAbilityGates, nearestEnemyGap, trampleGateReasons } from "../scripts/npc-ability-gates.mjs";
import { computeNpcMoveEntries } from "../scripts/dungeon-combat.mjs";
import { validateMoveSaveTable, setMoveSaveTable } from "../scripts/npc-move-save.mjs";
import { validateDiveTable, setDiveTable } from "../scripts/npc-powerful-dive.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

// #3676 (Refs #2809, #2380, #2970): the gate printout explains why a `moveSave` move ability is not offered. Task 1: the carrier is the Kongamato's real
// Wailing Dive (pathfinder-bestiary-3/kongamato.json, 2 actions, Fly, reviewed row `move-save|wailing-dive|kongamato`, set "path", Will DC 30). Live shapes
// (read from the sources, no live call): `descriptor.plan.moveSave = { entry }` (npc-move-save.mjs moveSaveDescriptor); `planNpcMove` returns
// `{ ok, walk: { start, waypoint: { steps } } }` with `{ gx, gy }` cells or `{ ok: false, reason }` (combat-leaves-4.mjs); enemies are Combatant documents with
// a `token` carrying x/y px and width/height squares; the grid is `scene.grid.size` px and `.distance` ft. Fixtures use that shape and the real pack item.
const data = checkPf2eDataDir();
const { entries: DIVE_TABLE } = validateDiveTable(JSON.parse(readFileSync(new URL("../data/npc-powerful-dive.json", import.meta.url), "utf8")));
const readJson = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const { entries: MOVE_SAVE } = validateMoveSaveTable(readJson("data/npc-move-save-abilities.json"));

function packItem(rel, name) {
  const actor = JSON.parse(readFileSync(`${data.packsDir}/${rel}`, "utf8"));
  const raw = structuredClone(actor.items.find((i) => i.name === name));
  return { id: `i-${raw._id}`, name: raw.name, slug: raw.system.slug ?? null, type: raw.type, system: raw.system };
}
const wailingDive = () => packItem("pathfinder-bestiary-3/kongamato.json", "Wailing Dive");

function board({ items, allies = [], foes = [{ id: "pc1", gx: 2, gy: 0 }], elevation = 0, foeElevation = 0, viewed = "s", actionsRemaining = 3, speeds = null, size = null } = {}) {
  const claw = makeStrike(makeWeapon({ id: "claw-w", slug: "claw" }));
  const me = makeCombatant({ id: "me", gx: 0, gy: 0, disposition: -1, action: items.filter((i) => i.type === "action"), actions: [claw] });
  me.actor.items = items;
  me.actor.itemTypes.feat = items.filter((i) => i.type === "feat");
  me.token.elevation = elevation;
  if (speeds) Object.assign(me.actor.system.movement.speeds, speeds);
  if (size) me.actor.system.traits.size.value = size;
  const others = foes.map((f) => {
    const c = makeCombatant({ id: f.id, gx: f.gx, gy: f.gy, disposition: 1, type: "character" });
    c.token.elevation = f.elevation ?? foeElevation;
    c.actor.conditions = [];
    c.actor.isImmuneTo = f.immune ? vi.fn(() => true) : vi.fn(() => false);
    return c;
  });
  for (const a of allies) {
    const c = makeCombatant({ id: a.id, gx: a.gx, gy: a.gy, disposition: -1 });
    c.actor.conditions = [];
    c.actor.isImmuneTo = vi.fn(() => false);
    if (a.name) { c.name = a.name; c.actor.name = a.name; }
    others.push(c);
  }
  const combat = makeCombat(me, others, { picks: null, actionsRemaining, width: 24 });
  combat.combatants = Object.assign([me, ...others], { get: (id) => [me, ...others].find((c) => c.id === id) });
  combat.scene.createEmbeddedDocuments = vi.fn(async (_t, d) => d.map((x, i) => ({ id: `t${i}`, ...x })));
  combat.scene.deleteEmbeddedDocuments = vi.fn(async () => {});
  combat.scene.tokens = [];
  combat.turns = combat.combatants;
  globalThis.game.scenes = { viewed: { id: viewed } };
  globalThis.game.combat = combat;
  globalThis.canvas = { templates: { get: (id) => { const i = Number(id.slice(1)); const r = combat.scene.createEmbeddedDocuments.mock.calls.flatMap((c) => c[1])[i]; return { shape: { contains: (dx, dy) => Math.hypot(dx, dy) <= (r.distance / 5) * G - 1 } }; } } };
  return { combat, me, others };
}

const explain = async (b, opts) => explainCombatantAbilityGates(b.combat, b.me, opts);
const row = async (b, opts) => (await explain(b, opts)).find((x) => x.ability === "Wailing Dive" && x.vocabulary === "npcMove");
const gateOf = (r, prefix) => r.reasons.filter((x) => x.startsWith(`${prefix}:`));
const offeredByTheRealOffer = (b, actions = 3) => computeNpcMoveEntries(b.combat, b.me, b.combat.combatants.filter((c) => c.id !== "me" && c.token.disposition === 1), actions).some((e) => e.name === "Wailing Dive");

beforeEach(() => {
  installGlobals();
  setMoveSaveTable(MOVE_SAVE);
  setDiveTable(DIVE_TABLE);
});
afterEach(() => {
  setMoveSaveTable(null);
  setDiveTable(null);
  vi.restoreAllMocks();
});
const boardOf = (foes, extra = {}) => board({ items: [wailingDive()], speeds: { fly: { value: 130 } }, foes, ...extra });

describe("the move path-hit gate in the printout (#3676)", () => {
  it.skipIf(data.missing)("an enemy on the way: the real offer holds Wailing Dive and the printout says offered with no reasons (parity)", async () => {
    requirePf2eDataDir();
    const b = boardOf([{ id: "mid", gx: 4, gy: 0 }, { id: "far", gx: 12, gy: 0 }]);
    expect(offeredByTheRealOffer(b)).toBe(true);
    expect(await row(b)).toMatchObject({ offered: true, reasons: [] });
  });
  it.skipIf(data.missing)("no enemy near the path: not offered by the real offer, and the printout names the path-hit gate, the nearest enemy and the gap, never `unexplained`", async () => {
    requirePf2eDataDir();
    const b = boardOf([{ id: "far", gx: 12, gy: 2 }]);
    expect(offeredByTheRealOffer(b)).toBe(false);
    const r = await row(b);
    expect(r.offered).toBe(false);
    expect(gateOf(r, "path-hit").some((l) => /^path-hit: approach vs far: the planned path \(\d+ squares\) catches no enemy within 0 ft of its squares; nearest enemy: far, \d+ squares beyond the path's reach$/.test(l))).toBe(true);
    expect(gateOf(r, "path-hit").at(-1)).toBe("path-hit: no posture and target pair has a route that catches an enemy");
    expect(gateOf(r, "unexplained")).toEqual([]);
  });
  it.skipIf(data.missing)("no enemy on the scene: the hint says so and nothing throws", async () => {
    requirePf2eDataDir();
    const r = await row(boardOf([]));
    expect(r.offered).toBe(false);
    expect(gateOf(r, "path-hit")).toEqual(["path-hit: no posture and target pair has a route that catches an enemy"]);
    expect(gateOf(r, "unexplained")).toEqual([]);
  });
  it.skipIf(data.missing)("an unroutable pair prints plan: with the planner's reason", async () => {
    requirePf2eDataDir();
    const b = boardOf([{ id: "far", gx: 12, gy: 6 }]); // below the scene's last row: the planner finds no route to it
    expect(offeredByTheRealOffer(b)).toBe(false);
    const r = await row(b);
    expect(r.offered).toBe(false);
    expect(gateOf(r, "plan")).toEqual(["plan: approach vs far: no-route", "plan: retreat vs far: no-route"]);
    expect(gateOf(r, "unexplained")).toEqual([]);
  });
  it.skipIf(data.missing)("more than 6 failing pairs print 6 pair lines then (+N more), then the summary", async () => {
    requirePf2eDataDir();
    const foes = [[8, 4], [12, 7], [16, 4], [20, 7]].map(([gx, gy], i) => ({ id: `f${i}`, gx, gy }));
    const r = await row(boardOf(foes, {}));
    expect(r.reasons.filter((l) => / vs f\d+: /.test(l))).toHaveLength(6); // plan: and path-hit: pair lines together
    expect(r.reasons.at(-2)).toBe("(+2 more)");
    expect(r.reasons.at(-1)).toBe("path-hit: no posture and target pair has a route that catches an enemy");
  });
  it.skipIf(data.missing)("parity: over several boards the printout lists a pair line exactly when the real offer does not hold Wailing Dive", async () => {
    requirePf2eDataDir();
    const boards = [
      [{ id: "mid", gx: 4, gy: 0 }, { id: "far", gx: 12, gy: 0 }],
      [{ id: "far", gx: 12, gy: 2 }],
      [{ id: "a", gx: 3, gy: 0 }],
      [{ id: "a", gx: 6, gy: 1 }, { id: "b", gx: 9, gy: 3 }],
      [{ id: "far", gx: 12, gy: 6 }],
      [],
    ];
    for (const foes of boards) {
      const b = boardOf(foes);
      const r = await row(b);
      expect(r.offered, JSON.stringify(foes)).toBe(offeredByTheRealOffer(b));
      expect(r.reasons.some((l) => l.startsWith("path-hit:") || l.startsWith("plan:")), JSON.stringify(foes)).toBe(!r.offered);
    }
  });
  it.skipIf(data.missing)("a pair whose path DOES catch an enemy gets no pair line even when another gate (frequency) drops the ability", async () => {
    requirePf2eDataDir();
    const item = wailingDive();
    item.system.frequency = { max: 1, per: "day", value: 0 }; // live shape: the derived value is 0, no uses left
    const b = board({ items: [item], speeds: { fly: { value: 130 } }, foes: [{ id: "mid", gx: 4, gy: 0 }, { id: "far", gx: 12, gy: 0 }] });
    const r = await row(b);
    expect(r.offered).toBe(false);
    expect(gateOf(r, "frequency")).toHaveLength(1);
    expect(r.reasons.some((l) => /^path-hit: approach vs far:/.test(l))).toBe(false); // that route catches "mid"
    expect(r.reasons.at(-1)).not.toBe("path-hit: no posture and target pair has a route that catches an enemy");
  });
  it.skipIf(data.missing)("a plan that is not a moveSave prints no path-hit line (Powerful Dive, the dive gate as before)", async () => {
    requirePf2eDataDir();
    const dive = packItem("pathfinder-monster-core/wyvern.json", "Powerful Dive");
    const b = board({ items: [dive], elevation: 10, speeds: { fly: { value: 60 } }, size: "lg", foes: [{ id: "pc1", gx: 2, gy: 0 }] });
    const r = (await explain(b)).find((x) => x.ability === "Powerful Dive" && x.vocabulary === "npcMove");
    expect(r.offered).toBe(false);
    expect(r.reasons.filter((l) => l.startsWith("path-hit:"))).toEqual([]);
  });
});

describe("nearestEnemyGap", () => {
  const G = 100;
  const enemy = (name, gx, gy, size = 1) => ({ name, token: { x: gx * G, y: gy * G, width: size, height: size } });
  const mover = { x: 0, y: 0, width: 1, height: 1 };
  it("is the smallest footprint-aware Chebyshev gap in squares between any path square and an enemy, minus the reach, floored at 0", () => {
    const path = [{ gx: 0, gy: 0 }, { gx: 1, gy: 0 }, { gx: 2, gy: 0 }];
    expect(nearestEnemyGap(path, [enemy("a", 6, 0), enemy("b", 2, 3)], G, 0, mover)).toEqual({ name: "b", squares: 3 });
    expect(nearestEnemyGap(path, [enemy("a", 6, 0)], G, 1, mover)).toEqual({ name: "a", squares: 3 });
    expect(nearestEnemyGap(path, [enemy("a", 3, 0)], G, 3, mover)).toEqual({ name: "a", squares: 0 });
  });
  it("counts a 2x2 enemy by its whole footprint", () => {
    const path = [{ gx: 0, gy: 0 }];
    expect(nearestEnemyGap(path, [enemy("big", 5, 0, 2)], G, 0, mover)).toEqual({ name: "big", squares: 5 });
    expect(nearestEnemyGap(path, [enemy("big", 5, 0, 2), enemy("small", 6, 0)], G, 0, mover)).toEqual({ name: "big", squares: 5 });
    expect(nearestEnemyGap([{ gx: 8, gy: 0 }], [enemy("big", 5, 0, 2)], G, 0, mover)).toEqual({ name: "big", squares: 2 });
  });
  it("#4459: a troop is measured to its NEAREST segment, not the lead token alone (live shape: tokens = [lead, lead, other], the segments share the base actor id)", () => {
    const seg = (id, gx) => ({ id, x: gx * G, y: 0, width: 2, height: 2 });
    const lead = seg("t-lead", 10);
    const near = seg("t-near", 12);
    const troop = { id: "cb-troop", name: "Squad", actor: { type: "npc", system: { traits: { value: ["troop"] } } }, token: lead, tokens: [lead, lead, near] };
    const augur = { x: 0, y: 0, width: 0.5, height: 0.5 };
    // the route ends at col 13, inside the near segment (cols 12-13): the gap is 0, not the 2 squares to the lead (cols 10-11)
    expect(nearestEnemyGap([{ gx: 13, gy: 0 }], [troop], G, 0, augur)).toEqual({ name: "Squad", squares: 0 });
    // the nearest may be the lead itself: [lead (near), other (far)] reads the lead's gap
    const far = seg("t-far", 20);
    const troop2 = { ...troop, token: near, tokens: [near, near, far] };
    expect(nearestEnemyGap([{ gx: 13, gy: 0 }], [troop2], G, 0, augur)).toEqual({ name: "Squad", squares: 0 });
    // a non-troop with a stray `tokens` array is still its own token only
    const notTroop = { name: "Lone", actor: { type: "npc", system: { traits: { value: [] } } }, token: lead, tokens: [lead, lead, near] };
    expect(nearestEnemyGap([{ gx: 13, gy: 0 }], [notTroop], G, 0, augur)).toEqual({ name: "Lone", squares: 2 });
  });
  it("is null with no enemy (or no token)", () => {
    expect(nearestEnemyGap([{ gx: 0, gy: 0 }], [], G, 0, mover)).toBeNull();
    expect(nearestEnemyGap([{ gx: 0, gy: 0 }], [{ name: "x" }], G, 0, mover)).toBeNull();
  });
});

describe("the Trample gate lines (#4459: a blank 'no usable Speed for ' and no size reason)", () => {
  const trample = () => packItem("pathfinder-monster-core/triceratops.json", "Trample");
  const trampleRow = async (b) => (await explain(b)).find((x) => x.ability === "Trample" && x.vocabulary === "npcMove");
  it.skipIf(data.missing)("a Gargantuan troop is the only foe: not offered, and the reason is the size limit (the troop named), never a blank Speed", async () => {
    requirePf2eDataDir();
    const b = board({ items: [trample()], speeds: { land: { value: 40 } }, foes: [{ id: "sq", gx: 6, gy: 0 }], size: "huge" });
    const foe = b.others[0];
    foe.actor.system.traits.size.value = "grg";
    foe.actor.type = "npc"; // the live troop is an NPC actor
    foe.actor.system.traits.value = ["troop"];
    const r = await trampleRow(b);
    expect(r?.offered).toBe(false);
    expect(r.reasons.filter((x) => x.startsWith("speed:"))).toEqual([]);
    expect(r.reasons.some((x) => /^trample: .* is larger than Trample's limit \(lg or smaller; it is grg, a troop\)/.test(x)), JSON.stringify(r.reasons)).toBe(true);
  });
  it("trampleGateReasons names only the foes over the limit, and nothing for a creature with a Speed (no pack data needed)", () => {
    const plan = { kind: "trample", mode: "land", maxSize: "lg", speedFactor: 2 };
    const me = { actor: { system: { movement: { speeds: { land: { value: 40 } } } } } };
    const foe = (name, size) => ({ name, actor: { type: "npc", system: { traits: { size: { value: size }, value: [] } } } });
    expect(trampleGateReasons({ plan, combatant: me, rawOpponents: [foe("Goblin", "sm"), foe("Ogre", "lg"), foe("Dragon", "grg")], gridDistanceFt: 5 }).map((l) => l.replace(/ \(.*$/, ""))).toEqual(["trample: Dragon is larger than Trample's limit"]);
    expect(trampleGateReasons({ plan, combatant: me, rawOpponents: [], gridDistanceFt: 5 })).toEqual([]);
  });
  it.skipIf(data.missing)("no usable Speed names the mode, not a blank", async () => {
    requirePf2eDataDir();
    const b = board({ items: [trample()], speeds: { land: { value: 0 } }, foes: [{ id: "pc1", gx: 6, gy: 0 }], size: "huge" });
    const r = await trampleRow(b);
    expect(r.reasons).toContain("speed: the creature has no usable land Speed for Trample");
    expect(r.reasons.some((x) => /for \s*$/.test(x))).toBe(false);
  });
});
