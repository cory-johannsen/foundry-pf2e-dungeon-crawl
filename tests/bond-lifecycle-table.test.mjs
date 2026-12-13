import { describe, it, expect, afterEach, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  validateBondTable, loadBondTable, getBondTable, setBondTable, bondEntryFor, bondCandidates,
} from "../scripts/bond-lifecycle.mjs";

// #2011: the reviewed Bond with Host or Ward / Peel Away / Fly Free table, pinned by descriptionHash to the REAL pf2e 8.7.2
// items (tests/fixtures/bond-lifecycle-slice.json, read from the packs), and the candidates it offers.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/bond-lifecycle-slice.json");
const raw = load("data/npc-bond-abilities.json");
const schema = load("data/schema/npc-bond-abilities.schema.json");
const { entries, problems } = validateBondTable(raw);
const MODULE = "pf2e-dungeon-crawl";
const GRID = 100;

const itemOf = (actorName, itemName) => slice.actors.find((a) => a.name === actorName).items.find((i) => i.name === itemName);
const plain = (actorName, itemName) => {
  const i = itemOf(actorName, itemName);
  return { id: `item-${i._id}`, name: i.name, type: i.type, system: i.system };
};
const withText = (item, fn) => ({ ...item, system: { ...item.system, description: { value: fn(item.system.description.value) } } });
afterEach(() => setBondTable(null));

const SIX = [
  ["Chakanaj", "Bond with Host", "1db75478e12b90", "bond", "host"],
  ["Tattoo Guardian", "Bond with Ward", "10f39eb9bf3450", "bond", "ward"],
  ["Thorn Guardian", "Bond with Ward", "0dffb219810004", "bond", "ward"],
  ["Chakanaj", "Peel Away", "03535c7eb99925", "release", "host"],
  ["Tattoo Guardian", "Fly Free", "10db3d00aff41e", "release", "ward"],
  ["Thorn Guardian", "Fly Free", "162cbcd9d3bf16", "release", "ward"],
];

describe("the slice of real pf2e 8.7.2 items", () => {
  it("holds the nine reviewed items with hashes that are the hash of their own text (the plan's pins)", () => {
    for (const [actor, name, hash] of SIX) expect(descriptionHash(itemOf(actor, name).system.description.value), `${actor} ${name}`).toBe(hash);
    for (const [actor, hash] of [["Chakanaj", "1cc2f8205abf64"], ["Tattoo Guardian", "183b1f81b195c0"], ["Thorn Guardian", "1393f531e5c7a7"]]) {
      expect(descriptionHash(itemOf(actor, "Retaliate").system.description.value), actor).toBe(hash);
    }
    for (const a of slice.actors) for (const i of a.items.filter((x) => x.descriptionHash)) expect(descriptionHash(i.system.description.value), `${a.name} ${i.name}`).toBe(i.descriptionHash);
  });
});

describe("the live pack", () => {
  it("every pack item named Bond with Host/Ward, Peel Away or Fly Free is one of the six reviewed texts (a text this table misses would be unmatched)", () => {
    const root = process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`;
    const found = [];
    const walk = (dir) => {
      for (const name of readdirSync(dir)) {
        const p = `${dir}/${name}`;
        if (statSync(p).isDirectory()) walk(p);
        else if (name.endsWith(".json")) {
          const text = readFileSync(p, "utf8");
          if (!/"name": "(Bond with Host|Bond with Ward|Peel Away|Fly Free)"/.test(text)) continue;
          const actor = JSON.parse(text);
          for (const i of actor.items ?? []) if (["Bond with Host", "Bond with Ward", "Peel Away", "Fly Free"].includes(i.name)) found.push(`${actor.name}|${i.name}|${descriptionHash(i.system.description.value)}`);
        }
      }
    };
    walk(root);
    expect(found.sort()).toEqual(SIX.map(([a, n, h]) => `${a}|${n}|${h}`).sort());
  });
});

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator, with exactly the six entries", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries.map((e) => [e.name, e.descriptionHash, e.ability, e.kind, e.cost])).toEqual(SIX.map(([, n, h, a, k]) => [n, h, a, k, 1]));
    for (const e of entries) expect(e.reviewer.length).toBeGreaterThan(20);
  });
  it("each item text is one action with concentrate and move, as its entry says", () => {
    for (const [actor, name] of SIX) {
      const i = itemOf(actor, name);
      expect([i.system.actions.value, [...i.system.traits.value].sort()], `${actor} ${name}`).toEqual([1, ["concentrate", "move"]]);
    }
  });
});

describe("bondEntryFor", () => {
  it("matches each of the six real items to its entry", () => {
    for (const [actor, name, hash, ability, kind] of SIX) {
      const entry = bondEntryFor(plain(actor, name), entries);
      expect(entry, `${actor} ${name}`).toMatchObject({ descriptionHash: hash, ability, kind, name });
    }
  });
  it("is null for a changed text, another ability's name, Interpose and Retaliate (not in this table), an empty table or no item", () => {
    expect(bondEntryFor(withText(plain("Chakanaj", "Bond with Host"), (t) => t.replace("willing creature", "friendly creature")), entries)).toBeNull();
    expect(bondEntryFor(withText(plain("Tattoo Guardian", "Fly Free"), (t) => `${t}<p>Extra.</p>`), entries)).toBeNull();
    expect(bondEntryFor({ ...plain("Chakanaj", "Peel Away"), name: "Peel Off" }, entries)).toBeNull();
    expect(bondEntryFor(plain("Chakanaj", "Interpose"), entries)).toBeNull();
    expect(bondEntryFor(plain("Chakanaj", "Retaliate"), entries)).toBeNull();
    expect(bondEntryFor(plain("Chakanaj", "Peel Away"), [])).toBeNull();
    expect(bondEntryFor(null, entries)).toBeNull();
  });
});

describe("validateBondTable", () => {
  const good = entries[0];
  const bad = (patch) => validateBondTable({ version: 1, entries: [{ ...good, ...patch }] });
  it("accepts the shipped entries and drops a bad field, a duplicate and a non-object while keeping the rest", () => {
    expect(validateBondTable({ version: 1, entries })).toEqual({ entries, problems: [] });
    for (const patch of [{ ability: "unbond" }, { kind: "guest" }, { cost: 2 }, { cost: "1" }, { descriptionHash: "xyz" }, { name: "" }, { reviewer: "" }]) {
      const r = bad(patch);
      expect(r.entries, JSON.stringify(patch)).toEqual([]);
      expect(r.problems).toHaveLength(1);
    }
    const r = validateBondTable({ version: 1, entries: [good, good, 5, entries[1]] });
    expect(r.entries.map((e) => e.name)).toEqual([good.name, entries[1].name]);
    expect(r.problems).toHaveLength(2);
    expect(validateBondTable(null).entries).toEqual([]);
    expect(validateBondTable({ entries: "x" }).problems).toHaveLength(1);
  });
});

describe("the table cache and loader", () => {
  it("is empty until loaded; setBondTable replaces it", () => {
    expect(getBondTable()).toEqual([]);
    setBondTable(entries);
    expect(getBondTable()).toBe(entries);
  });
  it("loadBondTable fetches and validates the shipped file, and yields no entries (never rejects) when the fetch fails", async () => {
    const real = globalThis.fetch;
    try {
      globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => raw }));
      expect((await loadBondTable()).map((e) => e.name)).toEqual(entries.map((e) => e.name));
      expect(globalThis.fetch).toHaveBeenCalledWith("modules/pf2e-dungeon-crawl/data/npc-bond-abilities.json");
      setBondTable(null);
      globalThis.fetch = vi.fn(async () => ({ ok: false, status: 404 }));
      vi.spyOn(console, "error").mockImplementation(() => {});
      expect(await loadBondTable()).toEqual([]);
      expect(getBondTable()).toEqual([]);
    } finally {
      globalThis.fetch = real;
      vi.restoreAllMocks();
    }
  });
});

// ---- candidates -------------------------------------------------------------------------------------------------

/** A live-shaped combat: scene.tokens is a Collection-like (get + iterator), flags are plain objects behind getFlag. */
function world({ guardian = "Chakanaj", record = null, others = [] } = {}) {
  const tokens = new Map();
  const mkToken = (id, gx, gy, { disposition = -1, hidden = false, size = 1 } = {}) => {
    const t = { id, x: gx * GRID, y: gy * GRID, width: size, height: size, disposition, hidden, elevation: 0 };
    tokens.set(id, t);
    return t;
  };
  const scene = { id: "scene1", grid: { size: GRID, distance: 5 }, tokens: { get: (id) => tokens.get(id), [Symbol.iterator]: () => tokens.values(), contents: [...tokens.values()] } };
  const gActor = { id: "g-actor", name: guardian, type: "npc", flags: {}, getFlag: (m, k) => (m === MODULE ? gActor.flags[k] : undefined), unsetFlag: vi.fn(async () => {}) };
  if (record) gActor.flags.bond = record;
  const gToken = mkToken("t-g", 5, 5);
  const g = { id: "g", name: guardian, isDefeated: false, actor: gActor, token: gToken };
  const list = [g];
  for (const o of others) {
    const actor = { id: `${o.id}-actor`, name: o.id, type: o.type ?? "npc", flags: { ...(o.flags ?? {}) }, getFlag: (m, k) => (m === MODULE ? actor.flags[k] : undefined) };
    const token = mkToken(`t-${o.id}`, o.gx, o.gy, { disposition: o.disposition ?? -1, hidden: o.hidden });
    list.push({ id: o.id, name: o.id, isDefeated: o.defeated ?? false, actor, token });
  }
  scene.tokens.contents = [...tokens.values()];
  const combat = { id: "c1", round: 1, scene, combatants: Object.assign(list, { get: (id) => list.find((c) => c.id === id) }), getFlag: () => undefined };
  return { combat, g, scene, tokens, list };
}
const entryFor = (actor, name) => bondEntryFor(plain(actor, name), entries);
const bondDeps = {};
const run = (w, name, deps = bondDeps, actor = w.g.actor.name) => bondCandidates({ combat: w.combat, combatant: w.g, item: plain(actor, name), entry: entryFor(actor, name), deps });

describe("Bond with Host / Ward candidates", () => {
  it("offers one candidate per adjacent willing ally, never a non-adjacent one, a foe, a defeated one or itself", () => {
    const w = world({ others: [
      { id: "near", gx: 6, gy: 5, disposition: -1 },
      { id: "diag", gx: 4, gy: 4, disposition: -1 },
      { id: "far", gx: 8, gy: 5, disposition: -1 },
      { id: "foe", gx: 5, gy: 6, disposition: 1 },
      { id: "dead", gx: 5, gy: 4, disposition: -1, defeated: true },
    ] });
    const found = run(w, "Bond with Host");
    expect(found.map((c) => c.targetId).sort()).toEqual(["diag", "near"]);
    expect(found[0]).toMatchObject({ family: "bond", cost: 1, name: "Bond with Host", itemId: plain("Chakanaj", "Bond with Host").id });
    expect(found[0].summary).toMatch(/host/i);
    expect(found[0].affectedIds).toEqual([found[0].targetId]);
  });
  it("is not offered when the guardian already has a bond record, bonded or free", () => {
    for (const state of ["bonded", "free"]) {
      const w = world({ record: { hostTokenId: "t-near", state }, others: [{ id: "near", gx: 6, gy: 5 }, { id: "other", gx: 4, gy: 5 }] });
      expect(run(w, "Bond with Host"), state).toEqual([]);
    }
  });
  it("a record whose host token is gone reads as no bond (the live cleanup), so Bond is offered again", () => {
    const w = world({ record: { hostTokenId: "t-missing", state: "bonded" }, others: [{ id: "near", gx: 6, gy: 5 }] });
    expect(run(w, "Bond with Host")).toHaveLength(1);
    expect(w.g.actor.unsetFlag).toHaveBeenCalled();
  });
  it("a player character is offered only when its guardianWard flag holds this guardian's token id", () => {
    const pcAt = (flags) => world({ guardian: "Tattoo Guardian", others: [{ id: "pc", gx: 6, gy: 5, disposition: 1, type: "character", flags }] });
    expect(run(pcAt({}), "Bond with Ward")).toEqual([]);
    expect(run(pcAt({ guardianWard: "t-other" }), "Bond with Ward")).toEqual([]);
    expect(run(pcAt({ guardianWard: "t-g" }), "Bond with Ward").map((c) => c.targetId)).toEqual(["pc"]);
  });
  it("an unmarked player character is never offered even when it is on the guardian's side", () => {
    const w = world({ guardian: "Tattoo Guardian", others: [{ id: "pc", gx: 6, gy: 5, disposition: -1, type: "character" }] });
    expect(run(w, "Bond with Ward")).toEqual([]);
  });
  it("another guardian already bonded (hidden on its host) is not a legal host", () => {
    const w = world({ others: [{ id: "other", gx: 6, gy: 5, flags: { bond: { hostTokenId: "t-x", state: "bonded" } } }, { id: "x", gx: 6, gy: 5 }] });
    const found = run(w, "Bond with Host");
    expect(found.map((c) => c.targetId)).toEqual(["x"]);
  });
  it("uses injected adjacency, ally and marker tests when given (the dungeon-combat seam)", () => {
    const w = world({ others: [{ id: "near", gx: 6, gy: 5 }] });
    expect(run(w, "Bond with Host", { adjacent: () => false })).toEqual([]);
    expect(run(w, "Bond with Host", { isAlly: () => false })).toEqual([]);
    expect(run(w, "Bond with Host", { adjacent: () => true, isAlly: () => true }).map((c) => c.targetId)).toEqual(["near"]);
    const dead = world({ others: [{ id: "dead", gx: 6, gy: 5, defeated: true }] });
    expect(run(dead, "Bond with Host", { isAlly: () => true })).toEqual([]);
  });
});

describe("Peel Away / Fly Free candidates", () => {
  it.each([["Chakanaj", "Peel Away"], ["Tattoo Guardian", "Fly Free"], ["Thorn Guardian", "Fly Free"]])("%s: %s is offered only while bonded", (actor, name) => {
    const others = [{ id: "host", gx: 5, gy: 5 }];
    const bonded = run(world({ guardian: actor, record: { hostTokenId: "t-host", state: "bonded" }, others }), name);
    expect(bonded).toHaveLength(1);
    expect(bonded[0]).toMatchObject({ family: "release", cost: 1, name, targetId: null });
    expect(run(world({ guardian: actor, record: { hostTokenId: "t-host", state: "free" }, others }), name), "free").toEqual([]);
    expect(run(world({ guardian: actor, others }), name), "unbonded").toEqual([]);
  });
});
