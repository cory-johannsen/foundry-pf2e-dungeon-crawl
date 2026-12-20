import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { setStanceRequirementTable } from "../scripts/stance-requirements.mjs";
import { COMPANION_SLUG } from "../scripts/mountain-stance.mjs";
import { handleStanceActorHook, handleStanceItemHook, handleStanceRelevantChange, relevantChange, relevantActorChange, stanceEndedMessage } from "../scripts/stance-requirement-watch.mjs";

// #3129: which changes can violate an active stance's Requirements. Fixtures carry the LIVE hook shapes (a partial nested
// `changes.system.equipped` diff, a dot-key flat diff, condition items with `type: "condition"` and `system.slug`) beside whole items.
const weapon = { type: "weapon", name: "Longsword", system: { equipped: { carryType: "held", handsHeld: 1 } } };
const condition = (slug) => ({ type: "condition", slug, system: { slug } });

describe("relevantChange", () => {
  it("true for an equipped diff (nested live shape and flat dot-keys) on weapon, armor, shield and equipment", () => {
    for (const type of ["weapon", "armor", "shield", "equipment"]) {
      expect(relevantChange("update", { ...weapon, type }, { system: { equipped: { carryType: "worn" } } }), type).toBe(true);
    }
    expect(relevantChange("update", weapon, { system: { equipped: { handsHeld: 2 } } })).toBe(true);
    expect(relevantChange("update", weapon, { "system.equipped.carryType": "stowed" })).toBe(true);
    expect(relevantChange("update", weapon, { system: { equipped: { inSlot: true } } })).toBe(true);
  });
  it("true for deleting such an item and for creating one that carries an equipped state", () => {
    expect(relevantChange("delete", weapon)).toBe(true);
    expect(relevantChange("delete", { type: "armor", system: {} })).toBe(true);
    expect(relevantChange("create", weapon)).toBe(true);
  });
  it("true for creating or deleting Fatigued or Encumbered, false for any other condition and for updating one", () => {
    for (const kind of ["create", "delete"]) {
      expect(relevantChange(kind, condition("fatigued"))).toBe(true);
      expect(relevantChange(kind, condition("encumbered"))).toBe(true);
      expect(relevantChange(kind, condition("frightened"))).toBe(false);
    }
    expect(relevantChange("update", condition("fatigued"), { system: { value: { value: 2 } } })).toBe(false);
  });
  it("false for a potion, a weapon rename, an unrelated weapon field and an unknown kind", () => {
    expect(relevantChange("update", { type: "consumable", system: {} }, { system: { equipped: { carryType: "held" } } })).toBe(false);
    expect(relevantChange("delete", { type: "consumable", system: {} })).toBe(false);
    expect(relevantChange("create", { type: "consumable", system: {} })).toBe(false);
    expect(relevantChange("update", weapon, { name: "Renamed" })).toBe(false);
    expect(relevantChange("update", weapon, { system: { quantity: 2 } })).toBe(false);
    expect(relevantChange("update", weapon, undefined)).toBe(false);
    expect(relevantChange("bogus", weapon, { system: { equipped: { carryType: "held" } } })).toBe(false);
    expect(relevantChange("update", null, {})).toBe(false);
  });
});

describe("relevantActorChange", () => {
  it("true only for a system.traits diff (nested or flat)", () => {
    expect(relevantActorChange({ system: { traits: { value: ["humanoid"] } } })).toBe(true);
    expect(relevantActorChange({ "system.traits.value": ["humanoid"] })).toBe(true);
    expect(relevantActorChange({ system: { attributes: { hp: { value: 3 } } } })).toBe(false);
    expect(relevantActorChange({ name: "x" })).toBe(false);
    expect(relevantActorChange(undefined)).toBe(false);
  });
});

describe("stanceEndedMessage", () => {
  const entry = { requirement: "unarmored" };
  it("names the feat, the requirement and the failed fact", () => {
    const result = { ok: false, failed: [{ predicate: "unarmored", fact: "you are wearing armor" }] };
    expect(stanceEndedMessage("Crane Stance", entry, result)).toBe("Crane Stance ended: it needs you unarmored, but you are wearing armor.");
  });
  it("joins several failed facts", () => {
    const result = { ok: false, failed: [{ fact: "you are encumbered" }, { fact: "you are wearing heavy armor" }] };
    expect(stanceEndedMessage("Stellar Dance Stance", { requirement: "not encumbered" }, result)).toBe("Stellar Dance Stance ended: it needs you not encumbered, but you are encumbered and you are wearing heavy armor.");
  });
});

// ---------- the watcher (task 2): the REAL feats (pack JSON), the shipped table, live-shaped actors ----------
const { packsDir } = requirePf2eDataDir();
const root = new URL("..", import.meta.url).pathname;
const read = (rel) => JSON.parse(readFileSync(join(packsDir, rel), "utf8"));
const table = JSON.parse(readFileSync(join(root, "data/stance-requirements.json"), "utf8")).entries;
const fixture = JSON.parse(readFileSync(join(root, "tests/fixtures/stance-requirements-feats.json"), "utf8"));
const featOf = (slug) => {
  const f = fixture.find((x) => x.slug === slug);
  const raw = read(f.file);
  return { id: `feat-${slug}`, type: f.type, name: raw.name, slug, system: structuredClone(raw.system) };
};
let seq = 0;
const effectFor = (feat) => ({
  id: `eff${++seq}`, type: "effect", name: `Stance: ${feat.name}`, slug: `stance-${feat.slug}`, flags: {},
  system: { traits: { rarity: "common", value: ["stance"] }, context: { origin: { item: `Actor.a1.Item.${feat.id}`, actor: "Actor.a1" } } },
});
const gear = (type, file, equipped) => ({ id: `g${++seq}`, type, slug: file, system: { ...structuredClone(read(`equipment/${file}.json`).system), equipped } });
const held = (file, hands = 1) => gear("weapon", file, { carryType: "held", handsHeld: hands });
const chain = () => ({ id: `g${++seq}`, type: "armor", slug: "chain-mail", system: { category: "medium", equipped: { carryType: "worn", inSlot: true } } });

function actorWith({ feats = [], effects = [], worn = null, weapons = [], conditions = [] } = {}) {
  const actor = {
    id: "a1",
    itemTypes: { effect: [...effects], feat: feats.filter((f) => f.type === "feat"), action: feats.filter((f) => f.type === "action"), weapon: weapons, shield: [], armor: worn ? [worn] : [], equipment: [] },
    conditions, system: { traits: { value: ["humanoid"] } }, wornArmor: worn,
    getActiveTokens: () => [{ document: { elevation: 0, movementAction: "walk" } }],
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { actor.itemTypes.effect = actor.itemTypes.effect.filter((e) => !ids.includes(e.id)); }),
  };
  for (const e of effects) e.parent = actor;
  return actor;
}
const originOf = (actor) => (uuid) => [...actor.itemTypes.feat, ...actor.itemTypes.action].find((f) => f.id === String(uuid).split(".").pop()) ?? null;
const deps = (actor, extra = {}) => ({ currentUserId: "u1", post: vi.fn(), originOf: originOf(actor), table, settle: async () => {}, ...extra });
const deleted = (actor) => actor.deleteEmbeddedDocuments.mock.calls.flatMap((c) => c[1]);
const inStance = (slug, over = {}) => { const feat = featOf(slug); const eff = effectFor(feat); return { feat, eff, actor: actorWith({ feats: [feat], effects: [eff], ...over }) }; };

describe("a violated requirement ends the stance with one whisper", () => {
  it("donning armor ends Crane Stance", async () => {
    const { actor, eff } = inStance("crane-stance");
    actor.itemTypes.armor = [chain()]; actor.wornArmor = actor.itemTypes.armor[0];
    const d = deps(actor);
    expect(await handleStanceRelevantChange(actor, "u1", d)).toBe("ended");
    expect(deleted(actor)).toEqual([eff.id]);
    expect(d.post).toHaveBeenCalledOnce();
    expect(d.post.mock.calls[0][0]).toBe("<p>Crane Stance ended: it needs you unarmored, but you are wearing armor.</p>");
  });
  it("gaining Fatigued ends Duelist's Form", async () => {
    const { actor, eff } = inStance("duelists-form", { weapons: [held("aldori-dueling-sword")] });
    const d = deps(actor);
    expect(await handleStanceRelevantChange(actor, "u1", d)).toBe("none"); // valid before the change
    actor.conditions = [{ slug: "fatigued" }];
    expect(await handleStanceRelevantChange(actor, "u1", d)).toBe("ended");
    expect(deleted(actor)).toEqual([eff.id]);
    expect(d.post.mock.calls[0][0]).toBe("<p>Duelist's Form ended: it needs you wielding only an Aldori dueling sword, with your other hand or hands free, and not fatigued, but you are fatigued.</p>");
  });
  it("becoming Encumbered ends Stellar Dance Stance", async () => {
    const { actor, eff } = inStance("stellar-dance-stance");
    const d = deps(actor);
    expect(await handleStanceRelevantChange(actor, "u1", d)).toBe("none");
    actor.conditions = [{ slug: "encumbered" }];
    expect(await handleStanceRelevantChange(actor, "u1", d)).toBe("ended");
    expect(deleted(actor)).toEqual([eff.id]);
    expect(d.post.mock.calls[0][0]).toContain("Stellar Dance Stance ended: it needs you not encumbered or wearing medium or heavy armor, but you are encumbered.");
  });
  it("stowing the required weapon ends Dueling Dance", async () => {
    const { actor, eff } = inStance("dueling-dance-fighter", { weapons: [held("longsword")] });
    const d = deps(actor);
    expect(await handleStanceRelevantChange(actor, "u1", d)).toBe("none");
    actor.itemTypes.weapon[0].system.equipped = { carryType: "stowed", handsHeld: 0 };
    expect(await handleStanceRelevantChange(actor, "u1", d)).toBe("ended");
    expect(deleted(actor)).toEqual([eff.id]);
    expect(d.post.mock.calls[0][0]).toContain("Dueling Dance (Fighter) ended:");
    expect(d.post.mock.calls[0][0]).toContain("you are not wielding anything");
  });
  it("the companion keyed to the ended stance goes with it; another stance's companion stays; one whisper", async () => {
    const { actor, eff } = inStance("crane-stance");
    const mine = { id: "c1", type: "effect", slug: COMPANION_SLUG, flags: { "pf2e-dungeon-crawl": { mountainStanceCompanion: { stanceEffectId: eff.id } } } };
    const other = { id: "c2", type: "effect", slug: COMPANION_SLUG, flags: { "pf2e-dungeon-crawl": { mountainStanceCompanion: { stanceEffectId: "elsewhere" } } } };
    actor.itemTypes.effect.push(mine, other);
    actor.itemTypes.armor = [chain()]; actor.wornArmor = actor.itemTypes.armor[0];
    const d = deps(actor);
    expect(await handleStanceRelevantChange(actor, "u1", d)).toBe("ended");
    expect(deleted(actor)).toContain("c1");
    expect(deleted(actor)).not.toContain("c2");
    expect(d.post).toHaveBeenCalledOnce();
  });
});

describe("what never ends a stance", () => {
  it("an unreadable state ends nothing", async () => {
    const { actor } = inStance("crane-stance");
    actor.itemTypes.armor = undefined; delete actor.wornArmor;
    const d = deps(actor);
    expect(await handleStanceRelevantChange(actor, "u1", d)).toBe("none");
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(d.post).not.toHaveBeenCalled();
  });
  it("a stance with no table entry (or drifted text) ends nothing", async () => {
    const { actor } = inStance("crane-stance");
    actor.itemTypes.armor = [chain()]; actor.wornArmor = actor.itemTypes.armor[0];
    expect(await handleStanceRelevantChange(actor, "u1", deps(actor, { table: [] }))).toBe("none");
    actor.itemTypes.feat[0].system.description.value += " (edited)";
    expect(await handleStanceRelevantChange(actor, "u1", deps(actor))).toBe("none");
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("Rough Terrain Stance never ends, even with a (hypothetical) failing table row for it", async () => {
    const { actor, feat } = inStance("rough-terrain-stance");
    const row = { key: "rough-terrain-stance", name: feat.name, featSlug: feat.slug, descriptionHash: descriptionHash(feat.system.description.value), requirement: "unarmored", requires: [{ predicate: "unarmored" }], reviewer: "test" };
    actor.itemTypes.armor = [chain()]; actor.wornArmor = actor.itemTypes.armor[0];
    const d = deps(actor, { table: [row] });
    expect(await handleStanceRelevantChange(actor, "u1", d)).toBe("none");
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(d.post).not.toHaveBeenCalled();
  });
  it("a valid state keeps the stance", async () => {
    const { actor } = inStance("crane-stance");
    const d = deps(actor);
    expect(await handleStanceRelevantChange(actor, "u1", d)).toBe("none");
    expect(d.post).not.toHaveBeenCalled();
  });
  it("an actor with no stance effect, or no readable item lists, is none or skipped", async () => {
    const a = actorWith();
    expect(await handleStanceRelevantChange(a, "u1", deps(a))).toBe("none");
    expect(await handleStanceRelevantChange(null, "u1", deps(a))).toBe("skipped");
    expect(await handleStanceRelevantChange({}, "u1", deps(a))).toBe("skipped");
  });
});

describe("who acts and when", () => {
  it("a change made by another user's client does nothing", async () => {
    const { actor } = inStance("crane-stance");
    actor.itemTypes.armor = [chain()]; actor.wornArmor = actor.itemTypes.armor[0];
    const d = deps(actor);
    expect(await handleStanceRelevantChange(actor, "u2", d)).toBe("skipped");
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(d.post).not.toHaveBeenCalled();
  });
  it("a weapon swap in two updates (stow, then draw) keeps the stance: one shared check after the settle, on the final state", async () => {
    const { actor } = inStance("dueling-dance-fighter", { weapons: [held("longsword")] });
    let release; const gate = new Promise((r) => { release = r; });
    const settle = vi.fn(() => gate);
    const d = deps(actor, { settle });
    actor.itemTypes.weapon[0].system.equipped = { carryType: "stowed", handsHeld: 0 }; // the middle state
    const first = handleStanceRelevantChange(actor, "u1", d);
    const swap = held("rapier"); // the second update arrives inside the window
    actor.itemTypes.weapon = [actor.itemTypes.weapon[0], swap];
    const second = handleStanceRelevantChange(actor, "u1", d);
    expect(await second).toBe("skipped");
    release();
    expect(await first).toBe("none");
    expect(settle).toHaveBeenCalledOnce();
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(d.post).not.toHaveBeenCalled();
  });
  it("the check re-reads the actor after the settle (a violation fixed during the window ends nothing)", async () => {
    const { actor } = inStance("crane-stance");
    actor.itemTypes.armor = [chain()]; actor.wornArmor = actor.itemTypes.armor[0];
    const settle = async () => { actor.itemTypes.armor = []; actor.wornArmor = null; };
    expect(await handleStanceRelevantChange(actor, "u1", deps(actor, { settle }))).toBe("none");
  });
  it("two stance effects on one actor do not crash it: each is checked, the violated one ends", async () => {
    const crane = featOf("crane-stance"), stellar = featOf("stellar-dance-stance");
    const e1 = effectFor(crane), e2 = effectFor(stellar);
    const actor = actorWith({ feats: [crane, stellar], effects: [e1, e2], worn: chain() });
    const d = deps(actor);
    expect(await handleStanceRelevantChange(actor, "u1", d)).toBe("ended");
    expect(deleted(actor).sort()).toEqual([e1.id, e2.id].sort()); // chain mail breaks both
    expect(d.post).toHaveBeenCalledTimes(2);
  });
  it("a failing delete or a throwing item list is 'failed', never a throw", async () => {
    const { actor } = inStance("crane-stance");
    actor.itemTypes.armor = [chain()]; actor.wornArmor = actor.itemTypes.armor[0];
    actor.deleteEmbeddedDocuments = vi.fn(async () => { throw new Error("gone"); });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await handleStanceRelevantChange(actor, "u1", deps(actor))).toBe("failed");
    spy.mockRestore();
  });
  it("the module's own effects (a module flag) are checked too", async () => {
    const { actor, eff } = inStance("crane-stance");
    eff.flags = { "pf2e-dungeon-crawl": { aiStance: true } };
    actor.itemTypes.armor = [chain()]; actor.wornArmor = actor.itemTypes.armor[0];
    expect(await handleStanceRelevantChange(actor, "u1", deps(actor))).toBe("ended");
  });
});

describe("the hook bodies", () => {
  const armored = () => { const { actor } = inStance("crane-stance"); actor.itemTypes.armor = [chain()]; actor.wornArmor = actor.itemTypes.armor[0]; return actor; };
  it("an item hook on a relevant change runs the watcher on the item's actor; an irrelevant one runs nothing", async () => {
    const actor = armored();
    const potion = { type: "consumable", parent: actor, system: {} };
    expect(handleStanceItemHook("update", potion, { system: { equipped: { carryType: "held" } } }, "u1")).toBeUndefined();
    const armorItem = { ...actor.itemTypes.armor[0], parent: actor };
    globalThis.game = { user: { id: "u1" } };
    setStanceRequirementTable(table);
    try {
      const run = handleStanceItemHook("update", armorItem, { system: { equipped: { carryType: "worn" } } }, "u1");
      expect(run).toBeInstanceOf(Promise);
      await run;
      expect(deleted(actor).length).toBe(1);
    } finally { delete globalThis.game; setStanceRequirementTable(null); }
  });
  it("an actor hook runs the watcher only for a traits diff", () => {
    const actor = armored();
    expect(handleStanceActorHook(actor, { name: "x" }, "u1")).toBeUndefined();
  });
});

describe("hook registrations (module.mjs)", () => {
  const src = readFileSync(join(root, "scripts/module.mjs"), "utf8");
  it("registers one Hook per kind, each delegating in one line, and keeps the guard's and Mountain Stance's hooks", () => {
    expect(src).toContain('Hooks.on("updateItem", (item, changes, _options, userId) => handleStanceItemHook("update", item, changes, userId));');
    expect(src).toContain('Hooks.on("createItem", (item, _options, userId) => handleStanceItemHook("create", item, undefined, userId));');
    expect(src).toContain('Hooks.on("deleteItem", (item, _options, userId) => handleStanceItemHook("delete", item, undefined, userId));');
    expect(src).toContain('Hooks.on("updateActor", (actor, changes, _options, userId) => handleStanceActorHook(actor, changes, userId));');
    expect(src).toContain('Hooks.on("createItem", (item, _options, userId) => handleStanceEffectCreated(item, userId));');
    expect(src).toContain('Hooks.on("createItem", (item) => handleMountainStanceEffectChange(item));');
    expect(src).toContain('Hooks.on("deleteItem", (item) => handleMountainStanceEffectChange(item));');
    expect(src.match(/import \{[^}]*handleStanceItemHook[^}]*\} from "\.\/stance-requirement-watch\.mjs"/g)).toHaveLength(1);
  });
});
