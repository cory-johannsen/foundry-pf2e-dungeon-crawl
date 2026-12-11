import { describe, it, expect, vi, beforeEach } from "vitest";
import { executeNpcProseCandidate, onFormEffectDeleted, endForms } from "../scripts/npc-prose-execute.mjs";
import { currentForm, leaveForm, restoreStaleSuspensions, suspendRules } from "../scripts/form-state.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

// #1556: entering a form that `suspends` fast healing, and giving it back on every exit.
// The entries below are SYNTHETIC (own key, own hash): the behaviour is driven by the
// table fields alone, never by a particular entry key or description hash.

const MODULE_ID = "pf2e-dungeon-crawl";
const HTML = "<p>The creature becomes a cloud.</p>";
const mist = (key, extra = {}) => ({
  key, name: "Cloud", source: "x", cost: 1, requirements: ["notInForm"], limitations: [], reviewer: "r", summary: "cloud",
  steps: [{ op: "assumeForm", slug: "cloud-form", name: "Cloud Form", rules: [{ key: "BaseSpeed", selector: "fly", value: 10 }], dismissCost: 1, suspends: ["fast-healing"], restricts: ["melee-attack", "ranged-attack", "cast-spell", "activate-item", "manipulate-action"], ...extra }],
  fixture: { name: "Cloud", cost: 1, descriptionHash: descriptionHash(HTML) },
});
const plain = { ...mist("plain|nobody"), steps: [{ op: "assumeForm", slug: "dust-form", name: "Dust", rules: [{ key: "BaseSpeed", selector: "fly", value: 10 }], dismissCost: 1 }] };
const revert = { key: "revert|x", name: "Revert", source: "x", cost: 0, requirements: ["inForm"], limitations: [], reviewer: "r", summary: "r", steps: [{ op: "leaveForm" }], fixture: { name: "Revert", cost: 0, descriptionHash: descriptionHash("<p>Revert</p>") } };

const fh = (extra = {}) => ({ key: "FastHealing", type: "fast-healing", value: 10, ...extra });
const regen = () => ({ key: "FastHealing", type: "regeneration", value: 10 });
function makeItem(id, rules, flags = {}) {
  const item = { id, system: { rules }, flags, type: "feat" };
  item.update = vi.fn(async (data) => {
    if (data["system.rules"]) item.system.rules = data["system.rules"];
    for (const [k, v] of Object.entries(data)) {
      if (!k.startsWith(`flags.${MODULE_ID}.`)) continue;
      const key = k.slice(`flags.${MODULE_ID}.`.length);
      item.flags[MODULE_ID] = { ...(item.flags[MODULE_ID] ?? {}) };
      if (key.startsWith("-=")) delete item.flags[MODULE_ID][key.slice(2)];
      else item.flags[MODULE_ID][key] = v;
    }
  });
  return item;
}

function setup({ entries, rules }) {
  const store = {};
  const items = new Map();
  const vamp = makeItem("ft1", rules);
  items.set("ft1", vamp);
  let n = 0;
  const actor = {
    name: "Vampire", type: "npc", uuid: "Actor.v1", items,
    getFlag: (_ns, k) => store[k],
    setFlag: vi.fn(async (_ns, k, v) => { store[k] = v; }),
    unsetFlag: vi.fn(async (_ns, k) => { delete store[k]; }),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const id of ids) items.delete(id); }),
    hasCondition: () => false,
  };
  const combatant = { id: "cb1", actor, token: { id: "tk1" } };
  const combat = { round: 1, turn: 0, combatants: [combatant] };
  const createTimedEffectFromRules = vi.fn(async (_c, _i, _t, r) => {
    n += 1;
    const doc = { id: `fx${n}`, uuid: `Actor.v1.Item.fx${n}`, type: "effect", parent: actor, rules: r };
    items.set(doc.id, doc);
    return doc;
  });
  const source = (name) => makeItem(`src-${name}`, []);
  const deps = {
    table: entries,
    actorActionItems: () => [Object.assign(source("a"), { id: "i1", name: "Cloud", system: { description: { value: HTML }, frequency: null }, toMessage: vi.fn() }), Object.assign(source("r"), { id: "i2", name: "Revert", system: { description: { value: "<p>Revert</p>" }, frequency: null }, toMessage: vi.fn() })],
    actionItemSlug: (i) => i.name.toLowerCase(),
    isAbilityRecharged: () => true,
    createTimedEffectFromRules,
    loadFormBase: vi.fn(async () => null),
    createLinkedEffect: vi.fn(async () => true),
    announce: vi.fn(async () => {}),
    record: vi.fn(),
  };
  const enter = (key) => executeNpcProseCandidate(combat, combatant, { itemId: "i1", entryKey: key, mode: "on" }, deps);
  return { actor, combatant, combat, deps, store, items, vamp, enter };
}

describe("fast healing suspended by a form (#1556)", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("entering suspends fast healing only, and records what it suspended", async () => {
    const s = setup({ entries: [mist("synthetic-mist|nobody")], rules: [fh(), regen()] });
    expect(await s.enter("synthetic-mist|nobody")).toMatchObject({ performed: true });
    expect(s.vamp.system.rules[0].ignored).toBe(true);
    expect(s.vamp.system.rules[1].ignored).toBeUndefined();
    const form = currentForm(s.actor);
    expect(form.suspended).toEqual([{ itemId: "ft1", ruleIndexes: [0] }]);
    expect(form.restricts).toEqual(["melee-attack", "ranged-attack", "cast-spell", "activate-item", "manipulate-action"]);
  });

  it("a form without suspends writes nothing to the actor's items", async () => {
    const s = setup({ entries: [plain], rules: [fh()] });
    await s.enter("plain|nobody");
    expect(s.vamp.update).not.toHaveBeenCalled();
    expect(currentForm(s.actor).suspended).toBeUndefined();
  });

  it("an actor with no fast healing records an empty list and writes nothing", async () => {
    const s = setup({ entries: [mist("synthetic-mist|nobody")], rules: [regen()] });
    await s.enter("synthetic-mist|nobody");
    expect(s.vamp.update).not.toHaveBeenCalled();
  });

  it("Dismiss, Revert, combat end and a hand-deleted effect each restore exactly once", async () => {
    const exits = {
      dismiss: (s) => executeNpcProseCandidate(s.combat, s.combatant, { itemId: "i1", entryKey: "synthetic-mist|nobody", mode: "dismiss" }, s.deps),
      revert: (s) => executeNpcProseCandidate(s.combat, s.combatant, { itemId: "i2", entryKey: "revert|x", mode: "on" }, s.deps),
      combatEnd: (s) => endForms(s.combat, s.deps),
      deleted: async (s) => {
        const fx = s.items.get(currentForm(s.actor).effectUuid.split(".").pop());
        s.items.delete(fx.id);
        await onFormEffectDeleted(fx, s.deps);
      },
    };
    for (const [name, exit] of Object.entries(exits)) {
      const s = setup({ entries: [mist("synthetic-mist|nobody"), revert], rules: [fh()] });
      await s.enter("synthetic-mist|nobody");
      expect(s.vamp.system.rules[0].ignored, name).toBe(true);
      await exit(s);
      expect(s.vamp.system.rules[0].ignored, name).toBe(false);
      expect(s.store.form, name).toBeUndefined();
      expect(s.vamp.update.mock.calls.filter(([d]) => d["system.rules"]?.[0]?.ignored === false), name).toHaveLength(1);
    }
  });

  it("two racing exits restore once", async () => {
    const s = setup({ entries: [mist("synthetic-mist|nobody")], rules: [fh()] });
    await s.enter("synthetic-mist|nobody");
    await Promise.all([leaveForm(s.actor), leaveForm(s.actor)]);
    expect(s.vamp.update.mock.calls.filter(([d]) => d["system.rules"]?.[0]?.ignored === false)).toHaveLength(1);
  });

  it("re-entering (replacement) restores then suspends again; the original rules survive", async () => {
    const s = setup({ entries: [mist("synthetic-mist|nobody")], rules: [fh()] });
    await s.enter("synthetic-mist|nobody");
    await s.enter("synthetic-mist|nobody");
    expect(s.vamp.system.rules).toHaveLength(1);
    expect(s.vamp.system.rules[0]).toMatchObject({ key: "FastHealing", type: "fast-healing", value: 10, ignored: true });
    expect(currentForm(s.actor).suspended).toEqual([{ itemId: "ft1", ruleIndexes: [0] }]);
  });

  it("a rule the GM had already ignored stays ignored after the form ends", async () => {
    const s = setup({ entries: [mist("synthetic-mist|nobody")], rules: [fh({ ignored: true }), fh()] });
    await s.enter("synthetic-mist|nobody");
    await leaveForm(s.actor);
    expect(s.vamp.system.rules.map((r) => r.ignored)).toEqual([true, false]);
  });

  it("a stale record (effect gone, e.g. after a crash) restores on read", async () => {
    const s = setup({ entries: [mist("synthetic-mist|nobody")], rules: [fh()] });
    await s.enter("synthetic-mist|nobody");
    s.items.delete(currentForm(s.actor).effectUuid.split(".").pop());
    expect(currentForm(s.actor)).toBeNull();
    await new Promise((r) => setTimeout(r, 0));
    expect(s.vamp.system.rules[0].ignored).toBe(false);
    expect(s.store.form).toBeUndefined();
  });

  it("the world-load sweep restores a stale record and a marked item with no record at all", async () => {
    const s = setup({ entries: [mist("synthetic-mist|nobody")], rules: [fh()] });
    await s.enter("synthetic-mist|nobody");
    s.items.delete(currentForm(s.actor).effectUuid.split(".").pop());
    expect(await restoreStaleSuspensions([s.actor])).toBe(1);
    expect(s.vamp.system.rules[0].ignored).toBe(false);
    expect(s.store.form).toBeUndefined();

    // Marker but no record: the record write after suspending was lost.
    const orphan = setup({ entries: [], rules: [fh()] });
    await suspendRules(orphan.actor);
    expect(orphan.vamp.system.rules[0].ignored).toBe(true);
    expect(await restoreStaleSuspensions([orphan.actor])).toBe(1);
    expect(orphan.vamp.system.rules[0].ignored).toBe(false);
    expect(orphan.vamp.flags[MODULE_ID]?.suspendedBy).toBeUndefined();
    // A live form's suspension is not touched.
    const live = setup({ entries: [mist("synthetic-mist|nobody")], rules: [fh()] });
    await live.enter("synthetic-mist|nobody");
    expect(await restoreStaleSuspensions([live.actor])).toBe(0);
    expect(live.vamp.system.rules[0].ignored).toBe(true);
  });
});
