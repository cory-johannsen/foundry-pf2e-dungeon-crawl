import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { validateProseEntry, matchProseEntry, descriptionHash } from "../scripts/npc-prose-table.mjs";
import { executeNpcProseCandidate } from "../scripts/npc-prose-execute.mjs";
import { buildNpcProseVocabulary } from "../scripts/npc-prose-abilities.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #1931: Darius's Metabolize Mutagen, checked against the real 8.7.2 item and Effect: Active Mutagen.
const data = checkPf2eDataDir();
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const table = load("data/npc-prose-abilities.json");
const ajvValidate = new Ajv({ allErrors: true, strict: false }).compile(load("data/schema/npc-prose-abilities.schema.json"));
const entry = table.find((e) => e.key === "metabolize-mutagen|darius");
const REAL_FILE = "one-shot-bestiary/a-fistful-of-flowers/darius.json";

describe("Darius Metabolize Mutagen entry (#1931)", () => {
  it("validates under both validators; requires the active mutagen; heals 2d6 then ends it; no Dismiss", () => {
    expect(entry).toBeTruthy();
    expect(validateProseEntry(entry)).toEqual([]);
    expect(ajvValidate([entry]), JSON.stringify(ajvValidate.errors)).toBe(true);
    expect(entry).toMatchObject({ cost: 1, requirements: ["hasEffect:effect-active-mutagen"] });
    expect(entry.steps).toEqual([{ op: "heal", target: "self", formula: "2d6" }, { op: "endEffect", target: "self", slug: "effect-active-mutagen" }]);
    expect(entry.steps.some((s) => s.op === "assumeForm")).toBe(false);
  });

  it("states that the stealthy-party case is not modeled", () => {
    expect(entry.limitations.join(" ")).toMatch(/stealthy party/);
  });

  it("with Darius's active mutagen: offered, heals, the effect ends, a second use is not offered and there is no Dismiss", async () => {
    const effects = new Map([["mut", { id: "mut", type: "effect", slug: "effect-active-mutagen" }]]);
    const actor = {
      name: "Darius", type: "npc", uuid: "Actor.d", items: effects, system: { attributes: { hp: { value: 20, max: 60 } } },
      getFlag: () => undefined, setFlag: async () => {}, unsetFlag: async () => {},
      deleteEmbeddedDocuments: async (_t, ids) => { for (const id of ids) effects.delete(id); }, hasCondition: () => false,
    };
    const item = { id: "i1", name: "Metabolize Mutagen", system: { description: { value: "x" }, frequency: null }, toMessage: vi.fn(), update: vi.fn() };
    const combatant = { id: "c", actor, token: { id: "t" } };
    const combat = { round: 1, combatants: [combatant] };
    const deps = {
      table: [{ ...entry, fixture: { ...entry.fixture, descriptionHash: descriptionHash("x") } }],
      actorActionItems: () => [item], actionItemSlug: () => "metabolize-mutagen", isAbilityRecharged: () => true,
      rollTotal: vi.fn(async () => 9), healActor: vi.fn(async () => {}), announce: async () => {}, record: () => {},
    };
    expect(buildNpcProseVocabulary(combat, combatant, 3, deps)).toHaveLength(1);
    const out = await executeNpcProseCandidate(combat, combatant, { itemId: "i1", entryKey: entry.key, mode: "on" }, deps);
    expect(out).toMatchObject({ performed: true, tone: "success" });
    expect(deps.healActor).toHaveBeenCalledWith(combatant, 9);
    expect(effects.size).toBe(0);
    expect(buildNpcProseVocabulary(combat, combatant, 3, deps)).toEqual([]);
  });

  it.skipIf(data.missing)("matches the real item by hash; ending the real Effect: Active Mutagen removes exactly jaws, claw, Athletics +2, AC -1, Reflex -2 (the text's changes)", () => {
    requirePf2eDataDir();
    const darius = JSON.parse(readFileSync(`${data.packsDir}/${REAL_FILE}`, "utf8"));
    const real = darius.items.find((i) => i.name === "Metabolize Mutagen");
    expect(descriptionHash(real.system.description.value)).toBe(entry.fixture.descriptionHash);
    expect(matchProseEntry(table, real).entry?.key).toBe(entry.key);
    expect(real.system.description.value).toMatch(/2d6\[healing\]/);
    const mutagen = darius.items.find((i) => i.name === "Effect: Active Mutagen");
    expect(mutagen.system.slug).toBe("effect-active-mutagen");
    const rules = mutagen.system.rules;
    expect(rules.filter((r) => r.key === "Strike").map((r) => r.slug)).toEqual(["jaws", "claw"]);
    const flat = Object.fromEntries(rules.filter((r) => r.key === "FlatModifier").map((r) => [r.selector, r.value]));
    // Ending the effect reverses each: Athletics -2 (its +2 goes), AC +1 (its -1 goes), Reflex +2 (its -2 goes).
    expect(flat).toEqual({ athletics: 2, ac: -1, reflex: -2 });
    expect(rules).toHaveLength(5);
    expect(darius.items.filter((i) => i.type === "melee").map((i) => i.name)).toEqual(["Wax Stirring Stick"]);
  });
});
