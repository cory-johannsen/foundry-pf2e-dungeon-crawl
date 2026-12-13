import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { installGlobals, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";
import { agentSelfEffectSource, finalShotAftermathSource } from "../scripts/combat-leaves.mjs";
import { buildMaelstromFlowEffect } from "../scripts/maelstrom-flow.mjs";
import { duckAcEffectSource, rangedPenaltyEffectSource } from "../scripts/cover-fire.mjs";
import { pausedSource } from "../scripts/npc-suspended-effects.mjs";
import { isStampableEffect, stampEffectStart, restampCreatedEffect, registerEffectStartStamp } from "../scripts/effect-start-stamp.mjs";

// #1762: pf2e 8.7.2 EffectPF2e._preCreate (pf2e.mjs ~51022) overwrites `_source.system.start` of every owned effect:
//   this._source.system.start = { value: game.time.worldTime,
//     initiative: this.origin?.combatant?.initiative ?? game.combat?.combatant?.initiative ?? null }
// and ActorPF2e.combatant (~33456) is `game.combat?.combatants.find((e) => e.actor?.uuid === this.uuid) ?? null`.
// The fake document below reproduces that overwrite, then Foundry's order: document._preCreate, then the
// preCreateItem hooks (document, data, options, userId), then the stored copy, then createItem.
// Real effect: ~/pf2e-data/packs/pf2e/bestiary-effects/effect-scraping-clamor.json (pf2e-8.7.2).
const real = JSON.parse(readFileSync(new URL("./fixtures/effect-scraping-clamor.json", import.meta.url), "utf8"));
const WORLD_TIME = 7359;
const USER = "gm1";

const setPath = (obj, path, value) => {
  const keys = path.split(".");
  let o = obj;
  for (const k of keys.slice(0, -1)) o = o[k] ??= {};
  o[keys.at(-1)] = value;
};

/** A live-shaped EffectPF2e: `_source`, `parent`/`isOwned`, `updateSource` with dotted keys, pf2e's real `_preCreate`. */
function makeEffect(data, { parent, originCombatant = null, combat = null } = {}) {
  const doc = {
    type: data.type,
    name: data.name,
    parent,
    get isOwned() { return !!parent; },
    get id() { return this._source._id ?? null; },
    _source: structuredClone(data),
    get origin() { return originCombatant ? { combatant: originCombatant } : null; },
    updateSource: vi.fn((changes) => { for (const [k, v] of Object.entries(changes)) setPath(doc._source, k, v); return doc._source; }),
    update: vi.fn(async (changes) => { for (const [k, v] of Object.entries(changes)) setPath(doc._source, k, v); }),
    async _preCreate() {
      if (doc.isOwned) {
        const initiative = doc.origin?.combatant?.initiative ?? globalThis.game.combat?.combatant?.initiative ?? null;
        doc._source.system.start = { value: globalThis.game.time.worldTime, initiative };
      }
    },
  };
  return doc;
}

function makeHooks() {
  const handlers = {};
  return { handlers, on: vi.fn((name, fn) => { (handlers[name] ??= []).push(fn); return handlers[name].length; }) };
}

/** Foundry's creation order for one embedded document. Returns the created document. */
async function createLikeFoundry(data, opts, Hooks, { userId = USER } = {}) {
  const doc = makeEffect(data, opts);
  await doc._preCreate(data, {}, userId);
  for (const h of Hooks.handlers.preCreateItem ?? []) if (h(doc, data, {}, userId) === false) return null;
  for (const h of Hooks.handlers.createItem ?? []) await h(doc, {}, userId);
  return doc;
}

const actor = { uuid: "Actor.fighter", name: "Fighter" };
const dogCombatant = { actor: { uuid: "Actor.dog" }, token: { uuid: "Scene.s.Token.dog" }, initiative: 25 };
const dogItem = { uuid: "Actor.dog.Item.clamor", system: { traits: { value: [] } }, getOriginData: () => ({ rollOptions: [] }) };
const clamorData = (combatant = dogCombatant) => agentSelfEffectSource(combatant, dogItem, { toObject: () => structuredClone(real) }, { actor: { uuid: actor.uuid }, token: null });

let Hooks;
beforeEach(() => {
  installGlobals();
  globalThis.game = { time: { worldTime: WORLD_TIME }, combat: null, user: { id: USER } };
  Hooks = makeHooks();
});

describe("the live failure (no hook): pf2e's _preCreate overwrites the builder's initiative", () => {
  it("without the hook the stored copy carries start.initiative null", async () => {
    const data = clamorData();
    expect(data.system.start.initiative).toBe(25); // the builder did its part
    const doc = await createLikeFoundry(data, { parent: actor }, Hooks);
    expect(doc._source.system.start.initiative).toBeNull();
  });
});

describe("with the registered hook", () => {
  beforeEach(() => { registerEffectStartStamp(Hooks); });

  it("registers preCreateItem and createItem once each", () => {
    expect(Hooks.on.mock.calls.map((c) => c[0]).sort()).toEqual(["createItem", "preCreateItem"]);
  });

  it("game.combat null, origin.combatant null: the copy gets the Dog's initiative 25 and pf2e's world time", async () => {
    const doc = await createLikeFoundry(clamorData(), { parent: actor }, Hooks);
    expect(doc._source.system.start).toEqual({ value: WORLD_TIME, initiative: 25 });
    expect(doc.update).not.toHaveBeenCalled();
  });

  it("an NPC initiative of 0 is finite and stamped", async () => {
    const doc = await createLikeFoundry(clamorData({ ...dogCombatant, initiative: 0 }), { parent: actor }, Hooks);
    expect(doc._source.system.start.initiative).toBe(0);
  });

  it("origin.combatant present: pf2e already wrote the same initiative, nothing to change", async () => {
    const doc = await createLikeFoundry(clamorData(), { parent: actor, originCombatant: { initiative: 25 } }, Hooks);
    expect(doc._source.system.start.initiative).toBe(25);
    expect(doc.updateSource).not.toHaveBeenCalled();
  });

  it("game.combat present but its current combatant is the Fighter (10): corrected to the Dog's 25", async () => {
    globalThis.game.combat = { combatant: { initiative: 10 } };
    const doc = await createLikeFoundry(clamorData(), { parent: actor }, Hooks);
    expect(doc._source.system.start.initiative).toBe(25);
  });

  it("an unowned effect is untouched", async () => {
    const doc = makeEffect(clamorData(), { parent: null });
    doc._source.system.start = { value: 1, initiative: 3 }; // something differing, so only the owned check can stop the stamp
    Hooks.handlers.preCreateItem[0](doc, clamorData(), {}, USER);
    expect(doc.updateSource).not.toHaveBeenCalled();
  });

  it("pf2e-native data without initiative (or without start, or without the module flag) is untouched", async () => {
    for (const data of [
      structuredClone(real),
      { ...structuredClone(real), flags: { [MODULE_ID]: { agentSelfEffect: true } } },
      { ...structuredClone(real), flags: {}, system: { ...real.system, start: { value: 5, initiative: 25 } } },
    ]) {
      const doc = await createLikeFoundry(data, { parent: actor }, Hooks);
      expect(doc.updateSource).not.toHaveBeenCalled();
    }
  });

  it("a non-effect item is untouched", async () => {
    const data = { ...clamorData(), type: "condition" };
    const doc = await createLikeFoundry(data, { parent: actor }, Hooks);
    expect(doc.updateSource).not.toHaveBeenCalled();
  });

  it("a deliberate data start.value > 0 is kept; 0 falls back to pf2e's world time", async () => {
    const d1 = clamorData(); d1.system.start.value = 6000;
    expect((await createLikeFoundry(d1, { parent: actor }, Hooks))._source.system.start).toEqual({ value: 6000, initiative: 25 });
    const d2 = clamorData(); d2.system.start.value = 0;
    expect((await createLikeFoundry(d2, { parent: actor }, Hooks))._source.system.start.value).toBe(WORLD_TIME);
  });

  it("never throws on a malformed or missing document", () => {
    const [pre] = Hooks.handlers.preCreateItem;
    for (const args of [[], [null, null], [{}, {}], [{ type: "effect" }, null], [{ type: "effect", isOwned: true }, { flags: { [MODULE_ID]: {} }, system: { start: { initiative: 3 } } }], [{ type: "effect", isOwned: true, updateSource() { throw new Error("x"); }, _source: { system: {} } }, clamorData()]]) {
      expect(() => pre(...args)).not.toThrow();
    }
    expect(() => stampEffectStart(undefined, undefined)).not.toThrow();
  });
});

describe("the createItem fallback (hook order unverified live)", () => {
  beforeEach(() => { registerEffectStartStamp(Hooks); });

  it("when the preCreate stamp is lost (document _preCreate ran AFTER the hook), createItem re-stamps once", async () => {
    const data = clamorData();
    const doc = makeEffect(data, { parent: actor });
    for (const h of Hooks.handlers.preCreateItem) h(doc, data, {}, USER); // hook first ...
    await doc._preCreate(data, {}, USER); // ... then pf2e overwrites
    expect(doc._source.system.start.initiative).toBeNull();
    for (const h of Hooks.handlers.createItem) await h(doc, {}, USER);
    expect(doc.update).toHaveBeenCalledTimes(1);
    expect(doc.update).toHaveBeenCalledWith({ "system.start": { value: WORLD_TIME, initiative: 25 } });
    expect(doc._source.system.start.initiative).toBe(25);
    for (const h of Hooks.handlers.createItem) await h(doc, {}, USER); // idempotent: a second createItem does nothing
    expect(doc.update).toHaveBeenCalledTimes(1);
  });

  it("does nothing on another user's client, and nothing when the stamp held", async () => {
    const data = clamorData();
    const doc = makeEffect(data, { parent: actor });
    await doc._preCreate(data, {}, USER);
    for (const h of Hooks.handlers.preCreateItem) h(doc, data, {}, USER);
    for (const h of Hooks.handlers.createItem) await h(doc, {}, "someone-else");
    for (const h of Hooks.handlers.createItem) await h(doc, {}, USER);
    expect(doc.update).not.toHaveBeenCalled();
  });

  it("a lost stamp is not re-stamped from another user's client", async () => {
    const data = clamorData();
    const doc = makeEffect(data, { parent: actor });
    for (const h of Hooks.handlers.preCreateItem) h(doc, data, {}, USER);
    await doc._preCreate(data, {}, USER);
    for (const h of Hooks.handlers.createItem) await h(doc, {}, "someone-else");
    expect(doc.update).not.toHaveBeenCalled();
  });

  it("an update failure does not throw", async () => {
    const data = clamorData();
    const doc = makeEffect(data, { parent: actor });
    for (const h of Hooks.handlers.preCreateItem) h(doc, data, {}, USER);
    await doc._preCreate(data, {}, USER);
    doc.update.mockRejectedValue(new Error("denied"));
    await expect(Promise.all(Hooks.handlers.createItem.map((h) => h(doc, {}, USER)))).resolves.toBeDefined();
  });
});

describe("every module effect builder that writes start.initiative is selected by the predicate", () => {
  const combatant = { ...dogCombatant, initiative: 18 };
  const owned = { isOwned: true, parent: actor, type: "effect" };
  const builders = {
    agentSelfEffectSource: () => clamorData(combatant),
    finalShotAftermathSource: () => finalShotAftermathSource(combatant, { name: "Final Shot" }),
    buildMaelstromFlowEffect: () => buildMaelstromFlowEffect({ weapon: { id: "w1", name: "Sword" }, rune: "flaming", destroy: false, worldTime: 100, initiative: 18 }),
    rangedPenaltyEffectSource: () => rangedPenaltyEffectSource({ targetInitiative: 18, worldTime: 100 }),
    pausedSource: () => pausedSource({ source: { name: "Effect: Poison", type: "effect", flags: { [MODULE_ID]: { agentSelfEffect: true } }, system: { duration: { value: 1, unit: "minutes" }, start: { value: 0, initiative: 18 } } }, remainingSeconds: 30 }, 1000),
  };
  for (const [name, build] of Object.entries(builders)) {
    it(`${name}`, async () => {
      const data = build();
      expect(Number.isFinite(data.system.start.initiative)).toBe(true);
      expect(isStampableEffect({ ...owned }, data)).toBe(true);
      Hooks = makeHooks(); registerEffectStartStamp(Hooks);
      const doc = await createLikeFoundry(data, { parent: actor }, Hooks);
      expect(doc._source.system.start.initiative).toBe(18);
    });
  }
  it("duckAcEffectSource writes no start, so it is left alone", () => {
    expect(isStampableEffect(owned, duckAcEffectSource({ bonus: 2 }))).toBe(false);
  });
  it("pausedSource keeps its deliberate start.value (970)", async () => {
    Hooks = makeHooks(); registerEffectStartStamp(Hooks);
    const doc = await createLikeFoundry(builders.pausedSource(), { parent: actor }, Hooks);
    expect(doc._source.system.start).toEqual({ value: 970, initiative: 18 });
  });
});

describe("module.mjs wiring (#1762)", () => {
  it("registers the hooks through safeRegister", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/safeRegister\("registerEffectStartStamp", \(\) => registerEffectStartStamp\(Hooks\)\)/);
    expect(src).toMatch(/import \{ registerEffectStartStamp \} from "\.\/effect-start-stamp\.mjs"/);
  });
});
