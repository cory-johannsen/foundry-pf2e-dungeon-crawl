// #4038: Energy Ablation (wizard 2 spellshape) as the seventh spellshape kind, `selfResistance`. Real pack feat and effect (pf2e 8.7.2),
// live shapes: a candidate's `damageTypes` is an Array of strings (spellDamageTypes), the item's heightened rank is `spell.rank` and can differ
// from `system.level.value` (live probe), a stored pick is `flags.pf2e.rulesSelections[<flag>]`, `CONFIG.PF2E.ranks` keys are the strings "1".."10".
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import {
  MODIFICATION_KINDS, EXECUTABLE_KINDS, ENERGY_ABLATION_PIN_HASH, classifySpellshape, validateModification, sameModification, describeModification,
  applyPendingSpellshape, applyModificationToCast, modificationExecutable, spellshapeCastFailed, CHAOTIC_SPELL_PIN_HASH,
} from "../scripts/spellshape-state.mjs";
import { ENERGY_TYPES } from "../scripts/cast-derived-choices.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { FEAT_ALLOWLIST, FEAT_STATE_META, isInFeatAllowlist } from "../scripts/feat-action-allowlist.mjs";
import { parseTargetedFeat, explainTargetedFeat } from "../scripts/feat-action-shapes.mjs";
import { buildCandidateList, buildFeatVocabulary, initAgentTurnState } from "../scripts/agent-candidates.mjs";
import { splitSpellFields } from "../scripts/spellshape-extra-targets.mjs";
import { opponentEnergyTally, createAblationEffect, applyEnergyAblationAfterCast } from "../scripts/energy-ablation.mjs";
import { readFileSync as read } from "node:fs";
import { modificationExecutable as pendingExecutable } from "../scripts/spellshape-pending.mjs";

const pf2e = checkPf2eDataDir();
const pack = (rel) => JSON.parse(readFileSync(join(pf2e.packsDir, rel), "utf8"));
const FEAT_PATH = "feats/class/wizard/level-2/energy-ablation.json";
const EFFECT_PATH = "feat-effects/effect-energy-ablation.json";
const EIGHT = ["acid", "cold", "electricity", "fire", "force", "sonic", "vitality", "void"];

function featItem(over = {}) {
  const doc = pack(FEAT_PATH);
  return { id: "f1", slug: "energy-ablation", name: doc.name, type: "feat", system: { ...structuredClone(doc.system), slug: "energy-ablation", ...over } };
}
const featEntry = () => { const d = pack(FEAT_PATH); return { actions: d.system.actions.value, actionType: d.system.actionType.value, description: d.system.description.value }; };
const MOD = () => classifySpellshape(featEntry()).modification;

const spellCand = (over = {}) => ({ id: "cast:s:o1", type: "cast", spellId: "s", entryId: "e", targetId: "o1", cost: 2, save: "reflex", basic: true, summary: "Burst vs Orc", damageTypes: ["fire"], castRank: 3, ...over });
const pending = (modification) => ({ slug: "energy-ablation", modification, setAtAction: 1 });
const stride = { id: "stride:t", type: "stride", cost: 1, summary: "Stride" };
const endTurn = { id: "endTurn", type: "endTurn", cost: 0, summary: "End" };

describe.skipIf(pf2e.missing)("the kind and its pin", () => {
  it("selfResistance is the seventh MODIFICATION_KINDS member and an executable kind", () => {
    expect(MODIFICATION_KINDS).toHaveLength(7);
    expect(MODIFICATION_KINDS).toContain("selfResistance");
    expect(EXECUTABLE_KINDS).toContain("selfResistance");
  });
  it("the real feat text classifies to one entry carrying the eight types and the pack effect uuid", () => {
    const out = classifySpellshape(featEntry());
    expect(out.outcome).toBe("parses-with-modification");
    expect(out.modification).toEqual({ kind: "selfResistance", types: EIGHT, effectUuid: `Compendium.pf2e.feat-effects.Item.${pack(EFFECT_PATH)._id}` });
    expect(out.modification.types).toEqual([...ENERGY_TYPES]);
    expect(descriptionHash(featEntry().description)).toBe(ENERGY_ABLATION_PIN_HASH);
    expect(ENERGY_ABLATION_PIN_HASH).not.toBe(CHAOTIC_SPELL_PIN_HASH);
  });
  it("a drifted text is ignored (not classified), a wrong action cost too", () => {
    const e = featEntry();
    expect(classifySpellshape({ ...e, description: e.description.replace("equal to the spell's rank", "equal to twice the spell's rank") }).outcome).toBe("spellshape");
    expect(classifySpellshape({ ...e, actions: 2 }).outcome).toBe("spellshape");
  });
  it("validateModification accepts only exactly the reviewed record", () => {
    const m = MOD();
    expect(validateModification(m)).toBe(true);
    expect(modificationExecutable(m)).toBe(true);
    expect(validateModification({ ...m, types: m.types.slice(1) })).toBe(false); // fire-less / shortened list
    expect(validateModification({ ...m, types: [...m.types, "bludgeoning"] })).toBe(false);
    expect(validateModification({ ...m, effectUuid: "Compendium.pf2e.feat-effects.Item.other" })).toBe(false);
    expect(validateModification({ ...m, extra: 1 })).toBe(false);
    expect(validateModification({ kind: "selfResistance" })).toBe(false);
  });
  it("sameModification and describeModification know the kind", () => {
    expect(sameModification(MOD(), { effectUuid: MOD().effectUuid, types: EIGHT, kind: "selfResistance" })).toBe(true);
    expect(describeModification(MOD())).toMatch(/resistance/i);
    expect(describeModification(MOD())).not.toBe("unknown modification");
  });
  it("the other six kinds and Chaotic Spell's table still validate as before", () => {
    expect(validateModification({ kind: "extraDice", dice: "1d6", damageType: "fire" })).toBe(true);
    expect(validateModification({ kind: "extendRange", feet: 30 })).toBe(true);
    expect(MODIFICATION_KINDS.slice(0, 6)).toEqual(["addDamageType", "changeDamageType", "extraTargets", "extendRange", "addRider", "extraDice"]);
    expect(EXECUTABLE_KINDS.slice(0, 6)).toEqual(["addDamageType", "extraDice", "addRider", "extendRange", "extraTargets", "changeDamageType"]);
  });
});

describe.skipIf(pf2e.missing)("which spells it applies to", () => {
  const list = (cands, ctx) => applyPendingSpellshape(cands, pending(MOD()), ctx);
  const ctx = { opponentEnergy: { fire: 2 } };
  it("an energy spell is kept, a fire one included; a non-energy spell is filtered out (Array, the live shape)", () => {
    const out = list([spellCand({ id: "a", damageTypes: ["fire"] }), spellCand({ id: "b", damageTypes: ["cold", "bludgeoning"] }), spellCand({ id: "c", damageTypes: ["bludgeoning"] }), spellCand({ id: "d", damageTypes: [] }), spellCand({ id: "e", damageTypes: undefined }), stride, endTurn], ctx);
    expect(out.filter((c) => c.type === "cast").map((c) => c.id)).toEqual(["a", "b"]);
    expect(out.some((c) => c.type === "stride")).toBe(true);
  });
  it("each of the eight types qualifies, mental/poison/etc. do not; a Set of types is read too", () => {
    for (const t of EIGHT) expect(list([spellCand({ damageTypes: [t] })], ctx)).toHaveLength(1);
    for (const t of ["bludgeoning", "mental", "poison", "spirit", "piercing", "slashing"]) expect(list([spellCand({ damageTypes: [t] })], ctx)).toHaveLength(0);
    expect(list([spellCand({ damageTypes: new Set(["sonic"]) })], ctx)).toHaveLength(1);
  });
  it("the candidate carries its own type and rank in spellshape.selfResistance and the cast options hold them", () => {
    const [c] = list([spellCand({ damageTypes: ["fire"], castRank: 3 })], ctx);
    expect(c.spellshape.selfResistance).toEqual({ type: "fire", rank: 3 });
    const opts = applyModificationToCast({ candidate: c, modification: c.spellshape.modification });
    expect(opts).toEqual({ selfResistance: { type: "fire", rank: 3 }, label: expect.stringMatching(/resistance/i) });
  });
  it("a heightened cast and a cantrip give their own ranks (rank 5 at level 1; a rank-4 cantrip)", () => {
    expect(list([spellCand({ castRank: 5 })], ctx)[0].spellshape.selfResistance.rank).toBe(5);
    expect(list([spellCand({ castRank: 4, traits: ["cantrip", "fire"] })], ctx)[0].spellshape.selfResistance.rank).toBe(4);
  });
  it("a spell whose rank cannot be read is not offered (no guessed rank)", () => {
    expect(list([spellCand({ castRank: undefined })], ctx)).toHaveLength(0);
  });
  it("the type follows the opponents' damage: most dealt wins, ties by table order, none known: the cast spell's own type", () => {
    const type = (tally, damageTypes = ["fire", "cold"]) => list([spellCand({ damageTypes })], { opponentEnergy: tally })[0].spellshape.selfResistance.type;
    expect(type({ cold: 3, fire: 1 })).toBe("cold");
    expect(type({ sonic: 2, acid: 2 })).toBe("acid"); // tie: table order acid first
    expect(type({ void: 1, force: 1 })).toBe("force");
    expect(type({}, ["cold", "fire"])).toBe("cold"); // none known: the spell's own (first energy) type
    expect(type(undefined, ["bludgeoning", "sonic"])).toBe("sonic");
  });
  it("the pending-spellshape list built by buildCandidateList reads the opponents' tally for the type pick", () => {
    const turnState = { ...initAgentTurnState(), actionsRemaining: 2, pendingSpellshape: pending(MOD()) };
    const spells = [{ id: "s1", slug: "burst", label: "Burst", cost: 1, rangeSquares: 10, save: "reflex", basic: true, entryId: "e1", damageTypes: ["fire", "cold"], castRank: 2 }];
    const list = buildCandidateList({ opponents: [{ id: "o1", name: "Orc", hasLineOfSight: true, distanceSquares: 3 }], readyActions: [], readySpells: spells, turnState, opponentEnergy: { fire: 2, cold: 1 } });
    expect(list.find((c) => c.type === "cast").spellshape.selfResistance).toEqual({ type: "fire", rank: 2 });
  });
  it("the pending module's own modificationExecutable (the one the candidate builders use) accepts only the reviewed record", () => {
    expect(pendingExecutable(MOD())).toBe(true);
    expect(pendingExecutable({ ...MOD(), types: ["fire"] })).toBe(false);
  });
  it("another pending kind is unaffected: extraDice still rewrites a basic-save cast", () => {
    const extra = { kind: "extraDice", dice: "1d6", damageType: "fire" };
    const [c] = applyPendingSpellshape([spellCand({ damageTypes: ["bludgeoning"] })], { slug: "x", modification: extra, setAtAction: 1 });
    expect(c.spellshape.modification).toEqual(extra);
    expect(c.spellshape.selfResistance).toBeUndefined();
  });
});

describe("the spell's rank (live shape: the heightened rank differs from system.level.value)", () => {
  it("splitSpellFields reads spell.rank, not level.value; a missing rank falls back to level.value like the cast stamp", () => {
    expect(splitSpellFields({ id: "s", rank: 4, system: { level: { value: 1 }, traits: { value: [] } } }, {}, {}).castRank).toBe(4);
    expect(splitSpellFields({ id: "s", system: { level: { value: 2 }, traits: { value: [] } } }, {}, {}).castRank).toBe(2);
  });
});

describe.skipIf(pf2e.missing)("the allow-list row and the selfEffect carve-out", () => {
  it("energy-ablation is allow-listed with the classified modification", () => {
    expect(isInFeatAllowlist("energy-ablation")).toBe(true);
    expect(FEAT_ALLOWLIST.caster.has("energy-ablation")).toBe(true);
    expect(sameModification(FEAT_STATE_META["energy-ablation"].modification, MOD())).toBe(true);
  });
  it("the pinned feat (selfEffect and all) is a spellshape descriptor", () => {
    const d = parseTargetedFeat(featItem());
    expect(d?.shape).toBe("spellshape");
    expect(d.cost).toBe(1);
    expect(sameModification(d.params.modification, MOD())).toBe(true);
  });
  it("a drifted text keeps the selfEffect refusal (the carve-out is by hash)", () => {
    const item = featItem();
    item.system.description = { ...item.system.description, value: item.system.description.value.replace("equal to the spell's rank", "equal to twice the spell's rank") };
    const out = explainTargetedFeat(item);
    expect(out.descriptor).toBeNull();
    expect(out.reason).toMatch(/selfEffect/);
  });
  it("another feat with a selfEffect is still refused: the pinned text under another slug (class gate bypassed), and the slug with other text", () => {
    const other = featItem();
    other.slug = "some-other-feat"; other.system.slug = "some-other-feat";
    other.system.traits = { ...other.system.traits, value: [...other.system.traits.value, "fighter"] };
    const a = explainTargetedFeat(other);
    expect(a.descriptor).toBeNull();
    expect(a.reason).toMatch(/selfEffect/);
    const sameSlugOtherText = featItem();
    sameSlugOtherText.system.description = { value: "<p>Something else entirely.</p>" };
    const b = explainTargetedFeat(sameSlugOtherText);
    expect(b.descriptor).toBeNull();
    expect(b.reason).toMatch(/selfEffect/);
  });
});

describe.skipIf(pf2e.missing)("the offer policy", () => {
  const entry = { itemId: "f1", slug: "energy-ablation", name: "Energy Ablation", cost: 1, traits: [], modification: undefined, effectSummary: "x" };
  const readySpells = (over = {}) => [{ id: "s1", slug: "burst", label: "Burst", cost: 1, rangeSquares: 10, save: "reflex", basic: true, entryId: "e1", damageTypes: ["fire"], castRank: 2, ...over }];
  const opponents = [{ id: "o1", name: "Orc", hasLineOfSight: true, distanceSquares: 3 }];
  const PICKS = [{ type: "feat", slug: "energy-ablation", itemId: "f1", kind: "spellshape", targetId: null }];
  const offered = ({ spells = readySpells(), actions = 3, opponentEnergy = { cold: 1 } } = {}) => {
    const turnState = { ...initAgentTurnState(), actionsRemaining: actions };
    const featVocabulary = buildFeatVocabulary({ spellshapeEntries: [{ ...entry, modification: MOD() }], turnState });
    const list = buildCandidateList({ opponents, readyActions: [], readySpells: spells, turnState, featVocabulary, maneuverPicks: PICKS, opponentEnergy });
    return list.some((c) => c.type === "feat" && c.kind === "spellshape");
  };
  it("offered with a ready energy spell, 3 actions and an opponent known to deal energy", () => { expect(offered()).toBe(true); });
  it("not offered with no ready energy spell (a non-energy one only)", () => { expect(offered({ spells: readySpells({ damageTypes: ["bludgeoning"] }) })).toBe(false); });
  it("not offered with no ready spell candidate at all", () => { expect(offered({ spells: [] })).toBe(false); });
  it("not offered with under 2 actions", () => { expect(offered({ actions: 1 })).toBe(false); });
  it("not offered when the only energy spell costs the last action too (feat 1 + spell 2 > 2)", () => { expect(offered({ actions: 2, spells: readySpells({ cost: 2 }) })).toBe(false); });
  it("not offered when no opponent is known to deal an energy type", () => { expect(offered({ opponentEnergy: {} })).toBe(false); });
  it("offered with exactly 2 actions and a 1-action energy spell", () => { expect(offered({ actions: 2 })).toBe(true); });
  it("another spellshape feat is not subject to the policy (extraDice offered with no opponent energy)", () => {
    const extra = { kind: "extraDice", dice: "1d6", damageType: "fire" };
    const turnState = initAgentTurnState();
    const featVocabulary = buildFeatVocabulary({ spellshapeEntries: [{ ...entry, slug: "test-shape", modification: extra }], turnState });
    const list = buildCandidateList({ opponents, readyActions: [], readySpells: readySpells(), turnState, featVocabulary, maneuverPicks: [{ ...PICKS[0], slug: "test-shape" }], opponentEnergy: {} });
    expect(list.some((c) => c.type === "feat" && c.kind === "spellshape")).toBe(true);
  });
});

describe("what opponents are known to deal", () => {
  const npcStrike = (types) => ({ type: "strike", item: { type: "melee", system: { damageRolls: Object.fromEntries(types.map((t, i) => [`r${i}`, { damage: "1d6", damageType: t }])) } } });
  const caster = (types) => ({ spellcasting: { contents: [{ spells: { contents: [{ system: { damage: Object.fromEntries(types.map((t, i) => [`d${i}`, { type: t, formula: "1d6" }])) } }] } }] } });
  it("counts Strike and spell energy damage types, ignoring physical ones", () => {
    const tally = opponentEnergyTally([
      { system: { actions: [npcStrike(["fire", "slashing"])] }, ...caster(["cold"]) },
      { system: { actions: [npcStrike(["fire"])] } },
    ]);
    expect(tally).toEqual({ fire: 2, cold: 1 });
  });
  it("an unreadable actor contributes nothing and never throws", () => {
    expect(opponentEnergyTally([null, {}, { system: { actions: "x" } }, { spellcasting: 3 }])).toEqual({});
  });
});

describe.skipIf(pf2e.missing)("the effect copy and the cast-time grant", () => {
  const ranks = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [String(i + 1), `Rank ${i + 1}`]));
  const energy = Object.fromEntries(EIGHT.map((t) => [t, t]));
  let prevConfig;
  beforeEach(() => { prevConfig = globalThis.CONFIG; globalThis.CONFIG = { PF2E: { ranks, energyDamageTypes: energy } }; });
  afterEach(() => { globalThis.CONFIG = prevConfig; });
  const effectDoc = () => { const d = pack(EFFECT_PATH); return { name: d.name, toObject: () => structuredClone({ _id: d._id, name: d.name, type: "effect", system: d.system }) }; };
  const actorWith = () => {
    const created = [];
    return { created, actor: { type: "character", items: [], getRollOptions: () => [], createEmbeddedDocuments: vi.fn(async (_t, docs) => { created.push(...docs); return docs; }) } };
  };
  const deps = (over = {}) => ({ fromUuid: vi.fn(async () => effectDoc()), localize: (k) => k, ...over });

  it("creates the pack effect with both picks set in rulesSelections (fire at rank 3) on the caster", async () => {
    const { actor, created } = actorWith();
    const made = await createAblationEffect(actor, { type: "fire", rank: 3 }, deps());
    expect(made).toBeTruthy();
    expect(created).toHaveLength(1);
    expect(created[0].name).toBe("Effect: Energy Ablation");
    expect(created[0].flags.pf2e.rulesSelections).toEqual({ energyAblationType: "fire", energyAblationRank: "3" });
    expect(created[0].system.duration).toMatchObject({ unit: "rounds", value: 1, expiry: "turn-end" });
    expect(created[0].system.rules.find((r) => r.key === "Resistance")).toBeTruthy();
    expect(created[0].flags["pf2e-dungeon-crawl"].endsWithCombat).toBe(true);
  });
  it("a rank that is not a ChoiceSet option (0, 11, NaN) or a type outside the eight creates nothing", async () => {
    for (const bad of [{ type: "fire", rank: 0 }, { type: "fire", rank: 11 }, { type: "fire", rank: NaN }, { type: "bludgeoning", rank: 2 }]) {
      const { actor, created } = actorWith();
      expect(await createAblationEffect(actor, bad, deps())).toBeNull();
      expect(created).toHaveLength(0);
    }
  });
  it("an effect that cannot be found, or an actor that refuses, gives null and never throws", async () => {
    const { actor } = actorWith();
    expect(await createAblationEffect(actor, { type: "fire", rank: 2 }, deps({ fromUuid: async () => null }))).toBeNull();
    const bad = { ...actor, createEmbeddedDocuments: async () => { throw new Error("no"); } };
    expect(await createAblationEffect(bad, { type: "fire", rank: 2 }, deps())).toBeNull();
  });

  const shaped = (rank = 3, type = "fire") => ({ id: "cast:s:o1", type: "cast", summary: "x", spellshape: { slug: "energy-ablation", modification: MOD(), baseSummary: "x", selfResistance: { type, rank } } });
  it("after a successful cast the effect is created with the candidate's type and rank (the cast rank, not level.value)", async () => {
    const { actor, created } = actorWith();
    const out = await applyEnergyAblationAfterCast({ candidate: shaped(4, "cold"), executionResult: { ok: true }, actor }, deps());
    expect(out).toBeTruthy();
    expect(created[0].flags.pf2e.rulesSelections).toEqual({ energyAblationType: "cold", energyAblationRank: "4" });
  });
  it("a cast that failed to start (no result) creates nothing and spellshapeCastFailed still keeps the record", async () => {
    const { actor, created } = actorWith();
    const c = shaped();
    expect(spellshapeCastFailed(c, null)).toBe(true);
    expect(await applyEnergyAblationAfterCast({ candidate: c, executionResult: null, actor }, deps())).toBeNull();
    expect(created).toHaveLength(0);
  });
  it("an unperformed or skipped result creates nothing", async () => {
    const { actor, created } = actorWith();
    expect(await applyEnergyAblationAfterCast({ candidate: shaped(), executionResult: { performed: false }, actor }, deps())).toBeNull();
    expect(await applyEnergyAblationAfterCast({ candidate: shaped(), executionResult: { skipped: true }, actor }, deps())).toBeNull();
    expect(created).toHaveLength(0);
  });
  it("a cast with another spellshape (or none) creates nothing", async () => {
    const { actor, created } = actorWith();
    const other = { ...shaped(), spellshape: { slug: "x", modification: { kind: "extraDice", dice: "1d6", damageType: "fire" }, baseSummary: "x" } };
    expect(await applyEnergyAblationAfterCast({ candidate: other, executionResult: {}, actor }, deps())).toBeNull();
    expect(await applyEnergyAblationAfterCast({ candidate: { type: "cast" }, executionResult: {}, actor }, deps())).toBeNull();
    expect(created).toHaveLength(0);
  });
});

describe("wiring (source pins)", () => {
  const loop = read(new URL("../scripts/combat-agent-loop.mjs", import.meta.url), "utf8");
  it("the agent loop grants the resistance only after the spellshapeCastFailed early return", () => {
    const failed = loop.indexOf("if (spellshapeCastFailed(candidate, executionResult))");
    const grant = loop.indexOf("applyEnergyAblationAfterCast(");
    expect(failed).toBeGreaterThan(0);
    expect(grant).toBeGreaterThan(failed);
  });
  it("the turn builder hands the opponents' energy tally to the candidate builder", () => {
    const turn = read(new URL("../scripts/combat-agent-turn.mjs", import.meta.url), "utf8");
    expect(turn).toContain("opponentEnergy: opponentEnergyTally(");
    expect(turn).toContain("...castRankField(spell), // #4038"); // the area-spell ready list carries the cast rank too
  });
});
