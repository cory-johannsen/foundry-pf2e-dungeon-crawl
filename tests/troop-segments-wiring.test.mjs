import { describe, it, expect, vi, afterEach } from "vitest";

// #2231: module.mjs registers the troop hooks (loaded the way module-load-safety does),
// and the registered handlers do the work with the real default dependencies.
function stubFoundry() {
  const hooks = { on: {}, once: {} };
  globalThis.Hooks = {
    on: (n, fn) => ((hooks.on[n] ??= []).push(fn), 1),
    once: (n, fn) => ((hooks.once[n] ??= []).push(fn), 1),
    callAll: () => {},
    call: () => {},
  };
  delete globalThis.game;
  globalThis.foundry = {
    applications: {
      api: { ApplicationV2: class { render() {} }, HandlebarsApplicationMixin: (B) => B, DialogV2: class {} },
      apps: {}, ux: {}, sheets: {}, instances: new Map(),
    },
    utils: {}, data: { fields: {} }, documents: {},
  };
  return hooks;
}

describe("module.mjs troop hooks (#2231)", () => {
  afterEach(() => {
    for (const k of ["Hooks", "game", "foundry", "ChatMessage"]) delete globalThis[k];
    vi.restoreAllMocks();
  });

  it("registers one preUpdateActor and one updateActor troop handler that work with the real defaults", async () => {
    vi.resetModules();
    const hooks = stubFoundry();
    await import("../scripts/module.mjs");
    const pre = hooks.on.preUpdateActor.filter((fn) => fn.name === "handleTroopPreUpdate");
    const post = hooks.on.updateActor.filter((fn) => fn.name === "handleTroopUpdate");
    expect(hooks.on.createChatMessage.filter((fn) => fn.name === "handleTroopDemoralizeMessage")).toHaveLength(1);
    expect(pre).toHaveLength(1);
    expect(post).toHaveLength(1);

    const thresholds = [{ hp: 120, segments: 4 }, { hp: 80, segments: 3 }, { hp: 40, segments: 2 }];
    let hp = 120;
    const flags = {};
    const actor = {
      type: "npc", name: "Giant Ant Army",
      get system() { return { traits: { value: ["animal", "troop"] }, attributes: { hp: { value: hp, max: 120, thresholds } } }; },
      items: [],
      getFlag: (s, k) => flags[s]?.[k],
    };
    const changes = { system: { attributes: { hp: { value: 79 } } } };
    const options = {};
    pre[0](actor, changes, options);
    expect(changes.flags["pf2e-dungeon-crawl"].troopHpCap).toBe(80);
    hp = 79;
    flags["pf2e-dungeon-crawl"] = { troopHpCap: 80 };
    const heal = { system: { attributes: { hp: { value: 120 } } } };
    pre[0](actor, heal, {});
    expect(heal.system.attributes.hp.value).toBe(80);

    // the 0 HP note goes through the real default deps: the active GM's client, ChatMessage.create to the GM users
    const create = vi.fn(async () => {});
    globalThis.ChatMessage = { getWhisperRecipients: () => [{ id: "gm1" }], create };
    globalThis.game = { users: { activeGM: { isSelf: true } } };
    hp = 0;
    await post[0](actor, { system: { attributes: { hp: { value: 0 } } } }, { pf2edcTroopHpBefore: 10 });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].whisper).toEqual(["gm1"]);
    expect(create.mock.calls[0][0].content).toContain("disperses");
  }, 60_000);

  it("the registered preUpdate handler sets the cap only when the HP drops BELOW a threshold (#2735): 80 none, 79 caps at 80, 40 stays at 80, 39 caps at 40", async () => {
    vi.resetModules();
    const hooks = stubFoundry();
    await import("../scripts/module.mjs");
    const pre = hooks.on.preUpdateActor.find((fn) => fn.name === "handleTroopPreUpdate");
    const thresholds = [{ hp: 120, segments: 4 }, { hp: 80, segments: 3 }, { hp: 40, segments: 2 }];
    const capFor = (from, to) => {
      const actor = {
        type: "npc", name: "Giant Ant Army", items: [], getFlag: () => undefined,
        system: { traits: { value: ["animal", "troop"] }, attributes: { hp: { value: from, max: 120, thresholds } } },
      };
      const changes = { system: { attributes: { hp: { value: to } } } };
      pre(actor, changes, {});
      return changes.flags?.["pf2e-dungeon-crawl"]?.troopHpCap ?? null;
    };
    expect(capFor(120, 80)).toBe(null);
    expect(capFor(120, 79)).toBe(80);
    expect(capFor(100, 40)).toBe(80);
    expect(capFor(100, 39)).toBe(40);
  }, 60_000);
});
