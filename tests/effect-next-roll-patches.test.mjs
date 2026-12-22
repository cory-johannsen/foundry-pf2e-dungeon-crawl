// #3356: the next-roll patch table. Fixtures: the real pf2e 8.7.2 pack effect (read from ~/pf2e-data, skipped when absent) and a live-shaped created-item
// source (item.toObject(): system.rules an Array of rule objects, system.slug set live, the description under system.description.value).
import { describe, it, expect, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateNextRollPatchTable, patchEffectSource, setNextRollPatchTable, getNextRollPatchTable, NOT_COVERED } from "../scripts/effect-next-roll-patches.mjs";

const pf2e = checkPf2eDataDir();
const shipped = JSON.parse(readFileSync(new URL("../data/effect-next-roll-patches.json", import.meta.url), "utf8"));
const { entries, problems } = validateNextRollPatchTable(shipped);
const packEffect = () => JSON.parse(readFileSync(join(pf2e.packsDir, "bestiary-effects/effect-obvious-flattery.json"), "utf8"));
const liveSource = (over = {}) => ({
  name: "Effect: Obvious Flattery",
  type: "effect",
  system: { slug: "effect-obvious-flattery", description: { value: "<p>You gain a +1 circumstance bonus to AC against the triggering attack.</p>" }, rules: [{ key: "FlatModifier", selector: ["saving-throw"], type: "circumstance", value: 1 }], duration: { expiry: "turn-end", sustained: false, unit: "rounds", value: 1 } },
  ...over,
});
afterEach(() => setNextRollPatchTable(null));

describe("the shipped table", () => {
  it("validates with no problems and holds the Obvious Flattery row", () => {
    expect(problems).toEqual([]);
    expect(entries.map((e) => e.effectSlug)).toEqual(["effect-obvious-flattery"]);
    expect(entries[0].addRemoveAfterRoll).toEqual([0]);
  });
  it.skipIf(pf2e.missing)("its hash is the real pack effect's description, and the patch lands on the real pack effect's FlatModifier", () => {
    const eff = packEffect();
    expect(descriptionHash(eff.system.description.value)).toBe(entries[0].descriptionHash);
    const out = patchEffectSource({ ...eff, system: { ...eff.system, slug: "effect-obvious-flattery" } }, entries);
    expect(out.system.rules).toEqual([{ ...eff.system.rules[0], removeAfterRoll: true }]);
    expect(out.system.duration).toEqual(eff.system.duration); // the 1-round turn-end duration is kept
  });
});

describe("patchEffectSource", () => {
  it("adds removeAfterRoll to the listed rule only, without mutating the input", () => {
    const src = liveSource();
    src.system.rules.push({ key: "FlatModifier", selector: "ac", value: 2 });
    const before = structuredClone(src);
    const out = patchEffectSource(src, entries);
    expect(out.system.rules[0].removeAfterRoll).toBe(true);
    expect(out.system.rules[1]).toEqual({ key: "FlatModifier", selector: "ac", value: 2 });
    expect(src).toEqual(before);
  });
  it("matches by the name's slug when the source has no system.slug (the compendium shape)", () => {
    const src = liveSource();
    delete src.system.slug;
    expect(patchEffectSource(src, entries).system.rules[0].removeAfterRoll).toBe(true);
  });
  it("a changed description, another slug, or an empty table leaves the source unchanged", () => {
    const changed = liveSource();
    changed.system.description.value = "<p>Different.</p>";
    expect(patchEffectSource(changed, entries)).toBe(changed);
    const other = liveSource({ name: "Effect: Something Else" });
    other.system.slug = "effect-something-else";
    expect(patchEffectSource(other, entries)).toBe(other);
    const src = liveSource();
    expect(patchEffectSource(src, [])).toBe(src);
    expect(patchEffectSource(src, undefined)).toBe(src); // the cache is empty before the load
  });
  it("an index out of range or a rule that cannot carry the flag leaves the whole source unchanged", () => {
    const e = (idx) => [{ ...entries[0], addRemoveAfterRoll: idx }];
    const src = liveSource();
    expect(patchEffectSource(src, e([3]))).toBe(src);
    expect(patchEffectSource(src, e([0, 1]))).toBe(src);
    const grant = liveSource();
    grant.system.rules = [{ key: "GrantItem", uuid: "x" }];
    expect(patchEffectSource(grant, entries)).toBe(grant);
  });
  it("reads the cached table by default; garbage in never throws", () => {
    setNextRollPatchTable(entries);
    expect(getNextRollPatchTable()).toBe(entries);
    expect(patchEffectSource(liveSource()).system.rules[0].removeAfterRoll).toBe(true);
    expect(patchEffectSource(null, entries)).toBeNull();
    expect(patchEffectSource({ system: { rules: "x" } }, entries)).toEqual({ system: { rules: "x" } });
  });
});

describe("validateNextRollPatchTable", () => {
  const row = { ...entries[0] };
  it("drops a bad row with a problem and keeps the rest", () => {
    const r = validateNextRollPatchTable({ entries: [row, { ...row, descriptionHash: "xyz" }, { ...row, addRemoveAfterRoll: [] }, { ...row, addRemoveAfterRoll: [0, 0] }, { ...row, extra: 1 }, { ...row, effectSlug: "obvious" }, { ...row, reviewer: "" }, row] });
    expect(r.entries).toHaveLength(1);
    expect(r.problems.length).toBe(7);
  });
  it("rejects a non-table", () => {
    expect(validateNextRollPatchTable(null).problems).not.toEqual([]);
    expect(validateNextRollPatchTable({}).entries).toEqual([]);
  });
});

describe("NOT_COVERED (the audit of next-roll effects this table does not patch)", () => {
  it("names three effects, each with a reason, none of them patched", () => {
    expect(NOT_COVERED.map((n) => n.effect)).toEqual(["Effect: Evoke Fault", "Effect: Create Opening", "Effect: Curse of the Baneful Venom"]);
    for (const n of NOT_COVERED) expect(n.reason.length, n.effect).toBeGreaterThan(40);
    for (const n of NOT_COVERED) expect(entries.map((e) => e.effectSlug)).not.toContain(n.effect.toLowerCase().replace(/[^a-z0-9]+/g, "-"));
  });
  it.skipIf(pf2e.missing)("each is a real bestiary effect whose rules carry no removeAfterRoll (the reasons are about their shape, not a missing flag we could add)", () => {
    for (const n of NOT_COVERED) {
      const file = `bestiary-effects/${n.effect.toLowerCase().replace(/^effect: /, "effect-").replace(/[^a-z0-9]+/g, "-")}.json`;
      const eff = JSON.parse(readFileSync(join(pf2e.packsDir, file), "utf8"));
      expect(eff.name).toBe(n.effect);
      expect(eff.system.rules.some((r) => r.removeAfterRoll)).toBe(false);
    }
  });
});
