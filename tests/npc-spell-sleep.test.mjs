import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  wakeSleeperOnDamage,
  sleepMarkersOf,
  rememberHpBeforeSleepUpdate,
  handleSleepActorUpdate,
} from "../scripts/npc-spell-outcome.mjs";

// #1105 Task 5: Sleep ends when the sleeper takes damage. The pack-path marker
// is also kind "spellEffect" but has no `spell`, so the hook checks spell === "sleep".
const MODULE = "pf2e-dungeon-crawl";

const marker = (id, saveOutcome, name = "Sleep: Unconscious") => ({ id, name, type: "effect", flags: { [MODULE]: { agentSelfEffect: true, saveOutcome } } });
const sleep = (over = {}) => marker("s1", { kind: "spellEffect", spell: "sleep", via: "reviewed", rank: 1, counteractDC: 17, wakesOnDamage: true, ...over });
const actorWith = (effects, over = {}) => ({
  id: "a1",
  uuid: "Actor.a1",
  name: "Goblin",
  system: { attributes: { hp: { value: 10 } } },
  itemTypes: { effect: effects },
  deleteEmbeddedDocuments: vi.fn(async () => {}),
  ...over,
});
const deps = (over = {}) => ({ isActiveGm: () => true, announce: vi.fn(async () => {}), ...over });

beforeEach(() => {
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("wakeSleeperOnDamage", () => {
  it("damage ends the Sleep effect (and with it the Unconscious it granted)", async () => {
    const actor = actorWith([sleep()]);
    expect(await wakeSleeperOnDamage({ actor, damage: 3 }, deps())).toBe(true);
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["s1"]);
  });

  it("treats a missing wakesOnDamage as waking, and ignores wakesOnDamage: false", async () => {
    const a = actorWith([sleep({ wakesOnDamage: undefined })]);
    expect(await wakeSleeperOnDamage({ actor: a, damage: 1 }, deps())).toBe(true);
    const b = actorWith([sleep({ wakesOnDamage: false })]);
    expect(await wakeSleeperOnDamage({ actor: b, damage: 9 }, deps())).toBe(false);
    expect(b.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("zero, negative or missing damage (healing) does nothing", async () => {
    for (const damage of [0, -4, undefined, NaN]) {
      const actor = actorWith([sleep()]);
      expect(await wakeSleeperOnDamage({ actor, damage }, deps())).toBe(false);
      expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    }
  });

  it("leaves a non-Sleep spellEffect (the pack path, no spell field) and other effects untouched", async () => {
    const actor = actorWith([marker("p1", { kind: "spellEffect" }, "Spell Effect: X"), marker("c1", { kind: "hostileActionBlock", spell: "charm" })]);
    expect(await wakeSleeperOnDamage({ actor, damage: 5 }, deps())).toBe(false);
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(sleepMarkersOf(actor)).toEqual([]);
  });

  it("an actor at 0 HP: only the Sleep effect is removed, never anything from its own HP", async () => {
    const actor = actorWith([sleep(), marker("u", { kind: "other" }, "Unconscious")], { system: { attributes: { hp: { value: 0 } } } });
    await wakeSleeperOnDamage({ actor, damage: 4 }, deps());
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["s1"]);
  });

  it("is GM-only", async () => {
    const actor = actorWith([sleep()]);
    expect(await wakeSleeperOnDamage({ actor, damage: 3 }, deps({ isActiveGm: () => false }))).toBe(false);
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("a failing delete is logged and never throws", async () => {
    const actor = actorWith([sleep()], { deleteEmbeddedDocuments: vi.fn(async () => { throw new Error("boom"); }) });
    await expect(wakeSleeperOnDamage({ actor, damage: 3 }, deps())).resolves.toBe(false);
    expect(console.error).toHaveBeenCalled();
  });

  it("a sleeper that takes no damage stays asleep (duration expiry is the normal effect expiry)", async () => {
    const actor = actorWith([sleep()]);
    await handleSleepActorUpdate(actor, { system: { attributes: { hp: { value: 10 } } } }, {}, deps());
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe("the updateActor seam", () => {
  it("wakes the sleeper when hp.value fell, using the HP remembered before the update", async () => {
    const actor = actorWith([sleep()]);
    rememberHpBeforeSleepUpdate(actor, { system: { attributes: { hp: { value: 6 } } } });
    actor.system.attributes.hp.value = 6;
    const out = await handleSleepActorUpdate(actor, { system: { attributes: { hp: { value: 6 } } } }, {}, deps());
    expect(out).toBe(true);
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["s1"]);
  });

  it("uses options.damageTaken when no baseline was remembered", async () => {
    const actor = actorWith([sleep()]);
    actor.system.attributes.hp.value = 7;
    expect(await handleSleepActorUpdate(actor, { system: { attributes: { hp: { value: 7 } } } }, { damageTaken: 3 }, deps())).toBe(true);
  });

  // #2020: a hit absorbed entirely by temp HP leaves hp.value alone; the diff holds only hp.temp and options.damageTaken is positive.
  it("wakes the sleeper on a temp-HP-only hit signalled by damageTaken, and not on a temp edit, healing or a negative damageTaken", async () => {
    const actor = actorWith([sleep()]);
    expect(await handleSleepActorUpdate(actor, { system: { attributes: { hp: { temp: 2 } } } }, {}, deps())).toBe(false);
    expect(await handleSleepActorUpdate(actor, { system: { attributes: { hp: { temp: 2 } } } }, { damageTaken: -4 }, deps())).toBe(false);
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(await handleSleepActorUpdate(actor, { system: { attributes: { hp: { temp: 2 } } } }, { damageTaken: 4 }, deps())).toBe(true);
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["s1"]);
  });

  it("healing (hp rose) and non-HP updates do nothing", async () => {
    const actor = actorWith([sleep()]);
    rememberHpBeforeSleepUpdate(actor, { system: { attributes: { hp: { value: 12 } } } });
    actor.system.attributes.hp.value = 12;
    expect(await handleSleepActorUpdate(actor, { system: { attributes: { hp: { value: 12 } } } }, {}, deps())).toBe(false);
    expect(await handleSleepActorUpdate(actor, { name: "x" }, {}, deps())).toBe(false);
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("an actor with no Sleep effect costs nothing (no baseline kept, no delete)", async () => {
    const actor = actorWith([]);
    expect(await handleSleepActorUpdate(actor, { system: { attributes: { hp: { value: 1 } } } }, { damageTaken: 9 }, deps())).toBe(false);
  });
});
