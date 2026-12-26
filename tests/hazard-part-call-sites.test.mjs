import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// #3688: the two call sites of placeHazardParts: generation (populateSlotTrap) and the join-time top-up (joinHazard), with the real Malevolent Mannequins row.
const spawn = vi.hoisted(() => ({ tokenId: "t-b" }));
vi.mock("../scripts/trap-library.mjs", () => ({ selectTrap: vi.fn(async () => ({ pack: "pf2e.hazards", id: "trap1" })) }));
vi.mock("../scripts/data-loader.mjs", async (importOriginal) => ({ ...(await importOriginal()), loadCreatureArt: vi.fn(async () => ({})) }));
vi.mock("../scripts/creature-art.mjs", async (importOriginal) => ({ ...(await importOriginal()), findCreatureArt: vi.fn(() => null) }));
vi.mock("../scripts/dungeon-runner.mjs", async (importOriginal) => ({ ...(await importOriginal()), ensureTrapState: vi.fn(async () => {}) }));
vi.mock("../scripts/foundry-api.mjs", () => ({ makeFoundryApi: () => ({ spawnCreatures: async () => [{ actorId: "world-actor", tokenId: spawn.tokenId }] }) }));

import { populateSlotTrap } from "../scripts/dungeon-scene.mjs";
import { joinHazard, hazardTurn, setRoutineTable } from "../scripts/hazard-turn.mjs";
import { mannequins, MODULE } from "./helpers/hazard-parts-fixture.mjs";

const TABLE = JSON.parse(readFileSync(new URL("../data/hazard-routines.json", import.meta.url), "utf8")).entries;
const saved = { game: globalThis.game, ui: globalThis.ui };

/** A scene the placement can create tokens in; the world actor's `getTokenDocument` builds in memory. */
function setup(opts = {}) {
  const m = mannequins(opts);
  const created = [];
  let n = 0;
  m.scene.createEmbeddedDocuments = vi.fn(async (_t, data) => data.map((d) => { created.push(d); const t = { ...m.tokens[0], id: `n${++n}`, x: d.x, y: d.y, getFlag: (mm, k) => d.flags?.[mm]?.[k] }; m.scene.tokens = { contents: [...m.scene.tokens.contents, t], get: (id) => [...m.scene.tokens.contents, t].find((x) => x.id === id) }; return t; }));
  const worldActor = { id: "world-actor", name: "Malevolent Mannequins", ...m.tokens[0].actor, setFlag: vi.fn(async () => {}), getTokenDocument: async ({ x, y }) => ({ toObject: () => ({ x, y, name: "Base", width: 1, height: 1, flags: {} }) }) };
  m.anchor.actorId = "world-actor";
  m.anchor.setFlag = vi.fn(async () => {});
  globalThis.game = { actors: { get: () => worldActor }, i18n: { localize: (k) => k, format: (k) => k } };
  globalThis.ui = { notifications: { warn: vi.fn() } };
  return { ...m, created, worldActor };
}
beforeEach(() => { setRoutineTable(TABLE); vi.spyOn(console, "warn").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { globalThis.game = saved.game; globalThis.ui = saved.ui; setRoutineTable([]); vi.restoreAllMocks(); });

const combatFor = (s, combatants = []) => ({ id: "cb", scene: s.scene, combatants: [...combatants], createEmbeddedDocuments: vi.fn(async (_t, rows) => rows.map((r, i) => ({ id: `c${i}`, ...r }))), rollInitiative: vi.fn(async () => {}) });
const hazardCombatant = (id, token) => ({ id, tokenId: token.id, token, getFlag: (m, k) => (k === "hazardCombatant" ? true : undefined) });

describe("generation: populateSlotTrap", () => {
  const rect = { gx: 0, gy: 0, gw: 10, gh: 10 };
  it("a parts trap gets its full set after the spawn; a hazard with no parts row is untouched", async () => {
    const s = setup({ n: 1 });
    await populateSlotTrap(s.scene, "slot1", { rect, partyLevel: 3, seed: "x", roomId: "r1" });
    expect(s.scene.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(s.created).toHaveLength(2);
    const plain = setup({ n: 1 });
    setRoutineTable([]);
    await populateSlotTrap(plain.scene, "slot1", { rect, partyLevel: 3, seed: "x", roomId: "r1" });
    expect(plain.scene.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe("join: joinHazard", () => {
  it("tops up a short set before the hazard joins (one combatant), and never when there are too many", async () => {
    const s = setup({ n: 1 });
    const combat = combatFor(s);
    const r = await joinHazard(combat, s.anchor);
    expect(r.joined).toBe(true);
    expect(s.created).toHaveLength(2);
    const many = setup({ n: 4 });
    expect((await joinHazard(combatFor(many), many.anchor)).joined).toBe(true);
    expect(many.created).toHaveLength(0);
  });
  it("a second part token never becomes a second combatant", async () => {
    const s = setup({ n: 3 });
    const combat = combatFor(s, [hazardCombatant("hz", s.tokens[0])]);
    expect(await joinHazard(combat, s.tokens[1])).toEqual({ joined: false, combatantId: "hz", reason: "already" });
    expect(combat.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(await joinHazard(combat, s.tokens[0])).toEqual({ joined: false, combatantId: "hz", reason: "already" });
  });
});

describe("mid-encounter deletion keeps the card", () => {
  it("two of three tokens: the module does not re-create one; the GM card says how many were found", async () => {
    const s = setup({ n: 2 });
    const combat = combatFor(s, [hazardCombatant("hz", s.anchor)]);
    combat.combatants = { contents: combat.combatants };
    const deps = { trigger: vi.fn(), whisper: vi.fn(), post: vi.fn(), gmActive: () => true, endTurn: vi.fn(async () => {}), moveToken: vi.fn(), table: TABLE };
    const res = await hazardTurn(combat, { ...combat.combatants.contents[0], actor: s.anchor.actor, token: s.anchor, isDefeated: false }, deps);
    expect(res.ran).toBe(false);
    expect(s.scene.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(deps.whisper.mock.calls[0][0]).toMatch(/2 of 3 malevolent mannequin tokens found: place the missing ones/);
  });
});
