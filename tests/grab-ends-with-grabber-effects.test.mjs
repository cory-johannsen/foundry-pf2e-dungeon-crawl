// #2805 Task 3: effects that last while held end with the hold, through the real endHold, handleGrabConditionRemoved and the
// while-grabbed.mjs sweep (registerWhileGrabbedHooks), for every trigger. The captive is a stateful live-shaped actor: its conditions are
// items (a Collection), `decreaseCondition` deletes the item and fires the real deleteItem handlers, effects are items with flags.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { handleGrabberUnconscious, handleGrabberLeftCombat, handleGrabberDefeated, handleGrabConditionRemoved, clearGrabsInvolving, announceReleased } from "../scripts/dungeon-strike-riders.mjs";
import { registerWhileGrabbedHooks } from "../scripts/while-grabbed.mjs";
import { FakeCollection, liveCombat, liveCombatant, heldBy } from "./helpers/live-grab-combat.mjs";

const MODULE = "pf2e-dungeon-crawl";
let handlers;
let sent;
beforeEach(() => {
  handlers = [];
  sent = [];
  globalThis.game = { messages: { contents: [] }, user: { isGM: true } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [] };
  globalThis.foundry = { utils: { escapeHTML: (v) => String(v) } };
  registerWhileGrabbedHooks({ on: (n, fn) => { if (n === "deleteItem") handlers.push(fn); } }, { isActiveGm: () => true, defer: (fn) => fn(), announce: async (h) => { sent.push(h); } });
});
const fire = (item) => { for (const fn of handlers) fn(item); };
const tick = () => new Promise((r) => setTimeout(r, 10));

function heldActor(id, { held = ["grabbed"], effects = [] } = {}) {
  const conditions = new FakeCollection();
  const items = [...effects];
  const actor = {
    id, uuid: `Actor.${id}`, name: id, traits: new Set(["humanoid"]), conditions,
    get itemTypes() { return { condition: conditions.contents, effect: items.filter((i) => i.type === "effect") }; },
    getCondition: (slug) => conditions.contents.find((c) => c.slug === slug) ?? null,
    decreaseCondition: vi.fn(async (slug) => {
      for (const [k, c] of [...conditions.entries()]) if (c.slug === slug) { conditions.delete(k); fire({ type: "condition", slug, actor, parent: actor, id: c.id }); }
    }),
    deleteEmbeddedDocuments: vi.fn(async (_k, ids) => { for (const i of ids) { const k = items.findIndex((e) => e.id === i); if (k >= 0) items.splice(k, 1); } }),
  };
  for (const slug of held) conditions.set(`c-${slug}`, { id: `c-${slug}`, type: "condition", slug, value: 1, actor });
  actor.effectIds = () => items.map((e) => e.id);
  return actor;
}
const whileHeld = (id, kind) => ({ id, type: "effect", flags: { [MODULE]: { saveOutcome: { whileGrabbed: true, kind } } } });
const foreign = { id: "foreign-blind", type: "effect", flags: {} };

function world() {
  const slime = liveCombatant("slime");
  const victim = liveCombatant("v", { actor: heldActor("v", { effects: [whileHeld("blind", "smotheringBlind"), whileHeld("air", "remainingAir"), foreign] }) });
  const combat = liveCombat([slime, victim], { slime: { targets: [{ targetId: "v", targetActorUuid: "Actor.v", limb: null, round: 1, condition: "grabbed" }] } });
  return { slime, victim, combat };
}
const unconscious = (a) => ({ type: "condition", slug: "unconscious", actor: a.actor, parent: a.actor });
const posts = () => ChatMessage.create.mock.calls.map((c) => c[0].content);

describe("Smothering Grasp's Blinded and Remaining Air end when the grabber can no longer hold", () => {
  const triggers = [
    ["defeated (updateCombatant)", (w) => handleGrabberDefeated({ id: "slime", name: "slime", actor: w.slime.actor, parent: w.combat }, { defeated: true }, { isGm: true })],
    ["Unconscious (createItem)", (w) => handleGrabberUnconscious(unconscious(w.slime), { combats: [w.combat], isGm: true })],
    ["deleted from the combat (deleteCombatant)", (w) => handleGrabberLeftCombat({ id: "slime", name: "slime", actor: w.slime.actor, parent: w.combat }, { isGm: true })],
    ["defeated by damage (clearGrabsInvolving + the release line)", async (w) => announceReleased(w.combat, await clearGrabsInvolving(w.combat, "slime"))],
  ];
  it.each(triggers)("%s: both flagged effects go, the unflagged one stays, one release line", async (_n, run) => {
    const w = world();
    await run(w);
    await tick();
    expect(w.victim.actor.effectIds()).toEqual(["foreign-blind"]);
    expect(heldBy(w.combat, "slime")).toEqual([]);
    expect(posts().filter((p) => /is released: slime can no longer hold it/.test(p))).toHaveLength(1);
    expect(sent.length).toBe(1); // the while-grabbed sweep's own line
  });
  it("a grabber that wakes: no record, the captive stays free, nothing returns", async () => {
    const w = world();
    await handleGrabberUnconscious(unconscious(w.slime), { combats: [w.combat], isGm: true });
    await tick();
    w.slime.actor.conditions.set("c-unconscious", { id: "c-unconscious", type: "condition", slug: "unconscious", actor: w.slime.actor });
    w.slime.actor.conditions.delete("c-unconscious"); // wakes
    await handleGrabConditionRemoved({ type: "condition", slug: "unconscious", actor: w.slime.actor }, { combats: [w.combat], isGm: true });
    expect(heldBy(w.combat, "slime")).toEqual([]);
    expect(w.victim.actor.getCondition("grabbed")).toBeNull();
  });
});

describe("a defeated captive", () => {
  it("removes only its own entry; the captive's condition is not touched; no release line", async () => {
    const w = world();
    const other = liveCombatant("o", { conditions: ["grabbed"] });
    w.combat.combatants.set("o", other);
    await w.combat.setFlag(MODULE, "grabs", { slime: { targets: [{ targetId: "v", limb: null, round: 1, condition: "grabbed" }, { targetId: "o", limb: "tail", round: 1, condition: "grabbed" }] } });
    const released = await clearGrabsInvolving(w.combat, "v");
    await announceReleased(w.combat, released);
    expect(released).toEqual([]);
    expect(heldBy(w.combat, "slime")).toEqual(["o"]);
    expect(w.victim.actor.getCondition("grabbed")).not.toBeNull();
    expect(posts()).toEqual([]);
  });
});
