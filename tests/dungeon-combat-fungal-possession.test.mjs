import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { executeNpcSelfCandidate, possessionCandidate, computeNpcSelfEntries } from "../scripts/dungeon-combat.mjs";
import { validatePossessionTable, setPossessionTable } from "../scripts/npc-fungal-possession.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";

// #1702: offering and executing Fungal Possession against the real pf2e 8.7.2 item and the reviewed table.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const SLICE = load("tests/fixtures/npc-fungal-possession-slice.json").entries[0];
const TABLE = validatePossessionTable(load("data/npc-fungal-possession.json")).entries;

beforeEach(() => {
  installGlobals();
  setPossessionTable(TABLE);
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = 7; return this; }
    async toMessage() {}
  };
});
afterEach(() => setPossessionTable(null));

function realItem(overrides = {}) {
  const item = structuredClone(SLICE.item);
  return { ...item, id: "fp1", uuid: "Actor.c1.Item.fp1", slug: null, ...overrides, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) };
}

const killedStrike = (over = {}) => ({ round: 2, index: 0, worldTime: 990, kind: "strike", name: "jaws", outcome: "success", targetIds: ["host"], damagedIds: ["host"], killed: true, targetSize: "med", ...over });
const logOf = (...events) => ({ current: events, previous: [], heldHpAtTurnEnd: {} });

function world({ log, hp = 100, max = 161, hostSize = "med", hostOnScene = true } = {}) {
  const item = realItem();
  const hpState = { value: hp, max, temp: 0 };
  const actor = {
    id: "c1", uuid: "Actor.c1", type: "npc", flags: {}, items: [item], itemTypes: { action: [item], effect: [], condition: [] },
    system: { attributes: { hp: hpState }, traits: { value: [], size: { value: "tiny" } }, movement: { speeds: { land: { value: 15 } } } },
    getRollData: () => ({}),
    applyDamage: vi.fn(async ({ damage }) => { hpState.value = Math.max(0, Math.min(hpState.max, hpState.value - damage)); }),
    conditions: [],
  };
  const tokens = new Map();
  const mkToken = (id, x, y) => {
    const t = { id, x, y, width: 1, height: 1, disposition: 1, uuid: `Scene.s.Token.${id}`, parent: null, update: vi.fn(async function (changes) { Object.assign(this, changes); }) };
    return t;
  };
  const npcToken = mkToken("t-c1", 0, 0);
  npcToken.disposition = -1;
  const hostToken = mkToken("t-host", 300, 200);
  tokens.set(npcToken.id, npcToken);
  if (hostOnScene) tokens.set(hostToken.id, hostToken);
  const npc = { id: "c1", name: "c1", isDefeated: false, actor, token: npcToken, tokenId: npcToken.id };
  const hostActor = { id: "a-host", type: "character", system: { attributes: { hp: { value: 0, max: 10 } }, traits: { value: [], size: { value: hostSize } } }, conditions: [] };
  const host = { id: "host", name: "host", isDefeated: true, actor: hostActor, token: hostToken, tokenId: hostToken.id };
  const flags = { creatureEvents: { c1: log } };
  const combat = {
    round: 2, turn: 0, scene: { grid: { size: 100, distance: 5 }, tokens: { get: (id) => tokens.get(id) } },
    combatants: [npc, host], turns: [npc, host],
    getFlag: (_m, key) => flags[key],
    setFlag: vi.fn(async (_m, key, value) => { flags[key] = value; }),
  };
  return { combat, npc, host, hostToken, npcToken, actor, item, hpState };
}

describe("offering Fungal Possession (#1702)", () => {
  it("is offered after a Strike that killed a Medium target, for 2 actions", async () => {
    const w = world({ log: logOf(killedStrike()) });
    const live = await possessionCandidate(w.combat, w.npc, w.item);
    expect(live).toMatchObject({ entry: { key: "fungal-possession|cythnophorian" }, corpseTokenId: "t-host" });
    const entries = await computeNpcSelfEntries(w.combat, w.npc, 3);
    expect(entries.filter((e) => e.family === "fungalPossession")).toHaveLength(1);
    expect(entries.find((e) => e.family === "fungalPossession")).toMatchObject({ cost: 2, name: "Fungal Possession" });
    expect((await computeNpcSelfEntries(w.combat, w.npc, 1)).some((e) => e.family === "fungalPossession")).toBe(false);
  });
  it("is not offered after a Large kill, a hit that did not kill, a miss, a Stride in between, or with an empty log", async () => {
    const cases = {
      large: logOf(killedStrike({ targetSize: "lg" })),
      notKilled: logOf(killedStrike({ killed: false })),
      miss: logOf(killedStrike({ outcome: "failure", killed: false, damagedIds: [] })),
      stride: logOf(killedStrike(), { round: 2, index: 1, worldTime: 991, kind: "move", name: "stride", targetIds: [], damagedIds: [], move: { mode: "land", feet: 15 } }),
      empty: logOf(),
    };
    for (const [name, log] of Object.entries(cases)) {
      const w = world({ log });
      expect(await possessionCandidate(w.combat, w.npc, w.item), name).toBeNull();
    }
  });
  it("is not offered when the text changed, or when the corpse token is gone", async () => {
    const changed = world({ log: logOf(killedStrike()) });
    changed.item.system.description.value = changed.item.system.description.value.replace("3d4", "4d4");
    expect(await possessionCandidate(changed.combat, changed.npc, changed.item)).toBeNull();
    const gone = world({ log: logOf(killedStrike()), hostOnScene: false });
    expect(await possessionCandidate(gone.combat, gone.npc, gone.item)).toBeNull();
  });
});

describe("executing Fungal Possession (#1702)", () => {
  const run = async (w) => {
    const candidate = { type: "npcSelf", family: "fungalPossession", itemId: w.item.id };
    return executeNpcSelfCandidate(w.combat, w.npc, candidate);
  };
  it("heals 3d4, moves onto the corpse's cell with teleport, posts the card and leaves the corpse and Speeds alone", async () => {
    const w = world({ log: logOf(killedStrike()), hp: 100 });
    const speedsBefore = structuredClone(w.actor.system.movement);
    const result = await run(w);
    expect(result).toMatchObject({ performed: true, attacks: 0 });
    expect(w.hpState.value).toBe(107); // the mocked 3d4 roll
    expect(w.npcToken.update).toHaveBeenCalledWith({ x: 300, y: 200 }, { pf2edcScripted: true });
    expect(w.item.toMessage).toHaveBeenCalledTimes(1);
    expect(w.host.isDefeated).toBe(true);
    expect(w.hostToken.update).not.toHaveBeenCalled();
    expect(w.actor.system.movement).toEqual(speedsBefore);
  });
  it("caps the healing at maximum HP", async () => {
    const w = world({ log: logOf(killedStrike()), hp: 158, max: 161 });
    expect((await run(w)).performed).toBe(true);
    expect(w.hpState.value).toBe(161);
  });
  it("a missing corpse token returns performed false and spends nothing", async () => {
    const w = world({ log: logOf(killedStrike()), hostOnScene: false });
    const result = await run(w);
    expect(result).toMatchObject({ performed: false });
    expect(w.item.toMessage).not.toHaveBeenCalled();
    expect(w.hpState.value).toBe(100);
    expect(w.npcToken.update).not.toHaveBeenCalled();
  });
  it("the history is re-read at execution: a Stride since offering means nothing happens", async () => {
    const w = world({ log: logOf(killedStrike(), { round: 2, index: 1, worldTime: 991, kind: "move", name: "stride", targetIds: [], damagedIds: [] }) });
    expect(await run(w)).toMatchObject({ performed: false });
    expect(w.hpState.value).toBe(100);
  });
});
