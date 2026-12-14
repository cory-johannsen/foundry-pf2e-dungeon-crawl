// #2340 Task 3: a hazard carrying a live Technology Control marker rolls its strike with -2 and its save DC 2 lower against the chosen
// creature only; the marker is swept once its clock runs out or the combat ends.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { triggerTrap } from "../scripts/trap-combat.mjs";
import { sweepControlMarkers, registerTechnologyControlHooks } from "../scripts/technology-control-combat.mjs";

const MID = "pf2e-dungeon-crawl";
class Modifier { constructor(d) { Object.assign(this, d); } }
const marker = (over = {}) => ({ chosenActorUuid: "Actor.pc", chosenTokenId: "pTok", sourceActorUuid: "Actor.kh", combatId: "cb", round: 2, expiresWorldTime: 1006, until: null, ...over });

function hazard({ m = marker(), items = [] } = {}) {
  const flags = m ? { technologyControl: m } : {};
  const rolls = [];
  const actor = {
    id: "h1", type: "hazard", uuid: "Actor.h1", name: "Spear Trap", items,
    getFlag: (mod, k) => (mod === MID ? flags[k] : undefined),
    unsetFlag: vi.fn(async (mod, k) => { delete flags[k]; }),
    system: { actions: items.length ? [] : [{ type: "strike", ready: true, variants: [{ roll: vi.fn(async (a) => { rolls.push(a); }) }], damage: vi.fn(async () => ({ total: 7 })), critical: vi.fn(async () => ({ total: 14 })) }] },
  };
  return { actor, rolls, flags };
}
const victim = (tokenId) => ({ actor: { uuid: `Actor.${tokenId}`, applyDamage: vi.fn(async () => {}) }, token: { id: tokenId } });
let combat;
beforeEach(() => {
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [] };
  combat = { id: "cb", round: 2, turn: 0 };
  globalThis.game = { user: { update: vi.fn(async () => {}), flags: {} }, messages: { contents: [{ flags: { pf2e: { context: { outcome: "failure" } } } }] }, time: { worldTime: 1000 }, combat, pf2e: { Modifier } };
});

describe("a strike trap", () => {
  it("rolls with the -2 circumstance modifier against the chosen creature", async () => {
    const h = hazard();
    await triggerTrap(h.actor, victim("pTok"), { combat });
    expect(h.rolls[0].modifiers).toEqual([expect.objectContaining({ modifier: -2, type: "circumstance", slug: "technology-control" })]);
  });
  it("rolls plain against anyone else, and once the clock has run out", async () => {
    const h = hazard();
    await triggerTrap(h.actor, victim("oTok"), { combat });
    expect(h.rolls[0].modifiers).toBeUndefined();
    globalThis.game.time.worldTime = 1006;
    await triggerTrap(h.actor, victim("pTok"), { combat });
    expect(h.rolls[1].modifiers).toBeUndefined();
  });
  it("reads the combat from game.combat when the caller gives none", async () => {
    const h = hazard();
    await triggerTrap(h.actor, victim("pTok"));
    expect(h.rolls[0].modifiers).toHaveLength(1);
  });
});

describe("a save trap", () => {
  const item = { type: "action", system: { description: { value: "<p><strong>Effect</strong> The trap deals @Damage[3d12[electricity]] damage to the triggering creature (@Check[reflex|dc:20|basic] save).</p>" } } };
  it("sets its DC 2 lower against the chosen creature only", async () => {
    globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1 } };
    globalThis.game.i18n = { format: (k) => k };
    class DamageRoll { constructor(f) { this.formula = f; this.total = 20; this.toMessage = vi.fn(async () => {}); } async evaluate() { return this; } alter = vi.fn((m, a) => ({ altered: true, m, a })); }
    globalThis.CONFIG = { Dice: { rolls: [class Other {}, DamageRoll] } };
    globalThis.game.actors = { get: () => null, party: { members: [] } };
    for (const [tokenId, dc] of [["pTok", 18], ["oTok", 20]]) {
      const h = hazard({ items: [item] });
      const roll = vi.fn(async () => ({ degreeOfSuccess: 2 }));
      const a = { id: tokenId, uuid: `Actor.${tokenId}`, saves: { reflex: { roll } }, applyDamage: vi.fn(async () => {}) };
      const tok = { id: tokenId, actor: a, x: 0, y: 0, width: 1, height: 1 };
      const hz = { id: "hz", actor: h.actor, x: 0, y: 0, width: 1, height: 1 };
      const scene = { grid: { size: 100, distance: 5 }, tokens: [hz, tok], walls: { contents: [] } };
      await triggerTrap(h.actor, { actor: a, token: tok }, { combat, hazardToken: hz, scene });
      expect(roll, tokenId).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: dc } }));
    }
  });
});

describe("sweepControlMarkers", () => {
  const sceneOf = (...actors) => ({ tokens: actors.map((a, i) => ({ id: `t${i}`, actor: a })) });
  it("clears a marker whose clock has run out, keeps a live one", async () => {
    const live = hazard(), dead = hazard({ m: marker({ expiresWorldTime: 999 }) });
    expect(await sweepControlMarkers(sceneOf(live.actor, dead.actor), combat)).toBe(1);
    expect(dead.actor.unsetFlag).toHaveBeenCalledWith(MID, "technologyControl");
    expect(live.actor.unsetFlag).not.toHaveBeenCalled();
  });
  it("a construct's marker clears once its until has passed", async () => {
    const c = hazard({ m: marker({ expiresWorldTime: null, until: { round: 3, turn: 2 } }) });
    c.actor.type = "npc";
    combat.round = 3; combat.turn = 2;
    expect(await sweepControlMarkers(sceneOf(c.actor), combat)).toBe(1);
  });
  it("ended clears every marker; a failing unset is isolated; no markers is 0", async () => {
    const a = hazard(), b = hazard();
    a.actor.unsetFlag = vi.fn(async () => { throw new Error("x"); });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await sweepControlMarkers(sceneOf(a.actor, b.actor), combat, { ended: true })).toBe(1);
    expect(b.actor.unsetFlag).toHaveBeenCalled();
    expect(await sweepControlMarkers(sceneOf(hazard({ m: null }).actor), combat)).toBe(0);
    expect(await sweepControlMarkers(null, combat)).toBe(0);
  });
});

describe("registerTechnologyControlHooks", () => {
  it("sweeps on turn/round change, world time and combat deletion, on the active GM only", async () => {
    const handlers = {};
    const Hooks = { on: (n, f) => { handlers[n] = f; } };
    const dead = hazard({ m: marker({ expiresWorldTime: 999 }) });
    const scene = { tokens: [{ id: "t", actor: dead.actor }] };
    let gm = false;
    registerTechnologyControlHooks(Hooks, () => gm, { scenes: () => [scene] });
    await handlers.updateCombat({ id: "cb", round: 2, turn: 0, scene }, { turn: 1 });
    expect(dead.actor.unsetFlag).not.toHaveBeenCalled();
    gm = true;
    await handlers.updateCombat({ id: "cb", round: 2, turn: 0, scene }, { hp: 1 });
    expect(dead.actor.unsetFlag).not.toHaveBeenCalled();
    await handlers.updateCombat({ id: "cb", round: 2, turn: 0, scene }, { turn: 1 });
    expect(dead.actor.unsetFlag).toHaveBeenCalledTimes(1);
    const live = hazard();
    const scene2 = { tokens: [{ id: "t", actor: live.actor }] };
    await handlers.deleteCombat({ id: "cb", round: 2, turn: 0, scene: scene2 });
    expect(live.actor.unsetFlag).toHaveBeenCalledTimes(1);
    const d2 = hazard();
    const sc3 = { tokens: [{ id: "t", actor: d2.actor }] };
    registerTechnologyControlHooks(Hooks, () => true, { scenes: () => [sc3] });
    await handlers.updateWorldTime(1500);
    expect(d2.actor.unsetFlag).toHaveBeenCalledTimes(1);
  });
});
