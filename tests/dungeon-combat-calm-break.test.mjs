import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { runSpellOutcomeMessage } from "../scripts/dungeon-combat.mjs";
import { parseDegreeBlock } from "../scripts/npc-ability-parse.mjs";
import { applyOutcomeEffects, createTimedEffectFromRules } from "../scripts/save-outcome-effects.mjs";
import {
  applySpellEffects,
  loadSpellEquivalents,
  calmMarkersOf,
  calmEffectsOf,
  charmMarkersOf,
  endCharmOnHostileAction,
  resetSpellMessages,
} from "../scripts/npc-spell-outcome.mjs";

// #1903 Task 2: "if the dragon takes any hostile action against those
// affected, it breaks the effect for all creatures". The markers and linked
// effects are built by the REAL applySpellEffects -> applyOutcomeEffects path
// from the real Calm text; the messages carry the live pf2e chat-message shape
// (context.target.actor is an actor UUID string, speaker.token a token id).
const MODULE = "pf2e-dungeon-crawl";
const fixture = JSON.parse(readFileSync(new URL("./fixtures/spell-calm-8.7.2.json", import.meta.url), "utf8"));
const equivalents = loadSpellEquivalents(JSON.parse(readFileSync(new URL("../data/npc-spell-equivalents.json", import.meta.url), "utf8")));
const CALM_EFFECT_UUID = "Compendium.pf2e.spell-effects.Item.Qr5rgoZvI4KmFY0N";
const deps = () => ({
  applyOutcomeEffects,
  createTimedEffectFromRules,
  getDocument: async () => fixture.spells.calm,
  equivalents,
  parse: (t) => parseDegreeBlock(t, { effects: true }),
});

/** A creature whose embedded items live in `store` (itemTypes.effect is a fresh array each read, like pf2e's). */
function creature(name, uuid) {
  const store = [];
  let n = 0;
  const actor = {
    name,
    uuid,
    id: uuid.split(".").pop(),
    type: "character",
    get itemTypes() {
      return { effect: store.filter((i) => i.type === "effect") };
    },
    createEmbeddedDocuments: vi.fn(async (_t, data) => data.map((d) => {
      const doc = { id: `${uuid}-i${++n}`, ...structuredClone(d) };
      store.push(doc);
      return doc;
    })),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => {
      for (const id of ids) {
        const at = store.findIndex((i) => i.id === id);
        if (at >= 0) store.splice(at, 1);
      }
    }),
  };
  return actor;
}
const dragon = (name = "Whisper Dragon", id = "tokDragon", level = 7) => ({ name, actor: { uuid: `Actor.${id}A`, level }, token: { uuid: `Scene.s1.Token.${id}`, id } });

async function calmOn(actor, source, degree) {
  const target = { name: actor.name, actor, token: { uuid: `Scene.s1.Token.t-${actor.id}`, id: `t-${actor.id}` } };
  const ctx = { combatant: source, item: { name: "Diplomatic Solution", uuid: "Item.ds" }, target, dc: 23, whisper: vi.fn(async () => {}) };
  const r = await applySpellEffects({ ctx, spellSlug: "calm", spellUuid: "u", abilityDC: 23, rank: 4, degree }, deps());
  expect(r.applied).toBe(true);
}
const attackOn = (target, { token = "tokDragon", actor = "tokDragonA", id = "msg1", type = "attack-roll" } = {}) => ({
  id,
  speaker: { token, actor, scene: "s1", alias: "Whisper Dragon" },
  flags: { pf2e: { context: { type, target: { actor: target.uuid, token: `Scene.s1.Token.t-${target.id}` } } } },
});

let pcA;
let pcB;
let pcC;
let live;
let announce;
const mk = (over = {}) => ({
  isActiveGm: () => true,
  resolveActor: vi.fn(async (uuid) => [pcA, pcB, pcC].find((a) => a.uuid === uuid) ?? null),
  resolveSpeakerActor: vi.fn(async () => null),
  allActors: () => live,
  announce,
  ...over,
});

beforeEach(async () => {
  resetSpellMessages();
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.fromUuid = vi.fn(async (uuid) => (uuid === CALM_EFFECT_UUID ? { ...structuredClone(fixture.effect), toObject: () => structuredClone(fixture.effect) } : null));
  vi.spyOn(console, "error").mockImplementation(() => {});
  announce = vi.fn(async () => {});
  pcA = creature("Ayla", "Actor.pcA");
  pcB = creature("Borin", "Actor.pcB");
  pcC = creature("Cass", "Actor.pcC");
  live = [pcA, pcB, pcC];
  const d = dragon();
  await calmOn(pcA, d, "failure"); // marker
  await calmOn(pcB, d, "success"); // -1 attack effect
  // pcC is unaffected (critical success)
});

describe("calmMarkersOf / calmEffectsOf", () => {
  it("finds the marker and the linked effect the real pipeline created, and keeps Charm apart", () => {
    expect(calmMarkersOf(pcA)).toHaveLength(1);
    expect(calmMarkersOf(pcB)).toHaveLength(0);
    expect(calmEffectsOf(pcA)).toHaveLength(1);
    expect(calmEffectsOf(pcB)).toHaveLength(1);
    expect(calmEffectsOf(pcC)).toHaveLength(0);
    expect(charmMarkersOf(pcA)).toHaveLength(0);
  });
  it("reads a pf2e-shaped actor whose effect list is only an array of Items", () => {
    const plain = { itemTypes: { effect: [{ id: "x", flags: { [MODULE]: { saveOutcome: { kind: "hostileActionBlock", spell: "calm" } } } }] } };
    expect(calmMarkersOf(plain)).toHaveLength(1);
    expect(calmMarkersOf({ itemTypes: {} })).toEqual([]);
  });
});

describe("the dragon's hostile action ends every Calm it applied", () => {
  it("an attack roll against a Calm-affected creature removes the markers and the -1 effects on ALL affected creatures, once", async () => {
    const d = mk();
    expect(await endCharmOnHostileAction(attackOn(pcA), d)).toBe(true);
    expect(calmEffectsOf(pcA)).toHaveLength(0);
    expect(calmEffectsOf(pcB)).toHaveLength(0);
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce.mock.calls[0][0]).toMatch(/Calm ends/);
    expect(announce.mock.calls[0][0]).toMatch(/Whisper Dragon/);
    // handled once: the same message again does nothing.
    expect(await endCharmOnHostileAction(attackOn(pcA), d)).toBe(false);
  });
  it("an attack on a creature affected only by the -1 effect (a success) also breaks it for everyone", async () => {
    expect(await endCharmOnHostileAction(attackOn(pcB), mk())).toBe(true);
    expect(calmEffectsOf(pcA)).toHaveLength(0);
    expect(calmEffectsOf(pcB)).toHaveLength(0);
  });
  it("its spell attack roll counts too", async () => {
    expect(await endCharmOnHostileAction(attackOn(pcA, { type: "spell-attack-roll" }), mk())).toBe(true);
    expect(calmEffectsOf(pcB)).toHaveLength(0);
  });
  it("an affected creature's damaging save against the dragon's effect does the same", async () => {
    const save = {
      id: "save1",
      speaker: { token: "t-pcA", actor: "pcA" },
      flags: { pf2e: { context: { type: "saving-throw", options: ["damaging-effect"] }, origin: { actor: "Actor.tokDragonA" } } },
    };
    expect(await endCharmOnHostileAction(save, mk({ resolveSpeakerActor: vi.fn(async () => pcA) }))).toBe(true);
    expect(calmEffectsOf(pcB)).toHaveLength(0);
  });
  it("an attack against an UNaffected creature removes nothing", async () => {
    expect(await endCharmOnHostileAction(attackOn(pcC), mk())).toBe(false);
    expect(calmEffectsOf(pcA)).toHaveLength(1);
    expect(calmEffectsOf(pcB)).toHaveLength(1);
    expect(announce).not.toHaveBeenCalled();
  });
  it("a non-hostile message (a skill check) removes nothing", async () => {
    const m = attackOn(pcA, { type: "skill-check" });
    expect(await endCharmOnHostileAction(m, mk())).toBe(false);
    expect(calmEffectsOf(pcA)).toHaveLength(1);
  });
  it("another creature's attack on an affected creature removes nothing (hostility from others is not modelled)", async () => {
    const m = attackOn(pcA, { token: "tokOther", actor: "otherA", id: "m-other" });
    expect(await endCharmOnHostileAction(m, mk())).toBe(false);
    expect(calmEffectsOf(pcA)).toHaveLength(1);
    expect(calmEffectsOf(pcB)).toHaveLength(1);
  });
  it("only the attacking dragon's Calm ends: another dragon's Calm on the same creature stays", async () => {
    await calmOn(pcA, dragon("Second Dragon", "tokDragon2", 11), "failure");
    expect(calmEffectsOf(pcA)).toHaveLength(2);
    await endCharmOnHostileAction(attackOn(pcA), mk());
    expect(calmEffectsOf(pcA)).toHaveLength(1);
    expect(calmEffectsOf(pcA)[0].flags[MODULE].saveOutcome.sourceTokenId).toBe("tokDragon2");
  });
  it("without allActors only the victim's own are removed (never throws)", async () => {
    const d = mk();
    delete d.allActors;
    expect(await endCharmOnHostileAction(attackOn(pcA), d)).toBe(true);
    expect(calmEffectsOf(pcA)).toHaveLength(0);
  });
  it("a Charm marker from the same dragon is handled exactly as before, and a Calm one is not touched by a Charm-only break", async () => {
    const charm = creature("Dara", "Actor.pcD");
    live = [pcA, pcB, pcC, charm];
    charm.createEmbeddedDocuments("Item", [{
      name: "Charm", type: "effect",
      flags: { [MODULE]: { saveOutcome: { kind: "hostileActionBlock", spell: "charm", sourceTokenId: "tokDragon", sourceActorUuid: "Actor.tokDragonA", counteractDC: 17 } } },
    }]);
    const d = mk({ resolveActor: vi.fn(async (uuid) => (uuid === "Actor.pcD" ? charm : null)) });
    expect(await endCharmOnHostileAction(attackOn(charm), d)).toBe(true);
    expect(charmMarkersOf(charm)).toHaveLength(0);
    // the attack was against a creature with no Calm: Calm elsewhere is untouched.
    expect(calmEffectsOf(pcA)).toHaveLength(1);
    expect(calmEffectsOf(pcB)).toHaveLength(1);
  });
});

describe("runSpellOutcomeMessage wires allActors from the live combat (#1903)", () => {
  // The live shape: game.combat.combatants is a Collection (a Map whose iterator yields the values), each with `.actor`.
  class Collection extends Map {
    [Symbol.iterator]() {
      return this.values();
    }
  }
  it("a dragon's attack breaks Calm on a creature that is only in the combat, not the message", async () => {
    const combatants = new Collection([
      ["c1", { id: "c1", actor: pcA }],
      ["c2", { id: "c2", actor: pcB }],
      ["c3", { id: "c3", actor: null }],
    ]);
    globalThis.game = { combat: { combatants }, users: { activeGM: { isSelf: true } }, actors: new Map() };
    globalThis.ChatMessage = { create: vi.fn(async () => {}) };
    globalThis.fromUuid = vi.fn(async (uuid) => [pcA, pcB, pcC].find((a) => a.uuid === uuid) ?? null);
    await runSpellOutcomeMessage(attackOn(pcA, { id: "live1" }));
    expect(calmEffectsOf(pcA)).toHaveLength(0);
    expect(calmEffectsOf(pcB)).toHaveLength(0);
    expect(globalThis.ChatMessage.create).toHaveBeenCalledTimes(1);
    expect(globalThis.ChatMessage.create.mock.calls[0][0].content).toMatch(/Calm ends/);
  });
});
