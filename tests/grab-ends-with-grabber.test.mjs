// #2805 Tasks 1-2: a grab ends when the grabber can no longer hold. Real handlers (handleGrabberUnconscious on the createItem seam,
// handleGrabberLeftCombat on deleteCombatant, handleGrabberDefeated on updateCombatant) over a live-shaped Combat (Collection-like
// combatants/conditions, Set traits, Foundry flag-merge semantics) from tests/helpers/live-grab-combat.mjs. Written BEFORE the code.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  handleGrabberUnconscious, handleGrabberLeftCombat, handleGrabberDefeated, releaseLine, announceReleased,
} from "../scripts/dungeon-strike-riders.mjs";
import { liveCombat, liveCombatant, heldBy, slugsOf } from "./helpers/live-grab-combat.mjs";

beforeEach(() => {
  globalThis.game = { messages: { contents: [] }, combats: [], user: { isGM: true } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [] };
  globalThis.foundry = { utils: { escapeHTML: (v) => String(v).replace(/</g, "&lt;") } };
});

const entry = (targetId, extra = {}) => ({ targetId, targetActorUuid: `Actor.${targetId}`, limb: "jaws", round: 1, condition: "grabbed", ...extra });
const seedOf = (grabs) => Object.fromEntries(Object.entries(grabs).map(([g, targets]) => [g, { targets }]));
const condItem = (actor, slug) => ({ type: "condition", slug, actor, parent: actor, id: `c-${slug}` });
const line = (victim, grabber) => `<p>${victim} is released: ${grabber} can no longer hold it.</p>`;

/** snake holds a and b; ogre also holds a. */
function world() {
  const snake = liveCombatant("snake");
  const ogre = liveCombatant("ogre");
  const a = liveCombatant("a", { conditions: ["grabbed"] });
  const b = liveCombatant("b", { conditions: ["grabbed"] });
  const combat = liveCombat([snake, ogre, a, b], seedOf({ snake: [entry("a"), entry("b", { limb: "tail" })], ogre: [entry("a", { limb: null })] }));
  return { snake, ogre, a, b, combat, announced: [], announce(html) { this.announced.push(html); } };
}
const opts = (w, extra = {}) => ({ combats: [w.combat], isGm: true, announce: (h) => w.announce(h), ...extra });

describe("releaseLine", () => {
  it("is the exact line, names escaped", () => {
    expect(releaseLine("Ada", "Snake")).toBe(line("Ada", "Snake"));
    expect(releaseLine("<b>x", "<i>y")).toBe(line("&lt;b>x", "&lt;i>y"));
  });
});

describe("a grabber gaining Unconscious releases every captive (Task 1)", () => {
  it("both records go; the singly held captive loses Grabbed, the one the ogre also holds keeps it; a line per captive", async () => {
    const w = world();
    const n = await handleGrabberUnconscious(condItem(w.snake.actor, "unconscious"), opts(w));
    expect(n).toBe(2);
    expect(heldBy(w.combat, "snake")).toEqual([]);
    expect(heldBy(w.combat, "ogre")).toEqual(["a"]);
    expect(slugsOf(w.a.actor)).toEqual(["grabbed"]);
    expect(slugsOf(w.b.actor)).toEqual([]);
    expect(w.announced).toEqual([line("a", "snake"), line("b", "snake")]);
  });
  it("a Restrained captive loses Restrained; an entry that says grabbed leaves a Restrained from another source", async () => {
    const snake = liveCombatant("snake");
    const a = liveCombatant("a", { conditions: ["restrained"] });
    const b = liveCombatant("b", { conditions: ["restrained"] });
    const combat = liveCombat([snake, a, b], seedOf({ snake: [entry("a", { condition: "restrained" }), entry("b", { condition: "grabbed" })] }));
    await handleGrabberUnconscious(condItem(snake.actor, "unconscious"), { combats: [combat], isGm: true, announce: () => {} });
    expect(slugsOf(a.actor)).toEqual([]);
    expect(slugsOf(b.actor)).toEqual(["restrained"]);
  });
  it("a legacy entry with no condition removes Grabbed", async () => {
    const snake = liveCombatant("snake");
    const a = liveCombatant("a", { conditions: ["grabbed"] });
    const { condition: _c, ...legacy } = entry("a");
    const combat = liveCombat([snake, a], seedOf({ snake: [legacy] }));
    expect(await handleGrabberUnconscious(condItem(snake.actor, "unconscious"), { combats: [combat], isGm: true, announce: () => {} })).toBe(1);
    expect(slugsOf(a.actor)).toEqual([]);
  });
  it.each(["paralyzed", "stunned", "prone", "dying", "confused"])("%s releases nothing", async (slug) => {
    const w = world();
    expect(await handleGrabberUnconscious(condItem(w.snake.actor, slug), opts(w))).toBe(0);
    expect(heldBy(w.combat, "snake")).toEqual(["a", "b"]);
    expect(slugsOf(w.b.actor)).toEqual(["grabbed"]);
    expect(w.announced).toEqual([]);
  });
  it("a non-condition item with slug unconscious releases nothing", async () => {
    const w = world();
    expect(await handleGrabberUnconscious({ type: "effect", slug: "unconscious", actor: w.snake.actor }, opts(w))).toBe(0);
    expect(heldBy(w.combat, "snake")).toEqual(["a", "b"]);
  });
  it("the token's synthetic actor is a different object with the same uuid: still the grabber", async () => {
    const w = world();
    const sameUuid = { ...w.snake.actor, conditions: w.snake.actor.conditions };
    expect(sameUuid).not.toBe(w.snake.actor);
    expect(await handleGrabberUnconscious(condItem(sameUuid, "unconscious"), opts(w))).toBe(2);
  });
  it("the condition item's parent (no .actor) is read too", async () => {
    const w = world();
    expect(await handleGrabberUnconscious({ type: "condition", slug: "unconscious", parent: w.snake.actor }, opts(w))).toBe(2);
  });
  it("a second Unconscious (or an already defeated grabber) releases nothing and posts nothing", async () => {
    const w = world();
    await handleGrabberUnconscious(condItem(w.snake.actor, "unconscious"), opts(w));
    w.announced.length = 0;
    expect(await handleGrabberUnconscious(condItem(w.snake.actor, "unconscious"), opts(w))).toBe(0);
    expect(w.announced).toEqual([]);
    expect(heldBy(w.combat, "ogre")).toEqual(["a"]);
  });
  it("a captive falling Unconscious releases nothing (only the grabber's state matters)", async () => {
    const w = world();
    expect(await handleGrabberUnconscious(condItem(w.b.actor, "unconscious"), opts(w))).toBe(0);
    expect(heldBy(w.combat, "snake")).toEqual(["a", "b"]);
  });
  it("a non-GM client does nothing", async () => {
    const w = world();
    expect(await handleGrabberUnconscious(condItem(w.snake.actor, "unconscious"), opts(w, { isGm: false }))).toBe(0);
    expect(heldBy(w.combat, "snake")).toEqual(["a", "b"]);
  });
  it("a grabber in no combat, or holding nothing, returns 0; a failing announce never throws", async () => {
    const w = world();
    const stranger = liveCombatant("x");
    expect(await handleGrabberUnconscious(condItem(stranger.actor, "unconscious"), opts(w))).toBe(0);
    expect(await handleGrabberUnconscious(condItem(w.snake.actor, "unconscious"), { combats: [], isGm: true })).toBe(0);
    await expect(handleGrabberUnconscious(condItem(w.snake.actor, "unconscious"), opts(w, { announce: () => { throw new Error("x"); } }))).resolves.toBe(2);
  });
  it("defaults: reads game.combats and game.user.isGM and posts a chat message", async () => {
    const w = world();
    globalThis.game.combats = { contents: [w.combat] };
    expect(await handleGrabberUnconscious(condItem(w.snake.actor, "unconscious"))).toBe(2);
    expect(ChatMessage.create).toHaveBeenCalledTimes(2);
    expect(ChatMessage.create.mock.calls[0][0].content).toBe(line("a", "snake"));
  });
  it("a grabber that wakes (the condition removed) has no record back", async () => {
    const w = world();
    await handleGrabberUnconscious(condItem(w.snake.actor, "unconscious"), opts(w));
    w.snake.actor.decreaseCondition("unconscious"); // waking
    expect(heldBy(w.combat, "snake")).toEqual([]);
    expect(slugsOf(w.b.actor)).toEqual([]);
  });
});

describe("a grabber leaving the combat releases every captive (Task 2)", () => {
  it.each([["parent", "parent"], ["combat", "combat"]])("deleted grabber (combat reached by .%s)", async (_n, key) => {
    const w = world();
    const gone = { id: "snake", name: "snake", actor: w.snake.actor, [key]: w.combat };
    await handleGrabberLeftCombat(gone, { isGm: true, announce: (h) => w.announce(h) });
    expect(heldBy(w.combat, "snake")).toEqual([]);
    expect(heldBy(w.combat, "ogre")).toEqual(["a"]);
    expect(slugsOf(w.a.actor)).toEqual(["grabbed"]);
    expect(slugsOf(w.b.actor)).toEqual([]);
    expect(w.announced).toEqual([line("a", "snake"), line("b", "snake")]);
  });
  it("the grabber is already gone from combat.combatants (deleteCombatant fires after removal): its name still reads", async () => {
    const w = world();
    w.combat.combatants.delete("snake");
    await handleGrabberLeftCombat({ id: "snake", name: "Sea Serpent", actor: w.snake.actor, parent: w.combat }, { isGm: true, announce: (h) => w.announce(h) });
    expect(w.announced).toEqual([line("a", "Sea Serpent"), line("b", "Sea Serpent")]);
    expect(heldBy(w.combat, "snake")).toEqual([]);
  });
  it("a deleted captive drops only its own entry: no line, no condition change", async () => {
    const w = world();
    await handleGrabberLeftCombat({ id: "b", name: "b", actor: w.b.actor, parent: w.combat }, { isGm: true, announce: (h) => w.announce(h) });
    expect(heldBy(w.combat, "snake")).toEqual(["a"]);
    expect(slugsOf(w.b.actor)).toEqual(["grabbed"]);
    expect(w.announced).toEqual([]);
  });
  it("a combatant with no grab involvement does nothing; a non-GM does nothing", async () => {
    const w = world();
    const bystander = liveCombatant("z");
    await handleGrabberLeftCombat({ id: "z", actor: bystander.actor, parent: w.combat }, { isGm: true, announce: (h) => w.announce(h) });
    await handleGrabberLeftCombat({ id: "snake", name: "snake", actor: w.snake.actor, parent: w.combat }, { isGm: false, announce: (h) => w.announce(h) });
    expect(heldBy(w.combat, "snake")).toEqual(["a", "b"]);
    expect(w.announced).toEqual([]);
  });
  it("never throws on a combatant with no combat", async () => {
    await expect(handleGrabberLeftCombat({ id: "q" }, { isGm: true })).resolves.toBeUndefined();
  });
});

describe("a grabber marked defeated (updateCombatant) releases every captive", () => {
  it("changes.defeated === true releases and announces once; false or other changes do nothing", async () => {
    const w = world();
    const snake = { id: "snake", name: "snake", actor: w.snake.actor, parent: w.combat };
    await handleGrabberDefeated(snake, { hp: 1 }, { isGm: true, announce: (h) => w.announce(h) });
    await handleGrabberDefeated(snake, { defeated: false }, { isGm: true, announce: (h) => w.announce(h) });
    expect(heldBy(w.combat, "snake")).toEqual(["a", "b"]);
    await handleGrabberDefeated(snake, { defeated: true }, { isGm: true, announce: (h) => w.announce(h) });
    expect(heldBy(w.combat, "snake")).toEqual([]);
    expect(slugsOf(w.b.actor)).toEqual([]);
    expect(w.announced).toEqual([line("a", "snake"), line("b", "snake")]);
    // the double trigger: defeated, then Unconscious
    w.announced.length = 0;
    expect(await handleGrabberUnconscious(condItem(w.snake.actor, "unconscious"), opts(w))).toBe(0);
    expect(w.announced).toEqual([]);
  });
});

describe("a defeat fires several triggers at once", () => {
  it("defeated + Unconscious + the defeat path run together: each captive is announced once", async () => {
    const w = world();
    const write = w.combat.setFlag;
    w.combat.setFlag = async (...args) => { await new Promise((r) => setTimeout(r, 5)); return write(...args); }; // a slow server round trip
    const snake = { id: "snake", name: "snake", actor: w.snake.actor, parent: w.combat };
    const sink = { isGm: true, announce: (h) => w.announce(h) };
    await Promise.all([
      handleGrabberDefeated(snake, { defeated: true }, sink),
      handleGrabberUnconscious(condItem(w.snake.actor, "unconscious"), opts(w)),
      handleGrabberLeftCombat(snake, sink),
    ]);
    expect(w.announced).toEqual([line("a", "snake"), line("b", "snake")]);
    expect(heldBy(w.combat, "snake")).toEqual([]);
  });
});

describe("announceReleased", () => {
  it("names the combatants, one line per released hold; an unknown id falls back to a generic name", async () => {
    const w = world();
    await announceReleased(w.combat, [{ grabberId: "snake", entry: entry("a") }, { grabberId: "ghost", entry: entry("gone") }], { announce: (h) => w.announce(h) });
    expect(w.announced).toEqual([line("a", "snake"), line("A creature", "A creature")]);
    w.announced.length = 0;
    await announceReleased(w.combat, [], { announce: (h) => w.announce(h) });
    await announceReleased(w.combat, undefined, { announce: (h) => w.announce(h) });
    expect(w.announced).toEqual([]);
  });
});

describe("module.mjs registers the three triggers", () => {
  const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
  it("createItem, deleteCombatant and updateCombatant call the handlers, each caught", () => {
    expect(src).toMatch(/Hooks\.on\("createItem",[^\n]*handleGrabberUnconscious\(item\)\.catch/);
    expect(src).toMatch(/Hooks\.on\("deleteCombatant",[^\n]*handleGrabberLeftCombat\(combatant\)\.catch/);
    expect(src).toMatch(/Hooks\.on\("updateCombatant",[^\n]*handleGrabberDefeated\(combatant, changes[^\n]*\)\.catch/);
  });
});
