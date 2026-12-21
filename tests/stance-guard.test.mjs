import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { handleStanceEffectCreated, isStanceEffect } from "../scripts/stance-guard.mjs";

// #2587 (live failures at v0.134.343): the system's "apply effect" button (pf2e 8.7.2 ChatLogPF2e applyEffect) creates the stance effect with
// no check of any kind, so the module must end the other stance, make a repeat entry a no-op and refuse Mountain Stance in armor.
// Fixtures: the REAL feats and feat-effects from the pinned pf2e data, in the LIVE shape (the system copies the action's effect-valid traits
// onto the effect; `context.origin.item` is the feat's uuid; `slug` is derived from the name, the pack file has no `system.slug`).
const { packsDir } = requirePf2eDataDir();
const read = (rel) => JSON.parse(readFileSync(join(packsDir, rel), "utf8"));
const FEAT = (slug) => read(`feats/class/monk/level-1/${slug}.json`);
const EFFECT = (slug) => read(`feat-effects/stance-${slug}.json`);

let seq = 0;
function liveEffect(slug, { withTraits = true, userId = "u1", flags } = {}) {
  const raw = EFFECT(slug);
  const feat = FEAT(slug);
  const id = `eff${++seq}`;
  return {
    id, type: "effect", name: raw.name, slug: `stance-${slug}`, flags: flags ?? {},
    system: { ...structuredClone(raw.system), traits: { rarity: "common", value: withTraits ? ["stance", "monk"] : [] },
      context: { origin: { item: `Actor.a1.Item.feat-${slug}`, actor: "Actor.a1" } } },
    _featTraits: feat.system.traits.value,
  };
}
function liveFeat(slug) {
  const raw = FEAT(slug);
  return { id: `feat-${slug}`, type: "feat", name: raw.name, slug, system: structuredClone(raw.system) };
}
function armor(category, slug = "chain-mail") {
  return { id: `ar-${slug}`, type: "armor", slug, system: { category, equipped: { carryType: "worn", inSlot: true } } };
}
function actorWith({ effects = [], worn = null, feats = [], elevation = 0 } = {}) {
  const actor = {
    id: "a1", isOwner: true,
    wornArmor: worn,
    itemTypes: { effect: [...effects], armor: worn ? [worn] : [], feat: feats },
    getActiveTokens: () => [{ document: { elevation, movementAction: "walk" } }],
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { actor.itemTypes.effect = actor.itemTypes.effect.filter((e) => !ids.includes(e.id)); }),
  };
  for (const e of effects) e.parent = actor;
  return actor;
}
const originOf = (feats) => (uuid) => {
  const id = String(uuid).split(".").pop();
  return feats.find((f) => f.id === id) ?? null;
};
function run(actor, item, extra = {}) {
  item.parent = actor;
  actor.itemTypes.effect.includes(item) || actor.itemTypes.effect.push(item);
  const post = vi.fn();
  const feats = [liveFeat("mountain-stance"), liveFeat("monastic-archer-stance"), liveFeat("crane-stance")];
  return { post, promise: handleStanceEffectCreated(item, "u1", { currentUserId: "u1", post, originOf: originOf(feats), ...extra }) };
}
const deletedIds = (actor) => actor.deleteEmbeddedDocuments.mock.calls.flatMap((c) => c[1]);

describe("(a) one stance at a time: entering a stance ends the other", () => {
  it("Mountain Stance entered while Monastic Archer Stance is active ends Monastic Archer Stance", async () => {
    const archer = liveEffect("monastic-archer-stance");
    const mountain = liveEffect("mountain-stance");
    const actor = actorWith({ effects: [archer], feats: [liveFeat("mountain-stance")] });
    const { promise, post } = run(actor, mountain);
    expect(await promise).toBe("replaced");
    expect(deletedIds(actor)).toEqual([archer.id]);
    expect(actor.itemTypes.effect.map((e) => e.id)).toEqual([mountain.id]);
    // the whisper names the rule that removed the effect
    expect(post).toHaveBeenCalledOnce();
    expect(post.mock.calls[0][0]).toMatch(/only one stance at a time/);
  });
  it("detects the earlier stance by its origin feat when the effect carries no stance trait (dropped or older effect)", async () => {
    const archer = liveEffect("monastic-archer-stance", { withTraits: false });
    const mountain = liveEffect("mountain-stance");
    const actor = actorWith({ effects: [archer], feats: [liveFeat("mountain-stance")] });
    const { promise } = run(actor, mountain, { originOf: (u) => { const f = FEAT(String(u).split("feat-").pop()); return { system: { traits: f.system.traits } }; } });
    expect(await promise).toBe("replaced");
    expect(deletedIds(actor)).toEqual([archer.id]);
  });
  it("ends every other stance, and leaves non-stance effects alone", async () => {
    const crane = liveEffect("crane-stance");
    const archer = liveEffect("monastic-archer-stance");
    const other = { id: "eff-other", type: "effect", slug: "effect-bless", name: "Bless", system: { traits: { value: [] } }, flags: {} };
    const mountain = liveEffect("mountain-stance");
    const actor = actorWith({ effects: [crane, archer, other], feats: [liveFeat("mountain-stance")] });
    const { promise } = run(actor, mountain);
    await promise;
    expect(deletedIds(actor).sort()).toEqual([crane.id, archer.id].sort());
  });
  it("is the shared path: the same rule ends Mountain Stance when Crane Stance is entered", async () => {
    const mountain = liveEffect("mountain-stance");
    const crane = liveEffect("crane-stance");
    const actor = actorWith({ effects: [mountain] });
    const { promise } = run(actor, crane);
    expect(await promise).toBe("replaced");
    expect(deletedIds(actor)).toEqual([mountain.id]);
  });
});

describe("(b) re-entering the stance you are in makes no second copy", () => {
  it("a second Mountain Stance effect is removed and the first stays", async () => {
    const first = liveEffect("mountain-stance");
    const second = liveEffect("mountain-stance");
    const actor = actorWith({ effects: [first], feats: [liveFeat("mountain-stance")] });
    const { promise, post } = run(actor, second);
    expect(await promise).toBe("duplicate");
    expect(post.mock.calls[0][0]).toMatch(/only one stance at a time/);
    expect(deletedIds(actor)).toEqual([second.id]);
    expect(actor.itemTypes.effect.map((e) => e.id)).toEqual([first.id]);
  });
});

describe("(c) Mountain Stance needs the actor unarmored (and grounded)", () => {
  it("Chain Mail: the new effect is removed and a note says why", async () => {
    const mountain = liveEffect("mountain-stance");
    const actor = actorWith({ worn: armor("medium"), feats: [liveFeat("mountain-stance")] });
    const { promise, post } = run(actor, mountain);
    expect(await promise).toBe("refused");
    expect(deletedIds(actor)).toEqual([mountain.id]);
    expect(post).toHaveBeenCalledOnce();
    expect(post.mock.calls[0][0]).toMatch(/wearing armor/);
    expect(post.mock.calls[0][0]).toMatch(/Mountain Stance requires you to be unarmored and touching the ground/);
  });
  it("a refused entry does not end the stance the actor was already in", async () => {
    const archer = liveEffect("monastic-archer-stance");
    const mountain = liveEffect("mountain-stance");
    const actor = actorWith({ effects: [archer], worn: armor("heavy", "full-plate"), feats: [liveFeat("mountain-stance")] });
    const { promise } = run(actor, mountain);
    expect(await promise).toBe("refused");
    expect(deletedIds(actor)).toEqual([mountain.id]);
  });
  it("unarmored, and explorer's clothing, enter normally", async () => {
    for (const worn of [null, armor("unarmored", "explorers-clothing")]) {
      const actor = actorWith({ worn, feats: [liveFeat("mountain-stance")] });
      const { promise } = run(actor, liveEffect("mountain-stance"));
      expect(await promise).toBe("none");
      expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    }
  });
  it("elevated off the ground refuses too", async () => {
    const actor = actorWith({ feats: [liveFeat("mountain-stance")], elevation: 10 });
    const { promise } = run(actor, liveEffect("mountain-stance"));
    expect(await promise).toBe("refused");
  });
  it("a Mountain Stance feat whose text has drifted from the pinned hash is not refused (the additions are off)", async () => {
    const drifted = liveFeat("mountain-stance");
    drifted.system.description.value = drifted.system.description.value.replace("avalanche", "landslide");
    const actor = actorWith({ worn: armor("medium"), feats: [drifted] });
    const { promise } = run(actor, liveEffect("mountain-stance"));
    expect(await promise).toBe("none");
  });
  it("another stance is not refused for armor (only Mountain Stance's requirement is modelled)", async () => {
    const actor = actorWith({ worn: armor("heavy", "full-plate") });
    const { promise } = run(actor, liveEffect("crane-stance"));
    expect(await promise).toBe("none");
  });
});

describe("who acts, once, and failing safe", () => {
  it("does nothing on another user's client", async () => {
    const archer = liveEffect("monastic-archer-stance");
    const actor = actorWith({ effects: [archer] });
    const mountain = liveEffect("mountain-stance"); mountain.parent = actor; actor.itemTypes.effect.push(mountain);
    expect(await handleStanceEffectCreated(mountain, "u2", { currentUserId: "u1", post: vi.fn(), originOf: () => null })).toBe("skipped");
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("leaves the module's own stance paths alone (they end the previous stance themselves)", async () => {
    const archer = liveEffect("monastic-archer-stance");
    const actor = actorWith({ effects: [archer] });
    const { promise } = run(actor, liveEffect("mountain-stance", { flags: { "pf2e-dungeon-crawl": { agentSelfEffect: true } } }));
    expect(await promise).toBe("skipped");
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("a non-stance effect, a non-effect and a missing actor are skipped", async () => {
    const actor = actorWith();
    const bless = { id: "b", type: "effect", slug: "effect-bless", system: { traits: { value: [] } }, flags: {}, parent: actor };
    expect(await handleStanceEffectCreated(bless, "u1", { currentUserId: "u1", post: vi.fn(), originOf: () => null })).toBe("skipped");
    expect(await handleStanceEffectCreated({ type: "feat" }, "u1", { currentUserId: "u1" })).toBe("skipped");
    expect(await handleStanceEffectCreated(null, "u1", { currentUserId: "u1" })).toBe("skipped");
  });
  it("a failing delete is caught and reported, not thrown", async () => {
    const archer = liveEffect("monastic-archer-stance");
    const actor = actorWith({ effects: [archer] });
    actor.deleteEmbeddedDocuments = vi.fn(async () => { throw new Error("denied"); });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { promise } = run(actor, liveEffect("mountain-stance"));
    expect(await promise).toBe("failed");
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledOnce();
    spy.mockRestore();
  });
  it("an unreadable armor value allows the stance (the card note says to check by hand)", async () => {
    const actor = actorWith({ feats: [liveFeat("mountain-stance")] });
    actor.wornArmor = undefined; actor.itemTypes.armor = undefined;
    const { promise } = run(actor, liveEffect("mountain-stance"));
    expect(await promise).toBe("none");
  });
});

describe("isStanceEffect", () => {
  it("the live effect carries the stance trait; the pack effect alone does not", () => {
    expect(isStanceEffect(liveEffect("mountain-stance"), () => null)).toBe(true);
    expect(isStanceEffect(liveEffect("mountain-stance", { withTraits: false }), () => null)).toBe(false);
  });
});

describe("module wiring", () => {
  it("module.mjs registers the guard on createItem with the creating user's id", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toContain('from "./stance-guard.mjs"');
    expect(src).toMatch(/Hooks\.on\("createItem",\s*\(item,\s*_options,\s*userId\)\s*=>\s*handleStanceEffectCreated\(item,\s*userId\)\)/);
  });
});

// #2587 follow-up (live v0.134.354): the guard deleted the refused / duplicate stance but its companion (keyed by flag to that stance's id) stayed.
describe("(f) a deleted refused or duplicate stance takes its companion with it", () => {
  const MOD = "pf2e-dungeon-crawl";
  const companion = (id, stanceEffectId) => ({
    id, type: "effect", slug: "effect-mountain-stance-forced-movement", system: { slug: "effect-mountain-stance-forced-movement", context: null },
    flags: { pf2e: { rulesSelections: {}, itemGrants: {} }, [MOD]: { mountainStanceCompanion: { stanceEffectId } } },
  });
  it("armoured refusal deletes the companion keyed to the refused effect, not another", async () => {
    const feats = [liveFeat("mountain-stance")];
    const item = liveEffect("mountain-stance");
    const mine = companion("cMine", item.id);
    const other = companion("cOther", "someone-else");
    const actor = actorWith({ worn: armor("heavy"), feats });
    actor.itemTypes.effect.push(mine, other);
    const { promise } = run(actor, item);
    expect(await promise).toBe("refused");
    expect(deletedIds(actor)).toContain("cMine");
    expect(deletedIds(actor)).not.toContain("cOther");
  });
  it("duplicate entry deletes the duplicate's companion and keeps the first stance's", async () => {
    const first = liveEffect("mountain-stance");
    const dup = liveEffect("mountain-stance");
    const actor = actorWith({ effects: [first, companion("c1", first.id), companion("c2", dup.id)], feats: [liveFeat("mountain-stance")] });
    const { promise } = run(actor, dup);
    expect(await promise).toBe("duplicate");
    expect(deletedIds(actor)).toContain("c2");
    expect(deletedIds(actor)).not.toContain("c1");
  });
  it("a failing companion delete never throws and the verdict stands", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const item = liveEffect("mountain-stance");
    const actor = actorWith({ worn: armor("heavy"), feats: [liveFeat("mountain-stance")] });
    actor.itemTypes.effect.push(companion("cMine", item.id));
    let calls = 0;
    const real = actor.deleteEmbeddedDocuments;
    actor.deleteEmbeddedDocuments = vi.fn(async (...args) => { if (++calls > 1) throw new Error("nope"); return real(...args); });
    const { promise } = run(actor, item);
    expect(await promise).toBe("refused");
  });
});

// #3215: the marshal stances (Devrin's Cunning Stance, Strategist Stance) are granted by the module's own check path, which ends the previous stance
// itself; the guard must leave that grant alone, and still treat a player entering one of them like any other stance.
describe("(e) the marshal stances (#3215)", () => {
  const marshalEffect = (slug, { flags } = {}) => {
    const raw = read(`feat-effects/stance-${slug}.json`);
    return { id: `eff${++seq}`, type: "effect", name: raw.name, slug: `stance-${slug}`, flags: flags ?? {}, system: { ...structuredClone(raw.system), traits: { rarity: "common", value: ["stance"] }, context: { origin: { item: `Compendium.pf2e.feats-srd.Item.${slug}`, actor: "Actor.a1" } } } };
  };
  it("an effect the module granted (agentSelfEffect) is skipped, even with another stance present", async () => {
    const other = marshalEffect("devrins-cunning-stance");
    const granted = marshalEffect("strategist-stance", { flags: { "pf2e-dungeon-crawl": { agentSelfEffect: true } } });
    const actor = actorWith({ effects: [other] });
    const { promise } = run(actor, granted);
    expect(await promise).toBe("skipped");
    expect(deletedIds(actor)).toEqual([]);
  });
  it("a player entering Strategist Stance while in Devrin's Cunning Stance ends the first", async () => {
    const first = marshalEffect("devrins-cunning-stance");
    const entered = marshalEffect("strategist-stance");
    const actor = actorWith({ effects: [first] });
    const { promise } = run(actor, entered);
    expect(await promise).toBe("replaced");
    expect(deletedIds(actor)).toEqual([first.id]);
  });
  it("entering the same marshal stance twice keeps the first", async () => {
    const first = marshalEffect("strategist-stance");
    const dup = marshalEffect("strategist-stance");
    const actor = actorWith({ effects: [first] });
    const { promise } = run(actor, dup);
    expect(await promise).toBe("duplicate");
    expect(deletedIds(actor)).toEqual([dup.id]);
  });
});
