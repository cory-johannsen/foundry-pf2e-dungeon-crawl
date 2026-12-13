// #1788: sibling-save helpers of the aura-linked table.
import { describe, it, expect } from "vitest";
import {
  AURA_LINKED_ABILITIES,
  siblingNameFromText,
  findSiblingSaveEntry,
  resolveSiblingCheck,
} from "../scripts/npc-aura-linked-abilities.mjs";

// A minimal stand-in for npc-ability-parse.mjs's private parseCheck (the real
// parser is exercised in npc-ability-parse-sibling-save.test.mjs).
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

const ENTRY = { name: "Focus Gaze", save: "will", siblingSave: true, verifiedText: ["against feel the blades"] };
const item = { name: "Focus Gaze" };
const TEXT = "The target must immediately attempt a Will save against feel the blades. After attempting";
const sib = (name, html) => ({ name, system: { description: { value: html } } });
const resolve = (siblings, over = {}) =>
  resolveSiblingCheck(item, TEXT, siblings, { parseCheck, entries: [ENTRY], ...over });

describe("siblingNameFromText", () => {
  it("reads the phrase after 'save against'", () => {
    expect(siblingNameFromText(TEXT)).toBe("feel the blades");
  });
  it("keeps only the part after a possessive, lowercased", () => {
    expect(siblingNameFromText("a Will save against the bandersnatch's Confusing Gaze. After")).toBe("confusing gaze");
  });
  it("is null with no phrase", () => {
    expect(siblingNameFromText("The target is stunned.")).toBeNull();
  });
});

describe("findSiblingSaveEntry", () => {
  it("finds none among the entries with an inline @Check (the #1097/#1607 ones); #1773's eight, #1784's two Consume Death entries and #1795's Anguished Flame opt in", () => {
    const inline = AURA_LINKED_ABILITIES.filter((x) => ["Focus Gaze", "Focus Beauty", "Petrifying Gaze"].includes(x.name) && x.siblingSave !== true);
    expect(inline.length).toBeGreaterThanOrEqual(9);
    expect(AURA_LINKED_ABILITIES.filter((x) => x.siblingSave === true)).toHaveLength(11);
    for (const e of inline) {
      expect(e.siblingSave).not.toBe(true);
      expect(findSiblingSaveEntry({ name: e.name }, e.verifiedText.join(" "))).toBeNull();
    }
  });
  it("matches an opted-in entry on name and verified text", () => {
    expect(findSiblingSaveEntry(item, TEXT, [ENTRY])).toBe(ENTRY);
    expect(findSiblingSaveEntry(item, "against something else", [ENTRY])).toBeNull();
    expect(findSiblingSaveEntry({ name: "Other" }, TEXT, [ENTRY])).toBeNull();
  });
});

describe("resolveSiblingCheck", () => {
  const good = sib("Feel the Blades", "<p>@Check[will|dc:17|options:area-effect]</p>");

  it("takes the sibling's save type and DC only", () => {
    const r = resolve([good]);
    expect(r.ok).toBe(true);
    expect(r.check).toEqual({ type: "will", dc: 17, basic: false, traits: [], overrideTraits: false, options: [] });
  });
  it("matches the name case-insensitively and accepts any iterable", () => {
    expect(resolve(new Map([["a", good]]).values()).ok).toBe(true);
    expect(resolve([sib("FEEL THE BLADES", good.system.description.value)]).ok).toBe(true);
  });
  it("siblingName overrides the text", () => {
    const entry = { ...ENTRY, siblingName: "Solar Flare", verifiedText: ["against solar fare"] };
    const r = resolveSiblingCheck(item, "a Will save against solar fare. After", [sib("Solar Flare", "@Check[will|dc:30]")], { parseCheck, entries: [entry] });
    expect(r.ok).toBe(true);
    expect(r.check.dc).toBe(30);
  });
  it("uses the first same-named sibling that has an inline check", () => {
    const r = resolve([sib("Feel the Blades", "<p>no check</p>"), sib("Feel the Blades", "@Check[will|dc:21]"), sib("Feel the Blades", "@Check[will|dc:9]")]);
    expect(r.check.dc).toBe(21);
  });
  it.each([
    ["noEntry", [good], { entries: [] }],
    ["siblingNameUnreadable", [good], { entries: [{ ...ENTRY, verifiedText: [] }], text: "no phrase here" }],
    ["siblingMissing", [sib("Other", "@Check[will|dc:17]")], {}],
    ["siblingNoCheck", [sib("Feel the Blades", "<p>none</p>")], {}],
    ["siblingNoDc", [sib("Feel the Blades", "@Check[will]")], {}],
    ["siblingSaveMismatch", [sib("Feel the Blades", "@Check[fortitude|dc:17]")], {}],
    ["siblingBasic", [sib("Feel the Blades", "@Check[will|dc:17|basic]")], {}],
  ])("fails with %s", (reason, siblings, over) => {
    const r = resolveSiblingCheck(item, over.text ?? TEXT, siblings, { parseCheck, entries: over.entries ?? [ENTRY] });
    expect(r).toEqual({ ok: false, reason });
  });
});
