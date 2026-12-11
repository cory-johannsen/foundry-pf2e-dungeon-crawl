// #1785: resolveBaseSave reads the base-branch save (type, DC, roll options) from a sibling aura item.
import { describe, it, expect } from "vitest";
import { resolveBaseSave } from "../scripts/npc-aura-linked-abilities.mjs";

// A minimal stand-in for npc-ability-parse.mjs's private parseCheck (the real parser runs in
// dungeon-combat-aura-linked-focused-gaze.test.mjs).
function parseCheck(params) {
  const out = { type: null, dc: null, basic: false, traits: [], overrideTraits: false, options: [] };
  params.split("|").forEach((part, i) => {
    const colon = part.indexOf(":");
    const key = colon < 0 ? part : part.slice(0, colon);
    const value = colon < 0 ? "" : part.slice(colon + 1);
    if (i === 0 && colon < 0) out.type = part;
    else if (key === "dc") out.dc = /^\d+$/.test(value) ? Number(value) : null;
    else if (key === "basic") out.basic = true;
    else if (key === "options") out.options.push(...value.split(","));
  });
  return out;
}
const SPEC = { siblingName: "paralyzing gaze", type: "fortitude" };
const sib = (name, html) => ({ name, system: { description: { value: html } } });
const AURA = sib("Paralyzing Gaze", "<p>30 feet.</p><p>A non-demon creature must attempt a @Check[fortitude|dc:35|options:area-effect,inflicts:slowed,inflicts:paralyzed] save.</p>");
const resolve = (siblings, spec = SPEC) => resolveBaseSave(spec, siblings, { parseCheck, item: { name: "Focused Gaze" } });

describe("resolveBaseSave (#1785)", () => {
  it("reads the type and DC from the sibling aura and drops the area-effect option", () => {
    expect(resolve([AURA])).toEqual({ type: "fortitude", dc: 35, options: ["inflicts:slowed", "inflicts:paralyzed"] });
  });
  it("matches the sibling name case-insensitively", () => {
    expect(resolve([sib("PARALYZING GAZE", AURA.system.description.value)])?.dc).toBe(35);
  });
  it("is null when the sibling is missing", () => {
    expect(resolve([sib("Other", AURA.system.description.value)])).toBeNull();
    expect(resolve([])).toBeNull();
    expect(resolve(null)).toBeNull();
  });
  it("is null when the sibling has no inline check or no DC", () => {
    expect(resolve([sib("Paralyzing Gaze", "<p>30 feet.</p>")])).toBeNull();
    expect(resolve([sib("Paralyzing Gaze", "@Check[fortitude]")])).toBeNull();
  });
  it("is null when the sibling's save is not the expected type, or is a basic save", () => {
    expect(resolve([sib("Paralyzing Gaze", "@Check[will|dc:35]")])).toBeNull();
    expect(resolve([sib("Paralyzing Gaze", "@Check[fortitude|dc:35|basic]")])).toBeNull();
  });
  it("is null with no spec", () => {
    expect(resolve([AURA], null)).toBeNull();
    expect(resolve([AURA], {})).toBeNull();
  });
  it("never takes the ability itself as its sibling", () => {
    const self = sib("Paralyzing Gaze", AURA.system.description.value);
    expect(resolveBaseSave(SPEC, [self], { parseCheck, item: self })).toBeNull();
  });
});
