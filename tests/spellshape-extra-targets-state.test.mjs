// #2162: the extraTargets spellshape (Split Shot, Split Hex): validation, the pinned classifier branch, the two reviewed
// allowlist entries, the pairing of a candidate with a second target, and the cast options. The feat text is the real
// pf2e 8.7.2 pack text; candidates carry the live shape of the ready-list fields (traits an Array of slugs, `hasDuration`
// a boolean derived from the string `system.duration.value`).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateModification, classifySpellshape, applyModificationToCast, applyPendingSpellshape, describeModification, modificationRunnable, EXECUTABLE_KINDS, pickSecondTarget } from "../scripts/spellshape-state.mjs";
import { FEAT_ALLOWLIST, FEAT_STATE_META, featStateMeta } from "../scripts/feat-action-allowlist.mjs";

const { packsDir } = requirePf2eDataDir();
const pack = (rel) => JSON.parse(readFileSync(`${packsDir}/feats/class/${rel}.json`, "utf8"));
const SPLIT_SHOT = pack("sorcerer/level-4/split-shot");
const SPLIT_HEX = pack("witch/level-18/split-hex");
const SHOT = { kind: "extraTargets", count: 1, mode: "singleRollHalf" };
const HEX = { kind: "extraTargets", count: 1, mode: "lowerRank" };
const entryOf = (doc, description = doc.system.description.value) => ({ actions: doc.system.actions.value, actionType: doc.system.actionType.value, description });

describe("validateModification for extraTargets", () => {
  it("accepts count 1 with one of the two reviewed modes", () => {
    expect(validateModification(SHOT)).toBe(true);
    expect(validateModification(HEX)).toBe(true);
  });
  it("rejects count 2, an unknown mode and a missing mode", () => {
    expect(validateModification({ ...SHOT, count: 2 })).toBe(false);
    expect(validateModification({ kind: "extraTargets", count: 1, mode: "everyone" })).toBe(false);
    expect(validateModification({ kind: "extraTargets", count: 1 })).toBe(false);
  });
  it("is a runnable (executable) kind only with a known mode", () => {
    expect(EXECUTABLE_KINDS).toContain("extraTargets");
    expect(modificationRunnable(SHOT)).toBe(true);
    expect(modificationRunnable(HEX)).toBe(true);
    expect(modificationRunnable({ kind: "extraTargets", count: 1 })).toBe(false);
    expect(modificationRunnable({ ...HEX, count: 2 })).toBe(false);
  });
});

describe("classifySpellshape pins the two feats by descriptionHash", () => {
  it("the pack texts hash to the pinned values", () => {
    expect(descriptionHash(SPLIT_SHOT.system.description.value)).toBe("04149f2531b1d0");
    expect(descriptionHash(SPLIT_HEX.system.description.value)).toBe("06509937b035b7");
  });
  it("the exact pack text of each feat reduces to its reviewed modification", () => {
    expect(classifySpellshape(entryOf(SPLIT_SHOT))).toEqual({ outcome: "parses-with-modification", modification: SHOT });
    expect(classifySpellshape(entryOf(SPLIT_HEX))).toEqual({ outcome: "parses-with-modification", modification: HEX });
  });
  it("one changed word stays a plain spellshape (the entry is disabled)", () => {
    const shot = SPLIT_SHOT.system.description.value.replace("second target", "third target");
    const hex = SPLIT_HEX.system.description.value.replace("reduce its rank by 2", "reduce its rank by 1");
    expect(classifySpellshape(entryOf(SPLIT_SHOT, shot)).outcome).toBe("spellshape");
    expect(classifySpellshape(entryOf(SPLIT_HEX, hex)).outcome).toBe("spellshape");
  });
  it("the pinned text on a 2-action item is not classified", () => {
    expect(classifySpellshape({ ...entryOf(SPLIT_SHOT), actions: 2 }).outcome).toBe("spellshape");
  });
});

describe("the reviewed allowlist entries", () => {
  it("split-shot and split-hex are caster entries with exactly the reviewed modifications", () => {
    expect(FEAT_ALLOWLIST.caster.has("split-shot")).toBe(true);
    expect(FEAT_ALLOWLIST.caster.has("split-hex")).toBe(true);
    expect(FEAT_STATE_META["split-shot"]).toEqual({ modification: SHOT });
    expect(FEAT_STATE_META["split-hex"]).toEqual({ modification: HEX });
    expect(featStateMeta("split-shot")).toEqual({ modification: SHOT });
    expect(featStateMeta("split-hex")).toEqual({ modification: HEX });
  });
});

// --- pairing ------------------------------------------------------------------------------------------------------

const attack = (target, over = {}) => ({ id: `castAttack:ray:${target}`, type: "castAttack", spellId: "s1", entryId: "e1", targetId: target, cost: 2, traits: ["attack"], hasDuration: false, summary: `Ray vs ${target}`, ...over });
const save = (target, over = {}) => ({ id: `cast:hex:${target}`, type: "cast", spellId: "s2", entryId: "e1", targetId: target, cost: 2, save: "will", basic: false, traits: ["hex", "curse"], hasDuration: true, summary: `Hex vs ${target}`, ...over });
const pend = (slug, modification) => ({ slug, modification, setAtAction: 1 });
const ids = (list) => list.map((c) => c.id);

describe("pickSecondTarget", () => {
  it("is the first sibling of the same spell and entry with a different target, in list order", () => {
    const all = [attack("A"), attack("B"), attack("C")];
    expect(pickSecondTarget(all[0], all)).toMatchObject({ targetId: "B" });
    expect(pickSecondTarget(all[2], all)).toMatchObject({ targetId: "A" });
  });
  it("ignores another spell, another entry, another type and the same target", () => {
    const all = [attack("A"), attack("B", { spellId: "other" }), attack("C", { entryId: "e2" }), save("D"), attack("A")];
    expect(pickSecondTarget(all[0], all)).toBeNull();
  });
});

describe("applyPendingSpellshape for Split Shot", () => {
  const p = pend("split-shot", SHOT);
  it("pairs an attack-roll candidate with no duration with its sibling and names both targets", () => {
    const out = applyPendingSpellshape([attack("A"), attack("B")], p);
    expect(ids(out)).toEqual(["castAttack:ray:A", "castAttack:ray:B"]);
    expect(out[0].spellshape).toMatchObject({ slug: "split-shot", modification: SHOT, baseSummary: "Ray vs A", extraTargets: { mode: "singleRollHalf", secondTargetId: "B", secondTargetName: "B" } });
    expect(out[1].spellshape.extraTargets.secondTargetId).toBe("A");
    expect(out[0].summary).toContain("Split Shot");
    expect(out[0].summary).toContain("Ray vs A");
    expect(out[0].summary).toContain("B");
  });
  it("filters a spell with a duration, a save spell, an area spell and a lone candidate", () => {
    const area = { id: "castArea:b", type: "castArea", centerType: "opponent", centerId: "A", cost: 2, affectedIds: ["A", "B"], summary: "Burst" };
    expect(applyPendingSpellshape([attack("A", { hasDuration: true }), attack("B", { hasDuration: true })], p)).toEqual([]);
    expect(applyPendingSpellshape([save("A", { hasDuration: false }), save("B", { hasDuration: false })], p)).toEqual([]);
    expect(applyPendingSpellshape([area], p)).toEqual([]);
    expect(applyPendingSpellshape([attack("A")], p)).toEqual([]);
  });
  it("a candidate whose duration is unknown (older shape, no hasDuration) is filtered, never guessed", () => {
    const bare = (t) => { const { hasDuration, traits, ...rest } = attack(t); return rest; };
    expect(applyPendingSpellshape([bare("A"), bare("B")], p)).toEqual([]);
  });
});

describe("applyPendingSpellshape for Split Hex", () => {
  const p = pend("split-hex", HEX);
  it("pairs a cast or castAttack hex (Array traits or a Set) with its sibling", () => {
    const out = applyPendingSpellshape([save("A"), save("B")], p);
    expect(ids(out)).toEqual(["cast:hex:A", "cast:hex:B"]);
    expect(out[0].spellshape.extraTargets).toEqual({ mode: "lowerRank", secondTargetId: "B", secondTargetName: "B" });
    const atk = applyPendingSpellshape([attack("A", { traits: ["hex"] }), attack("B", { traits: new Set(["hex"]) })], p);
    expect(ids(atk)).toEqual(["castAttack:ray:A", "castAttack:ray:B"]);
  });
  it("filters a spell without the hex trait, a hex with no castable lower rank and a lone hex", () => {
    expect(applyPendingSpellshape([save("A", { traits: ["curse"] }), save("B", { traits: ["curse"] })], p)).toEqual([]);
    expect(applyPendingSpellshape([save("A", { lowerRankCastable: false }), save("B", { lowerRankCastable: false })], p)).toEqual([]);
    expect(applyPendingSpellshape([save("A")], p)).toEqual([]);
  });
  it("a hex with lowerRankCastable true or absent is offered", () => {
    expect(applyPendingSpellshape([save("A", { lowerRankCastable: true }), save("B")], p)).toHaveLength(2);
  });
});

describe("modification text and cast options", () => {
  it("describeModification names each mode", () => {
    expect(describeModification(SHOT)).toBe("+1 target (half damage)");
    expect(describeModification(HEX)).toBe("+1 target (rank -2)");
  });
  it("applyModificationToCast returns the extraTargets options and the label", () => {
    const [c] = applyPendingSpellshape([attack("A"), attack("B")], pend("split-shot", SHOT));
    expect(applyModificationToCast({ candidate: c, modification: SHOT })).toEqual({ extraTargets: { mode: "singleRollHalf", secondTargetId: "B" }, label: "+1 target (half damage)" });
    expect(applyModificationToCast({ candidate: attack("A"), modification: SHOT })).toBeNull();
  });
  it("regression: an unrelated pending record behaves as before", () => {
    const REACH = { kind: "extendRange", feet: 30, touchFeet: 30, appliesTo: { hasRange: true } };
    const out = applyPendingSpellshape([attack("A", { hasDuration: true })], pend("reach-spell", REACH));
    expect(out).toHaveLength(1);
    expect(out[0].spellshape).toEqual({ slug: "reach-spell", modification: REACH, baseSummary: "Ray vs A" });
  });
});

describe("the real feats through parseTargetedFeat", () => {
  const item = (doc, description = doc.system.description.value) => ({ type: "feat", slug: doc.system.slug ?? doc.name.toLowerCase().replace(/ /g, "-"), name: doc.name, system: { actionType: doc.system.actionType, actions: doc.system.actions, traits: { value: doc.system.traits.value }, frequency: null, selfEffect: null, description: { value: description } } });
  it("each parses to the spellshape descriptor with its reviewed modification", async () => {
    const { parseTargetedFeat, explainTargetedFeat } = await import("../scripts/feat-action-shapes.mjs");
    expect(parseTargetedFeat(item(SPLIT_SHOT))).toMatchObject({ shape: "spellshape", cost: 1, params: { modification: SHOT } });
    expect(parseTargetedFeat(item(SPLIT_HEX))).toMatchObject({ shape: "spellshape", cost: 1, params: { modification: HEX } });
    expect(explainTargetedFeat(item(SPLIT_SHOT, SPLIT_SHOT.system.description.value.replace("half", "a third"))).reason).toBe("spellshape metadata disagrees with the feat text");
  });
});
