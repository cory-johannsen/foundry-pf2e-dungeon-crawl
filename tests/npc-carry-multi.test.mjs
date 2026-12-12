// tests/npc-carry-multi.test.mjs
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { strideByPosture, finishCarry, computeNpcMoveEntries } from "../scripts/dungeon-combat.mjs";
import { recordGrab, grabEntriesOf, releaseGrab, setGrabCarry } from "../scripts/dungeon-strike-riders.mjs";
import { setCarryTable, validateCarryTable } from "../scripts/npc-carry.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { G, installGlobals, makeCombatant, makeCombat } from "./helpers/feat-execution-fixture.mjs";

// #1865: a grabber holds several creatures and a carry brings every permitted one along, each into
// its own open square beside the carrier. A test-local carry ability stands in for the army's row
// (Task 3 ships the real one): Stride at full Speed, Restrained or Grabbed, Encumbered at Gargantuan.

const TEXT = "<p><strong>Effect</strong> The army Strides up to its Speed, carrying any restrained creatures with it.</p>";
const itemOf = () => ({ type: "action", name: "Test Haul", system: { description: { value: TEXT } } });
const entry = (extra = {}) => ({
  name: "Test Haul", descriptionHash: descriptionHash(TEXT), mode: "stride", kind: "action", speedFraction: 1,
  conditions: ["restrained", "grabbed"], encumberedAtSize: "gargantuan", ...extra,
});
const cellOf = (c) => ({ gx: Math.round(c.token.x / G), gy: Math.round(c.token.y / G) });
const cheb = (a, b) => Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy));
const slugs = (c) => c.actor.conditions.map((x) => x.slug);

function mk({ id, gx, gy, disposition, size = "med", type = "npc", items = [], conditions = [] }) {
  const c = makeCombatant({ id, gx, gy, disposition, type, speed: 30 });
  c.actor.system.traits.size.value = size;
  c.actor.items = items;
  c.actor.conditions = conditions.map((slug) => ({ slug }));
  c.token.elevation = 0;
  c.actor.increaseCondition = vi.fn(async function (slug) { this.conditions = [...this.conditions, { slug }]; });
  c.actor.decreaseCondition = vi.fn(async function (slug) { this.conditions = this.conditions.filter((x) => x.slug !== slug); });
  return c;
}

/** The carrier at (1,1) holds `captives` (specs); `gob` is far east. */
async function board({ captives, extra = [], width = 40 }) {
  const carrier = mk({ id: "carrier", gx: 1, gy: 1, disposition: -1, items: [itemOf()] });
  carrier.actor.itemTypes.action = [];
  const held = captives.map((spec) => mk({ disposition: 1, type: "character", conditions: ["restrained"], ...spec }));
  const gob = mk({ id: "gob", gx: width - 2, gy: 1, disposition: 1 });
  const others = [...held, gob, ...extra];
  const combat = makeCombat(carrier, others, { picks: [], width });
  combat.turns = [carrier, ...others];
  combat.combatants = Object.assign([carrier, ...others], { get: (id) => [carrier, ...others].find((c) => c.id === id) });
  combat.round = 1;
  for (const c of held) await recordGrab(combat, carrier, c, { limb: "mandibles", single: false });
  return { combat, carrier, held, gob };
}

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  setCarryTable([entry()]);
});
afterEach(() => setCarryTable(null));

const A = { id: "a", gx: 0, gy: 1 };
const B = { id: "b", gx: 1, gy: 0 };

describe("a carry brings every held creature along (#1865)", () => {
  it("two captives end in two different squares adjacent to the carrier, neither on its square", async () => {
    const { combat, carrier, held, gob } = await board({ captives: [A, B] });
    expect(await strideByPosture(combat, carrier, "approach", gob)).toBe("moved");
    const [a, b] = held;
    expect(cheb(cellOf(a), cellOf(carrier))).toBe(1);
    expect(cheb(cellOf(b), cellOf(carrier))).toBe(1);
    expect(cellOf(a)).not.toEqual(cellOf(b));
    expect(cellOf(a)).not.toEqual(cellOf(carrier));
    expect(cellOf(b)).not.toEqual(cellOf(carrier));
    expect(grabEntriesOf(combat, "carrier").map((e) => [e.targetId, e.carry?.mode])).toEqual([["a", "stride"], ["b", "stride"]]);
    expect(slugs(a)).toContain("restrained");
    expect(slugs(b)).toContain("restrained");
  });

  it("one free square: the first in list order lands, the second is released with a note naming it", async () => {
    const ring = [];
    // the carrier ends at (5,1); fill every adjacent square but (4,1)
    for (const [gx, gy] of [[4, 0], [5, 0], [6, 0], [6, 1], [4, 2], [5, 2], [6, 2]]) ring.push(mk({ id: `r${gx}${gy}`, gx, gy, disposition: 1 }));
    const { combat, carrier, held } = await board({ captives: [{ ...A, gx: 0, gy: 1 }, { ...B, gx: 0, gy: 2 }], extra: ring });
    for (const e of grabEntriesOf(combat, "carrier")) await setGrabCarry(combat, "carrier", { mode: "stride", restoreElevation: 0, encumberedApplied: false }, { targetId: e.targetId });
    carrier.token.x = 5 * G;
    const out = await finishCarry(combat, carrier, { start: { gx: 1, gy: 1 }, gridSize: G });
    const [a, b] = held;
    expect(out).toMatchObject({ placed: true, released: true });
    expect(cellOf(a)).toEqual({ gx: 4, gy: 1 });
    expect(cellOf(b)).toEqual({ gx: 0, gy: 2 });
    expect(grabEntriesOf(combat, "carrier").map((e) => e.targetId)).toEqual(["a"]);
    expect(slugs(a)).toContain("restrained");
    expect(slugs(b)).not.toContain("restrained");
    expect(globalThis.ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("b") }));
    expect(globalThis.ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("no open square") }));
  });

  it("a captive defeated mid-move is released without blocking the others", async () => {
    const { combat, carrier, held } = await board({ captives: [A, B] });
    for (const e of grabEntriesOf(combat, "carrier")) await setGrabCarry(combat, "carrier", { mode: "stride", restoreElevation: 0, encumberedApplied: false }, { targetId: e.targetId });
    carrier.token.x = 5 * G;
    held[0].isDefeated = true;
    const out = await finishCarry(combat, carrier, { start: { gx: 1, gy: 1 }, gridSize: G });
    expect(out.placed).toBe(true);
    expect(cheb(cellOf(held[1]), cellOf(carrier))).toBe(1);
    expect(grabEntriesOf(combat, "carrier").map((e) => e.targetId)).toEqual(["b"]);
  });

  it("releasing one captive restores its elevation only", async () => {
    const { combat, carrier, held } = await board({ captives: [A, B] });
    for (const e of grabEntriesOf(combat, "carrier")) await setGrabCarry(combat, "carrier", { mode: "fly", restoreElevation: 0 }, { targetId: e.targetId });
    held[0].token.elevation = 10;
    held[1].token.elevation = 10;
    await releaseGrab(combat, carrier, { targetId: "a" });
    expect(held[0].token.elevation).toBe(0);
    expect(held[1].token.elevation).toBe(10);
  });
});

describe("Speed with several captives (#1865)", () => {
  it("the lowest permitted fraction applies (half Speed while a Huge captive is held)", async () => {
    setCarryTable([entry({ speedFraction: 0.5, fullSpeedMaxSize: "medium", encumberedAtSize: undefined })]);
    const { combat, carrier, gob } = await board({ captives: [A, { ...B, size: "huge" }] });
    await strideByPosture(combat, carrier, "approach", gob);
    // 30 ft = 6 squares; half = 3
    expect(cellOf(carrier).gx).toBe(1 + 3);
  });
});

describe("Encumbered with several captives (#1865)", () => {
  const garg = { ...B, id: "b", size: "grg" };
  it("a Gargantuan captive encumbers once, and a second move does not apply it again", async () => {
    const { combat, carrier, gob } = await board({ captives: [A, garg] });
    await strideByPosture(combat, carrier, "approach", gob);
    await strideByPosture(combat, carrier, "approach", gob);
    expect(carrier.actor.increaseCondition).toHaveBeenCalledTimes(1);
    expect(carrier.actor.increaseCondition).toHaveBeenCalledWith("encumbered");
  });
  it("Large captives alone do not encumber", async () => {
    const { combat, carrier, gob } = await board({ captives: [{ ...A, size: "lg" }, { ...B, size: "lg" }] });
    await strideByPosture(combat, carrier, "approach", gob);
    expect(carrier.actor.increaseCondition).not.toHaveBeenCalled();
  });
  it("releasing a non-Gargantuan captive keeps Encumbered; the last Gargantuan one removes it", async () => {
    const { combat, carrier, gob } = await board({ captives: [A, garg] });
    await strideByPosture(combat, carrier, "approach", gob);
    expect(slugs(carrier)).toContain("encumbered");
    await releaseGrab(combat, carrier, { targetId: "a" });
    expect(slugs(carrier)).toContain("encumbered");
    await releaseGrab(combat, carrier, { targetId: "b" });
    expect(slugs(carrier)).not.toContain("encumbered");
  });
  it("a pre-existing Encumbered is never removed", async () => {
    const { combat, carrier, gob } = await board({ captives: [A, garg] });
    carrier.actor.conditions = [{ slug: "encumbered" }];
    await strideByPosture(combat, carrier, "approach", gob);
    expect(carrier.actor.increaseCondition).not.toHaveBeenCalled();
    await releaseGrab(combat, carrier);
    expect(slugs(carrier)).toContain("encumbered");
  });
});

describe("a captive the ability does not permit (#1865)", () => {
  it("is released when the carrier moves, while the permitted one is carried", async () => {
    setCarryTable([entry({ conditions: ["restrained"] })]);
    const { combat, carrier, held, gob } = await board({ captives: [{ ...A, conditions: ["grabbed"] }, B] });
    await strideByPosture(combat, carrier, "approach", gob);
    expect(grabEntriesOf(combat, "carrier").map((e) => e.targetId)).toEqual(["b"]);
    expect(slugs(held[0])).not.toContain("grabbed");
    expect(cheb(cellOf(held[1]), cellOf(carrier))).toBe(1);
  });
});

describe("the army's Haul Away row, end to end (#1865)", () => {
  const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
  const TABLE = validateCarryTable(load("data/npc-carry-abilities.json")).entries;
  const fx = load("tests/fixtures/npc-carry-ability-slice.json").entries.find((e) => e.name === "Haul Away" && e.actors.includes("Giant Ant Army"));
  const real = () => ({
    id: "h1", name: "Haul Away", slug: null, type: "action",
    system: { actionType: { value: "action" }, actions: { value: 1 }, traits: { value: [] }, frequency: null, description: { value: fx.item.system.description.value } },
    update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}),
  });
  async function armyBoard(captives, extra = {}) {
    const b = await board({ captives, ...extra });
    const item = real();
    b.carrier.actor.items = [item];
    b.carrier.actor.itemTypes.action = [item];
    setCarryTable(TABLE);
    return b;
  }

  it("is offered with a restrained creature held, at the item's cost", async () => {
    const { combat, carrier, gob } = await armyBoard([A]);
    const [entry] = computeNpcMoveEntries(combat, carrier, [gob], 3);
    expect(entry).toMatchObject({ name: "Haul Away", mode: "land", cost: 1, carrying: "a", carryAction: true });
  });

  it("is not offered with no grab record, or with a merely Grabbed creature held", async () => {
    const none = await armyBoard([]);
    expect(computeNpcMoveEntries(none.combat, none.carrier, [none.gob], 3)).toEqual([]);
    const grabbed = await armyBoard([{ ...A, conditions: ["grabbed"] }]);
    expect(computeNpcMoveEntries(grabbed.combat, grabbed.carrier, [grabbed.gob], 3)).toEqual([]);
  });

  it("a Haul Away Stride at full Speed carries two restrained creatures into two squares", async () => {
    const { combat, carrier, held, gob } = await armyBoard([A, B]);
    const [entry] = computeNpcMoveEntries(combat, carrier, [gob], 3);
    expect(entry.carrying).toBe("a, b");
    expect(await strideByPosture(combat, carrier, "approach", gob)).toBe("moved");
    expect(cellOf(carrier).gx).toBe(1 + 6);
    expect(cheb(cellOf(held[0]), cellOf(carrier))).toBe(1);
    expect(cheb(cellOf(held[1]), cellOf(carrier))).toBe(1);
    expect(cellOf(held[0])).not.toEqual(cellOf(held[1]));
    expect(carrier.actor.increaseCondition).not.toHaveBeenCalled();
  });

  it("one restrained and one Grabbed: only the restrained one is carried (the other is not moved with it)", async () => {
    const { combat, carrier, held, gob } = await armyBoard([{ ...A, conditions: ["grabbed"] }, B]);
    await strideByPosture(combat, carrier, "approach", gob);
    expect(grabEntriesOf(combat, "carrier").map((e) => e.targetId)).toEqual(["b"]);
    expect(cheb(cellOf(held[1]), cellOf(carrier))).toBe(1);
    expect(cellOf(held[0])).toEqual({ gx: 0, gy: 1 });
  });

  it("a Gargantuan captive encumbers the army", async () => {
    const { combat, carrier, gob } = await armyBoard([A, { ...B, size: "grg" }]);
    await strideByPosture(combat, carrier, "approach", gob);
    expect(carrier.actor.increaseCondition).toHaveBeenCalledWith("encumbered");
  });
});
