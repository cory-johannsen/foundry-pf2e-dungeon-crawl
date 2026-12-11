import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import {
  applyChariotDestroyed,
  chariotEffectSource,
  CHARIOT_DESTROYED_FLAG,
} from "../scripts/ostovite-chariot.mjs";
import { strikeUsable } from "../scripts/dungeon-combat.mjs";

const MODULE = "pf2e-dungeon-crawl";
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const table = load("data/ostovite-chariot.json");
const fixture = load("tests/fixtures/ostovite-monster-core-2.json");
const itemFx = (name) => fixture.items.find((i) => i.name === name);

let calls;

function makeItem({ id, name, type = "action", slug = null, rules = [], flags = {} }) {
  const item = {
    id,
    name,
    type,
    slug: slug ?? name.toLowerCase().replace(/\s+/g, "-"),
    system: { description: { value: itemFx(name)?.system.description.value ?? "" }, rules },
    flagStore: { ...flags },
    getFlag: (_m, k) => item.flagStore[k],
    setFlag: async (_m, k, v) => {
      calls.push(`item.setFlag:${item.name}:${k}`);
      item.flagStore[k] = v;
    },
    update: async (data) => {
      calls.push(`item.update:${item.name}`);
      item.lastUpdate = data;
    },
  };
  return item;
}

function makeActor({ toggle = "ok", flags = {}, createFails = false, markFails = false } = {}) {
  const items = [
    makeItem({ id: "chariot", name: "Bone Chariot", rules: structuredClone(itemFx("Bone Chariot").system.rules) }),
    makeItem({ id: "mand", name: "Mandibles", type: "melee" }),
    makeItem({ id: "spike", name: "Bone Spike", type: "melee" }),
  ];
  const flagStore = { ...flags };
  const actor = {
    id: "ostoActor",
    name: "Ostovite",
    items,
    flagStore,
    created: [],
    system: { traits: { size: { value: "sm", tokenDimensions: { width: 1, height: 1 } } } },
    getFlag: (_m, k) => flagStore[k],
    setFlag: async (_m, k, v) => {
      calls.push(`actor.setFlag:${k}`);
      if (markFails && k === CHARIOT_DESTROYED_FLAG) throw new Error("flag write failed");
      flagStore[k] = v;
    },
    createEmbeddedDocuments: async (type, docs) => {
      calls.push(`createEmbeddedDocuments:${type}`);
      if (createFails) throw new Error("create failed");
      actor.created.push(...docs);
      return docs.map((d, i) => ({ id: `eff${i}`, ...d }));
    },
    toggleRollOption: async (domain, option, itemId, value) => {
      calls.push(`toggleRollOption:${domain}:${option}:${itemId}:${value}`);
      if (toggle === "throw") throw new Error("toggle failed");
      return toggle === "null" ? null : value;
    },
  };
  return actor;
}

function makeToken({ linked = true } = {}) {
  const token = {
    id: "tok1",
    width: 1,
    height: 1,
    linkToActorSize: linked,
    texture: { src: "orig.webp" },
    updates: [],
    update: async (data) => {
      calls.push("token.update");
      token.updates.push(data);
    },
  };
  return token;
}


function makeDeps(over = {}) {
  const state = { chat: [], emitted: [] };
  const deps = {
    table,
    postChat: async (html) => state.chat.push(html),
    onDestroyed: async (info) => state.emitted.push(info),
    ...over,
  };
  return { deps, state };
}

beforeEach(() => {
  calls = [];
  delete globalThis.game;
  delete globalThis.ui;
  globalThis.foundry = { utils: { escapeHTML: (s) => String(s).replace(/</g, "&lt;").replace(/>/g, "&gt;") } };
});

describe("chariotEffectSource", () => {
  it("carries weakness 5 to mental, physical and holy and a Tiny size override", () => {
    const src = chariotEffectSource(table.definitions[0]);
    expect(src.type).toBe("effect");
    const weak = src.system.rules.filter((r) => r.key === "Weakness");
    expect(weak.map((r) => [r.type, r.value])).toEqual(
      expect.arrayContaining([
        ["mental", 5],
        ["physical", 5],
        ["holy", 5],
      ]),
    );
    expect(src.system.rules).toContainEqual({ key: "CreatureSize", value: "tiny" });
    expect(src.system.duration.unit).toBe("unlimited");
    expect(src.flags[MODULE].chariotEffect).toBe(true);
    // durable: not an agentSelfEffect, which the combat-end cleanup would delete
    expect(src.flags[MODULE].agentSelfEffect).toBeUndefined();
  });
});

describe("applyChariotDestroyed", () => {
  it("sets the durable marker first, then applies every step", async () => {
    const actor = makeActor();
    const token = makeToken({ linked: false });
    const { deps } = makeDeps();
    const result = await applyChariotDestroyed({ actor, token, combat: { round: 3 }, cause: "critical" }, deps);
    expect(calls[0]).toBe(`actor.setFlag:${CHARIOT_DESTROYED_FLAG}`);
    expect(actor.flagStore[CHARIOT_DESTROYED_FLAG]).toEqual({ round: 3, cause: "critical" });
    expect(result.applied).toBe(true);
    expect(result.steps).toMatchObject({
      marker: "ok",
      immunities: "ok",
      effect: "ok",
      strike: "ok",
      tokenSize: "ok",
      art: "skipped",
      chat: "ok",
    });
  });

  it("removes the immunities by turning the item's native bone-chariot roll option off", async () => {
    const actor = makeActor();
    const { deps } = makeDeps();
    await applyChariotDestroyed({ actor, token: makeToken(), combat: { round: 1 }, cause: "belowHalf" }, deps);
    expect(calls).toContain("toggleRollOption:all:bone-chariot:chariot:false");
  });

  it("falls back to writing the rule value off on the item when the toggle fails", async () => {
    const actor = makeActor({ toggle: "throw" });
    const { deps } = makeDeps();
    const result = await applyChariotDestroyed({ actor, token: makeToken(), combat: { round: 1 }, cause: "belowHalf" }, deps);
    expect(result.steps.immunities).toBe("ok");
    const chariot = actor.items.find((i) => i.id === "chariot");
    const rule = chariot.lastUpdate["system.rules"].find((r) => r.key === "RollOption");
    expect(rule.value).toBe(false);
    // every other rule is kept untouched
    expect(chariot.lastUpdate["system.rules"]).toHaveLength(chariot.system.rules.length);
  });

  it("creates the weakness/size effect once", async () => {
    const actor = makeActor();
    const { deps } = makeDeps();
    await applyChariotDestroyed({ actor, token: makeToken(), combat: { round: 1 }, cause: "belowHalf" }, deps);
    expect(actor.created).toHaveLength(1);
    expect(actor.created[0].system.rules.filter((r) => r.key === "Weakness")).toHaveLength(3);
  });

  it("marks the Bone Spike chariotOnly and nothing else", async () => {
    const actor = makeActor();
    const { deps } = makeDeps();
    await applyChariotDestroyed({ actor, token: makeToken(), combat: { round: 1 }, cause: "belowHalf" }, deps);
    expect(actor.items.find((i) => i.name === "Bone Spike").flagStore.chariotOnly).toBe(true);
    expect(actor.items.find((i) => i.name === "Mandibles").flagStore.chariotOnly).toBeUndefined();
  });

  it("the marked Bone Spike Strike is unavailable only once destroyed (strikeUsable seam)", async () => {
    const actor = makeActor();
    const spike = actor.items.find((i) => i.name === "Bone Spike");
    spike.actor = actor;
    const strike = { type: "strike", ready: true, item: spike };
    expect(strikeUsable(strike)).toBe(true);
    const { deps } = makeDeps();
    await applyChariotDestroyed({ actor, token: makeToken(), combat: { round: 1 }, cause: "belowHalf" }, deps);
    expect(strikeUsable(strike)).toBe(false);
    const mand = actor.items.find((i) => i.name === "Mandibles");
    mand.actor = actor;
    expect(strikeUsable({ type: "strike", ready: true, item: mand })).toBe(true);
    // a creature that is not an ostovite is unaffected
    expect(strikeUsable({ type: "strike", ready: true, item: { slug: "claw", actor: { getFlag: () => undefined } } })).toBe(true);
  });

  it("resizes an unlinked token to Tiny and stores the original dimensions", async () => {
    const actor = makeActor();
    const token = makeToken({ linked: false });
    const { deps } = makeDeps();
    await applyChariotDestroyed({ actor, token, combat: { round: 1 }, cause: "belowHalf" }, deps);
    expect(token.updates[0]).toMatchObject({ width: 0.5, height: 0.5 });
    expect(actor.flagStore.chariotToken).toEqual({ width: 1, height: 1, src: "orig.webp" });
  });

  it("leaves a token linked to the actor's size to the system's own resize", async () => {
    const actor = makeActor();
    const token = makeToken({ linked: true });
    const { deps } = makeDeps();
    const result = await applyChariotDestroyed({ actor, token, combat: { round: 1 }, cause: "belowHalf" }, deps);
    expect(token.updates).toEqual([]);
    expect(result.steps.tokenSize).toBe("skipped");
  });

  it("swaps to a destroyed art variant when one exists and leaves the art alone when not", async () => {
    const withArt = structuredClone(table);
    withArt.definitions[0].art.destroyedVariant = "pathfinder-monster-core-2/ostovite-destroyed.webp";
    const actor = makeActor();
    const token = makeToken({ linked: true });
    globalThis.game = { modules: { get: () => ({ active: true }) } };
    const r1 = await applyChariotDestroyed({ actor, token, combat: { round: 1 }, cause: "belowHalf" }, { ...makeDeps().deps, table: withArt });
    expect(r1.steps.art).toBe("ok");
    expect(token.updates.at(-1)).toMatchObject({ "texture.src": "modules/pf2e-dungeon-crawl-art/assets/creature-art/pathfinder-monster-core-2/ostovite-destroyed.webp" });
    expect(actor.flagStore.chariotToken.src).toBe("orig.webp");

    const actor2 = makeActor();
    const token2 = makeToken({ linked: true });
    const r2 = await applyChariotDestroyed({ actor: actor2, token: token2, combat: { round: 1 }, cause: "belowHalf" }, makeDeps().deps);
    expect(r2.steps.art).toBe("skipped");
    expect(token2.updates.some((u) => "texture.src" in u)).toBe(false);
  });

  it("skips the art swap when the art module is not active (#1992)", async () => {
    const withArt = structuredClone(table);
    withArt.definitions[0].art.destroyedVariant = "pathfinder-monster-core-2/ostovite-destroyed.webp";
    globalThis.game = { modules: { get: () => ({ active: false }) } };
    globalThis.ui = { notifications: { warn: () => {} } };
    const token = makeToken({ linked: true });
    const r = await applyChariotDestroyed({ actor: makeActor(), token, combat: { round: 1 }, cause: "belowHalf" }, { ...makeDeps().deps, table: withArt });
    expect(r.steps.art).toBe("skipped");
    expect(token.updates.some((u) => "texture.src" in u)).toBe(false);
  });

  it("posts one public chat line with the name escaped", async () => {
    const actor = makeActor();
    actor.name = "<b>Ostovite</b>";
    actor.slug = "ostovite";
    const { deps, state } = makeDeps();
    await applyChariotDestroyed({ actor, token: makeToken(), combat: { round: 1 }, cause: "belowHalf" }, deps);
    expect(state.chat).toHaveLength(1);
    expect(state.chat[0]).toContain("&lt;b&gt;Ostovite&lt;/b&gt;");
    expect(state.chat[0]).not.toContain("<b>");
  });

  it("is idempotent: a second call (flag already set) changes nothing and emits nothing", async () => {
    const actor = makeActor();
    const { deps, state } = makeDeps();
    const args = { actor, token: makeToken(), combat: { round: 1 }, cause: "belowHalf" };
    await applyChariotDestroyed(args, deps);
    const before = calls.length;
    const second = await applyChariotDestroyed(args, deps);
    expect(second).toEqual({ applied: false, steps: {} });
    expect(calls).toHaveLength(before);
    expect(state.emitted).toHaveLength(1);
    expect(state.chat).toHaveLength(1);
  });

  it("two concurrent calls apply exactly once", async () => {
    const actor = makeActor();
    const { deps, state } = makeDeps();
    const args = { actor, token: makeToken(), combat: { round: 1 }, cause: "belowHalf" };
    const [a, b] = await Promise.all([applyChariotDestroyed(args, deps), applyChariotDestroyed(args, deps)]);
    expect([a.applied, b.applied].sort()).toEqual([false, true]);
    expect(actor.created).toHaveLength(1);
    expect(state.emitted).toHaveLength(1);
  });

  it("a failing step is reported and the rest still apply", async () => {
    const actor = makeActor({ createFails: true });
    const { deps, state } = makeDeps();
    const result = await applyChariotDestroyed({ actor, token: makeToken(), combat: { round: 1 }, cause: "belowHalf" }, deps);
    expect(result.steps.effect).toBe("failed");
    expect(result.steps.immunities).toBe("ok");
    expect(result.steps.strike).toBe("ok");
    expect(result.steps.chat).toBe("ok");
    expect(state.emitted).toHaveLength(1);
  });

  it("a marker write failure applies nothing and emits nothing (and may be retried)", async () => {
    const actor = makeActor({ markFails: true });
    const { deps, state } = makeDeps();
    const result = await applyChariotDestroyed({ actor, token: makeToken(), combat: { round: 1 }, cause: "belowHalf" }, deps);
    expect(result.applied).toBe(false);
    expect(result.steps.marker).toBe("failed");
    expect(calls).toEqual([`actor.setFlag:${CHARIOT_DESTROYED_FLAG}`]);
    expect(state.emitted).toEqual([]);
    // retry succeeds once the write works
    actor.setFlag = async (_m, k, v) => {
      actor.flagStore[k] = v;
    };
    const retry = await applyChariotDestroyed({ actor, token: makeToken(), combat: { round: 1 }, cause: "belowHalf" }, deps);
    expect(retry.applied).toBe(true);
  });

  it("emits the chariotDestroyed trigger once, after the transition, with the cause and lethal flag", async () => {
    const actor = makeActor();
    const { deps, state } = makeDeps({
      onDestroyed: async (info) => {
        state.emitted.push({ ...info, chatPosted: state.chat.length, callsSoFar: calls.length });
      },
    });
    await applyChariotDestroyed({ actor, token: makeToken(), combat: { round: 4 }, cause: "critical", lethal: true }, deps);
    expect(state.emitted).toHaveLength(1);
    expect(state.emitted[0]).toMatchObject({ cause: "critical", lethal: true, chatPosted: 1 });
    expect(state.emitted[0].actor).toBe(actor);
  });

  it("a throwing onDestroyed never throws out of the transition", async () => {
    const actor = makeActor();
    const { deps } = makeDeps({ onDestroyed: async () => { throw new Error("reaction failed"); } });
    const result = await applyChariotDestroyed({ actor, token: makeToken(), combat: { round: 1 }, cause: "belowHalf" }, deps);
    expect(result.applied).toBe(true);
  });
});
