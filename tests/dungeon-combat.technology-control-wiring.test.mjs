import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

// #2340: the dungeon-combat.mjs wiring of Technology Control -- the real Synthetic Khismar item text and the shipped table, the
// pair read from the combat (opponents as the module reads them), and the marker written on the construct's actor.
const MID = "pf2e-dungeon-crawl";
const data = checkPf2eDataDir();
const raw = readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8");

let combatApi;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => JSON.parse(raw) }));
  combatApi = await import("../scripts/dungeon-combat.mjs");
});
beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.foundry = { ...(globalThis.foundry ?? {}), utils: { ...(globalThis.foundry?.utils ?? {}), escapeHTML: (t) => String(t) } };
  globalThis.game = { ...(globalThis.game ?? {}), time: { worldTime: 500 }, pf2e: { Modifier: class { constructor(d) { Object.assign(this, d); } } } };
});
afterEach(() => vi.restoreAllMocks());

class FoundryCollection extends Map {
  constructor(docs) { super(docs.map((d) => [d.id, d])); }
  [Symbol.iterator]() { return this.values(); }
  get contents() { return [...this.values()]; }
  filter(fn) { return this.contents.filter(fn); }
  find(fn) { return this.contents.find(fn); }
}

function setup(file = "synthetic-khismar-5-6") {
  const real = JSON.parse(readFileSync(`${data.packsDir}/pfs-season-1-bestiary/1-24/${file}.json`, "utf8")).items.find((i) => i.name === "Technology Control");
  const item = { ...structuredClone(real), id: "i1", type: "action", toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}) };
  const khFlags = {};
  const khismar = { name: "Synthetic Khismar", uuid: "Actor.khismar", type: "npc", level: 6, items: [item], itemTypes: { action: [item], effect: [] }, rollOptions: {}, system: { details: { level: { value: 6 } } }, getFlag: (m, k) => khFlags[k], setFlag: vi.fn() };
  const conFlags = {};
  const construct = {
    name: "Guard Bot", uuid: "Actor.bot", type: "npc", traits: new Set(["construct", "technological"]), system: { traits: { value: ["construct", "technological"] }, movement: { speeds: { land: { value: 30 } } } },
    getFlag: (m, k) => conFlags[k], setFlag: vi.fn(async (m, k, v) => { conFlags[k] = v; }),
  };
  const pc = { name: "Hero", uuid: "Actor.pc", type: "character", traits: new Set(), system: { traits: { value: [] } }, getFlag: () => undefined };
  const tok = (id, gx, disposition, actor) => ({ id, name: id, x: gx * 100, y: 0, width: 1, height: 1, disposition, actor });
  const kTok = tok("kTok", 0, -1, khismar), cTok = tok("cTok", 4, 1, construct), pTok = tok("pTok", 7, 1, pc);
  const mk = (id, token) => ({ id, name: token.name, token, actor: token.actor, isDefeated: false, getFlag: () => undefined });
  const combatants = [mk("k", kTok), mk("c", cTok), mk("p", pTok)];
  const scene = { id: "sc1", grid: { size: 100, distance: 5 }, tokens: new FoundryCollection([kTok, cTok, pTok]), tiles: new FoundryCollection([]), regions: new FoundryCollection([]), getFlag: () => undefined };
  const combat = { id: "cb1", round: 2, turn: 0, getFlag: () => undefined, combatants: new FoundryCollection(combatants), turns: combatants, scene };
  combatants.forEach((c) => { c.parent = combat; });
  return { item, combatant: combatants[0], construct, conFlags, combat };
}

describe.skipIf(data.missing)("Technology Control wiring in dungeon-combat (#2340)", () => {
  it("offers the free action with the real item text: a hostile technological construct and an opponent of Khismar in its reach", async () => {
    requirePf2eDataDir();
    const s = setup();
    const entries = await combatApi.computeNpcProseEntries(s.combat, s.combatant, 0);
    expect(entries).toEqual([expect.objectContaining({ family: "prose", entryKey: "technology-control|synthetic-khismar-5-6", targetTokenId: "cTok", chosenTokenId: "pTok", cost: 0, mode: "on" })]);
  });
  it("matches the 7-8 text too, and offers nothing when the construct lacks the trait", async () => {
    requirePf2eDataDir();
    const s = setup("synthetic-khismar-7-8");
    expect((await combatApi.computeNpcProseEntries(s.combat, s.combatant, 3))[0]).toMatchObject({ entryKey: "technology-control|synthetic-khismar-7-8" });
    const none = setup();
    none.construct.traits = new Set(["construct"]);
    expect(await combatApi.computeNpcProseEntries(none.combat, none.combatant, 3)).toEqual([]);
  });
  it("executing writes the marker on the construct's actor flag, until the end of its next turn, and uses the frequency", async () => {
    requirePf2eDataDir();
    const s = setup();
    const [candidate] = await combatApi.computeNpcProseEntries(s.combat, s.combatant, 0);
    const out = await combatApi.executeNpcSelfCandidate(s.combat, s.combatant, candidate);
    expect(out.performed).toBe(true);
    expect(s.construct.setFlag).toHaveBeenCalledTimes(1);
    expect(s.construct.setFlag).toHaveBeenCalledWith(MID, "technologyControl", {
      chosenActorUuid: "Actor.pc", chosenTokenId: "pTok", sourceActorUuid: "Actor.khismar", combatId: "cb1", round: 2, expiresWorldTime: null, until: { round: 2, turn: 2 },
    });
    expect(s.item.update).toHaveBeenCalledWith({ "system.frequency.value": 0 });
  });
});

// Task 2: the construct seams in dungeon-combat.mjs (one line each).
describe("Technology Control construct seams (#2340)", () => {
  const src = readCombatSource();
  it("both Strike seams pass the extras through withControlExtras", () => {
    expect(src).toMatch(/preAttackAssist\(combat, combatant, target, withControlExtras\(combat, combatant, target, null\)\)/);
    expect(src).toMatch(/preAttackAssist\(combat, combatant, target, withControlExtras\(combat, combatant, target, extras\)\)/);
  });
  it("rollSaveWithReactions lowers the DC first", () => {
    expect(src).toMatch(/export async function rollSaveWithReactions\([^)]*\) \{\n  dc = controlDc\(combat, caster, target, dc\);/);
  });
  it("the candidate list is narrowed beside withCompulsion", () => {
    expect(src).toMatch(/withTechnologyControl\(withCompulsion\(/);
  });
  it("imports the module", () => {
    expect(src).toMatch(/from "\.\/technology-control-combat\.mjs"/);
  });
});
