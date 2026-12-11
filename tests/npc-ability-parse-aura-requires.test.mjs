import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { parseSaveAbility } from "../scripts/npc-ability-parse.mjs";
import { resolveSiblingCheck } from "../scripts/npc-aura-linked-abilities.mjs";

// #1795: a requirement-gated Focus Gaze whose sibling aura's save is BASIC. The real Anguished Flame items
// (fixture); the entry under test is injected through `auraEntries` so this file does not depend on Task 3.
const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/anguished-flame-items.json", import.meta.url), "utf8"));
const TEXT = [
  "The anguished fame fixes their fery eyes on a creature they can see within 30 feet. The target must immediately attempt a Fortitude save against the anguished fame's solar fare.",
  "If the creature was already Dazzled by solar fare before attempting its save, a failed save causes it to become Blinded until the end of its next turn.",
];
const entry = (over = {}) => ({
  name: "Focus Gaze",
  save: "fortitude",
  siblingSave: true,
  siblingBasic: true,
  siblingName: "solar flare",
  verifiedText: TEXT,
  creatures: ["Anguished Flame"],
  descriptor: {
    shape: { rangeFeet: 30 },
    targetFilter: { requiresSight: true },
    requires: { kind: "rollOption", option: "solar-flare" },
    degrees: { criticalSuccess: { none: true, conditions: [] }, success: { none: true, conditions: [] }, failure: { none: false, conditions: [], penalties: [], immuneSeconds: null, effects: [] }, criticalFailure: { none: false, conditions: [], penalties: [], immuneSeconds: null, effects: [] } },
  },
  ...over,
});
const focus = () => structuredClone(FIXTURE.focus);
const aura = () => structuredClone(FIXTURE.aura);
const parse = (over = {}, siblings = [aura()], item = focus()) => parseSaveAbility(item, { siblings, auraEntries: [entry(over)] });

describe("a requirement-gated Focus Gaze with a basic sibling save (#1795)", () => {
  it("parses automatic: the aura's DC 33, requires and the basic damage read from the sibling", () => {
    const d = parse();
    expect(d).toMatchObject({ mode: "auto", family: "auraLinked", save: "fortitude", dc: 33, requires: { kind: "rollOption", option: "solar-flare" }, basicDamage: { formula: "2d6", damageType: "fire" } });
    expect(d.reportReasons).toEqual([]);
  });
  it("the Requirements block is refused when the matched entry has no `requires`", () => {
    const plain = entry();
    delete plain.descriptor.requires;
    expect(parseSaveAbility(focus(), { siblings: [aura()], auraEntries: [plain] })).toBeNull();
  });
  it("is refused with no entry at all (a basic sibling and a Requirements block, nothing reviewed)", () => {
    expect(parseSaveAbility(focus(), { siblings: [aura()], auraEntries: [] })).toBeNull();
  });
  it("a corrected spelling ("fery" to "fiery") disables the entry until re-reviewed", () => {
    const changed = focus();
    changed.system.description.value = changed.system.description.value.replace("fery eyes", "fiery eyes");
    expect(parseSaveAbility(changed, { siblings: [aura()], auraEntries: [entry()] })).toBeNull();
  });
  it("is not offered when the sibling is missing, has no check, a different save, or no damage", () => {
    expect(parse({}, [])).toBeNull();
    const noCheck = aura();
    noCheck.system.description.value = "<p>30 feet.</p>";
    expect(parse({}, [noCheck])).toBeNull();
    const will = aura();
    will.system.description.value = will.system.description.value.replace("@Check[fortitude", "@Check[will");
    expect(parse({}, [will])).toBeNull();
    const noDamage = aura();
    noDamage.system.description.value = noDamage.system.description.value.replace(/@Damage\[[^\]]*\]\]?[^\s]*/, "some");
    expect(parse({}, [noDamage])).toBeNull();
  });
  it("an entry without siblingBasic still refuses a basic sibling", () => {
    expect(parse({ siblingBasic: false })).toBeNull();
  });
  it("no other basic check is accepted by this path (an inline basic save is still refused)", () => {
    const inline = focus();
    inline.system.description.value = "<p>Within 30 feet, @Check[fortitude|dc:20|basic] save.</p>";
    expect(parseSaveAbility(inline, { siblings: [aura()], auraEntries: [] })).toBeNull();
  });
});

describe("resolveSiblingCheck with siblingBasic (#1795)", () => {
  const parseCheck = (params) => {
    const out = { type: null, dc: null, basic: false, traits: [], overrideTraits: false, options: [] };
    params.split("|").forEach((part, i) => {
      const colon = part.indexOf(":");
      const key = colon < 0 ? part : part.slice(0, colon);
      const value = colon < 0 ? "" : part.slice(colon + 1);
      if (i === 0 && colon < 0) out.type = part;
      else if (key === "dc") out.dc = Number(value);
      else if (key === "basic") out.basic = true;
    });
    return out;
  };
  const item = { name: "Focus Gaze" };
  const text = TEXT.join(" ");
  it("returns the basic check and the sibling's first damage line", () => {
    const r = resolveSiblingCheck(item, text, [aura()], { parseCheck, entries: [entry()] });
    expect(r).toMatchObject({ ok: true, check: { type: "fortitude", dc: 33, basic: true }, damage: { formula: "2d6", damageType: "fire" } });
  });
  it("reports siblingNoDamage when the sibling has no readable damage", () => {
    const noDamage = aura();
    noDamage.system.description.value = noDamage.system.description.value.replace("@Damage[2d6[fire]|options:area-damage]", "damage");
    expect(resolveSiblingCheck(item, text, [noDamage], { parseCheck, entries: [entry()] })).toEqual({ ok: false, reason: "siblingNoDamage" });
  });
  it("still reports siblingBasic for an entry without the flag", () => {
    expect(resolveSiblingCheck(item, text, [aura()], { parseCheck, entries: [entry({ siblingBasic: false })] })).toEqual({ ok: false, reason: "siblingBasic" });
  });
  it("a non-basic sibling of a siblingBasic entry is unchanged (no damage field)", () => {
    const nb = aura();
    nb.system.description.value = nb.system.description.value.replace("|basic", "");
    const r = resolveSiblingCheck(item, text, [nb], { parseCheck, entries: [entry()] });
    expect(r.ok).toBe(true);
    expect(r.check.basic).toBe(false);
    expect(r).not.toHaveProperty("damage");
  });
});
