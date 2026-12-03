import { describe, it, expect, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { reactionItemsFor } from "../scripts/npc-reactions.mjs";
import { isReactionActor } from "../scripts/dungeon-combat.mjs";

// #1031: derived character reaction defs in the registry, behind the four
// per-group world settings.
const samples = JSON.parse(readFileSync(new URL("./fixtures/character-reaction-samples.json", import.meta.url), "utf8"));
const feat = (key, id) => ({ ...samples[key], id });
const character = (items, type = "character") => ({ id: "pc", type, items, itemTypes: { effect: [{ slug: "effect-rage" }] } });

let settings = {};
function stubSettings(values) {
  settings = values;
  globalThis.game = { settings: { get: (_m, key) => (key in settings ? settings[key] : true) } };
}
afterEach(() => {
  delete globalThis.game;
});

describe("reactionItemsFor: character-derived defs", () => {
  it("includes derived defs for an offered class and ancestry reaction", () => {
    stubSettings({});
    const ids = reactionItemsFor(character([feat("furiousVengeance", "f1"), feat("leshySuperstition", "l1")])).map((r) => r.def.id);
    expect(ids).toEqual(["character-derived-f1", "character-derived-l1"]);
  });

  it("excludes a group the world setting disables, per call", () => {
    const actor = character([feat("furiousVengeance", "f1"), feat("leshySuperstition", "l1")]);
    stubSettings({ characterReactionsClass: false });
    expect(reactionItemsFor(actor).map((r) => r.def.id)).toEqual(["character-derived-l1"]);
    stubSettings({ characterReactionsAncestry: false });
    expect(reactionItemsFor(actor).map((r) => r.def.id)).toEqual(["character-derived-f1"]);
    stubSettings({});
    expect(reactionItemsFor(actor)).toHaveLength(2);
  });

  it("defaults every group on when settings are unreadable", () => {
    globalThis.game = { settings: { get: () => { throw new Error("not registered"); } } };
    expect(reactionItemsFor(character([feat("leshySuperstition", "l1")]))).toHaveLength(1);
  });

  it("gives an NPC actor none of the character-derived defs", () => {
    stubSettings({});
    const npc = { ...character([feat("furiousVengeance", "f1")], "npc") };
    expect(reactionItemsFor(npc)).toEqual([]);
  });

  it("does not reach a human-controlled character through the collector's gate", () => {
    stubSettings({});
    const human = { getFlag: () => false };
    const ai = { getFlag: (_m, k) => k === "agentControlled" };
    expect(isReactionActor(human)).toBe(false);
    expect(isReactionActor(ai)).toBe(true);
  });

  it("registers a curated #962 reaction exactly once", () => {
    stubSettings({});
    const retributive = { id: "r1", type: "feat", name: "Retributive Strike", system: { category: "class", traits: { value: ["champion"] }, actionType: { value: "reaction" }, description: { value: "" } } };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const found = reactionItemsFor(character([retributive]));
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
    expect(found).toHaveLength(1);
    expect(found[0].def.id).toBe("retributive-strike");
    expect(found.some((f) => f.def.characterDerived)).toBe(false);
  });
});

describe("settings registration and localization", () => {
  const keys = ["characterReactionsClass", "characterReactionsAncestry", "characterReactionsArchetype", "characterReactionsGeneralSkill"];
  it("registers all four settings in module.mjs", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    for (const key of keys) expect(src).toContain(`"${key}"`);
  });
  it("has the eight localization keys", () => {
    const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    for (const group of ["Class", "Ancestry", "Archetype", "GeneralSkill"]) {
      for (const part of ["Name", "Hint"]) expect(lang[`PF2EDC.Settings.CharacterReactions.${group}.${part}`], `${group}.${part}`).toBeTruthy();
    }
  });
});
