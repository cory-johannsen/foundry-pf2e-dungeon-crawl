import { describe, it, expect, vi } from "vitest";
import { buildProxyCaster, proxyNumbers, withProxyCaster } from "../scripts/hazard-cast.mjs";

const BLINDNESS = "Compendium.pf2e.spells-srd.Item.VosLNn2M8S7JH67D";
const blindnessSource = () => ({ _id: "VosLNn2M8S7JH67D", name: "Blindness", type: "spell", system: { level: { value: 3 }, location: { value: null } }, flags: {} });

/** An unpersisted npc as pf2e prepares it: `spellcasting` a Collection-like with `.contents`, each entry holding a
 * `.spells.contents` list and an npc statistic (dc = 10 + (spelldc.dc - 10), attack = spelldc.value). */
function fakeActorClass(created) {
  return (data) => {
    created.push(data);
    const entries = data.items.filter((i) => i.type === "spellcastingEntry").map((e) => {
      const spells = data.items.filter((i) => i.type === "spell" && i.system.location.value === e._id)
        .map((s) => ({ id: s._id, name: s.name, rank: s.system.location.heightenedLevel }));
      return { id: e._id, spells: { contents: spells }, statistic: { dc: { value: e.system.spelldc.dc }, check: { mod: e.system.spelldc.value } } };
    });
    return { type: data.type, name: data.name, spellcasting: { contents: [...entries, { id: "ritual", spells: { contents: [] } }] }, create: vi.fn() };
  };
}

const deps = (over = {}) => {
  const created = [];
  let n = 0;
  return { created, d: { getSpell: async () => blindnessSource(), createActor: fakeActorClass(created), randomID: () => `id${++n}`, ...over } };
};
const opts = { name: "Wheel of Misery", dc: 24, attack: 14, spellUuid: BLINDNESS, rank: 3 };

describe("buildProxyCaster", () => {
  it("exposes one arcane entry holding Blindness at rank 3 with DC 24 and attack 14", async () => {
    const { created, d } = deps();
    const proxy = await buildProxyCaster(opts, d);
    expect(created[0].type).toBe("npc");
    const entries = proxy.actor.spellcasting.contents.filter((e) => e.id === proxy.entryId);
    expect(entries).toHaveLength(1);
    const spell = entries[0].spells.contents.find((s) => s.id === proxy.spellId);
    expect(spell).toMatchObject({ name: "Blindness", rank: 3 });
    expect(created[0].items.find((i) => i.type === "spellcastingEntry").system.tradition.value).toBe("arcane");
    expect(proxyNumbers(proxy)).toEqual({ dc: 24, attack: 14 });
  });

  it("returns null and leaves nothing when the spell is missing", async () => {
    const { created, d } = deps({ getSpell: async () => null });
    expect(await buildProxyCaster(opts, d)).toBeNull();
    expect(created).toHaveLength(0);
  });

  it("returns null when the lookup throws or the host cannot be built", async () => {
    expect(await buildProxyCaster(opts, deps({ getSpell: async () => { throw new Error("x"); } }).d)).toBeNull();
    expect(await buildProxyCaster(opts, deps({ createActor: () => { throw new Error("y"); } }).d)).toBeNull();
  });

  it("never persists: the host is built from source data and no create is called", async () => {
    const { d } = deps();
    const proxy = await buildProxyCaster(opts, d);
    expect(proxy.actor.create).not.toHaveBeenCalled();
  });

  it("falls back to fromUuid().toObject() when no getSpell is injected", async () => {
    const { d } = deps({ getSpell: undefined, fromUuid: async () => ({ toObject: blindnessSource }) });
    const proxy = await buildProxyCaster(opts, d);
    expect(proxyNumbers(proxy)).toEqual({ dc: 24, attack: 14 });
  });
});

describe("numbers", () => {
  it("forces the attack independently of the DC (attack is not dc - 10)", async () => {
    const { d } = deps();
    const proxy = await buildProxyCaster({ ...opts, dc: 24, attack: 11 }, d);
    expect(proxyNumbers(proxy)).toEqual({ dc: 24, attack: 11 });
  });

  it("reads the proxy's own entry, not another entry on the actor", async () => {
    const { d } = deps();
    const proxy = await buildProxyCaster(opts, d);
    proxy.actor.spellcasting.contents.unshift({ id: "other", statistic: { dc: { value: 99 }, check: { mod: 99 } }, spells: { contents: [] } });
    expect(proxyNumbers(proxy)).toEqual({ dc: 24, attack: 14 });
  });
});

describe("discard and withProxyCaster", () => {
  it("discard is idempotent", async () => {
    const onDiscard = vi.fn();
    const proxy = await buildProxyCaster(opts, deps({ onDiscard }).d);
    await proxy.discard();
    await proxy.discard();
    expect(onDiscard).toHaveBeenCalledTimes(1);
  });

  it("withProxyCaster discards after success and when the callback throws", async () => {
    const onDiscard = vi.fn();
    const { d } = deps({ onDiscard });
    expect(await withProxyCaster(opts, async (p) => proxyNumbers(p), d)).toEqual({ dc: 24, attack: 14 });
    expect(onDiscard).toHaveBeenCalledTimes(1);
    await expect(withProxyCaster(opts, async () => { throw new Error("boom"); }, d)).rejects.toThrow("boom");
    expect(onDiscard).toHaveBeenCalledTimes(2);
  });

  it("withProxyCaster returns null without calling fn when no proxy builds", async () => {
    const fn = vi.fn();
    expect(await withProxyCaster(opts, fn, deps({ getSpell: async () => null }).d)).toBeNull();
    expect(fn).not.toHaveBeenCalled();
  });
});
