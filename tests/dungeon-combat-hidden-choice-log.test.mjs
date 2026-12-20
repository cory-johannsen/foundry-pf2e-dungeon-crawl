// #3147: the vocabulary build logs a feat hidden for its effect's choice, once per actor; allowlisted feats are offered, not logged.
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { computeSelfEffectVocabularyEntries } from "../scripts/dungeon-combat.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";

// Real Hunt Runelord effect rules (pf2e feat-effects), under a feat slug that is NOT on the allowlist.
const real = JSON.parse(readFileSync(new URL("./fixtures/choice-granted-effects-real.json", import.meta.url), "utf8"));
const UUID = "Compendium.pf2e.feat-effects.Item.Effect: Choice";
const effectDoc = () => ({ slug: "effect-choice", system: structuredClone(real.intensifiedElementStance.system) });
const feat = (slug, name) => ({
  id: `${slug}-id`, uuid: `Actor.a.Item.${slug}-id`, slug, name, type: "feat",
  system: { actionType: { value: "action" }, actions: { value: 1 }, selfEffect: { uuid: UUID }, frequency: null, traits: { value: ["stance"] }, rules: [] },
  flags: { pf2e: { rulesSelections: {} } },
});
const actor = (id, feats) => ({ id, name: `Actor ${id}`, type: "character", getRollOptions: () => [], items: [], conditions: [], itemTypes: { action: [], feat: feats, effect: [] } });

let debug;
beforeEach(() => {
  installGlobals();
  globalThis.fromUuid = vi.fn(async (u) => (u === UUID ? effectDoc() : null));
  debug = vi.spyOn(console, "debug").mockImplementation(() => {});
});
afterEach(() => debug.mockRestore());

describe("computeSelfEffectVocabularyEntries logs feats hidden for a choice (#3147)", () => {
  it("a non-allowlisted choice stance is hidden and named once per actor", async () => {
    const a = actor("hcl-1", [feat("unlisted-stance", "Unlisted Stance")]);
    expect(await computeSelfEffectVocabularyEntries(a, 3)).toEqual([]);
    expect(await computeSelfEffectVocabularyEntries(a, 3)).toEqual([]);
    const lines = debug.mock.calls.map((c) => c[0]).filter((m) => String(m).startsWith("#3147"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("Actor hcl-1 has Unlisted Stance hidden from the AI");
  });
  it("an allowlisted feat takes the choice path and is not logged", async () => {
    await computeSelfEffectVocabularyEntries(actor("hcl-2", [feat("intensified-element-stance", "Intensified Element Stance")]), 3);
    expect(debug.mock.calls.filter((c) => String(c[0]).startsWith("#3147"))).toEqual([]);
  });
});
