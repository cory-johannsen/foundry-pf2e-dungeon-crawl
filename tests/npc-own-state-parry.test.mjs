import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { validateOwnStateTable, wieldingTwoMelee, onlyWielding, oneHandedWeaponHandFree } from "../scripts/npc-own-state.mjs";
import { recheckParry, handleParryItemChange, parryRelevantUpdate } from "../scripts/npc-own-state-apply.mjs";

// #1686 Task 4: parry effects end (or swap) when the weapons change.
const TABLE = validateOwnStateTable(JSON.parse(readFileSync(new URL("../data/npc-own-state-abilities.json", import.meta.url), "utf8"))).entries;
const PLAIN = "Compendium.pf2e.feat-effects.Item.eu2HidLHaGKe4MPn";
const PARRY = "Compendium.pf2e.feat-effects.Item.EDpjey6SCdvIYqEc";

const weapon = (name, traits = [], hands = 1) => ({ id: name, type: "weapon", name, system: { traits: { value: traits }, equipped: { carryType: "held", handsHeld: hands } } });
const effect = (id, entryKey, sourceId) => ({ id, sourceId, flags: { "pf2e-dungeon-crawl": { parry: { entryKey, itemId: "i1" } } } });

/** deps over a mutable held list; requirements are evaluated with the real predicates. */
function mk({ held, effects, table = TABLE, createOk = true } = {}) {
  const state = { held, effects };
  const calls = { deleted: [], created: [], said: [], effectQueries: 0 };
  const holds = (p) => (p.type === "wieldingTwoMelee" ? wieldingTwoMelee(state.held)
    : p.type === "onlyWielding" ? onlyWielding(state.held, p.name)
    : p.type === "handFree" ? state.held.filter((i) => i.system.equipped.handsHeld > 0).length < 2
    : p.type === "oneHandedWeaponHandFree" ? oneHandedWeaponHandFree(state.held) : false);
  const deps = {
    table: () => table,
    parryEffects: () => { calls.effectQueries++; return state.effects; },
    heldItems: () => state.held,
    requirementsHold: (reqs) => reqs.every(holds),
    deleteEffects: async (ids) => { calls.deleted.push(ids); state.effects = state.effects.filter((e) => !ids.includes(e.id)); },
    createEffect: async (uuid, flags) => { calls.created.push({ uuid, flags }); return createOk; },
    announce: async (text) => { calls.said.push(text); },
    itemName: () => "Twin Parry",
  };
  return { state, calls, deps };
}

describe("recheckParry (#1686)", () => {
  it("keeps Twin Parry while both melee weapons are still held", async () => {
    const { deps, calls } = mk({ held: [weapon("a"), weapon("b")], effects: [effect("e1", "own-state|twin-parry-ilora", PLAIN)] });
    expect(await recheckParry({}, deps)).toBe("kept");
    expect(calls.deleted).toEqual([]);
    expect(calls.said).toEqual([]);
  });

  it("removes Twin Parry with one chat line when either weapon is unequipped", async () => {
    for (const keep of [0, 1]) {
      const both = [weapon("a"), weapon("b")];
      const { deps, calls } = mk({ held: [both[keep]], effects: [effect("e1", "own-state|twin-parry-prince", PLAIN)] });
      expect(await recheckParry({}, deps)).toBe("removed");
      expect(calls.deleted).toEqual([["e1"]]);
      expect(calls.said).toHaveLength(1);
    }
  });

  it("downgrades Dmiri's +2 to +1 when the parry weapon is unequipped, and upgrades it when re-equipped", async () => {
    const parryW = weapon("rapier", ["parry"]);
    const other = weapon("dagger");
    const third = weapon("sword");
    const { deps, calls, state } = mk({ held: [parryW, other], effects: [effect("e1", "own-state|twin-parry-dmiri", PARRY)] });
    expect(await recheckParry({}, deps)).toBe("kept");
    state.held = [third, other]; // parry weapon swapped for a plain one
    expect(await recheckParry({}, deps)).toBe("downgraded");
    expect(calls.created[0].uuid).toBe(PLAIN);
    expect(calls.created[0].flags.parry.entryKey).toBe("own-state|twin-parry-dmiri");
    expect(calls.deleted).toEqual([["e1"]]);
    expect(calls.said).toEqual([]);
    state.effects = [effect("e2", "own-state|twin-parry-dmiri", PLAIN)];
    state.held = [parryW, other];
    expect(await recheckParry({}, deps)).toBe("upgraded");
    expect(calls.created[1].uuid).toBe(PARRY);
    expect(calls.deleted[1]).toEqual(["e2"]);
  });

  it("does not delete the old effect when the replacement could not be created", async () => {
    const { deps, calls } = mk({ held: [weapon("x"), weapon("y")], effects: [effect("e1", "own-state|twin-parry-dmiri", PARRY)], createOk: false });
    expect(await recheckParry({}, deps)).toBe("kept");
    expect(calls.deleted).toEqual([]);
  });

  it("never swaps Ilora, the Prince or Ameon (no parry-trait clause) even with a parry weapon", async () => {
    for (const key of ["own-state|twin-parry-ilora", "own-state|twin-parry-prince", "own-state|twin-parry-ameon"]) {
      const { deps, calls } = mk({ held: [weapon("a", ["parry"]), weapon("b")], effects: [effect("e1", key, PLAIN)] });
      expect(await recheckParry({}, deps)).toBe("kept");
      expect(calls.created).toEqual([]);
    }
  });

  it("keeps Dmiri's effect untouched when its source is unknown", async () => {
    const { deps, calls } = mk({ held: [weapon("a", ["parry"]), weapon("b")], effects: [effect("e1", "own-state|twin-parry-dmiri", undefined)] });
    expect(await recheckParry({}, deps)).toBe("kept");
    expect(calls.created).toEqual([]);
  });

  it("ends Aldori Parry when the weapon changes or the other hand is no longer free", async () => {
    const key = "own-state|aldori-parry-jamandi";
    const sword = weapon("Aldori Dueling Sword");
    let r = mk({ held: [sword], effects: [effect("e1", key, "x")] });
    expect(await recheckParry({}, r.deps)).toBe("kept");
    r = mk({ held: [weapon("Longsword")], effects: [effect("e1", key, "x")] });
    expect(await recheckParry({}, r.deps)).toBe("removed");
    r = mk({ held: [sword, weapon("Buckler")], effects: [effect("e1", key, "x")] });
    expect(await recheckParry({}, r.deps)).toBe("removed");
    r = mk({ held: [weapon("Aldori Dueling Sword", [], 2)], effects: [effect("e1", key, "x")] });
    expect(await recheckParry({}, r.deps)).toBe("removed");
  });

  it("ignores an actor with no parry effect, without querying anything else", async () => {
    const { deps, calls } = mk({ held: [], effects: [] });
    deps.heldItems = vi.fn(deps.heldItems);
    expect(await recheckParry({}, deps)).toBe("kept");
    expect(deps.heldItems).not.toHaveBeenCalled();
    expect(calls.effectQueries).toBe(1);
  });

  it("ignores an effect whose entry no longer exists in the table", async () => {
    const { deps, calls } = mk({ held: [], effects: [effect("e1", "own-state|gone", "x")] });
    expect(await recheckParry({}, deps)).toBe("kept");
    expect(calls.deleted).toEqual([]);
  });

  it("never touches Dueling Dance (an unflagged effect is never listed, and a non-parry key is ignored)", async () => {
    const { deps, calls } = mk({ held: [], effects: [effect("e1", "own-state|dueling-dance", "x")] });
    expect(await recheckParry({}, deps)).toBe("kept");
    expect(calls.deleted).toEqual([]);
  });

  it("removes a duplicate parry effect set once and reports removed", async () => {
    const { deps, calls } = mk({ held: [weapon("a")], effects: [effect("e1", "own-state|twin-parry-ilora", PLAIN), effect("e2", "own-state|twin-parry-ilora", PLAIN)] });
    expect(await recheckParry({}, deps)).toBe("removed");
    expect(calls.deleted.flat().sort()).toEqual(["e1", "e2"]);
    expect(calls.said).toHaveLength(1);
  });

  it("never throws, whichever dep throws", async () => {
    const base = () => mk({ held: [weapon("a")], effects: [effect("e1", "own-state|twin-parry-ilora", PLAIN)] });
    for (const name of ["table", "parryEffects", "heldItems", "requirementsHold", "deleteEffects", "announce"]) {
      const { deps } = base();
      deps[name] = () => { throw new Error("boom"); };
      vi.spyOn(console, "error").mockImplementation(() => {});
      await expect(recheckParry({}, deps)).resolves.toBeTypeOf("string");
      vi.restoreAllMocks();
    }
  });
});

describe("parry hook handler (#1686)", () => {
  afterEach(() => vi.restoreAllMocks());
  const actor = { id: "a1", documentName: "Actor" };
  const item = (type, extra = {}) => ({ type, parent: actor, ...extra });
  const mkDeps = (gm = true) => ({ isGm: () => gm, recheck: vi.fn(async () => "kept") });

  it("parryRelevantUpdate: only a change touching system.equipped counts", () => {
    expect(parryRelevantUpdate({ system: { equipped: { carryType: "worn" } } })).toBe(true);
    expect(parryRelevantUpdate({ system: { equipped: { handsHeld: 2 } } })).toBe(true);
    expect(parryRelevantUpdate({ "system.equipped.carryType": "held" })).toBe(true);
    expect(parryRelevantUpdate({ system: { quantity: 2 } })).toBe(false);
    expect(parryRelevantUpdate({ system: { description: { value: "x" } } })).toBe(false);
    expect(parryRelevantUpdate(null)).toBe(false);
  });

  it("an equip change on a weapon rechecks the owner", async () => {
    const deps = mkDeps();
    await handleParryItemChange(item("weapon"), { changes: { system: { equipped: { carryType: "worn" } } } }, deps);
    expect(deps.recheck).toHaveBeenCalledWith(actor);
  });

  it("an unrelated change does nothing and queries nothing", async () => {
    const deps = mkDeps();
    await handleParryItemChange(item("weapon"), { changes: { system: { quantity: 3 } } }, deps);
    await handleParryItemChange(item("equipment"), { changes: { system: { equipped: { carryType: "held" } } } }, deps);
    await handleParryItemChange(item("effect"), { changes: { system: { equipped: { carryType: "held" } } } }, deps);
    await handleParryItemChange(item("effect"), { deleted: true }, deps);
    await handleParryItemChange(item("condition"), { deleted: true }, deps);
    expect(deps.recheck).not.toHaveBeenCalled();
  });

  it("a deleted weapon (or shield) rechecks the owner", async () => {
    const deps = mkDeps();
    await handleParryItemChange(item("weapon"), { deleted: true }, deps);
    await handleParryItemChange(item("shield"), { deleted: true }, deps);
    expect(deps.recheck).toHaveBeenCalledTimes(2);
  });

  it("acts only for the GM client", async () => {
    const deps = mkDeps(false);
    await handleParryItemChange(item("weapon"), { deleted: true }, deps);
    expect(deps.recheck).not.toHaveBeenCalled();
  });

  it("ignores an item with no owning actor and never throws", async () => {
    const deps = mkDeps();
    await handleParryItemChange({ type: "weapon", parent: null }, { deleted: true }, deps);
    expect(deps.recheck).not.toHaveBeenCalled();
    vi.spyOn(console, "error").mockImplementation(() => {});
    deps.recheck = vi.fn(async () => { throw new Error("x"); });
    await expect(handleParryItemChange(item("weapon"), { deleted: true }, deps)).resolves.toBeNull();
  });

  it("serializes overlapping rechecks per actor and reruns once, never looping", async () => {
    let release;
    const gate = new Promise((r) => (release = r));
    let n = 0;
    const deps = { isGm: () => true, recheck: vi.fn(async () => { n++; if (n === 1) await gate; return "kept"; }) };
    const a = handleParryItemChange(item("weapon"), { deleted: true }, deps);
    const b = handleParryItemChange(item("weapon"), { deleted: true }, deps);
    const c = handleParryItemChange(item("weapon"), { deleted: true }, deps);
    release();
    await Promise.all([a, b, c]);
    expect(deps.recheck).toHaveBeenCalledTimes(2);
  });
});
