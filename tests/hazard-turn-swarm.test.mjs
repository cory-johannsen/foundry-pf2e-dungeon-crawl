import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { hazardTurn, joinHazard, routineFor, validateRoutineTable, setRoutineTable } from "../scripts/hazard-turn.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { liveHazard, packHazard, FakeCollection } from "./helpers/hazard-pack.mjs";
import { roomTile, MODULE } from "./helpers/hazard-parts-fixture.mjs";

// #3581 Task 3: the Telekinetic Swarm Trap through the real hazardTurn -> runRoutine -> runPerPart path with the REAL row of data/hazard-routines.json
// and the REAL pack actor. Live shape: one hazard actor, three UNLINKED tokens (own synthetic actor, same actor id, own HP, own Objects item), a module
// room tile, ONE Combatant (the anchor); creatures are combatants (Collection-like, getFlag and plain flags). The cloud's damage is the pack's own
// `objects-damage` roll option on ITS OWN token actor: the fake actor below behaves like pf2e 8.7.2 (toggleRollOption -> the rule's `selection`, the
// prepare writes item.flags.pf2e.rulesSelections.objectsDamage = Number(selection), the Strike's formula reads it).
const savedConst = globalThis.CONST;
beforeAll(() => { globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } }; });
afterAll(() => { globalThis.CONST = savedConst; });

const TABLE = JSON.parse(readFileSync(new URL("../data/hazard-routines.json", import.meta.url), "utf8"));
const ROW = TABLE.entries.find((e) => e.name === "Telekinetic Swarm Trap");
const PACK = packHazard("telekinetic-swarm-trap");
const PACK_ROUTINE = PACK.system.details.routine;
const base = liveHazard("telekinetic-swarm-trap");
const OBJECTS_ID = PACK.items.find((i) => i.name === "Objects")._id;
const HOME = { x: 0, y: 0 };

/** A fake cloud actor that behaves like pf2e for the Objects item's roll option. `opts.toggle` overrides the behaviour of the system call. */
function cloudActor(hp, { toggle, prepared = true } = {}) {
  const hpObj = { value: hp, max: 88 };
  const item = { id: OBJECTS_ID, flags: { pf2e: { rulesSelections: {} } } };
  const rule = { key: "RollOption", option: "objects-damage", domain: "all", item, selection: "2", value: true };
  const prepare = () => { if (prepared) item.flags.pf2e.rulesSelections.objectsDamage = Number(rule.selection); };
  prepare();
  const actor = {
    ...base,
    system: { ...base.system, attributes: { ...base.system.attributes, hp: hpObj }, actions: [{ type: "strike", ready: true, damage: async () => `${rule.selection}d12 + 10 bludgeoning` }] },
    rules: [rule],
    item,
    toggleRollOption: vi.fn(async (domain, option, itemId, value, selection) => {
      if (toggle) return toggle({ rule, prepare }, domain, option, itemId, value, selection);
      if (domain !== rule.domain || option !== rule.option || itemId !== item.id) return null;
      if (rule.value === value && rule.selection === selection) return null; // pf2e: `item.update(...) ? value : null`, and an update with no diff resolves undefined (#3581 live, turns 3+ at 4d12)
      rule.value = value;
      rule.selection = selection; // RollOptionRuleElement.toggle: item.update({ "system.rules": [...] }) with rule.selection = the suboption
      prepare(); // the actor re-prepares: #a writes the flag
      return value;
    }),
    update: vi.fn(async (d) => { if (d["system.attributes.hp.value"] !== undefined) hpObj.value = d["system.attributes.hp.value"]; }),
    statuses: new Set(),
  };
  return actor;
}
function cloud(id, x, y, { hp = 88, state, disabled = false, toggle, prepared, plain = false } = {}) {
  const store = {};
  if (state) store.hazardPartState = state;
  if (disabled) store.hazardPartDisabled = true;
  const actor = cloudActor(hp, { toggle, prepared });
  const t = { id, x, y, width: 1, height: 1, actorLink: false, actor, update: vi.fn(async (d) => { Object.assign(t, d); }), store };
  if (plain) t.flags = { [MODULE]: store };
  else { t.getFlag = (m, k) => (m === MODULE ? store[k] : undefined); t.setFlag = vi.fn(async (m, k, v) => { store[k] = v; }); }
  return t;
}
const st = (targetId, extraDice = 0, home = HOME) => ({ extraDice, targetId, home });
const mkPc = (id, x, y, { dead = false } = {}) => ({ id, tokenId: `tok-${id}`, name: id, actor: { id: `a-${id}`, type: "character", name: id }, token: { id: `tok-${id}`, x, y, width: 1, height: 1, update: vi.fn() }, isDefeated: dead, getFlag: () => undefined });
const hazardCombatant = (anchor) => ({ id: "hz", tokenId: anchor.id, name: anchor.actor.name, actor: anchor.actor, token: anchor, isDefeated: false, getFlag: (m, k) => (k === "hazardCombatant" ? true : undefined), delete: vi.fn(async () => {}) });
const moveInPlace = () => vi.fn(async (token, { x, y }) => { token.x = x; token.y = y; });
const mkDeps = (extra = {}) => {
  const seen = [];
  const deps = {
    trigger: vi.fn(async (actor, target, d) => { seen.push({ token: d.hazardToken.id, pc: target.actor.id.replace(/^a-/, ""), dice: actor.rules[0].selection, formula: await actor.system.actions[0].damage({ getFormula: true }), variant: d.variant }); return "success"; }),
    whisper: vi.fn(), post: vi.fn(), gmActive: () => true, endTurn: vi.fn(async () => {}), moveToken: moveInPlace(), table: TABLE.entries,
    ...extra,
  };
  deps.seen = seen;
  return deps;
};
const SET = ["tok-pc-a", "tok-pc-b", "tok-pc-c"];

/**
 * Clouds t-b (the anchor, x=100), t-a (300), t-c (500) on y=100; a PC 700 px south of each (pc-b, pc-a, pc-c); each cloud designates its own column's PC.
 * `cfg[tokenId]` = cloud options (hp, state, disabled, ...); the anchor carries the target set.
 */
function setup({ cfg = {}, pcs, set = SET, tiles, n = 3, extraTokens = [], anchorExtra = {} } = {}) {
  const ids = [["t-b", 100, "pc-b"], ["t-a", 300, "pc-a"], ["t-c", 500, "pc-c"], ["t-d", 700, "pc-d"]].slice(0, n);
  const tokens = ids.map(([id, x, pc]) => cloud(id, x, 100, { state: st(`tok-${pc}`, 0, { x, y: 100 }), ...(cfg[id] ?? {}) }));
  const anchor = tokens[0];
  if (set) anchor.store.hazardTargetSet = set;
  Object.assign(anchor.store, anchorExtra);
  const people = (pcs ?? [["pc-b", 100, 800], ["pc-a", 300, 800], ["pc-c", 500, 800]]).map(([id, x, y, o]) => mkPc(id, x, y, o));
  const scene = { id: "sc", grid: { size: 100, distance: 5 }, tiles: new FakeCollection((tiles ?? [roomTile("r1", 0, 0, 20000, 20000)]).map((t) => [t.id, t])), tokens: new FakeCollection([...tokens, ...extraTokens].map((t) => [t.id, t])), walls: { contents: [] } };
  const combatant = hazardCombatant(anchor);
  const combat = { id: "cb", scene, combatants: { contents: [combatant, ...people] } };
  return { tokens, anchor, people, scene, combatant, combat, by: Object.fromEntries(tokens.map((t) => [t.id, t])) };
}
const flagOf = (t, k) => t.store[k];

beforeEach(() => setRoutineTable(TABLE.entries));

describe("the shipped Telekinetic Swarm Trap row", () => {
  it("is pinned to the real pack text (hash computed, not typed), validates and is the reviewed shape", () => {
    expect(ROW).toBeTruthy();
    expect(ROW.descriptionHash).toBe(descriptionHash(PACK_ROUTINE));
    expect(validateRoutineTable(TABLE).problems).toEqual([]);
    expect(ROW.parts).toEqual({ count: 3, name: "Telekinetic Cloud", lostWhen: "disabled", damage: { base: "2d12+10", option: "objects-damage", suboptions: ["2", "3", "4"], type: "bludgeoning", maxExtra: 2 } });
    expect(ROW.steps).toEqual([{ action: "perPart", steps: [{ action: "rebuild" }, { action: "move", feet: 200, direction: "towardDesignated" }, { action: "trigger", targets: "designated", damageDice: "extra" }, { action: "grow" }] }]);
    expect(ROW.reviewer).toContain("2026-12-25-telekinetic-swarm-trap.md");
  });
  it("the numbers come from the pack: 9 actions, 3 per decoration, 200 feet, +1d12 to 4d12+10; the Objects roll option offers 2, 3, 4 on 2d12+10", () => {
    const text = PACK_ROUTINE.replace(/<[^>]+>/g, "");
    expect(text).toMatch(/\(9 actions\)/);
    expect(text).toMatch(/Each decoration uses 3 of the trap's actions/);
    expect(text).toMatch(/up to 200 feet/);
    expect(text).toMatch(/increasing its damage by 1d12 \(to a maximum of 4d12\+10\)/);
    expect(text).toMatch(/already at maximum damage, it does nothing with its third action/);
    expect(text).toMatch(/spends its first action to create a new cloud/);
    const objects = PACK.items.find((i) => i.name === "Objects");
    const opt = objects.system.rules.find((r) => r.key === "RollOption");
    expect(opt).toMatchObject({ option: "objects-damage", toggleable: true, alwaysActive: true });
    expect(opt.suboptions.map((s) => s.value)).toEqual(ROW.parts.damage.suboptions);
    expect(Object.values(objects.system.damageRolls)[0]).toMatchObject({ damage: ROW.parts.damage.base, damageType: ROW.parts.damage.type });
    expect(objects.system.rules.find((r) => r.key === "DamageAlteration")).toMatchObject({ property: "dice-number", value: "@item.flags.system.rulesSelections.objectsDamage" });
  });
  it("a live-shaped cloud actor matches the row; a changed text matches none", () => {
    expect(routineFor(setup().anchor.actor, TABLE.entries)).toBe(ROW);
    const a = setup().anchor.actor;
    expect(routineFor({ ...a, system: { ...a.system, details: { ...a.system.details, routine: `${PACK_ROUTINE} Also more.` } } }, TABLE.entries)).toBeNull();
  });
  it("names the new GM-card lang keys", () => {
    const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    expect(lang["PF2EDC.Dungeon.Trap.Swarm.ObjectsDiceFailed"]).toMatch(/\{reason\}/);
    expect(lang["PF2EDC.Dungeon.Trap.Swarm.ObjectsDiceCapped"]).toMatch(/\{max\}/);
  });
});

describe("a normal turn: move toward its own designated creature, Strike it, grow", () => {
  it("each cloud moves (<= 200 ft) toward ITS designated creature, Strikes only that one, sets 2 dice, grows to extraDice 1 with ONE setFlag each", async () => {
    const s = setup();
    const deps = mkDeps();
    const r = await hazardTurn(s.combat, s.combatant, deps);
    expect(r).toEqual({ ran: true });
    expect(deps.moveToken.mock.calls.map(([t]) => t.id).sort()).toEqual(["t-a", "t-b", "t-c"]);
    for (const t of s.tokens) expect(t.y).toBe(700); // 6 squares (30 ft) south: stopped adjacent to its own creature
    expect(deps.seen.map((x) => [x.token, x.pc, x.dice, x.formula, x.variant]).sort()).toEqual([
      ["t-a", "pc-a", "2", "2d12 + 10 bludgeoning", 0], ["t-b", "pc-b", "2", "2d12 + 10 bludgeoning", 0], ["t-c", "pc-c", "2", "2d12 + 10 bludgeoning", 0],
    ]);
    for (const t of s.tokens) {
      expect(t.setFlag).toHaveBeenCalledTimes(1);
      expect(flagOf(t, "hazardPartState")).toEqual(st(`tok-${t.id === "t-b" ? "pc-b" : t.id === "t-a" ? "pc-a" : "pc-c"}`, 1, { x: t.id === "t-b" ? 100 : t.id === "t-a" ? 300 : 500, y: 100 })); // home stays the decoration's place
    }
  });
  it("a Strike goes at the designated creature only, not at a closer or adjacent decoy", async () => {
    const s = setup({ pcs: [["pc-b", 100, 800], ["pc-a", 300, 800], ["pc-c", 500, 800], ["decoy", 400, 700]] });
    const deps = mkDeps();
    await hazardTurn(s.combat, s.combatant, deps);
    expect(deps.seen.filter((x) => x.token === "t-a").map((x) => x.pc)).toEqual(["pc-a"]);
    expect(deps.seen.every((x) => x.pc !== "decoy")).toBe(true);
  });
  it("a designated creature out of reach after the 200 ft move gets no Strike and no substitute, and the cloud still moves", async () => {
    const s = setup({ pcs: [["pc-b", 100, 800], ["pc-a", 300, 6000], ["pc-c", 500, 800], ["near", 300, 400]] });
    const deps = mkDeps();
    await hazardTurn(s.combat, s.combatant, deps);
    expect(deps.seen.map((x) => x.token).sort()).toEqual(["t-b", "t-c"]);
    expect(s.by["t-a"].y).toBeGreaterThan(100);
  });
  it("two clouds with different extraDice keep their own selections (separate synthetic actors, no leak) and the selection is re-set every turn", async () => {
    const s = setup({ cfg: { "t-a": { state: st("tok-pc-a", 2) }, "t-b": { state: st("tok-pc-b", 1) } } });
    const deps = mkDeps();
    await hazardTurn(s.combat, s.combatant, deps);
    const dice = Object.fromEntries(deps.seen.map((x) => [x.token, x.dice]));
    expect(dice).toEqual({ "t-a": "4", "t-b": "3", "t-c": "2" });
    expect(s.by["t-a"].actor.toggleRollOption).toHaveBeenCalledWith("all", "objects-damage", OBJECTS_ID, true, "4");
    expect(s.by["t-c"].actor.rules[0].selection).toBe("2");
    // next turn: something reverts the selection on the cloud; the runner sets it again from the state (t-b grew to 2 dice extra... now extraDice 2)
    s.by["t-b"].actor.rules[0].selection = "2";
    s.by["t-b"].actor.item.flags.pf2e.rulesSelections.objectsDamage = 2;
    const deps2 = mkDeps();
    await hazardTurn(s.combat, s.combatant, deps2);
    expect(Object.fromEntries(deps2.seen.map((x) => [x.token, x.dice]))).toEqual({ "t-a": "4", "t-b": "4", "t-c": "3" });
  });
  it("grows 1 die a round to the cap (2d12+10 -> 3 -> 4d12+10); at the cap the third action does nothing (no write, no change)", async () => {
    const s = setup();
    const rounds = [];
    for (let i = 0; i < 4; i++) {
      const deps = mkDeps();
      s.tokens.forEach((t) => t.setFlag.mockClear());
      await hazardTurn(s.combat, s.combatant, deps);
      rounds.push({ dice: deps.seen.find((x) => x.token === "t-a").dice, extra: flagOf(s.by["t-a"], "hazardPartState").extraDice, writes: s.by["t-a"].setFlag.mock.calls.length });
    }
    expect(rounds).toEqual([{ dice: "2", extra: 1, writes: 1 }, { dice: "3", extra: 2, writes: 1 }, { dice: "4", extra: 2, writes: 0 }, { dice: "4", extra: 2, writes: 0 }]);
  });
  it("a Strike that would need more than 4 dice is capped at '4' with a GM note, never a '5'", async () => {
    const s = setup({ cfg: { "t-a": { state: st("tok-pc-a", 3) } } });
    const deps = mkDeps();
    await hazardTurn(s.combat, s.combatant, deps);
    expect(deps.seen.find((x) => x.token === "t-a").dice).toBe("4");
    const calls = s.by["t-a"].actor.toggleRollOption.mock.calls.map((c) => c[4]);
    expect(calls).toEqual(["4"]);
    expect(deps.whisper.mock.calls.some(([html]) => /stops at 4d12/.test(html) && /5d12/.test(html))).toBe(true);
  });
});

describe("a cloud already at the cap (#3581 live: turns 3+ at 4d12 reported 'the system refused')", () => {
  it("three consecutive turns at 4d12 for three clouds post no ObjectsDiceFailed and no Capped note, and the Strikes go out at 4 dice", async () => {
    const s = setup({ cfg: { "t-a": { state: st("tok-pc-a", 2) }, "t-b": { state: st("tok-pc-b", 2) }, "t-c": { state: st("tok-pc-c", 2) } } });
    for (let turn = 0; turn < 3; turn++) {
      const deps = mkDeps();
      await hazardTurn(s.combat, s.combatant, deps);
      expect(deps.whisper).not.toHaveBeenCalled();
      expect(deps.seen.map((x) => [x.dice, x.formula]).sort()).toEqual([["4", "4d12 + 10 bludgeoning"], ["4", "4d12 + 10 bludgeoning"], ["4", "4d12 + 10 bludgeoning"]]);
    }
    // the first turn wrote nothing at all (selection was set by the state: each cloud toggled once, to "4"; later turns never toggled)
    for (const t of s.tokens) expect(t.actor.toggleRollOption.mock.calls.map((c) => c[4])).toEqual(["4"]);
  });
});

describe("clouds not in line with their creature (#3581 live: two of three never moved, 'moves 200 ft')", () => {
  it("each cloud walks a staircase to its own creature, ends beside it inside a 20 square scene, and the card reports the feet it really moved", async () => {
    const s = setup({ pcs: [["pc-b", 1400, 500], ["pc-a", 1400, 900], ["pc-c", 1400, 100]] });
    s.scene.width = 2000; s.scene.height = 2000;
    const deps = mkDeps();
    await hazardTurn(s.combat, s.combatant, deps);
    for (const [id, pc] of [["t-b", [1400, 500]], ["t-a", [1400, 900]], ["t-c", [1400, 100]]]) {
      const t = s.by[id];
      expect(Math.max(Math.abs(t.x - pc[0]), Math.abs(t.y - pc[1]))).toBeLessThanOrEqual(100); // beside its creature
      expect(t.x).toBeGreaterThanOrEqual(0); expect(t.x).toBeLessThanOrEqual(1900);
      expect(t.x !== pc[0] || t.y !== pc[1]).toBe(true);
      expect(t.x).not.toBe(id === "t-b" ? 100 : id === "t-a" ? 300 : 500); // it did move
    }
    const lines = deps.post.mock.calls.map(([h]) => h).filter((h) => /designated creature/.test(h));
    expect(lines).toHaveLength(3);
    for (const l of lines) { expect(l).toMatch(/heads toward its designated creature and moves \d+ ft/); expect(l).not.toMatch(/200 ft/); }
  });
});

describe("whole-or-nothing: the cloud's dice number is read back before anything else", () => {
  const expectNothing = (s, deps, id) => {
    expect(deps.seen.some((x) => x.token === id)).toBe(false);
    expect(deps.moveToken.mock.calls.some(([t]) => t.id === id)).toBe(false);
    expect(s.by[id].setFlag).not.toHaveBeenCalled();
    expect(flagOf(s.by[id], "hazardPartState").extraDice).toBe(1);
    expect(deps.whisper.mock.calls.some(([html]) => /could not be set to 3d12/.test(html))).toBe(true);
  };
  const cases = {
    "the toggle does nothing": { toggle: async () => true },
    "the toggle throws": { toggle: async () => { throw new Error("boom"); } },
    "the toggle is refused (null)": { toggle: async () => null },
    "the prepared selection flag is never written": { prepared: false, toggle: async ({ rule }, d, o, i, v, sel) => { rule.selection = sel; return true; } },
  };
  for (const [name, opts] of Object.entries(cases)) {
    it(`${name}: the cloud does nothing (no move, no Strike, no grow), a GM card says why, the other clouds still act`, async () => {
      const s = setup({ cfg: { "t-a": { ...opts, state: st("tok-pc-a", 1) } } });
      const deps = mkDeps();
      expect(await hazardTurn(s.combat, s.combatant, deps)).toEqual({ ran: true });
      expectNothing(s, deps, "t-a");
      expect(deps.seen.map((x) => x.token).sort()).toEqual(["t-b", "t-c"]);
    });
  }
  it("a Strike formula that disagrees with the selection fails the set", async () => {
    const s = setup();
    s.by["t-a"].actor.system.actions[0].damage = async () => "2d12 + 10 bludgeoning";
    s.by["t-a"].state = null;
    s.by["t-a"].store.hazardPartState = st("tok-pc-a", 2);
    const deps = mkDeps();
    await hazardTurn(s.combat, s.combatant, deps);
    expect(deps.seen.some((x) => x.token === "t-a")).toBe(false);
    expect(deps.whisper.mock.calls.some(([html]) => /could not be set to 4d12/.test(html))).toBe(true);
  });
});

describe("a destroyed cloud is rebuilt first; a disabled decoration costs its 3 actions", () => {
  it("a cloud at 0 HP is NOT lost: it spends its first action to rebuild (88 HP, at home, extraDice 0), then moves and Strikes at 2d12+10 without growing", async () => {
    const s = setup({ cfg: { "t-a": { hp: 0, state: st("tok-pc-a", 2, { x: 300, y: 100 }) } } });
    s.by["t-a"].x = 900; s.by["t-a"].y = 1500; // destroyed away from home
    const deps = mkDeps();
    await hazardTurn(s.combat, s.combatant, deps);
    const t = s.by["t-a"];
    expect(t.actor.system.attributes.hp.value).toBe(88);
    expect(t.update).toHaveBeenCalledWith({ x: 300, y: 100 }, { pf2edcScripted: true });
    expect(deps.seen.find((x) => x.token === "t-a")).toMatchObject({ dice: "2", pc: "pc-a" });
    expect(flagOf(t, "hazardPartState")).toEqual(st("tok-pc-a", 0, { x: 300, y: 100 })); // no grow on the rebuild turn
    expect(t.setFlag).toHaveBeenCalledTimes(1);
    const moved = deps.moveToken.mock.calls.find(([tok]) => tok.id === "t-a");
    expect(moved).toBeTruthy();
    // the next turn it grows again
    await hazardTurn(s.combat, s.combatant, mkDeps());
    expect(flagOf(t, "hazardPartState").extraDice).toBe(1);
  });
  it("a decoration flagged disabled runs nothing (no dice, move, Strike) and the trap's budget drops by 3", async () => {
    const s = setup({ cfg: { "t-a": { disabled: true } } });
    const deps = mkDeps();
    await hazardTurn(s.combat, s.combatant, deps);
    expect(deps.seen.map((x) => x.token).sort()).toEqual(["t-b", "t-c"]);
    expect(s.by["t-a"].actor.toggleRollOption).not.toHaveBeenCalled();
    expect(deps.moveToken.mock.calls.some(([t]) => t.id === "t-a")).toBe(false);
    expect(deps.post.mock.calls.some(([html]) => /2 of 3 Telekinetic Clouds still act, for 6 actions/.test(html))).toBe(true);
  });
  it("a cloud at 0 HP counts toward the budget (lostWhen disabled): 9 actions", async () => {
    const s = setup({ cfg: { "t-a": { hp: 0, state: st("tok-pc-a", 0, { x: 300, y: 100 }) } } });
    const deps = mkDeps();
    await hazardTurn(s.combat, s.combatant, deps);
    expect(deps.post.mock.calls.some(([html]) => /3 of 3 Telekinetic Clouds still act, for 9 actions/.test(html))).toBe(true);
  });
});

describe("designation, replacement and the empty set", () => {
  it("a defeated target is replaced from the set by a member no other cloud holds", async () => {
    const s = setup({ pcs: [["pc-b", 100, 800], ["pc-a", 300, 800, { dead: true }], ["pc-c", 500, 800], ["pc-e", 300, 900]], set: [...SET, "tok-pc-e"] });
    const deps = mkDeps();
    await hazardTurn(s.combat, s.combatant, deps);
    expect(flagOf(s.by["t-a"], "hazardPartState").targetId).toBe("tok-pc-e");
    expect(deps.seen.filter((x) => x.token === "t-a").map((x) => x.pc)).toEqual(["pc-e"]);
  });
  it("with every other member taken, a replacement takes any member", async () => {
    const s = setup({ pcs: [["pc-b", 100, 800], ["pc-a", 300, 800, { dead: true }], ["pc-c", 500, 800]] });
    await hazardTurn(s.combat, s.combatant, mkDeps());
    expect(["tok-pc-b", "tok-pc-c"]).toContain(flagOf(s.by["t-a"], "hazardPartState").targetId);
  });
  it("a target 1 mile (5,280 ft = 1,056 squares) away is replaced; 1,055 squares is kept", async () => {
    const far = setup({ pcs: [["pc-b", 100, 800], ["pc-a", 300, 100 + 1056 * 100], ["pc-c", 500, 800]] });
    await hazardTurn(far.combat, far.combatant, mkDeps());
    expect(flagOf(far.by["t-a"], "hazardPartState").targetId).not.toBe("tok-pc-a");
    const near = setup({ pcs: [["pc-b", 100, 800], ["pc-a", 300, 100 + 1054 * 100], ["pc-c", 500, 800]] });
    await hazardTurn(near.combat, near.combatant, mkDeps());
    expect(flagOf(near.by["t-a"], "hazardPartState").targetId).toBe("tok-pc-a");
  });
  it("an empty target set (all defeated) hands over to #3452's reset: nothing runs and the hazard leaves the combat", async () => {
    const s = setup({ pcs: [["pc-b", 100, 800, { dead: true }], ["pc-a", 300, 800, { dead: true }], ["pc-c", 500, 800, { dead: true }]] });
    const deps = mkDeps();
    expect(await hazardTurn(s.combat, s.combatant, deps)).toEqual({ ran: true });
    expect(deps.seen).toEqual([]);
    expect(deps.moveToken).not.toHaveBeenCalled();
    expect(s.combatant.delete).toHaveBeenCalled();
    expect(deps.post.mock.calls.some(([html]) => /deactivates and resets/.test(html))).toBe(true);
  });
  it("joinHazard stores the room's creatures as hazardTargetSet on the anchor and each cloud's state once (a different creature each, home kept)", async () => {
    const s = setup({ set: null, cfg: { "t-a": { state: null }, "t-b": { state: null }, "t-c": { state: null } } });
    s.combat.createEmbeddedDocuments = vi.fn(async () => [{ id: "cmb" }]);
    s.combat.rollInitiative = vi.fn(async () => {});
    s.combat.combatants = { contents: s.combat.combatants.contents.slice(1) }; // the anchor is not a combatant yet
    const out = await joinHazard(s.combat, s.anchor);
    expect(out.joined).toBe(true);
    expect(flagOf(s.anchor, "hazardTargetSet").sort()).toEqual(SET);
    const states = s.tokens.map((t) => flagOf(t, "hazardPartState"));
    expect(new Set(states.map((x) => x.targetId)).size).toBe(3);
    expect(flagOf(s.by["t-a"], "hazardPartState")).toEqual(st("tok-pc-a", 0, { x: 300, y: 100 }));
    for (const t of s.tokens) expect(t.setFlag.mock.calls.filter(([, k]) => k === "hazardPartState")).toHaveLength(1);
    // a creature outside the room is not in the set
  });
  it("joinHazard with two creatures designates two of them to different clouds and the third shares", async () => {
    const s = setup({ set: null, pcs: [["pc-a", 300, 800], ["pc-b", 100, 800]], cfg: { "t-a": { state: null }, "t-b": { state: null }, "t-c": { state: null } } });
    s.combat.createEmbeddedDocuments = vi.fn(async () => [{ id: "cmb" }]);
    s.combat.rollInitiative = vi.fn(async () => {});
    s.combat.combatants = { contents: s.combat.combatants.contents.slice(1) };
    await joinHazard(s.combat, s.anchor);
    const ids = s.tokens.map((t) => flagOf(t, "hazardPartState").targetId);
    expect(new Set(ids).size).toBe(2);
    expect(ids.every(Boolean)).toBe(true);
  });
});

describe("fail-closed: the row stays a GM card", () => {
  const card = async (s, deps = mkDeps()) => ({ r: await hazardTurn(s.combat, s.combatant, deps), deps });
  it("two tokens, or four, is a GM card", async () => {
    for (const n of [2, 4]) {
      const { r, deps } = await card(setup({ n }));
      expect(r).toMatchObject({ ran: false });
      expect(deps.seen).toEqual([]);
      expect(deps.whisper).toHaveBeenCalled();
    }
  });
  it("a changed routine hash is a GM card", async () => {
    const s = setup();
    const a = s.anchor.actor;
    s.combatant.actor = { ...a, system: { ...a.system, details: { ...a.system.details, routine: `${PACK_ROUTINE} x` } } };
    const { r, deps } = await card(s);
    expect(r).toEqual({ ran: false, reason: "gmCard" });
    expect(deps.seen).toEqual([]);
  });
  it("an unreadable HP, a missing home, or a missing target set is a GM card", async () => {
    const hp = setup();
    hp.by["t-a"].actor.system.attributes.hp.value = undefined;
    expect((await card(hp)).r).toMatchObject({ ran: false });
    const home = setup({ cfg: { "t-a": { state: { extraDice: 0, targetId: "tok-pc-a" } } } });
    const r2 = await card(home);
    expect(r2.r).toMatchObject({ ran: false });
    expect(r2.deps.seen).toEqual([]);
    const noSet = setup({ set: null });
    expect((await card(noSet)).r).toMatchObject({ ran: false });
  });
  it("the state is read with a plain flags object too", async () => {
    const s = setup({ cfg: { "t-a": { plain: true, state: st("tok-pc-a", 1) } } });
    s.by["t-a"].setFlag = vi.fn(async (m, k, v) => { s.by["t-a"].store[k] = v; });
    const deps = mkDeps();
    await hazardTurn(s.combat, s.combatant, deps);
    expect(deps.seen.find((x) => x.token === "t-a").dice).toBe("3");
  });
});
