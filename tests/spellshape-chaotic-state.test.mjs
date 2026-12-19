// #2163: the Chaotic Spell spellshape: the reviewed six-row `changeDamageType` table, the hash-pinned classifier branch, the
// allowlist entry, the damage-type eligibility of a pending record and the cast options. The feat text is the real pf2e 8.7.2
// pack text; candidates carry the LIVE shape of the ready-list field (`damageTypes`, an Array of unique type strings read from
// `spell.system.damage`, an object keyed by id live and in the compendium).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateModification, classifySpellshape, applyModificationToCast, applyPendingSpellshape, describeModification, modificationRunnable, modificationExecutable, EXECUTABLE_KINDS } from "../scripts/spellshape-state.mjs";
import { FEAT_ALLOWLIST, FEAT_STATE_META, featStateMeta } from "../scripts/feat-action-allowlist.mjs";
import { buildSpellCandidates, buildAttackSpellCandidates, buildAreaSpellCandidates } from "../scripts/agent-candidates.mjs";

const { packsDir } = requirePf2eDataDir();
const CHAOTIC = JSON.parse(readFileSync(`${packsDir}/feats/class/shared-class-feats/level-8/chaotic-spell.json`, "utf8"));
const EFFECT_UUID = "Compendium.pf2e.feat-effects.Item.sgK3JkyLbXLoNjPI";
const FROM = ["acid", "cold", "electricity", "fire", "sonic"];
const TABLE = () => [
  { roll: 1, type: "acid", effect: { kind: "condition", slug: "sickened", value: 1 } },
  { roll: 2, type: "cold", effect: { kind: "speedPenalty", feet: 10, effectUuid: EFFECT_UUID } },
  { roll: 3, type: "electricity", effect: { kind: "condition", slug: "off-guard", value: null, until: "casterNextTurnEnd" } },
  { roll: 4, type: "fire", effect: { kind: "persistent", type: "fire", amount: "castRank" } },
  { roll: 5, type: "force", effect: { kind: "none" } },
  { roll: 6, type: "sonic", effect: { kind: "condition", slug: "deafened", value: null, durationRounds: 2 } },
];
const MOD = (table = TABLE()) => ({ kind: "changeDamageType", from: [...FROM], table });
const entryOf = (doc, description = doc.system.description.value) => ({ actions: doc.system.actions.value, actionType: doc.system.actionType.value, description });

describe("validateModification for the changeDamageType table variant", () => {
  it("accepts exactly the reviewed table", () => {
    expect(validateModification(MOD())).toBe(true);
  });
  it("rejects a changed type, a changed effect, a missing row, an extra row and a duplicate roll", () => {
    const changedType = TABLE(); changedType[0].type = "fire";
    const changedEffect = TABLE(); changedEffect[0].effect = { kind: "condition", slug: "sickened", value: 2 };
    const changedFeet = TABLE(); changedFeet[1].effect.feet = 15;
    const changedUuid = TABLE(); changedUuid[1].effect.effectUuid = "Compendium.pf2e.feat-effects.Item.other";
    const missing = TABLE().slice(0, 5);
    const extra = [...TABLE(), { roll: 7, type: "fire", effect: { kind: "none" } }];
    const dup = TABLE(); dup[5] = { ...dup[4] };
    for (const t of [changedType, changedEffect, changedFeet, changedUuid, missing, extra, dup]) expect(validateModification(MOD(t))).toBe(false);
  });
  it("rejects a different `from` and a table beside a `to`", () => {
    expect(validateModification({ ...MOD(), from: ["fire"] })).toBe(false);
    expect(validateModification({ ...MOD(), from: [...FROM, "force"] })).toBe(false);
    expect(validateModification({ ...MOD(), to: "fire" })).toBe(false);
  });
  it("the existing { from, to } variant still validates as before, and is not executable", () => {
    const old = { kind: "changeDamageType", from: ["fire"], to: "cold" };
    expect(validateModification(old)).toBe(true);
    expect(modificationRunnable(old)).toBe(false);
    expect(modificationExecutable(old)).toBe(false);
  });
  it("the reviewed table is a runnable (executable) modification; a changed one is not", () => {
    expect(EXECUTABLE_KINDS).toContain("changeDamageType");
    expect(modificationRunnable(MOD())).toBe(true);
    expect(modificationExecutable(MOD())).toBe(true);
    const bad = TABLE(); bad[3].effect.amount = "two";
    expect(modificationRunnable(MOD(bad))).toBe(false);
    expect(modificationExecutable(MOD(bad))).toBe(false);
  });
});

describe("classifySpellshape pins Chaotic Spell by descriptionHash", () => {
  it("the pack text hashes to the pinned value", () => {
    expect(descriptionHash(CHAOTIC.system.description.value)).toBe("0201b4c8f4d0f0");
  });
  it("the exact pack text reduces to the reviewed modification", () => {
    expect(classifySpellshape(entryOf(CHAOTIC))).toEqual({ outcome: "parses-with-modification", modification: MOD() });
  });
  it("one changed word stays a plain spellshape (the entry is disabled)", () => {
    const text = CHAOTIC.system.description.value.replace("Sickened 1", "Sickened 2");
    expect(classifySpellshape(entryOf(CHAOTIC, text)).outcome).toBe("spellshape");
    const word = CHAOTIC.system.description.value.replace("next action", "second action");
    expect(classifySpellshape(entryOf(CHAOTIC, word)).outcome).toBe("spellshape");
  });
  it("the pinned text on a 2-action item is not classified", () => {
    expect(classifySpellshape({ ...entryOf(CHAOTIC), actions: 2 }).outcome).toBe("spellshape");
  });
});

describe("the reviewed allowlist entry", () => {
  it("chaotic-spell is a caster entry with exactly the reviewed modification", () => {
    expect(FEAT_ALLOWLIST.caster.has("chaotic-spell")).toBe(true);
    expect(FEAT_STATE_META["chaotic-spell"]).toEqual({ modification: MOD() });
    expect(featStateMeta("chaotic-spell")).toEqual({ modification: MOD() });
  });
});

// --- eligibility --------------------------------------------------------------------------------------------------

const spell = (type, damageTypes, over = {}) => ({ id: `${type}:${damageTypes.join("+")}`, type, spellId: "s1", entryId: "e1", targetId: "T", cost: 2, damageTypes, save: type === "castAttack" ? undefined : "reflex", basic: type === "castAttack" ? undefined : true, summary: "Spell", ...over });
const pend = { slug: "chaotic-spell", modification: MOD(), setAtAction: 1 };

describe("applyPendingSpellshape with the Chaotic Spell record", () => {
  it("offers cast, castArea and castAttack candidates that deal one of the five types, rewritten", () => {
    for (const type of ["cast", "castArea", "castAttack"]) {
      for (const types of [["fire"], ["acid", "force"], ["sonic", "bludgeoning"]]) {
        const out = applyPendingSpellshape([spell(type, types)], pend);
        expect(out).toHaveLength(1);
        expect(out[0].spellshape).toMatchObject({ slug: "chaotic-spell", modification: MOD() });
        expect(out[0].summary).toContain("Chaotic Spell");
      }
    }
  });
  it("filters spells that deal only force, bludgeoning, no damage or carry no damage types", () => {
    for (const types of [["force"], ["bludgeoning"], ["force", "bludgeoning", "poison"], []]) {
      expect(applyPendingSpellshape([spell("cast", types)], pend)).toEqual([]);
    }
    const noField = { ...spell("cast", ["fire"]) }; delete noField.damageTypes;
    expect(applyPendingSpellshape([noField], pend)).toEqual([]);
  });
  it("does not offer other spell candidate types", () => {
    expect(applyPendingSpellshape([spell("castDebuff", ["fire"])], pend)).toEqual([]);
  });
});

describe("the cast options and description", () => {
  it("applyModificationToCast returns the chaotic options and label", () => {
    const candidate = applyPendingSpellshape([spell("cast", ["fire"])], pend)[0];
    const opts = applyModificationToCast({ candidate, modification: MOD() });
    expect(opts).toEqual({ chaotic: { table: TABLE(), from: FROM }, label: "Chaotic Spell: damage retyped by a d6" });
  });
  it("each call returns a fresh options object (one per cast)", () => {
    const candidate = spell("cast", ["fire"]);
    const a = applyModificationToCast({ candidate, modification: MOD() });
    const b = applyModificationToCast({ candidate, modification: MOD() });
    expect(a).not.toBe(b);
    expect(a.chaotic).not.toBe(b.chaotic);
  });
  it("describeModification says the damage is retyped by a d6", () => {
    expect(describeModification(MOD())).toBe("damage retyped by a d6");
    expect(describeModification({ kind: "changeDamageType", from: ["fire"], to: "cold" })).toBe("damage becomes cold");
  });
  it("a record of another kind behaves as before", () => {
    const rider = { kind: "extraDice", dice: "1d6", damageType: "fire" };
    const candidate = spell("cast", ["fire"]);
    expect(applyModificationToCast({ candidate, modification: rider })).toEqual({ extraDamage: [{ dice: "1d6", damageType: "fire" }], label: "+1d6 fire damage" });
    expect(applyPendingSpellshape([spell("cast", ["force"], { basic: true })], { slug: "x", modification: rider, setAtAction: 1 })).toHaveLength(1);
  });
});

// --- the ready lists reach the candidates -------------------------------------------------------------------------

describe("candidates carry the damage types of the ready entry", () => {
  const opp = { id: "o1", name: "Goblin", distanceSquares: 2, hasLineOfSight: true, visible: true };
  it("buildSpellCandidates and buildAttackSpellCandidates copy damageTypes", () => {
    const ready = { id: "s1", slug: "fireball", label: "Fireball", cost: 2, rangeSquares: 10, entryId: "e1", save: "reflex", basic: true, damageTypes: ["fire"] };
    const cast = buildSpellCandidates({ readySpells: [ready], opponents: [opp], actionsRemaining: 3 });
    expect(cast.map((c) => c.damageTypes)).toEqual([["fire"]]);
    const atk = buildAttackSpellCandidates({ readyAttackSpells: [{ ...ready, save: undefined }], opponents: [opp], actionsRemaining: 3 });
    expect(atk.map((c) => c.damageTypes)).toEqual([["fire"]]);
  });
  it("buildAreaSpellCandidates copies damageTypes and leaves them off when the entry has none", () => {
    const placements = [{ centerType: "self", centerId: null, affected: [{ id: "o1", name: "Goblin" }], affectedAllies: [] }];
    const ready = { id: "s1", slug: "burst", label: "Burst", cost: 2, entryId: "e1", save: "reflex", basic: true, placements };
    const withTypes = buildAreaSpellCandidates({ readyAreaSpells: [{ ...ready, damageTypes: ["cold"] }], actionsRemaining: 3 });
    expect(withTypes[0].damageTypes).toEqual(["cold"]);
    const without = buildAreaSpellCandidates({ readyAreaSpells: [ready], actionsRemaining: 3 });
    expect("damageTypes" in without[0]).toBe(false);
  });
});
