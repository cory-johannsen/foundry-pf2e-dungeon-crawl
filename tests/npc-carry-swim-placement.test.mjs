// tests/npc-carry-swim-placement.test.mjs
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { finishCarry } from "../scripts/dungeon-combat.mjs";
import { recordGrab, grabRecordOf, setGrabCarry } from "../scripts/dungeon-strike-riders.mjs";
import { setCarryTable, validateCarryTable, carryEntries } from "../scripts/npc-carry.mjs";
import { registerSubmergedHooks } from "../scripts/submerged-regions.mjs";
import { G, installGlobals, makeCombatant, makeCombat } from "./helpers/feat-execution-fixture.mjs";

// #1906: swim-carry placement, the #1201 breath reconcile it relies on, and the audit rows.

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLE = validateCarryTable(load("data/npc-carry-abilities.json")).entries;
const fixture = load("tests/fixtures/npc-carry-ability-slice.json");
const itemOf = (name, actor) => {
  const f = fixture.entries.find((e) => e.name === name && e.actors.includes(actor));
  return { type: "action", name, system: { description: { value: f.item.system.description.value } } };
};
const cellOf = (c) => ({ gx: Math.round(c.token.x / G), gy: Math.round(c.token.y / G) });

function mk({ id, gx, gy, disposition, type = "npc", items = [], conditions = [], speeds = { land: 30 } }) {
  const c = makeCombatant({ id, gx, gy, disposition, type, speed: speeds.land });
  for (const [m, value] of Object.entries(speeds)) c.actor.system.movement.speeds[m] = { value };
  c.actor.system.traits.size.value = "med";
  c.actor.items = items;
  c.actor.conditions = conditions.map((slug) => ({ slug }));
  c.token.elevation = 0;
  c.actor.increaseCondition = vi.fn(async function (slug) { this.conditions = [...this.conditions, { slug }]; });
  c.actor.decreaseCondition = vi.fn(async function (slug) { this.conditions = this.conditions.filter((x) => x.slug !== slug); });
  return c;
}

async function board(extra = []) {
  const carrier = mk({ id: "carrier", gx: 1, gy: 1, disposition: -1, items: [itemOf("Aquatic Drag", "Tylosaurus")], speeds: { land: 10, swim: 40 } });
  const pc = mk({ id: "pc", gx: 0, gy: 1, disposition: 1, type: "character", conditions: ["grabbed"] });
  const combat = makeCombat(carrier, [pc, ...extra], { picks: [], width: 24 });
  combat.turns = [carrier, pc, ...extra];
  combat.combatants = Object.assign([carrier, pc, ...extra], { get: (id) => [carrier, pc, ...extra].find((c) => c.id === id) });
  combat.round = 1;
  await recordGrab(combat, carrier, pc, { limb: "jaws" });
  return { combat, carrier, pc };
}

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  setCarryTable(TABLE);
});
afterEach(() => setCarryTable(null));

describe("finishCarry after a swim", () => {
  it("places the captive beside the carrier with the teleport write, at the carrier's elevation", async () => {
    const { combat, carrier, pc } = await board();
    await setGrabCarry(combat, "carrier", { mode: "swim", restoreElevation: 0, encumberedApplied: false });
    carrier.token.x = 5 * G;
    const out = await finishCarry(combat, carrier, { start: { gx: 1, gy: 1 }, gridSize: G });
    expect(out.placed).toBe(true);
    expect(pc.token.move).toHaveBeenLastCalledWith(expect.objectContaining({ x: pc.token.x, y: pc.token.y, elevation: carrier.token.elevation, action: "displace" }), { pf2edcScripted: true });
    expect(Math.max(Math.abs(cellOf(pc).gx - 5), Math.abs(cellOf(pc).gy - 1))).toBe(1);
  });

  it("the placement's token write is a position update the #1201 hook schedules a reconcile for", async () => {
    const handlers = {};
    const setTimer = vi.fn(() => 1);
    const deps = { isActiveGm: () => true, pointOf: () => ({ x: 0, y: 0, elevation: 0 }), tokensOf: () => [] };
    registerSubmergedHooks(deps, { hooks: { on: (name, fn) => { handlers[name] = fn; } }, setTimer, clearTimer: () => {} });
    const { combat, carrier, pc } = await board();
    await setGrabCarry(combat, "carrier", { mode: "swim", restoreElevation: 0, encumberedApplied: false });
    carrier.token.x = 5 * G;
    await finishCarry(combat, carrier, { start: { gx: 1, gy: 1 }, gridSize: G });
    handlers.updateToken({ id: "pc" }, pc.token.move.mock.calls.at(-1)[0]);
    expect(setTimer).toHaveBeenCalledTimes(1);
  });

  it("no open adjacent square: the grab releases and the GM is whispered", async () => {
    const ring = [];
    for (const [gx, gy] of [[4, 0], [5, 0], [6, 0], [4, 1], [6, 1], [4, 2], [5, 2], [6, 2]]) ring.push(mk({ id: `r${gx}${gy}`, gx, gy, disposition: 1 }));
    const { combat, carrier, pc } = await board(ring);
    await setGrabCarry(combat, "carrier", { mode: "swim", restoreElevation: 0, encumberedApplied: false });
    carrier.token.x = 5 * G;
    const out = await finishCarry(combat, carrier, { start: { gx: 1, gy: 1 }, gridSize: G });
    expect(out.placed).toBe(false);
    expect(grabRecordOf(combat, "carrier")).toBeNull();
    expect(pc.actor.decreaseCondition).toHaveBeenCalledWith("grabbed", { forceRemove: true });
    expect(globalThis.ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({ whisper: ["gm1"], content: expect.stringContaining("no open square") }));
  });
});

describe("audit rows", () => {
  it("every swim row of the carry table is backed by real text and matches by hash", () => {
    const swim = TABLE.filter((e) => [e.mode].flat().includes("swim"));
    expect(swim.length).toBeGreaterThanOrEqual(8);
    for (const e of swim) {
      const f = fixture.entries.find((x) => x.name === e.name && x.actors.some((a) => e.heldBy.includes(a)));
      expect(f, e.name).toBeTruthy();
      expect(carryEntries({ items: [{ type: "action", name: e.name, system: { description: { value: f.item.system.description.value } } }] }, TABLE), e.name).toHaveLength(1);
      const drifted = { type: "action", name: e.name, system: { description: { value: f.item.system.description.value + "<p>x</p>" } } };
      expect(carryEntries({ items: [drifted] }, TABLE), e.name).toEqual([]);
    }
  });

  it("the prose audit no longer lists the modeled swim rows (Aquatic Drag)", () => {
    const audit = load("tests/fixtures/npc-prose-audit.json");
    expect(audit.entries.map((e) => e.ability)).not.toContain("Aquatic Drag");
  });
});
