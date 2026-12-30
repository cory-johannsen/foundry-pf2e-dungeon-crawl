import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { buildTable, ADVENTURE_ROWS } from "../tools/gen-trap-placement.mjs";
import { validateTrapPlacementTable, setTrapPlacementTable, placementFor, trapTextHash, siteSatisfies, hazardPacksFromTable } from "../scripts/trap-placement.mjs";
import { selectTrap } from "../scripts/trap-library.mjs";

// #4309: Blood Drain (pf2e.shades-of-blood-bestiary, level 6, complex) is placed through the generator's trap table: a reviewed `on` row (tag room, trigger walk).
// The pack keeps its hazards in book folders (book-3-to-blot-out-the-sun/blood-drain.json), which the generator did not read: a nested doc is read only for a
// row ADVENTURE_ROWS names, so no other nested trap changes the table.
const KEY = "pf2e.shades-of-blood-bestiary/Blood Drain";
const SHIPPED = JSON.parse(readFileSync(new URL("../data/trap-placement.json", import.meta.url), "utf8"));
const PACK = checkPf2eDataDir();
const docPath = () => `${PACK.packsDir}/shades-of-blood-bestiary/book-3-to-blot-out-the-sun/blood-drain.json`;

describe("the shipped row", () => {
  it("is on, a room trap that fires on walk, with its reviewer note", () => {
    expect(SHIPPED.traps[KEY]).toMatchObject({ pack: "pf2e.shades-of-blood-bestiary", name: "Blood Drain", tag: "room", status: "on", trigger: "walk" });
    expect(SHIPPED.traps[KEY].textHash).toMatch(/^[0-9a-f]{14}$/);
    expect(SHIPPED.traps[KEY].reviewer.length).toBeGreaterThan(10);
    expect(validateTrapPlacementTable(SHIPPED).problems).toEqual([]);
  });
  it("is reviewed in ADVENTURE_ROWS as an on room row", () => {
    expect(ADVENTURE_ROWS[KEY]).toEqual(["on", "room"]);
  });
  it("names its pack, so the library's trap search reads that pack", () => {
    expect(hazardPacksFromTable(validateTrapPlacementTable(SHIPPED).entries)).toContain("pf2e.shades-of-blood-bestiary");
  });
});

describe.skipIf(PACK.missing || !PACK.ok)("against the pinned pack", () => {
  const doc = () => JSON.parse(readFileSync(docPath(), "utf8"));
  it("the generator output is exactly the committed table, and its row hashes the pack document", () => {
    const built = buildTable(PACK.packsDir);
    expect(built).toEqual(SHIPPED);
    expect(built.traps[KEY].textHash).toBe(trapTextHash(doc()));
  });
  it("no other nested trap enters the table: the shades pack has exactly this one row", () => {
    expect(Object.keys(SHIPPED.traps).filter((k) => k.startsWith("pf2e.shades-of-blood-bestiary/"))).toEqual([KEY]);
    expect(Object.keys(SHIPPED.traps)).toHaveLength(123);
  });
  it("a changed pack text stops the row matching (whole or nothing)", () => {
    const changed = doc();
    changed.system.details.description += "<p>It is also in every hallway.</p>";
    expect(placementFor({ name: "Blood Drain", pack: "pf2e.shades-of-blood-bestiary", hash: trapTextHash(doc()) }, validateTrapPlacementTable(SHIPPED).entries)).toEqual({ tag: "room" });
    expect(placementFor({ name: "Blood Drain", pack: "pf2e.shades-of-blood-bestiary", hash: trapTextHash(changed) }, validateTrapPlacementTable(SHIPPED).entries)).toBeNull();
  });
  it("is a complex trap of level 6 whose only adventure reference is flavour about a deity (Nin), not a character the trap needs", () => {
    const d = doc();
    expect(d.system.details.isComplex).toBe(true);
    expect(d.system.details.level.value).toBe(6);
    expect(d.system.details.description).toMatch(/Nin/);
    const nin = JSON.parse(readFileSync(`${PACK.packsDir}/deities/other-gods/nin.json`, "utf8"));
    expect(nin.type).toBe("deity");
  });
});

describe("the generator's trap search picks it for a room (#4309)", () => {
  const entries = validateTrapPlacementTable(SHIPPED).entries;
  const HASH = SHIPPED.traps[KEY]?.textHash;
  const api = (extra = {}) => ({
    findHazards: async () => [{ pack: "pf2e.shades-of-blood-bestiary", id: "bd", name: "Blood Drain", level: 6, traits: ["trap", "magical", "complex"] }],
    hazardTextHash: async () => HASH,
    classifyHazard: async () => ({ automatable: true }),
    ...extra,
  });
  beforeAll(() => setTrapPlacementTable(entries));
  afterAll(() => setTrapPlacementTable(new Map()));
  it("a room site gets Blood Drain with its placement; a corridor does not", async () => {
    const room = await selectTrap({ api: api(), partyLevel: 6, rng: () => 0, site: { kind: "room" } });
    expect(room).toMatchObject({ name: "Blood Drain", pack: "pf2e.shades-of-blood-bestiary", placement: { tag: "room" } });
    expect(siteSatisfies(room.placement, { kind: "room" })).toBe(true);
    expect(await selectTrap({ api: api(), partyLevel: 6, rng: () => 0, site: { kind: "corridor", corridorCells: 9 } })).toBeNull();
  });
  it("a live document whose text changed is not picked", async () => {
    expect(await selectTrap({ api: api({ hazardTextHash: async () => "0".repeat(14) }), partyLevel: 6, rng: () => 0, site: { kind: "room" } })).toBeNull();
  });
  it("a scratch dungeon can force it by name", async () => {
    const forced = await selectTrap({ api: api(), partyLevel: 1, rng: () => 0, site: { kind: "room" }, force: { name: "Blood Drain", pack: "pf2e.shades-of-blood-bestiary" } });
    expect(forced.name).toBe("Blood Drain");
  });
});
