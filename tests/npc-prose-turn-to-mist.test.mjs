import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { executeNpcProseCandidate } from "../scripts/npc-prose-execute.mjs";
import { validateProseEntry, descriptionHash } from "../scripts/npc-prose-table.mjs";
import { currentForm, dropFormRestricted, leaveForm } from "../scripts/form-state.mjs";

// #1556: the Turn to Mist entries lose fast healing and carry Vapor Form's restrictions.

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const table = load("data/npc-prose-abilities.json");
const schema = load("data/schema/npc-prose-abilities.schema.json");
const audit = load("tests/fixtures/npc-transformation-audit.json");
const ajvValidate = new Ajv({ allErrors: true, strict: false }).compile(schema);
const MODULE_ID = "pf2e-dungeon-crawl";
const mistEntries = table.filter((e) => e.key.startsWith("turn-to-mist|"));
const PINNED = { "turn-to-mist|vampire": "00aa5a56583c90", "turn-to-mist|lenore": "11b243c7c164be", "turn-to-mist|zinogyvaz": "0f71e0bf2429c5", "turn-to-mist|ezio-gaeta": "0c7bf7bf2999eb", "turn-to-mist|count-of-petals": "16dddd27ae5ebd" };
const FIVE = ["melee-attack", "ranged-attack", "cast-spell", "activate-item", "manipulate-action"];

describe("Turn to Mist table entries (#1556)", () => {
  it("are the five entries, each valid, hash-pinned and carrying suspends plus all five restrictions", () => {
    expect(mistEntries.map((e) => e.key).sort()).toEqual(Object.keys(PINNED).sort());
    for (const e of mistEntries) {
      expect(validateProseEntry(e), e.key).toEqual([]);
      expect(ajvValidate([e]), JSON.stringify(ajvValidate.errors)).toBe(true);
      expect(e.fixture.descriptionHash, e.key).toBe(PINNED[e.key]);
      const step = e.steps[0];
      expect(step.suspends, e.key).toEqual(["fast-healing"]);
      expect(step.restricts, e.key).toEqual(FIVE);
      expect(e.limitations, e.key).toHaveLength(1);
      expect(e.limitations[0], e.key).toMatch(/Dismiss/);
    }
  });

  it("the Count of Petals entry matches the vampire's steps, requirements, limitations and cost (#2082)", () => {
    const vamp = mistEntries.find((e) => e.key === "turn-to-mist|vampire");
    const count = mistEntries.find((e) => e.key === "turn-to-mist|count-of-petals");
    expect(count.steps).toEqual(vamp.steps);
    expect(count.requirements).toEqual(vamp.requirements);
    expect(count.limitations).toEqual(vamp.limitations);
    expect(count.cost).toBe(vamp.cost);
    expect(count.source).toBe("troubles-in-grayce-bestiary");
    expect(vamp.fixture.descriptionHash).toBe("00aa5a56583c90");
  });

  it("no other entry suspends anything", () => {
    const others = table.filter((e) => !e.key.startsWith("turn-to-mist|") && e.steps.some((s) => s.suspends));
    expect(others.map((e) => e.key)).toEqual([]);
  });

  it("the transformation audit lists each as a table-clean group (no fixture change needed)", () => {
    for (const e of mistEntries) {
      const g = audit.groups.find((x) => x.name === "Turn to Mist" && x.hash === e.fixture.descriptionHash);
      // #2082: the fixture lists the Count only after #1909 regenerates it
      if (!g && e.key === "turn-to-mist|count-of-petals") continue;
      expect(g?.cls, e.key).toBe("table-clean");
    }
  });
});

// The behaviour is driven by the table fields alone: a fifth entry (own key, own hash) that
// carries the same two fields behaves identically, with no code keyed on an entry key or hash.
const FIFTH_HTML = "<p>The count dissolves into a cloud of vapor.</p>";
const fifth = (() => {
  const vampire = structuredClone(mistEntries[0]);
  return { ...vampire, key: "turn-to-mist|synthetic-fifth", fixture: { name: "Turn to Mist", cost: 1, descriptionHash: descriptionHash(FIFTH_HTML) } };
})();
const VAPOR_SOURCE = { img: "v.webp", system: { description: { value: "<p>Vapor</p>" }, rules: [{ key: "BaseSpeed", selector: "fly", value: 10 }] } };

const rule = (extra = {}) => ({ key: "FastHealing", type: "fast-healing", value: 10, ...extra });
async function runEntry(entry, html) {
  const store = {};
  const items = new Map();
  const vamp = { id: "ft1", type: "feat", system: { rules: [rule()] }, flags: {}, update: vi.fn(async (d) => { if (d["system.rules"]) vamp.system.rules = d["system.rules"]; }) };
  items.set("ft1", vamp);
  const actor = {
    name: "Count", type: "npc", uuid: "Actor.c1", items,
    getFlag: (_n, k) => store[k], setFlag: async (_n, k, v) => { store[k] = v; }, unsetFlag: async (_n, k) => { delete store[k]; },
    deleteEmbeddedDocuments: async (_t, ids) => { for (const id of ids) items.delete(id); }, hasCondition: () => false,
  };
  const combatant = { id: "cb", actor, token: { id: "tk" } };
  const combat = { round: 1, turn: 0, combatants: [combatant] };
  const action = { id: "i1", name: "Turn to Mist", type: "action", system: { description: { value: html }, frequency: null, traits: { value: [] } }, toMessage: vi.fn(), update: vi.fn() };
  const deps = {
    table: [entry], actorActionItems: () => [action], actionItemSlug: () => "turn-to-mist", isAbilityRecharged: () => true,
    createTimedEffectFromRules: async (_c, _i, _t, rules) => { const doc = { id: "fx1", uuid: "Actor.c1.Item.fx1", type: "effect", parent: actor, rules }; items.set("fx1", doc); return doc; },
    loadFormBase: async () => VAPOR_SOURCE, createLinkedEffect: async () => true, announce: async () => {}, record: vi.fn(),
  };
  const out = await executeNpcProseCandidate(combat, combatant, { itemId: "i1", entryKey: entry.key, mode: "on" }, deps);
  return { out, actor, vamp, items };
}

describe("Turn to Mist behaviour comes from the table fields only (#1556)", () => {
  const htmlOf = (e) => (e === fifth ? FIFTH_HTML : "<p>The vampire turns into a cloud of vapor.</p>");
  for (const entry of [mistEntries[0], fifth]) {
    it(`${entry.key}: fast healing is ignored then restored; spells, activations and manipulate/attack actions drop; Dismiss and moves stay`, async () => {
      const html = htmlOf(entry);
      const entryForRun = entry === fifth ? entry : { ...entry, fixture: { ...entry.fixture, descriptionHash: descriptionHash(html) } };
      const { out, actor, vamp, items } = await runEntry(entryForRun, html);
      expect(out, entry.key).toMatchObject({ performed: true });
      expect(vamp.system.rules[0].ignored).toBe(true);
      expect(currentForm(actor).restricts).toEqual(FIVE);
      items.set("sp", { id: "sp", type: "spell", system: { traits: { value: [] } } });
      items.set("wand", { id: "wand", type: "equipment", system: { traits: { value: [] } } });
      items.set("grab", { id: "grab", type: "action", system: { traits: { value: ["manipulate"] } } });
      const cands = [
        { id: "c", type: "cast", spellId: "sp" }, { id: "w", type: "npcAbility", itemId: "wand" }, { id: "g", type: "npcAbility", itemId: "grab" },
        { id: "s", type: "strike", actionSlug: "claw" }, { id: "m", type: "stride" }, { id: "d", type: "npcSelf", mode: "dismiss", itemId: "i1" },
      ];
      expect(dropFormRestricted(cands, actor).map((c) => c.id)).toEqual(["m", "d"]);
      await leaveForm(actor);
      expect(vamp.system.rules[0].ignored).toBe(false);
      expect(vamp.flags?.[MODULE_ID]?.suspendedBy).toBeUndefined();
    });
  }
});
