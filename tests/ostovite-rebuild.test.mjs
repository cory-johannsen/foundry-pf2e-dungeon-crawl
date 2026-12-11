import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import {
  applyChariotDestroyed,
  rebuildChariot,
  CHARIOT_DESTROYED_FLAG,
  CHARIOT_ONLY_FLAG,
  CHARIOT_TOKEN_FLAG,
} from "../scripts/ostovite-chariot.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const table = load("data/ostovite-chariot.json");
const fixture = load("tests/fixtures/ostovite-monster-core-2.json");
const itemFx = (name) => fixture.items.find((i) => i.name === name);

let calls;

function makeItem({ id, name, type = "action", slug = null, rules = [], systemSlug }) {
  const item = {
    id,
    name,
    type,
    slug: slug ?? name.toLowerCase().replace(/\s+/g, "-"),
    system: { description: { value: itemFx(name)?.system.description.value ?? "" }, rules, slug: systemSlug },
    flagStore: {},
    getFlag: (_m, k) => item.flagStore[k],
    setFlag: async (_m, k, v) => {
      item.flagStore[k] = v;
    },
    unsetFlag: async (_m, k) => {
      calls.push(`item.unsetFlag:${item.name}:${k}`);
      delete item.flagStore[k];
    },
    update: async (data) => {
      calls.push(`item.update:${item.name}`);
      item.lastUpdate = data;
    },
  };
  return item;
}

function makeActor({ toggle = "ok", deleteFails = 0, id = "ostoActor", name = "Ostovite" } = {}) {
  const items = [
    makeItem({ id: "chariot", name: "Bone Chariot", rules: structuredClone(itemFx("Bone Chariot").system.rules) }),
    makeItem({ id: "mand", name: "Mandibles", type: "melee" }),
    makeItem({ id: "spike", name: "Bone Spike", type: "melee" }),
  ];
  const flagStore = {};
  let failures = deleteFails;
  const actor = {
    id,
    name,
    items,
    flagStore,
    getFlag: (_m, k) => flagStore[k],
    setFlag: async (_m, k, v) => {
      flagStore[k] = v;
    },
    unsetFlag: async (_m, k) => {
      calls.push(`actor.unsetFlag:${k}`);
      delete flagStore[k];
    },
    createEmbeddedDocuments: async (_t, docs) => {
      for (const d of docs) items.push(makeItem({ id: "eff1", name: "Bone Chariot Destroyed", type: "effect", systemSlug: d.system.slug }));
    },
    deleteEmbeddedDocuments: async (_t, ids) => {
      calls.push("deleteEmbeddedDocuments");
      if (failures > 0) {
        failures -= 1;
        throw new Error("delete failed");
      }
      for (const i of ids) items.splice(items.findIndex((x) => x.id === i), 1);
    },
    toggleRollOption: async (domain, option, itemId, value) => {
      calls.push(`toggleRollOption:${domain}:${option}:${itemId}:${value}`);
      return toggle === "null" ? null : value;
    },
  };
  return actor;
}

function makeToken({ linked = false } = {}) {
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
      if (data.width) token.width = data.width;
      if (data.height) token.height = data.height;
      if (data["texture.src"]) token.texture.src = data["texture.src"];
    },
  };
  return token;
}

const makeDeps = () => {
  const state = { chat: [], whisper: [] };
  return {
    state,
    deps: {
      table,
      postChat: async (h) => state.chat.push(h),
      whisperGM: async (h) => state.whisper.push(h),
    },
  };
};

async function destroyed(actor, token) {
  await applyChariotDestroyed({ actor, token, combat: { round: 1 }, cause: "critical" }, makeDeps().deps);
  // the destroyed art variant, as destruction would have written it
  if (token) token.texture.src = "destroyed.webp";
  calls = [];
}

beforeEach(() => {
  calls = [];
  globalThis.foundry = { utils: { escapeHTML: (s) => String(s).replace(/</g, "&lt;").replace(/>/g, "&gt;") } };
  delete globalThis.game;
});

describe("rebuildChariot", () => {
  it("reverses every destruction step and clears the marker last", async () => {
    const actor = makeActor();
    const token = makeToken();
    await destroyed(actor, token);
    expect(token.width).toBe(0.5);
    const { deps } = makeDeps();
    const result = await rebuildChariot({ actor, token }, deps);
    expect(result.applied).toBe(true);
    expect(calls).toContain("toggleRollOption:all:bone-chariot:chariot:true");
    expect(actor.items.some((i) => i.system.slug === "pf2edc-chariot-destroyed")).toBe(false);
    expect(actor.items.find((i) => i.id === "spike").flagStore[CHARIOT_ONLY_FLAG]).toBeUndefined();
    expect(token.width).toBe(1);
    expect(token.height).toBe(1);
    expect(token.texture.src).toBe("orig.webp");
    expect(actor.flagStore[CHARIOT_TOKEN_FLAG]).toBeUndefined();
    expect(actor.flagStore[CHARIOT_DESTROYED_FLAG]).toBeUndefined();
    expect(calls.at(-1)).toBe(`actor.unsetFlag:${CHARIOT_DESTROYED_FLAG}`);
    expect(calls.indexOf(`actor.unsetFlag:${CHARIOT_TOKEN_FLAG}`)).toBeLessThan(calls.length - 1);
  });

  it("restores a pre-split saved art path under the art module prefix (#1992)", async () => {
    const actor = makeActor();
    const token = makeToken();
    await destroyed(actor, token);
    actor.flagStore[CHARIOT_TOKEN_FLAG].src = "modules/pf2e-dungeon-crawl/assets/creature-art/pathfinder-monster-core-2/ostovite.webp";
    await rebuildChariot({ actor, token }, makeDeps().deps);
    expect(token.texture.src).toBe("modules/pf2e-dungeon-crawl-art/assets/creature-art/pathfinder-monster-core-2/ostovite.webp");
  });

  it("writes the RollOption rule on when the toggle returns null", async () => {
    const actor = makeActor({ toggle: "null" });
    await destroyed(actor, makeToken());
    const result = await rebuildChariot({ actor, token: null }, makeDeps().deps);
    expect(result.steps.immunities).toBe("ok");
    const rule = actor.items.find((i) => i.id === "chariot").lastUpdate["system.rules"].find((r) => r.key === "RollOption");
    expect(rule.value).toBe(true);
  });

  it("leaves a size-linked token, a flagless token, and a null token alone", async () => {
    const linked = makeActor();
    const linkedToken = makeToken({ linked: true });
    await destroyed(linked, linkedToken);
    await rebuildChariot({ actor: linked, token: linkedToken }, makeDeps().deps);
    expect(linkedToken.updates.some((u) => "width" in u || "height" in u)).toBe(false);

    const flagless = makeActor();
    const t2 = makeToken();
    await destroyed(flagless, t2);
    delete flagless.flagStore[CHARIOT_TOKEN_FLAG];
    calls = [];
    const r2 = await rebuildChariot({ actor: flagless, token: t2 }, makeDeps().deps);
    expect(r2.steps.token).toBe("skipped");
    expect(calls).not.toContain("token.update");

    const nullTok = makeActor();
    await destroyed(nullTok, makeToken());
    const r3 = await rebuildChariot({ actor: nullTok, token: null }, makeDeps().deps);
    expect(r3.steps.token).toBe("skipped");
    expect(r3.applied).toBe(true);
  });

  it("skips a missing effect and still completes", async () => {
    const actor = makeActor();
    await destroyed(actor, makeToken());
    actor.items.splice(actor.items.findIndex((i) => i.system.slug === "pf2edc-chariot-destroyed"), 1);
    const result = await rebuildChariot({ actor, token: null }, makeDeps().deps);
    expect(result.steps.effect).toBe("skipped");
    expect(result.applied).toBe(true);
  });

  it("is a no-op for an intact ostovite and a non-ostovite", async () => {
    const intact = makeActor();
    const other = makeActor({ name: "Goblin" });
    other.items.length = 0;
    other.flagStore[CHARIOT_DESTROYED_FLAG] = { round: 1 };
    const { deps, state } = makeDeps();
    expect(await rebuildChariot({ actor: intact, token: makeToken() }, deps)).toEqual({ applied: false, steps: {} });
    expect(await rebuildChariot({ actor: other, token: null }, deps)).toEqual({ applied: false, steps: {} });
    expect(calls).toEqual([]);
    expect(state.chat).toEqual([]);
    expect(state.whisper).toEqual([]);
  });

  it("keeps the marker on a failed step and a second run finishes the rest", async () => {
    const actor = makeActor({ deleteFails: 1 });
    const token = makeToken();
    await destroyed(actor, token);
    const { deps, state } = makeDeps();
    const first = await rebuildChariot({ actor, token }, deps);
    expect(first.applied).toBe(false);
    expect(first.steps.effect).toBe("failed");
    expect(actor.flagStore[CHARIOT_DESTROYED_FLAG]).toBeDefined();
    expect(state.chat).toEqual([]);
    expect(state.whisper).toEqual([]);

    calls = [];
    const second = await rebuildChariot({ actor, token }, deps);
    expect(second.applied).toBe(true);
    expect(second.steps.effect).toBe("ok");
    expect(second.steps.strike).toBe("skipped");
    expect(second.steps.token).toBe("skipped");
    expect(actor.flagStore[CHARIOT_DESTROYED_FLAG]).toBeUndefined();
  });

  it("runs once when called twice concurrently", async () => {
    const actor = makeActor();
    const token = makeToken();
    await destroyed(actor, token);
    const { deps } = makeDeps();
    const [a, b] = await Promise.all([rebuildChariot({ actor, token }, deps), rebuildChariot({ actor, token }, deps)]);
    expect([a.applied, b.applied].sort()).toEqual([false, true]);
    expect(calls.filter((c) => c === "deleteEmbeddedDocuments")).toHaveLength(1);
  });

  it("posts the public line and the GM attestation only on completion", async () => {
    const actor = makeActor();
    await destroyed(actor, makeToken());
    const { deps, state } = makeDeps();
    await rebuildChariot({ actor, token: null }, deps);
    expect(state.chat).toHaveLength(1);
    expect(state.chat[0]).toContain("Ostovite");
    expect(state.chat[0]).toContain("10 minutes");
    expect(state.whisper).toHaveLength(1);
    expect(state.whisper[0].toLowerCase()).toContain("skeleton");
  });
});
