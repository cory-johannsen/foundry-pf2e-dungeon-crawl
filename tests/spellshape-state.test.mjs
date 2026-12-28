// #1120: the pending-spellshape machinery, pure parts -- candidate modification,
// filtering, consumption, the cast options per modification kind, the vocabulary
// and descriptor for an allowlisted spellshape feat (FIXTURE slugs only; the
// shipped FEAT_ALLOWLIST/FEAT_STATE_META stay empty until the owner approves).
import { readFileSync } from "node:fs";
import { describe, it, expect, afterEach } from "vitest";
import {
  applyPendingSpellshape, consumeSpellshape, applyModificationToCast, describeModification, pendingRecord,
  spellshapeCastFailed, isSpellCandidate, modificationExecutable, validateModification,
} from "../scripts/spellshape-state.mjs";
import { applyCandidateToTurnState, buildCandidateList, buildFeatVocabulary, buildFeatCandidates, initAgentTurnState } from "../scripts/agent-candidates.mjs";
import { FEAT_ALLOWLIST, FEAT_STATE_META } from "../scripts/feat-action-allowlist.mjs";
import { explainTargetedFeat, parseTargetedFeat } from "../scripts/feat-action-shapes.mjs";

const EXTRA = { kind: "extraDice", dice: "1d6", damageType: "fire" };
const ADD = { kind: "addDamageType", dice: "1d4", damageType: "cold" };
const RIDER = { kind: "addRider", appliesTo: { save: "will", singleTarget: true }, onFailure: { slug: "stupefied", value: 2, durationRounds: 1 }, onCriticalFailure: { slug: "stupefied", value: 3, durationRounds: 1 } };
const REACH = { kind: "extendRange", feet: 30, touchFeet: 30, appliesTo: { hasRange: true } };
const pending = (modification) => ({ slug: "test-shape", modification, setAtAction: 1 });

const cast = (over = {}) => ({ id: "cast:fb:o1", type: "cast", spellId: "s", entryId: "e", targetId: "o1", cost: 2, save: "reflex", basic: true, summary: "Fireball vs Orc", ...over });
const castWill = () => cast({ id: "cast:mc:o1", save: "will", basic: false, summary: "Mind Crush vs Orc" });
const area = () => ({ id: "castArea:b:x", type: "castArea", spellId: "s", entryId: "e", cost: 2, save: "reflex", basic: true, affectedIds: ["o1", "o2"], summary: "Burst (hits Orc, Orc2)" });
const attack = () => ({ id: "castAttack:r:o1", type: "castAttack", spellId: "s", entryId: "e", targetId: "o1", cost: 2, summary: "Ray vs Orc" });
const stride = { id: "stride:t", type: "stride", cost: 1, summary: "Stride" };
const strike = { id: "strike:s:o1", type: "strike", cost: 1, summary: "Strike" };
const endTurn = { id: "endTurn", type: "endTurn", cost: 0, summary: "End" };
const heal = { id: "castHeal:h:a", type: "castHeal", cost: 2, summary: "Heal" };

describe("applyPendingSpellshape", () => {
  it("with nothing pending the very same list comes back (byte-for-byte regression)", () => {
    const list = [cast(), stride, endTurn];
    expect(applyPendingSpellshape(list, null)).toBe(list);
    expect(applyPendingSpellshape(list, undefined)).toBe(list);
  });
  it("extraDice rewrites an applicable single-target basic-save cast with the modification and a summary suffix", () => {
    const [c] = applyPendingSpellshape([cast()], pending(EXTRA));
    expect(c).toMatchObject({ id: "cast:fb:o1", type: "cast", spellshape: { slug: "test-shape", modification: EXTRA } });
    expect(c.summary).toBe("Fireball vs Orc [Test Shape: +1d6 fire damage]");
  });
  it("addDamageType applies to a basic-save area cast and an attack spell", () => {
    const out = applyPendingSpellshape([area(), attack()], pending(ADD));
    expect(out.map((c) => c.id)).toEqual(["castArea:b:x", "castAttack:r:o1"]);
    expect(out.every((c) => c.spellshape?.slug === "test-shape")).toBe(true);
  });
  it("addRider applies only to a single-target spell whose save matches; others are filtered out", () => {
    const out = applyPendingSpellshape([cast(), castWill(), area(), attack()], pending(RIDER));
    expect(out.map((c) => c.id)).toEqual(["cast:mc:o1"]);
    expect(out[0].summary).toContain("stupefied 2");
  });
  it("candidates the modification cannot apply to are FILTERED while pending, non-spell actions stay", () => {
    const out = applyPendingSpellshape([cast({ basic: false }), heal, stride, strike, endTurn], pending(EXTRA));
    expect(out.map((c) => c.id)).toEqual(["stride:t", "strike:s:o1", "endTurn"]);
  });
  it("a modification the executors cannot honor yet (extraTargets) filters every spell and keeps the rest", () => {
    const TARGETS = { kind: "extraTargets", count: 1 };
    expect(modificationExecutable(TARGETS)).toBe(false);
    expect(modificationExecutable(REACH)).toBe(true); // #1856
    expect(modificationExecutable(EXTRA)).toBe(true);
    const out = applyPendingSpellshape([cast(), area(), stride, endTurn], pending(TARGETS));
    expect(out.map((c) => c.id)).toEqual(["stride:t", "endTurn"]);
  });
  it("a second spellshape feat is not offered while one is pending", () => {
    const second = { id: "feat:x", type: "feat", kind: "spellshape", cost: 1, summary: "Another" };
    const other = { id: "feat:y", type: "feat", kind: "targetedAction", cost: 1, summary: "Strike plus" };
    expect(applyPendingSpellshape([second, other], pending(EXTRA)).map((c) => c.id)).toEqual(["feat:y"]);
  });
  it("does not mutate its input", () => {
    const c = cast();
    applyPendingSpellshape([c], pending(EXTRA));
    expect(c).not.toHaveProperty("spellshape");
    expect(c.summary).toBe("Fireball vs Orc");
  });
  it("isSpellCandidate covers the whole cast family and nothing else", () => {
    for (const t of ["cast", "castArea", "castAttack", "castDebuff", "castHeal", "castBuff", "castChain", "castAreaTier", "castDualArea", "castTargetCount", "castAutoHitAreaTier"]) expect(isSpellCandidate({ type: t })).toBe(true);
    for (const t of ["strike", "stride", "feat", "endTurn", "npcAbility", "breathWeapon"]) expect(isSpellCandidate({ type: t })).toBe(false);
  });
});

describe("turn-state transitions", () => {
  const ts = (extra = {}) => ({ ...initAgentTurnState(), ...extra });
  it("a spellshape feat sets the record, spends its action and does nothing else", () => {
    const next = applyCandidateToTurnState(ts(), { id: "feat:s", type: "feat", kind: "spellshape", slug: "test-shape", modification: EXTRA, cost: 1, traits: [] });
    expect(next.pendingSpellshape).toEqual({ slug: "test-shape", modification: EXTRA, setAtAction: 1 });
    expect(next.actionsRemaining).toBe(2);
    expect(next.mapIncrement).toBe(0);
    expect(pendingRecord({ slug: "test-shape", modification: EXTRA }, ts({ actionsRemaining: 2 })).setAtAction).toBe(2);
  });
  it("any spell cast consumes the record; a Stride wastes it (#2190); nothing added when none was pending", () => {
    const pend = ts({ pendingSpellshape: pending(EXTRA) });
    expect(applyCandidateToTurnState(pend, cast()).pendingSpellshape).toBeNull();
    expect(applyCandidateToTurnState(pend, { ...cast(), spellshape: { slug: "x", modification: EXTRA } }).pendingSpellshape).toBeNull();
    expect(applyCandidateToTurnState(pend, stride).pendingSpellshape).toBeNull();
    const bare = { actionsRemaining: 3, mapIncrement: 0 };
    expect(applyCandidateToTurnState(bare, cast())).toEqual({ actionsRemaining: 1, mapIncrement: 0 });
    expect(consumeSpellshape(pend).pendingSpellshape).toBeNull();
  });
  it("#2190: a Strike, a maneuver, a multiStrike and an npcMove each drop the record", () => {
    const pend = ts({ pendingSpellshape: pending(EXTRA) });
    for (const c of [{ type: "strike", cost: 1 }, { type: "maneuver", slug: "trip", cost: 1 }, { type: "multiStrike", cost: 2, strikes: [{ count: 2 }] }, { type: "npcMove", cost: 1 }]) {
      expect(applyCandidateToTurnState(pend, c).pendingSpellshape).toBeNull();
    }
  });
  it("#2190: every candidate type the builders emit drops the record, except the spellshape feat that sets it", () => {
    const src = readFileSync(new URL("../scripts/agent-candidates.mjs", import.meta.url), "utf8");
    const types = [...new Set([...src.matchAll(/type: '([A-Za-z]+)'/g)].map((m) => m[1]))];
    expect(types.length).toBeGreaterThan(8);
    const pend = ts({ pendingSpellshape: pending(EXTRA) });
    for (const type of types) {
      expect(applyCandidateToTurnState(pend, { type, cost: 1, strikes: [] }).pendingSpellshape, type).toBeNull();
    }
    expect(applyCandidateToTurnState(pend, { type: "feat", kind: "elementalTransformation", cost: 1 }).pendingSpellshape).toBeNull();
  });
  it("#2190: spellshape then Stride then cast gets no benefit; spellshape then cast is consumed", () => {
    const feat = { id: "feat:s", type: "feat", kind: "spellshape", slug: "test-shape", modification: EXTRA, cost: 1, traits: [] };
    const set = applyCandidateToTurnState(ts(), feat);
    expect(set.pendingSpellshape).not.toBeNull();
    expect(applyCandidateToTurnState(set, stride).pendingSpellshape).toBeNull();
    expect(applyCandidateToTurnState(applyCandidateToTurnState(set, stride), cast()).pendingSpellshape).toBeNull();
    expect(applyCandidateToTurnState(set, cast()).pendingSpellshape).toBeNull();
  });
  it("spellshapeCastFailed: only a pending-spellshape cast with no result counts as failed to start", () => {
    const shaped = { ...cast(), spellshape: { slug: "x", modification: EXTRA } };
    expect(spellshapeCastFailed(shaped, null)).toBe(true);
    expect(spellshapeCastFailed(shaped, undefined)).toBe(true);
    expect(spellshapeCastFailed(shaped, "failure")).toBe(false);
    expect(spellshapeCastFailed(shaped, [])).toBe(false);
    expect(spellshapeCastFailed(cast(), null)).toBe(false); // unchanged behavior without a spellshape
  });
});

describe("buildCandidateList with a pending spellshape", () => {
  const readySpells = [{ id: "s1", slug: "fireball", label: "Fireball", cost: 2, rangeSquares: 10, save: "reflex", basic: true, entryId: "e1" }];
  const opponents = [{ id: "o1", name: "Orc", hasLineOfSight: true, distanceSquares: 3 }];
  const base = { opponents, readyActions: [], readySpells, turnState: initAgentTurnState() };
  it("regression: no pending record -> the list is deep-equal to the list built without the feature", () => {
    const withKey = buildCandidateList({ ...base, turnState: { ...initAgentTurnState(), pendingSpellshape: null } });
    expect(withKey).toEqual(buildCandidateList(base));
    expect(withKey.some((c) => c.type === "cast")).toBe(true);
  });
  it("pending: the cast carries the modification, non-spell actions remain, end turn stays", () => {
    const list = buildCandidateList({ ...base, turnState: { ...initAgentTurnState(), pendingSpellshape: pending(EXTRA) } });
    const c = list.find((x) => x.type === "cast");
    expect(c.spellshape.modification).toEqual(EXTRA);
    expect(list.some((x) => x.type === "stride")).toBe(true);
    expect(list.at(-1).type).toBe("endTurn");
  });
});

describe("applyModificationToCast", () => {
  it("extraDice / addDamageType -> extra damage instances", () => {
    expect(applyModificationToCast({ candidate: cast(), modification: EXTRA })).toEqual({ extraDamage: [{ dice: "1d6", damageType: "fire" }], label: "+1d6 fire damage" });
    expect(applyModificationToCast({ candidate: cast(), modification: ADD }).extraDamage).toEqual([{ dice: "1d4", damageType: "cold" }]);
  });
  it("addRider -> the failure/critical-failure conditions with durations in seconds", () => {
    expect(applyModificationToCast({ candidate: castWill(), modification: RIDER }).rider).toEqual({
      onFailure: { slug: "stupefied", value: 2, durationSeconds: 6 },
      onCriticalFailure: { slug: "stupefied", value: 3, durationSeconds: 6 },
    });
  });
  it("a kind with no executor yet (or an invalid modification) yields null, never a silent no-op", () => {
    expect(applyModificationToCast({ candidate: cast(), modification: { kind: "extraTargets", count: 1 } })).toBeNull();
    expect(applyModificationToCast({ candidate: cast(), modification: REACH })).toBeNull(); // #1856: acts in the candidate list, no cast option
    expect(applyModificationToCast({ candidate: cast(), modification: { kind: "bogus" } })).toBeNull();
    expect(applyModificationToCast({ candidate: cast(), modification: null })).toBeNull();
  });
  it("describeModification names each kind", () => {
    expect(describeModification(RIDER)).toBe("stupefied 2 on a failed save (stupefied 3 on a critical failure)");
    expect(describeModification(REACH)).toBe("+30 ft range");
    expect(validateModification(EXTRA)).toBe(true);
  });
});

describe("vocabulary and candidates for an allowlisted spellshape feat", () => {
  it("buildFeatVocabulary offers it (1 action) and drops it while one is pending", () => {
    const entry = { itemId: "ss1", slug: "test-shape", name: "Test Shape", cost: 1, traits: [], modification: EXTRA, effectSummary: "next spell gains +1d6 fire damage" };
    expect(buildFeatVocabulary({ spellshapeEntries: [entry], turnState: initAgentTurnState() })).toEqual([expect.objectContaining({ type: "feat", kind: "spellshape", slug: "test-shape", targetId: null, modification: EXTRA })]);
    expect(buildFeatVocabulary({ spellshapeEntries: [entry], turnState: { ...initAgentTurnState(), pendingSpellshape: pending(EXTRA) } })).toEqual([]);
  });
  it("the candidate carries the modification and an effect summary", () => {
    const vocab = buildFeatVocabulary({ spellshapeEntries: [{ itemId: "ss1", slug: "test-shape", name: "Test Shape", cost: 1, traits: [], modification: EXTRA, effectSummary: "next spell gains +1d6 fire damage" }], turnState: initAgentTurnState() });
    const [c] = buildFeatCandidates({ featVocabulary: vocab, picks: [{ type: "feat", slug: "test-shape", targetId: null, rationale: "r" }], opponents: [] });
    expect(c).toMatchObject({ id: "feat:ss1", kind: "spellshape", slug: "test-shape", modification: EXTRA, cost: 1 });
    expect(c.summary).toContain("next spell gains +1d6 fire damage");
  });
});

const REACH_TEXT = "<p>You can extend your spells' range. If the next action you use is to Cast a Spell that has a range, increase that spell's range by 30 feet. As is standard for increasing spell ranges, if the spell normally has a range of touch, you extend its range to 30 feet.</p>";
const DIZZY_TEXT = "<p>Your spell leaves a foe's head spinning and unable to concentrate. If your next action is to Cast a Spell that requires a Will saving throw and targets a single creature, the target is @UUID[Compendium.pf2e.conditionitems.Item.e1XGnhKNSQIm5IXg]{Stupefied 2} for 1 round if it fails its saving throw (or @UUID[Compendium.pf2e.conditionitems.Item.e1XGnhKNSQIm5IXg]{Stupefied 3} on a critical failure).</p>";
const shape = (slug, text, traits = ["wizard", "concentrate", "spellshape"]) => ({
  type: "feat", slug, name: slug, system: { actionType: { value: "action" }, actions: { value: 1 }, traits: { value: traits }, frequency: null, selfEffect: null, description: { value: text } },
});
afterEach(() => { FEAT_ALLOWLIST.caster.delete("test-dizzy"); delete FEAT_STATE_META["test-dizzy"]; FEAT_ALLOWLIST.caster.delete("test-reach"); delete FEAT_STATE_META["test-reach"]; });

describe("spellshape descriptor (explainTargetedFeat)", () => {
  it("ships only Dizzying Spell (#1120), Reach Spell (#1856) and Elemental Transformation (#1857); a non-allowlisted spellshape is never offered", () => {
    expect(Object.keys(FEAT_STATE_META).sort()).toEqual(["chaotic-spell", "clear-as-air", "dizzying-spell", "elemental-transformation", "energy-ablation", "fresh-produce", "reach-spell", "split-hex", "split-shot", "walk-through-the-conflagration"]);
    expect([...FEAT_ALLOWLIST.caster].sort()).toEqual(["chaotic-spell", "dizzying-spell", "energy-ablation", "reach-spell", "split-hex", "split-shot"]);
    expect(parseTargetedFeat(shape("test-dizzy", DIZZY_TEXT))).toBeNull();
  });
  it("an allowlisted spellshape whose reviewed modification matches its text parses to a spellshape descriptor", () => {
    FEAT_ALLOWLIST.caster.add("test-dizzy");
    FEAT_STATE_META["test-dizzy"] = { modification: RIDER };
    const d = parseTargetedFeat(shape("test-dizzy", DIZZY_TEXT));
    expect(d).toMatchObject({ shape: "spellshape", cost: 1, params: { modification: RIDER } });
  });
  it("a drifted text (the reviewed modification no longer matches) disables the slug", () => {
    FEAT_ALLOWLIST.caster.add("test-dizzy");
    FEAT_STATE_META["test-dizzy"] = { modification: RIDER };
    const drifted = DIZZY_TEXT.replace("Stupefied 2", "Stupefied 1");
    expect(explainTargetedFeat(shape("test-dizzy", drifted)).reason).toBe("spellshape metadata disagrees with the feat text");
  });
  it("an allowlisted spellshape with no reviewed modification stays excluded", () => {
    FEAT_ALLOWLIST.caster.add("test-dizzy");
    expect(explainTargetedFeat(shape("test-dizzy", DIZZY_TEXT)).descriptor).toBeNull();
  });
  it("a spellshape whose text is outside the closed kinds stays excluded even with metadata", () => {
    FEAT_ALLOWLIST.caster.add("test-reach");
    FEAT_STATE_META["test-reach"] = { modification: EXTRA };
    expect(explainTargetedFeat(shape("test-reach", "<p>If your next action is to Cast a Spell, the spell gains the nonlethal trait.</p>")).descriptor).toBeNull();
  });
});
