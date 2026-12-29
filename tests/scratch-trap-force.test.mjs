// #4177: selectTrap's `force` seam: a named table trap replaces the level-band pick for a site it satisfies; it still needs an `on` row and a matching text hash.
import { describe, it, expect, beforeEach } from "vitest";
import { selectTrap } from "../scripts/trap-library.mjs";
import { setTrapPlacementTable } from "../scripts/trap-placement.mjs";

const hz = (id, name, level, pack = "pf2e.hazards") => ({ pack, id, name, level, traits: ["trap"] });
const HAZARDS = [hz("a", "Made-Up Door Snare", 18), hz("b", "Made-Up Floor Plate", 4), hz("c", "Made-Up Door Snare", 2, "other.pack")];
const row = (tag, extra = {}) => ({ tag, textHash: "h", status: "on", ...extra });
const api = (over = {}) => ({
  findHazards: async (o = {}) => HAZARDS.filter((h) => (o.minLevel == null || h.level >= o.minLevel) && (o.maxLevel == null || h.level <= o.maxLevel)),
  classifyHazard: async () => ({ automatable: true }),
  hazardTextHash: async () => "h",
  ...over,
});
const DOOR_SITE = { kind: "room", doorCells: [{ gx: 1, gy: 1 }], lockedDoorCells: [], pitBlocks: [], wallCells: [] };
const CORRIDOR_SITE = { kind: "corridor", corridorCells: 4 };

beforeEach(() => {
  setTrapPlacementTable(new Map([["Made-Up Door Snare", row("door")], ["Made-Up Floor Plate", row("any")], ["other.pack/Made-Up Door Snare", row("door", { pack: "other.pack", name: "Made-Up Door Snare" })]]));
});

describe("selectTrap force (#4177)", () => {
  it("returns the named door trap for a door site even though its level (18) is outside the band", async () => {
    const t = await selectTrap({ api: api(), partyLevel: 4, site: DOOR_SITE, rng: () => 0, force: { name: "Made-Up Door Snare" } });
    expect(t).toMatchObject({ id: "a", name: "Made-Up Door Snare", placement: { tag: "door" }, automatable: true });
  });
  it("a pack narrows the match", async () => {
    const t = await selectTrap({ api: api(), partyLevel: 4, site: DOOR_SITE, rng: () => 0, force: { name: "Made-Up Door Snare", pack: "other.pack" } });
    expect(t?.id).toBe("c");
  });
  it("a site the trap does not fit keeps the normal pick", async () => {
    const t = await selectTrap({ api: api(), partyLevel: 4, site: CORRIDOR_SITE, rng: () => 0, force: { name: "Made-Up Door Snare" } });
    expect(t?.id).toBe("b");
  });
  it("a name with no row, or an off row, or a hash mismatch falls back to the normal pick", async () => {
    expect((await selectTrap({ api: api(), partyLevel: 4, site: DOOR_SITE, rng: () => 0, force: { name: "No Such Trap" } }))?.id).toBe("b");
    setTrapPlacementTable(new Map([["Made-Up Door Snare", row("door", { status: "off", reason: "not modelled" })], ["Made-Up Floor Plate", row("any")]]));
    expect((await selectTrap({ api: api(), partyLevel: 4, site: DOOR_SITE, rng: () => 0, force: { name: "Made-Up Door Snare" } }))?.id).toBe("b");
    setTrapPlacementTable(new Map([["Made-Up Door Snare", row("door")], ["Made-Up Floor Plate", row("any")]]));
    expect((await selectTrap({ api: api({ hazardTextHash: async () => "drifted" }), partyLevel: 4, site: DOOR_SITE, rng: () => 0, force: { name: "Made-Up Door Snare" } }))).toBeNull();
  });
  it("force null changes nothing", async () => {
    const t = await selectTrap({ api: api(), partyLevel: 4, site: DOOR_SITE, rng: () => 0, force: null });
    expect(t?.id).toBe("b");
  });
});
