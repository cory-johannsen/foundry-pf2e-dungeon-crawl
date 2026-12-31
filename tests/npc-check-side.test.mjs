import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Ajv from "ajv";
import { computeNpcSelfEntries, executeNpcSelfCandidate, checkAbilityCandidates } from "../scripts/dungeon-combat.mjs";
import { validateCheckTable, setCheckTable, checkEntryFor, checkEntriesFor } from "../scripts/npc-check-abilities.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";

// #4549 Task 2: Witty Repartee as two check-vs-DC rows of one item, an ally row (+1) and a foe row (-1), told apart by the new `side` field,
// against the REAL pf2e 8.7.2 item text and effect (tests/fixtures/npc-check-abilities-slice.json). Creature names are made up.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const SLICE = load("tests/fixtures/npc-check-abilities-slice.json");
const raw = load("data/npc-check-abilities.json");
const schema = load("data/schema/npc-check-abilities.schema.json");
const { entries: TABLE, problems } = validateCheckTable(raw);
const WITTY = "0838e96e5477ca";
const EFFECT = "Compendium.pf2e.bestiary-effects.Item.ZPbG3y9LTCI9srmk";

let rollResult;
beforeEach(() => {
  installGlobals();
  setCheckTable(TABLE);
  rollResult = { total: 25, natural: 10 };
  globalThis.fromUuid = vi.fn(async (uuid) => ({
    slug: "effect-witty-repartee", name: "Effect: Witty Repartee",
    toObject() {
      return { _id: "w", name: "Effect: Witty Repartee", type: "effect", flags: {}, system: { duration: { unit: "rounds", value: 1 }, rules: structuredClone(SLICE.effects.ZPbG3y9LTCI9srmk.rules) } };
    },
  }));
});
afterEach(() => { setCheckTable(null); vi.restoreAllMocks(); });

const item = () => ({ ...structuredClone(SLICE.entries.find((e) => e.descriptionHash === WITTY).item), id: "w1", uuid: "Actor.c1.Item.w1", slug: null, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) });

function creature(id, { dc = 20, conditions = [], languages = ["common"], immunities = [], hp = 20 } = {}) {
  const effects = [];
  return {
    id, uuid: `Actor.${id}`, type: "npc", conditions, itemTypes: { action: [], effect: effects },
    system: { attributes: { hp: { value: hp, max: 20 } }, traits: { value: [] }, details: { languages: { value: languages } } },
    attributes: { immunities }, saves: { will: { dc: { value: dc }, mod: dc - 10 }, fortitude: { dc: { value: dc } } },
    increaseCondition: vi.fn(async () => ({})), getCondition: () => null,
    createEmbeddedDocuments: vi.fn(async (_t, sources) => sources.map((s, i) => { const d = { ...s, id: `e${effects.length + i}` }; effects.push(d); return d; })),
  };
}
/** allies / foes: [{ id, square, dc?, conditions?, ... }]; allies share the caster's disposition (-1), foes are 1. */
function world(it, { allies = [], foes = [], walls = [] } = {}) {
  const roll = vi.fn(async () => ({ total: rollResult.total, dice: [{ faces: 20, total: rollResult.natural }] }));
  const actor = {
    id: "c1", uuid: "Actor.c1", type: "npc", flags: {}, conditions: [], items: [it], itemTypes: { action: [it], effect: [] },
    system: { attributes: { hp: { value: 10, max: 20 } }, traits: { value: [] }, details: { languages: { value: ["common"] } } },
    skills: { performance: { roll } }, getActiveTokens: () => [{}],
  };
  const npc = { id: "c1", name: "Caster", isDefeated: false, actor, token: { id: "t-c1", uuid: "Scene.s.Token.c1", x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
  const mk = (list, disposition) => list.map((f) => ({ id: f.id, name: f.name ?? f.id, isDefeated: false, actor: creature(f.id, f), token: { id: `t-${f.id}`, uuid: `Scene.s.Token.${f.id}`, x: f.square * 100, y: (f.row ?? 0) * 100, width: 1, height: 1, disposition } }));
  const flags = { agentTurnState: { combatantId: "c1", round: 2, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null } };
  const combat = {
    round: 2, turn: 0, scene: { grid: { size: 100, distance: 5 }, walls: { contents: walls } },
    combatants: [npc, ...mk(allies, -1), ...mk(foes, 1)], getFlag: (_m, k) => flags[k], setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }),
  };
  combat.turns = combat.combatants;
  return { combat, npc, actor, roll, who: (id) => combat.combatants.find((c) => c.id === id) };
}
const checkEntries = async (w, actions = 3) => (await computeNpcSelfEntries(w.combat, w.npc, actions)).filter((e) => e.family === "checkVsDc");
const grantedSelection = (w, id) => w.who(id).actor.createEmbeddedDocuments.mock.calls[0]?.[1]?.[0]?.system?.rules?.find((r) => r.key === "ChoiceSet")?.selection;

describe("the side field and the relaxed pin rule (#4549)", () => {
  const base = () => structuredClone(raw.entries.find((e) => e.key === "check-vs-dc|remember-youre-under-oath"));
  const check = (...es) => validateCheckTable({ entries: es });
  it("accepts side foe or ally on a one or two entry and nothing else", () => {
    expect(check({ ...base(), side: "ally" }).problems).toEqual([]);
    expect(check({ ...base(), side: "foe" }).problems).toEqual([]);
    expect(check({ ...base(), side: "friends" }).problems.join()).toMatch(/side/);
    expect(check({ ...base(), side: "ally", targets: { mode: "area", rangeFeet: 30, hear: true } }).problems.join()).toMatch(/side/);
    expect(check({ ...base(), side: "ally", check: { kind: "skill", skill: "performance", dc: "levelStandard" }, targets: { mode: "self" } }).problems.join()).toMatch(/side/);
  });
  it("two rows of one item (same name and hash) are fine when their sides differ, a third same-side row is a duplicate", () => {
    const a = { ...base(), key: "check-vs-dc|x-ally", side: "ally" };
    const b = { ...base(), key: "check-vs-dc|x-foe", side: "foe" };
    expect(check(a, b)).toMatchObject({ problems: [] });
    expect(check(a, b).entries).toHaveLength(2);
    const dup = check(a, b, { ...b, key: "check-vs-dc|x-foe-2" });
    expect(dup.entries).toHaveLength(2);
    expect(dup.problems.join()).toMatch(/duplicate name and descriptionHash/);
    expect(check({ ...base(), key: "check-vs-dc|y1" }, { ...base(), key: "check-vs-dc|y2", side: "foe" }).problems.join()).toMatch(/duplicate name and descriptionHash/); // an unset side is foe
    expect(check(a, { ...a, key: "check-vs-dc|x-ally-2" }).problems.join()).toMatch(/duplicate/);
  });
  it("the JSON schema accepts side on a one entry and rejects an unknown value", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    const withRow = (patch) => ({ ...raw, entries: [{ ...base(), ...patch }] });
    expect(validate(withRow({ side: "ally" })), JSON.stringify(validate.errors)).toBe(true);
    expect(validate(withRow({ side: "friends" }))).toBe(false);
  });
  it("checkEntriesFor returns every row of the item, ally rows first; checkEntryFor still returns one row", () => {
    const it = item();
    const rows = checkEntriesFor(it, TABLE);
    expect(rows.map((r) => r.side)).toEqual(["ally", "foe"]);
    expect(checkEntryFor(it, TABLE)).toBe(rows[0]);
    expect(checkEntriesFor({ ...it, name: "Other" }, TABLE)).toEqual([]);
    expect(checkEntriesFor(null, TABLE)).toEqual([]);
  });
  it("the existing rows are untouched: none of them sets side, each is the only row of its item, and each still resolves to itself", () => {
    const old = TABLE.filter((e) => !e.key.includes("witty-repartee"));
    expect(old.length).toBe(13);
    for (const e of old) {
      expect(e.side, e.key).toBeUndefined();
      const f = SLICE.entries.find((x) => x.name === e.name && x.descriptionHash === e.descriptionHash);
      expect(checkEntriesFor(f.item, TABLE).map((r) => r.key), e.key).toEqual([e.key]);
      expect(checkEntryFor(f.item, TABLE), e.key).toBe(e);
    }
  });
});

describe("the two Witty Repartee rows (#4549)", () => {
  it("validate, pin the real text and carry the reviewed shape", () => {
    expect(problems).toEqual([]);
    const rows = TABLE.filter((e) => e.descriptionHash === WITTY);
    expect(rows.map((r) => r.key).sort()).toEqual(["check-vs-dc|witty-repartee-ally", "check-vs-dc|witty-repartee-foe"]);
    for (const r of rows) {
      expect(r).toMatchObject({ name: "Witty Repartee", cost: 1, check: { kind: "skill", skill: "performance", dc: "will" }, targets: { mode: "one", rangeFeet: 30, hear: true }, effectOnTarget: true, extraTraits: ["auditory", "emotion", "mental"] });
      expect(r.immunity).toBeUndefined();
      expect(r.outcomes.failure).toBeUndefined();
      expect(r.outcomes.criticalFailure).toBeUndefined();
    }
    const by = (side) => rows.find((r) => r.side === side);
    for (const degree of ["success", "criticalSuccess"]) {
      expect(by("ally").outcomes[degree]).toEqual([{ kind: "grantEffect", uuid: EFFECT, name: "Effect: Witty Repartee", preset: { flag: "wittyRepartee", value: 1 } }]);
      expect(by("foe").outcomes[degree]).toEqual([{ kind: "grantEffect", uuid: EFFECT, name: "Effect: Witty Repartee", preset: { flag: "wittyRepartee", value: -1 } }]);
    }
    expect(SLICE.effects.ZPbG3y9LTCI9srmk.rules[0]).toMatchObject({ key: "ChoiceSet", flag: "wittyRepartee", choices: [{ value: 1 }, { value: -1 }] });
  });
  it("an ally 20 ft away and a foe 20 ft away: both candidates are offered, the ally one first, naming who it targets", async () => {
    const w = world(item(), { allies: [{ id: "friend", square: 4 }], foes: [{ id: "enemy", square: 4, row: 1 }] });
    const found = await checkEntries(w);
    expect(found.map((f) => f.targetId).sort()).toEqual(["enemy", "friend"]);
    expect(found.find((f) => f.targetId === "friend").entryKey).toBe("check-vs-dc|witty-repartee-ally");
    expect(found.find((f) => f.targetId === "enemy").entryKey).toBe("check-vs-dc|witty-repartee-foe");
  });
  it("the ally row never targets the Kaztili itself, and with no ally only the foe candidate exists", async () => {
    const w = world(item(), { foes: [{ id: "enemy", square: 2 }] });
    const found = await checkEntries(w);
    expect(found.map((f) => f.targetId)).toEqual(["enemy"]);
    expect(found.some((f) => f.targetId === "c1")).toBe(false);
  });
  it("declines a foe at 40 ft, a deafened ally, a creature out of line of sight", async () => {
    const wall = { move: 20, door: 0, ds: 0, c: [200, 0, 200, 100] };
    const w = world(item(), { allies: [{ id: "deaf", square: 1, conditions: [{ slug: "deafened" }] }, { id: "hidden", square: 3 }], foes: [{ id: "far", square: 8 }], walls: [wall] });
    expect((await checkEntries(w)).map((f) => f.targetId)).toEqual([]);
  });
  it("a success grants the effect with the choice pre-answered: +1 on the ally, -1 on the foe, no prompt; a failure grants nothing", async () => {
    const w = world(item(), { allies: [{ id: "friend", square: 3 }], foes: [{ id: "enemy", square: 3, row: 1 }] });
    const [ally] = (await checkEntries(w)).filter((f) => f.targetId === "friend");
    const okA = await executeNpcSelfCandidate(w.combat, w.npc, { type: "npcSelf", family: "checkVsDc", itemId: "w1", targetId: "friend", entryKey: ally.entryKey });
    expect(okA.performed).toBe(true);
    expect(grantedSelection(w, "friend")).toBe(1);
    const w2 = world(item(), { allies: [{ id: "friend", square: 3 }], foes: [{ id: "enemy", square: 3, row: 1 }] });
    const foe = (await checkEntries(w2)).find((f) => f.targetId === "enemy");
    await executeNpcSelfCandidate(w2.combat, w2.npc, { type: "npcSelf", family: "checkVsDc", itemId: "w1", targetId: "enemy", entryKey: foe.entryKey });
    expect(grantedSelection(w2, "enemy")).toBe(-1);
    expect(w2.who("friend").actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    rollResult = { total: 5, natural: 3 }; // 5 vs DC 20: failure
    const w3 = world(item(), { allies: [{ id: "friend", square: 3 }] });
    const r = await executeNpcSelfCandidate(w3.combat, w3.npc, { type: "npcSelf", family: "checkVsDc", itemId: "w1", targetId: "friend", entryKey: "check-vs-dc|witty-repartee-ally" });
    expect(r.performed).toBe(true);
    expect(w3.who("friend").actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("the executor picks the row by entryKey: the ally candidate never runs the foe row", async () => {
    const w = world(item(), { allies: [{ id: "friend", square: 3 }], foes: [{ id: "enemy", square: 3, row: 1 }] });
    // asking for the foe's id with the ally row's key finds no live candidate (the ally row only targets allies)
    const r = await executeNpcSelfCandidate(w.combat, w.npc, { type: "npcSelf", family: "checkVsDc", itemId: "w1", targetId: "enemy", entryKey: "check-vs-dc|witty-repartee-ally" });
    expect(r.performed).toBe(false);
  });
  it("a troop segment is not a legal target (the effect lands on the creature)", async () => {
    const w = world(item(), { allies: [{ id: "swarm", square: 3 }] });
    w.who("swarm").actor.system.traits.value = ["troop"];
    expect((await checkAbilityCandidates(w.combat, w.npc, item())).filter((f) => f.targets[0].id === "swarm")).toEqual([]);
  });
});
