import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { validateProseEntry, matchProseEntry, descriptionHash } from "../scripts/npc-prose-table.mjs";
import { executeNpcProseCandidate } from "../scripts/npc-prose-execute.mjs";
import { currentForm, dropFormRestricted } from "../scripts/form-state.mjs";

// #1554: Sand Form (Mummy Prophet of Set, book-of-the-dead-bestiary, pf2e 8.7.2).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const table = load("data/npc-prose-abilities.json");
const audit = load("tests/fixtures/npc-transformation-audit.json");
const entry = table.find((e) => e.key === "sand-form|mummy-prophet-of-set");

// The real item text, verbatim from the pack.
const SAND_HTML = "<p><strong>Frequency</strong> once per day</p><hr /><p><strong>Effect</strong> The prophet loses their coherent from and becomes an animated pile of sand. While in this form, the prophet gains resistance 10 to physical damage and is immune to precision damage. They can't cast spells, activate items, or use actions that have the attack or manipulate trait. They gain a fly Speed of 40 feet and can slip through tiny cracks. This lasts for 5 minutes, and the prophet can Dismiss the effect.</p>";
const realItem = (html = SAND_HTML) => ({ id: "sf1", name: "Sand Form", type: "action", system: { actions: { value: 2 }, description: { value: html }, frequency: { value: 1, max: 1, per: "day" }, traits: { value: ["concentrate", "divine", "earth", "polymorph"] } }, toMessage: vi.fn(), update: vi.fn() });

describe("Sand Form entry (#1554)", () => {
  it("exists, validates, and matches the real item but not a one-word change", () => {
    expect(entry).toBeTruthy();
    expect(validateProseEntry(entry)).toEqual([]);
    expect(entry).toMatchObject({ name: "Sand Form", cost: 2, requirements: ["notInForm"] });
    expect(matchProseEntry(table, realItem()).entry?.key).toBe(entry.key);
    const changed = matchProseEntry(table, realItem(SAND_HTML.replace("5 minutes", "6 minutes")));
    expect(changed.entry).toBeNull();
    expect(changed.stale?.key).toBe(entry.key);
  });

  it("is a 5-minute form with fly 40, physical resistance 10, precision immunity, Dismiss 1 and all three restrictions", () => {
    const step = entry.steps[0];
    expect(step).toMatchObject({ op: "assumeForm", slug: "sand-form", durationSeconds: 300, dismissCost: 1 });
    expect([...step.restricts].sort()).toEqual(["activate-item", "cast-spell", "manipulate-action"]);
    expect(step.rules).toContainEqual({ key: "BaseSpeed", selector: "fly", value: 40 });
    expect(step.rules).toContainEqual({ key: "Resistance", type: "physical", value: 10 });
    expect(step.rules).toContainEqual({ key: "Immunity", type: ["precision"] });
    expect(entry.limitations.join(" ")).toMatch(/tiny cracks/);
  });

  it("executing it records the form and builds the effect with the rules", async () => {
    const store = {};
    const effects = new Map();
    const actor = {
      name: "Prophet", type: "npc", uuid: "Actor.p1", items: effects,
      getFlag: (_n, k) => store[k], setFlag: vi.fn(async (_n, k, v) => { store[k] = v; }), unsetFlag: vi.fn(async (_n, k) => { delete store[k]; }),
      deleteEmbeddedDocuments: vi.fn(async () => {}), hasCondition: () => false,
    };
    const combatant = { id: "c1", actor, token: { id: "t1" } };
    const combat = { round: 1, turn: 0, combatants: [combatant] };
    const item = realItem();
    const createTimedEffectFromRules = vi.fn(async (_c, _i, _t, rules, seconds, opts) => {
      const doc = { id: "fx1", uuid: "Actor.p1.Item.fx1", type: "effect", parent: actor, rules, seconds, opts };
      effects.set("fx1", doc);
      return doc;
    });
    const deps = { table, actorActionItems: () => [item], actionItemSlug: (i) => i.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), isAbilityRecharged: () => true, createTimedEffectFromRules, loadFormBase: vi.fn(), createLinkedEffect: vi.fn(), announce: vi.fn(), record: vi.fn() };
    const out = await executeNpcProseCandidate(combat, combatant, { itemId: "sf1", entryKey: entry.key, mode: "on" }, deps);
    expect(out).toMatchObject({ performed: true });
    const call = createTimedEffectFromRules.mock.calls[0];
    expect(call[3]).toContainEqual({ key: "Immunity", type: ["precision"] });
    expect(call[3]).toContainEqual({ key: "Resistance", type: "physical", value: 10 });
    expect(call[4]).toBe(300);
    expect(currentForm(actor)).toMatchObject({ slug: "sand-form", dismissCost: 1 });
    expect([...currentForm(actor).restricts].sort()).toEqual(["activate-item", "cast-spell", "manipulate-action"]);

    // In the form: spells and Strikes drop, moves and Dismiss remain.
    const cands = [
      { id: "s1", type: "cast", spellId: "sp1" }, { id: "k1", type: "strike", itemId: "w1", traits: ["attack"] },
      { id: "m1", type: "stride" }, { id: "d1", type: "npcSelf", mode: "dismiss" },
    ];
    expect(dropFormRestricted(cands, actor).map((c) => c.id)).toEqual(["m1", "d1"]);
  });

  it("the audit lists Sand Form as modeled and Cloud of Giggles as unsupported with its missing mechanics", () => {
    const sand = audit.groups.find((g) => g.name === "Sand Form");
    expect(sand).toMatchObject({ cls: "table-clean", reason: "named-entry", hash: entry.fixture.descriptionHash });
    const clouds = audit.groups.filter((g) => g.name === "Cloud of Giggles");
    expect(clouds.length).toBeGreaterThan(0);
    for (const c of clouds) {
      expect(c.cls).toBe("unsupported");
      expect(c.missing.join(" ")).toMatch(/shares? (its )?space/i);
      expect(c.missing.join(" ")).toMatch(/fly/i);
      expect(c.missing.join(" ")).toMatch(/giggles/i);
    }
  });
});
