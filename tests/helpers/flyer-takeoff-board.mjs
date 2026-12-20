import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { validateDiveTable } from "../../scripts/npc-powerful-dive.mjs";
import { makeCombatant, makeCombat, makeStrike, makeWeapon } from "./feat-execution-fixture.mjs";

// #2917: a grounded creature with a fly Speed and the real Powerful Dive text, a PC six squares away.
const read = (rel) => JSON.parse(readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8"));
export const RAW = read("data/npc-powerful-dive.json");
export const DIVE_TABLE = validateDiveTable(RAW).entries;
const SLICE = read("tests/fixtures/npc-powerful-dive-slice.json").entries;

export const actionItem = (id, name, description, cost) => ({ id, name, slug: null, type: "action", system: { actionType: { value: "action" }, actions: { value: cost }, traits: { value: [] }, frequency: null, description: { value: description } }, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) });
export const diveText = (actor) => SLICE.find((e) => e.carriers[0] === actor).item.system.description.value;
const clawStrike = (outcome) => {
  const s = makeStrike(makeWeapon({ id: "claw-w", slug: "claw" }));
  for (const v of s.variants) v.roll = vi.fn(async () => { if (outcome) globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [] }); });
  return s;
};

/** LIVE speed shape (read from a live flyer 2026-12-20): system.movement.speeds.fly = { type, slug, label, value, base, ... }, absent types null. */
export const liveFly = (value) => ({ type: "fly", slug: "fly-speed", label: "Fly Speed", value, base: value, source: null, breakdown: `${value}-Foot Fly Speed`, modifiers: [] });

export function takeoffBoard({ actor = "Wyvern", elevation = 0, fly = 60, flyShape = "live", withDive = true, actionsRemaining = 3, pcX = 6, pcSize = "med", carrierSize = "lg", outcome = "success" } = {}) {
  const items = withDive ? [actionItem("dive1", "Powerful Dive", diveText(actor), 2)] : [];
  const carrier = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1, action: items, actions: [clawStrike(outcome)], speed: 20 });
  if (fly != null) carrier.actor.system.movement.speeds.fly = flyShape === "live" ? liveFly(fly) : { value: fly };
  carrier.actor.system.traits.size.value = carrierSize;
  carrier.actor.items = items;
  if (elevation !== undefined) carrier.token.elevation = elevation;
  carrier.token.update = vi.fn(async (d) => { Object.assign(carrier.token, d); });
  const pc = makeCombatant({ id: "pc", gx: pcX, gy: 1, disposition: 1, type: "character" });
  pc.token.elevation = 0;
  pc.actor.system.traits.size.value = pcSize;
  pc.actor.conditions = [];
  pc.actor.increaseCondition = vi.fn(async function (slug) { this.conditions = [...this.conditions, { slug }]; });
  const combat = makeCombat(carrier, [pc], { picks: [{ type: "npcMove", slug: "powerful-dive", targetId: "pc" }], width: 24, actionsRemaining, mapIncrement: 0 });
  combat.turns = [carrier, pc];
  combat.combatants = Object.assign([carrier, pc], { get: (id) => [carrier, pc].find((c) => c.id === id) });
  combat.round = 1;
  return { combat, carrier, pc };
}

/** The globals the dive executor and the table loader read (as tests/npc-powerful-dive-wiring.test.mjs sets them). */
export function installDiveGlobals() {
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class { constructor(data) { Object.assign(this, data); } } };
  globalThis.fetch = vi.fn(async (url) => (String(url).includes("npc-powerful-dive") ? { ok: true, json: async () => RAW } : { ok: false, status: 404, json: async () => ({}) }));
}
