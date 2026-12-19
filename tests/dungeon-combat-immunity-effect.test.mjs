import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  setNpcAbilityImmunityUntil,
  setNpcAbilityTurnImmunity,
  getNpcAbilityImmunityUntil,
  getNpcAbilityTurnImmunity,
  cleanupAgentSelfEffects,
} from "../scripts/dungeon-combat.mjs";

// #1210: the post-save immunity flags are mirrored as an "Immune: <ability>"
// effect on the target; gating is unchanged.

const MODULE_ID = "pf2e-dungeon-crawl";

function actorStub(id, items = []) {
  const effects = [];
  const actor = {
    id,
    uuid: `Actor.${id}`,
    name: id,
    items: { get: (iid) => items.find((i) => i.id === iid) },
    itemTypes: { effect: effects },
    createEmbeddedDocuments: vi.fn(async (_t, [s]) => {
      const doc = { ...s, id: `e${effects.length + 1}`, update: vi.fn(async (d) => { for (const [k, v] of Object.entries(d)) { const parts = k.split("."); let o = doc; for (const q of parts.slice(0, -1)) o = o[q]; o[parts.at(-1)] = v; } }) };
      effects.push(doc);
      return [doc];
    }),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => {
      for (const id of ids) effects.splice(effects.findIndex((e) => e.id === id), 1);
      return [];
    }),
  };
  return actor;
}

const curse = { id: "curse1", name: "Curse of Darkness", img: "icons/c.webp" };

function setup() {
  const store = {};
  const source = actorStub("shade", [curse, { id: "gaze1", name: "Gaze" }]);
  const target = actorStub("hero");
  const combat = {
    round: 1,
    turn: 0,
    combatants: [{ id: "cs", actor: source }, { id: "ct", actor: target }],
    getFlag: (_m, k) => store[k],
    setFlag: vi.fn(async (_m, k, v) => { store[k] = v; }),
  };
  return { combat, source, target, store };
}

beforeEach(() => {
  globalThis.game = { user: { isGM: true }, time: { worldTime: 1000 } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm" }] };
  globalThis.foundry = { utils: {} };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("setNpcAbilityImmunityUntil mirror (#1210)", () => {
  it("writes the flag as before and adds one minutes-duration effect", async () => {
    const { combat, target } = setup();
    await setNpcAbilityImmunityUntil(combat, "curse1", "ct", 1060);
    expect(getNpcAbilityImmunityUntil(combat, "curse1", "ct")).toBe(1060);
    expect(target.itemTypes.effect).toHaveLength(1);
    expect(target.itemTypes.effect[0].name).toBe("Immune: Curse of Darkness");
    expect(target.itemTypes.effect[0].system.duration).toMatchObject({ value: 1, unit: "minutes" });
  });
  it("a second call refreshes rather than duplicates", async () => {
    const { combat, target } = setup();
    await setNpcAbilityImmunityUntil(combat, "curse1", "ct", 1060);
    await setNpcAbilityImmunityUntil(combat, "curse1", "ct", 1120);
    expect(target.itemTypes.effect).toHaveLength(1);
    expect(target.itemTypes.effect[0].system.duration.value).toBe(2);
  });
  it("still writes the flag and resolves when creation rejects", async () => {
    const { combat, target } = setup();
    target.createEmbeddedDocuments = vi.fn(async () => { throw new Error("boom"); });
    await expect(setNpcAbilityImmunityUntil(combat, "curse1", "ct", 1060)).resolves.toBeUndefined();
    expect(getNpcAbilityImmunityUntil(combat, "curse1", "ct")).toBe(1060);
  });
  it("still writes the flag when the source item is unknown", async () => {
    const { combat, target } = setup();
    await setNpcAbilityImmunityUntil(combat, "nope", "ct", 1060);
    expect(getNpcAbilityImmunityUntil(combat, "nope", "ct")).toBe(1060);
    expect(target.itemTypes.effect).toHaveLength(0);
  });
});

describe("setNpcAbilityTurnImmunity mirror (#1210)", () => {
  it("writes its flag and creates the until-source-turn effect", async () => {
    const { combat, target } = setup();
    await setNpcAbilityTurnImmunity(combat, "curse1", "ct", { round: 2, turn: 0 });
    expect(getNpcAbilityTurnImmunity(combat, "curse1", "ct")).toEqual({ round: 2, turn: 0 });
    const [e] = target.itemTypes.effect;
    expect(e.system.duration).toMatchObject({ value: 1, unit: "rounds", expiry: "turn-start" });
    expect(e.flags[MODULE_ID].endsWithCombat).toBe(true);
    expect(e.system.context.origin.actor).toBe("Actor.shade");
  });
  it("twice leaves one effect", async () => {
    const { combat, target } = setup();
    await setNpcAbilityTurnImmunity(combat, "curse1", "ct", { round: 2, turn: 0 });
    await setNpcAbilityTurnImmunity(combat, "curse1", "ct", { round: 3, turn: 0 });
    expect(target.itemTypes.effect).toHaveLength(1);
  });
});

describe("combat-end cleanup (#1210)", () => {
  it("removes the turn mirror but keeps the 1-day mirror (it lasts its stated duration, #2906) and an unrelated effect", async () => {
    const { combat, target } = setup();
    await setNpcAbilityImmunityUntil(combat, "curse1", "ct", 1000 + 86400);
    expect(target.itemTypes.effect[0].system.duration.unit).toBe("days");
    await setNpcAbilityTurnImmunity(combat, "gaze1", "ct", { round: 2, turn: 0 });
    expect(target.itemTypes.effect).toHaveLength(2);
    target.itemTypes.effect.push({ id: "other", name: "Bless", flags: {}, system: { duration: { unit: "minutes" } } });
    await cleanupAgentSelfEffects(combat);
    expect(target.itemTypes.effect).toHaveLength(2);
    expect(target.itemTypes.effect.map((e) => e.name)).toEqual(["Immune: Curse of Darkness", "Bless"]);
  });
});
