// #1917 Task 5: the wiring red. The real resolveGrabRider drives two Grabs by one grabber, then a defeat; records and conditions are asserted at each step.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolveGrabRider, clearGrabsInvolving } from "../scripts/dungeon-strike-riders.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { liveCombat, liveCombatant, liveActor, heldBy, slugsOf } from "./helpers/live-grab-combat.mjs";

const data = checkPf2eDataDir();
const seaSerpent = data.missing ? null : JSON.parse(readFileSync(`${data.packsDir}/pathfinder-monster-core/sea-serpent.json`, "utf8"));

// The sea serpent's real Jaws and Tail (both list Grab) and its real Grab ability item, in the live strike shape (`strike.item.slug`, attackEffects on item.system).
const plainStrike = (label, slug) => ({ label, slug, item: { slug, type: "melee", system: { slug, attackEffects: { value: ["grab"] } } } });
const realStrike = (name) => {
  const melee = seaSerpent.items.find((i) => i.type === "melee" && i.name === name);
  return { label: name, item: { slug: melee.system.slug, type: "melee", system: { ...melee.system } } };
};
const abilityItems = () => (seaSerpent ? seaSerpent.items.filter((i) => i.type === "action").map((i) => ({ ...i, slug: i.system.slug })) : []);

beforeEach(() => {
  globalThis.game = { messages: { contents: [] }, i18n: { localize: (s) => s } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [] };
  globalThis.foundry = { utils: { escapeHTML: (v) => v } };
});

function world() {
  const snakeActor = liveActor("snake", { items: abilityItems() });
  snakeActor.skills = { athletics: { roll: vi.fn(async () => { game.messages.contents.push({ flags: { pf2e: { context: { outcome: "success" } } } }); }) } };
  const snake = liveCombatant("snake", { actor: snakeActor });
  const mk = (id) => { const t = liveCombatant(id); t.actor.saves = { fortitude: { dc: { value: 20 } } }; return t; };
  const [a, b, c] = ["a", "b", "c"].map(mk);
  return { snake, a, b, c, combat: liveCombat([snake, a, b, c]) };
}

describe.each([
  ["plain strike shape", () => [plainStrike("Jaws", "jaws"), plainStrike("Tail", "tail")]],
  ["real sea-serpent pack data", () => (data.missing ? null : [realStrike("Jaws"), realStrike("Tail")])],
])("two Grabs by one grabber, then a defeat (%s)", (_n, strikes) => {
  it.skipIf(_n.startsWith("real") && data.missing)("free limb adds, occupied limb releases, defeat releases the rest", async () => {
    const [jaws, tail] = strikes();
    const { snake, a, b, c, combat } = world();
    await resolveGrabRider(snake, a, jaws, "success", combat);
    await resolveGrabRider(snake, b, tail, "success", combat);
    expect(heldBy(combat, "snake")).toEqual(["a", "b"]);
    expect(slugsOf(a.actor)).toEqual(["grabbed"]);
    expect(slugsOf(b.actor)).toEqual(["grabbed"]);
    await resolveGrabRider(snake, c, jaws, "success", combat); // Jaws is occupied by a
    expect(heldBy(combat, "snake").sort()).toEqual(["b", "c"]);
    expect(slugsOf(a.actor)).toEqual([]);
    expect(slugsOf(c.actor)).toEqual(["grabbed"]);
    await clearGrabsInvolving(combat, "snake"); // the grabber is defeated
    expect(combat.getFlag("pf2e-dungeon-crawl", "grabs")).toEqual({});
    expect(slugsOf(b.actor)).toEqual([]);
    expect(slugsOf(c.actor)).toEqual([]);
  });
});
