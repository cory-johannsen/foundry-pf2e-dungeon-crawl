import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { parseMovementAbility } from "../scripts/npc-move-parse.mjs";
import {
  validateDiveTable, setDiveTable, getDiveTable, diveEntryFor, diveDescriptor, divePathLegal, diveTargetLegal, chooseDiveFreeAction, applyDiveOnHit,
} from "../scripts/npc-powerful-dive.mjs";

// #2397: Powerful Dive, the four reviewed texts (real pf2e 8.7.2 items in tests/fixtures/npc-powerful-dive-slice.json).
const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const SLICE = read("tests/fixtures/npc-powerful-dive-slice.json").entries;
const RAW = read("data/npc-powerful-dive.json");
const { entries: TABLE, problems } = validateDiveTable(RAW);
const HASHES = ["0c86ab759e77be", "177199a5b84cff", "1c84e8a893ca3f", "1f2113a9186e57"];
const APPROVED = "https://github.com/cory-johannsen/foundry-pf2e-dungeon-crawl/issues/2397#issuecomment-7851964490";
const itemOf = (h) => structuredClone(SLICE.find((e) => e.descriptionHash === h).item);

beforeEach(() => setDiveTable(TABLE));
afterEach(() => setDiveTable(null));

describe("the table", () => {
  it("validates, covers the four texts and pins each to its real item", () => {
    expect(problems).toEqual([]);
    expect(TABLE.map((e) => e.descriptionHash).sort()).toEqual([...HASHES].sort());
    for (const e of TABLE) {
      expect(e.approvedBy).toBe(APPROVED);
      expect(e.name).toBe("Powerful Dive");
      expect(e.fixture).toEqual({ name: e.name, descriptionHash: e.descriptionHash });
      expect(e.move).toEqual({ mode: "fly", forwardFeet: 20, descendFeet: 10 });
      expect(e.strike).toEqual({ limb: "claw", sizeAtMostCarrier: true });
      expect(e.onHit).toEqual({ default: "grab", alternative: "prone" });
      expect(descriptionHash(itemOf(e.descriptionHash).system.description.value)).toBe(e.descriptionHash);
    }
  });
  it("the single fly height and the net-distance reading of 'forward' are recorded as named limits", () => {
    for (const e of TABLE) expect(e.reviewer).toMatch(/single fly height/i);
    for (const e of TABLE) expect(e.reviewer).toMatch(/net distance/i);
  });
  it("the shipped file passes the JSON schema, which rejects a bad entry", () => {
    const schema = read("data/schema/npc-powerful-dive.schema.json");
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(RAW), JSON.stringify(validate.errors)).toBe(true);
    const bad = structuredClone(RAW);
    bad.entries[0].descriptionHash = "nope";
    expect(validate(bad)).toBe(false);
    const extra = structuredClone(RAW);
    extra.entries[0].move.sneaky = 1;
    expect(validate(extra)).toBe(false);
  });
  it("the validator drops a bad row, a duplicate and a drifted fixture, and keeps the rest", () => {
    const raw = structuredClone(RAW);
    raw.entries.push({ ...structuredClone(raw.entries[0]) }); // duplicate
    raw.entries.push({ ...structuredClone(raw.entries[1]), key: "powerful-dive|x-000000", descriptionHash: "0000000000000a", fixture: { name: "Powerful Dive", descriptionHash: "0000000000000b" } });
    const r = validateDiveTable(raw);
    expect(r.entries).toHaveLength(4);
    expect(r.problems).toHaveLength(2);
    expect(validateDiveTable({}).entries).toEqual([]);
  });
});

describe("the matcher and the descriptor", () => {
  it.each(HASHES)("%s matches its real item and builds a fly-then-claw-Strike descriptor", (h) => {
    const item = itemOf(h);
    expect(diveEntryFor(item)?.descriptionHash).toBe(h);
    const d = diveDescriptor(diveEntryFor(item), item);
    expect(d).toMatchObject({ cost: 2, mode: "auto" });
    expect(d.plan).toMatchObject({ kind: "move", modes: ["fly"], speedFactor: 1, strike: { limbs: ["claw"], timing: "end" }, dive: { forwardFeet: 20, descendFeet: 10, sizeAtMostCarrier: true, onHit: { default: "grab", alternative: "prone" } } });
  });
  it("the grammar alone rejects all four texts (why the table exists)", () => {
    for (const h of HASHES) expect(parseMovementAbility(itemOf(h))).toBeNull();
  });
  it("a changed text, another name, a reaction and no table give no entry", () => {
    const item = itemOf(HASHES[0]);
    item.system.description.value = item.system.description.value.replace("at least 20 feet", "at least 10 feet");
    expect(diveEntryFor(item)).toBeNull();
    expect(diveEntryFor({ ...itemOf(HASHES[0]), name: "Powerful Leap" })).toBeNull();
    setDiveTable(null);
    expect(getDiveTable()).toEqual([]);
    expect(diveEntryFor(itemOf(HASHES[0]))).toBeNull();
    setDiveTable(TABLE);
    const reaction = itemOf(HASHES[0]);
    reaction.system.actionType = { value: "reaction" };
    expect(diveDescriptor(diveEntryFor(reaction), reaction)).toBeNull();
  });
});

describe("divePathLegal: forward 20 ft (walk and net distance) and descend 10 ft, on the single fly height", () => {
  const rule = { forwardFeet: 20, descendFeet: 10 };
  const ok = { walkFeet: 25, netFeet: 25, startElevation: 10, landingElevation: 0 };
  it("passes at exactly 20 forward and exactly 10 down", () => {
    expect(divePathLegal({ walkFeet: 20, netFeet: 20, startElevation: 10, landingElevation: 0 }, rule)).toBe(true);
    expect(divePathLegal(ok, rule)).toBe(true);
  });
  it("fails just under either limit", () => {
    expect(divePathLegal({ ...ok, walkFeet: 19.9, netFeet: 19.9 }, rule)).toBe(false);
    expect(divePathLegal({ ...ok, startElevation: 9.9 }, rule)).toBe(false);
  });
  it("fails when the walk is long but the end is not 20 ft from the start (wandering is not forward)", () => {
    expect(divePathLegal({ ...ok, walkFeet: 40, netFeet: 10 }, rule)).toBe(false);
  });
  it("a grounded carrier cannot dive; a target at the carrier's own height does not qualify; a lower target does", () => {
    expect(divePathLegal({ ...ok, startElevation: 0 }, rule)).toBe(false);
    expect(divePathLegal({ ...ok, startElevation: 10, landingElevation: 10 }, rule)).toBe(false);
    expect(divePathLegal({ ...ok, startElevation: 20, landingElevation: 10 }, rule)).toBe(true);
  });
  it("unreadable numbers fail closed", () => {
    expect(divePathLegal({ ...ok, startElevation: undefined }, rule)).toBe(false);
    expect(divePathLegal({ ...ok, walkFeet: NaN }, rule)).toBe(false);
    expect(divePathLegal(null, rule)).toBe(false);
  });
});

describe("diveTargetLegal: an enemy the carrier's size or smaller", () => {
  it("Medium and smaller pass for a Medium carrier; Large and bigger do not; the same size passes", () => {
    for (const t of ["tiny", "sm", "med"]) expect(diveTargetLegal("med", t), t).toBe(true);
    for (const t of ["lg", "huge", "grg"]) expect(diveTargetLegal("med", t), t).toBe(false);
    expect(diveTargetLegal("lg", "lg")).toBe(true);
    expect(diveTargetLegal("lg", "huge")).toBe(false);
  });
  it("an unreadable size is not legal", () => {
    expect(diveTargetLegal("med", undefined)).toBe(false);
    expect(diveTargetLegal(undefined, "med")).toBe(false);
  });
});

describe("#3734: the claw's own Grab is the dive's one effect", () => {
  it("chooses 'claw-grab' when the claw took hold, whatever Punishing Momentum says, and never prone", () => {
    expect(chooseDiveFreeAction({ hasPunishingMomentum: true, targetAlreadyHeld: false, grabbedByClaw: true })).toBe("claw-grab");
    expect(chooseDiveFreeAction({ hasPunishingMomentum: false, targetAlreadyHeld: false, grabbedByClaw: true })).toBe("claw-grab");
  });
  it("a target held before the dive keeps prone even if the flag were set", () => {
    expect(chooseDiveFreeAction({ hasPunishingMomentum: true, targetAlreadyHeld: true, grabbedByClaw: true })).toBe("prone");
  });
  it("applyDiveOnHit records the target as grabbed, adds no second Grab and no Prone", async () => {
    const grab = vi.fn(); const prone = vi.fn();
    const r = await applyDiveOnHit({ id: "t1", name: "Ada" }, "success", {}, { hasPunishingMomentum: true, targetAlreadyHeld: false, grabbedByClaw: true, grab, prone });
    expect(r).toEqual({ action: "claw-grab", grabbedIds: ["t1"], note: "Powerful Dive: Ada is already Grabbed by the claw" });
    expect(grab).not.toHaveBeenCalled();
    expect(prone).not.toHaveBeenCalled();
  });
  it("a miss still does nothing", async () => {
    const r = await applyDiveOnHit({ id: "t1" }, "failure", {}, { grabbedByClaw: true });
    expect(r).toEqual({ action: null, grabbedIds: [], note: null });
  });
});

describe("chooseDiveFreeAction: Grab by default", () => {
  it("Grab when the carrier has Punishing Momentum and holds nothing of this target", () => {
    expect(chooseDiveFreeAction({ hasPunishingMomentum: true, targetAlreadyHeld: false })).toBe("grab");
  });
  it("Prone with no Punishing Momentum item, or a target the carrier already holds", () => {
    expect(chooseDiveFreeAction({ hasPunishingMomentum: false, targetAlreadyHeld: false })).toBe("prone");
    expect(chooseDiveFreeAction({ hasPunishingMomentum: true, targetAlreadyHeld: true })).toBe("prone");
  });
});
