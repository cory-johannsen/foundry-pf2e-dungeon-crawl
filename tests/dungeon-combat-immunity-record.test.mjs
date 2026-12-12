import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  setNpcAbilityImmunityUntil,
  setNpcAbilityTurnImmunity,
  getNpcAbilityImmunityUntil,
  executePostMoveSave,
} from "../scripts/dungeon-combat.mjs";
import { installGlobals, makeCombatant, makeCombat } from "./helpers/feat-execution-fixture.mjs";
import { foundrySetFlag } from "./helpers/foundry-flag-store.mjs";

// #1817: the post-save immunity window is also recorded on the target actor,
// so it survives the combat and a second copy of the creature does not share it.

const MODULE_ID = "pf2e-dungeon-crawl";
const NOW = 1000;

function actorStub(id, items = []) {
  const flags = {};
  return {
    id,
    uuid: `Actor.${id}`,
    name: id,
    flags,
    items: { get: (iid) => items.find((i) => i.id === iid) },
    itemTypes: { effect: [] },
    getFlag: (_m, k) => flags[k],
    setFlag: vi.fn(async (_m, k, v) => { foundrySetFlag(flags, k, v); }),
    createEmbeddedDocuments: vi.fn(async () => []),
    deleteEmbeddedDocuments: vi.fn(async () => []),
  };
}

const gaze = { id: "gaze1", name: "Gaze of Doom", img: "icons/g.webp" };
const roar = { id: "roar1", name: "Roar", img: "icons/r.webp" };

function combatOf(combatants, store = {}) {
  return {
    round: 1,
    turn: 0,
    combatants,
    getFlag: (_m, k) => store[k],
    setFlag: vi.fn(async (_m, k, v) => { store[k] = v; }),
  };
}

function setup() {
  const store = {};
  const source = actorStub("shade", [gaze, roar]);
  const target = actorStub("hero");
  const sourceToken = { uuid: "Scene.s.Token.shade1" };
  const combatants = [
    { id: "cs", actor: source, token: sourceToken },
    { id: "ct", actor: target, token: { uuid: "Scene.s.Token.hero" } },
  ];
  return { store, source, target, combatants, combat: combatOf(combatants, store) };
}

beforeEach(() => {
  globalThis.game = { user: { isGM: true }, time: { worldTime: NOW } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm" }] };
  globalThis.foundry = { utils: {} };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("actor-level post-save immunity record (#1817)", () => {
  it("writes the entry on the target actor under token uuid and ability slug", async () => {
    const { combat, target } = setup();
    await setNpcAbilityImmunityUntil(combat, "gaze1", "ct", NOW + 60);
    expect(target.flags.npcAbilityImmunity).toEqual({ Scene_s_Token_shade1: { "gaze-of-doom": NOW + 60 } });
  });

  it("is readable after the combat flag is cleared, and from a fresh combat", async () => {
    const { combat, store, combatants } = setup();
    await setNpcAbilityImmunityUntil(combat, "gaze1", "ct", NOW + 60);
    delete store.npcAbilityImmunity;
    expect(getNpcAbilityImmunityUntil(combat, "gaze1", "ct")).toBe(NOW + 60);
    const fresh = combatOf(combatants, {});
    expect(getNpcAbilityImmunityUntil(fresh, "gaze1", "ct")).toBe(NOW + 60);
  });

  it("does not share the immunity with a second token of the same creature", async () => {
    const { combat, target, source } = setup();
    await setNpcAbilityImmunityUntil(combat, "gaze1", "ct", NOW + 60);
    const twinCombat = combatOf([
      { id: "cs2", actor: source, token: { uuid: "Scene.s.Token.shade2" } },
      { id: "ct", actor: target, token: { uuid: "Scene.s.Token.hero" } },
    ], {});
    expect(getNpcAbilityImmunityUntil(twinCombat, "gaze1", "ct")).toBe(0);
  });

  it("honours a legacy combat-flag-only value; the larger of the two wins", async () => {
    const { combat, store, target } = setup();
    store.npcAbilityImmunity = { gaze1: { ct: NOW + 30 } };
    expect(getNpcAbilityImmunityUntil(combat, "gaze1", "ct")).toBe(NOW + 30);
    target.flags.npcAbilityImmunity = { Scene_s_Token_shade1: { "gaze-of-doom": NOW + 90 } };
    expect(getNpcAbilityImmunityUntil(combat, "gaze1", "ct")).toBe(NOW + 90);
    store.npcAbilityImmunity = { gaze1: { ct: NOW + 120 } };
    expect(getNpcAbilityImmunityUntil(combat, "gaze1", "ct")).toBe(NOW + 120);
  });

  it("falls back to the combat flag when the target has no actor", async () => {
    const store = {};
    const combat = combatOf([{ id: "cs", actor: actorStub("shade", [gaze]) }, { id: "ct", actor: null }], store);
    await expect(setNpcAbilityImmunityUntil(combat, "gaze1", "ct", NOW + 60)).resolves.toBeUndefined();
    expect(store.npcAbilityImmunity).toEqual({ gaze1: { ct: NOW + 60 } });
    expect(getNpcAbilityImmunityUntil(combat, "gaze1", "ct")).toBe(NOW + 60);
  });

  it("logs #1817 and still writes the combat flag when the actor write rejects", async () => {
    const { combat, store, target } = setup();
    target.setFlag.mockRejectedValueOnce(new Error("denied"));
    await expect(setNpcAbilityImmunityUntil(combat, "gaze1", "ct", NOW + 60)).resolves.toBeUndefined();
    expect(store.npcAbilityImmunity).toEqual({ gaze1: { ct: NOW + 60 } });
    const calls = console.error.mock.calls.filter((c) => String(c[0]).includes("#1817"));
    expect(calls).toHaveLength(1);
  });

  it("prunes expired entries on the next write and ignores an expired actor entry on read", async () => {
    const { combat, target } = setup();
    target.flags.npcAbilityImmunity = { Scene_s_Token_shade1: { "gaze-of-doom": NOW - 1 } };
    expect(getNpcAbilityImmunityUntil(combat, "gaze1", "ct")).toBe(0);
    await setNpcAbilityImmunityUntil(combat, "roar1", "ct", NOW + 60);
    expect(target.flags.npcAbilityImmunity).toEqual({ Scene_s_Token_shade1: { roar: NOW + 60 } });
  });

  it("round-trips through a store that expands dotted keys: a second combat on the same scene still reads it (live failure)", async () => {
    const { combat, target } = setup();
    await setNpcAbilityImmunityUntil(combat, "gaze1", "ct", NOW + 3600);
    const fresh = combatOf(combat.combatants, {}); // a new combat, same tokens, no combat flag
    expect(target.flags.npcAbilityImmunity).toEqual({ Scene_s_Token_shade1: { "gaze-of-doom": NOW + 3600 } });
    expect(getNpcAbilityImmunityUntil(fresh, "gaze1", "ct")).toBe(NOW + 3600);
    expect(Object.keys(target.flags.npcAbilityImmunity).some((k) => k.includes("."))).toBe(false);
  });

  it("reads the first release's nested record and migrates it on the next write (the stale tree is removed)", async () => {
    const { combat, target } = setup();
    target.flags.npcAbilityImmunity = { Scene: { s: { Token: { shade1: { "gaze-of-doom": NOW + 90 } } } } };
    expect(getNpcAbilityImmunityUntil(combat, "gaze1", "ct")).toBe(NOW + 90);
    await setNpcAbilityImmunityUntil(combat, "roar1", "ct", NOW + 60);
    expect(target.flags.npcAbilityImmunity).toEqual({ Scene_s_Token_shade1: { "gaze-of-doom": NOW + 90, roar: NOW + 60 } });
  });

  it("two creature copies (different token uuids) keep separate entries side by side after several writes", async () => {
    const { combat, target } = setup();
    await setNpcAbilityImmunityUntil(combat, "gaze1", "ct", NOW + 60);
    const other = combatOf([{ id: "cs", actor: combat.combatants[0].actor, token: { uuid: "Scene.s.Token.shade2" } }, combat.combatants[1]], {});
    await setNpcAbilityImmunityUntil(other, "gaze1", "ct", NOW + 90);
    await setNpcAbilityImmunityUntil(combat, "roar1", "ct", NOW + 30);
    expect(target.flags.npcAbilityImmunity).toEqual({
      Scene_s_Token_shade1: { "gaze-of-doom": NOW + 60, roar: NOW + 30 },
      Scene_s_Token_shade2: { "gaze-of-doom": NOW + 90 },
    });
  });

  it("does not write an actor flag for round/turn windows", async () => {
    const { combat, target } = setup();
    await setNpcAbilityTurnImmunity(combat, "gaze1", "ct", { round: 2, turn: 0 });
    expect(target.setFlag).not.toHaveBeenCalled();
  });
});

describe("executePostMoveSave gate reads the actor record (#1817)", () => {
  it("skips a target whose immunity exists only on the actor flag", async () => {
    installGlobals();
    globalThis.game.time = { worldTime: NOW };
    const mover = makeCombatant({ id: "npc", gx: 4, gy: 1, disposition: -1 });
    const target = makeCombatant({ id: "foe", gx: 3, gy: 1, disposition: 1 });
    const item = { id: "ab1", name: "Intimidating Display", slug: null };
    mover.actor.items = { get: (id) => (id === "ab1" ? item : undefined) };
    mover.token.uuid = "Scene.s.Token.npc";
    // stored the way Foundry saves a dotted UUID key (nested), as the first release wrote it
    const flags = { npcAbilityImmunity: { Scene: { s: { Token: { npc: { "intimidating-display": NOW + 60 } } } } } };
    target.actor.getFlag = (_m, k) => flags[k];
    target.actor.setFlag = vi.fn(async () => {});
    const roll = vi.fn(async () => ({ degreeOfSuccess: 1 }));
    target.actor.saves = { will: { roll } };
    const combat = makeCombat(mover, [target], { width: 20 });
    combat.turns = [mover, target];
    const descriptor = { save: "will", dc: 21, traits: [], rollOptions: [], immuneSeconds: 60, degrees: {} };
    const out = await executePostMoveSave(combat, mover, item, descriptor);
    expect(out.results).toEqual([{ targetId: "foe", text: "immune" }]);
    expect(roll).not.toHaveBeenCalled();
  });
});
