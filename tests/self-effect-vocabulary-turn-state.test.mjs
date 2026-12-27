import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { computeSelfEffectVocabularyEntries } from "../scripts/combat-leaves-4.mjs";
import { installGlobals, makeCombatant } from "./helpers/feat-execution-fixture.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

// #4083: after a non-cantrip cast the post-cast pending turn listed only Psi Strikes and Apparition's Enhancement; Energy Ward and Bespell Strikes (the two whose choices come
// from the cast stamp) were missing from the FIRST build and present on a later read (live 0.134.655, verifier, five fresh casts). Psi/Apparition gate on the turn state the build
// captured at its top; Energy Ward/Bespell read the stamp through a SECOND, later read of the stored flag inside choiceSelfEffectEntries. The two reads of one build must agree: the
// build hands its own turn state to the vocabulary, and the entries' cast context comes from that object. Real pack feat and effect (pf2e 8.7.2), stamp in the live shape.
const pf2e = checkPf2eDataDir();
const pack = (rel) => JSON.parse(readFileSync(join(pf2e.packsDir, rel), "utf8"));
const sl = (n) => String(n).toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const STAMP = { type: "cast", index: 0, strike: null, spellCast: { cantrip: false, rank: 2, types: ["acid"] } };

function world(storedLastAction) {
  const doc = pack("feats/class/sorcerer/level-6/energy-ward.json");
  const feat = { id: "feat-ew", uuid: "Actor.a.Item.feat-ew", slug: "energy-ward", name: doc.name, type: "feat", system: { ...structuredClone(doc.system), slug: "energy-ward", frequency: { max: 1, per: "turn", value: 1 } }, flags: { pf2e: { rulesSelections: {} } } };
  const c = makeCombatant({ id: "pc", gx: 0, gy: 0, disposition: 1, type: "character", action: [], feat: [feat], effect: [] });
  const a = c.actor;
  a.level = 11; a.items = [feat]; a.getRollOptions = () => ["self:level:11"]; a.system.actions = []; a.itemTypes = { feat: [feat], action: [], effect: [] }; a.combatant = c;
  const flags = { agentTurnState: { combatantId: "pc", round: 1, turn: 0, actionsRemaining: 2, mapIncrement: 0, maneuverPicks: [], lastAction: storedLastAction } };
  c.combat = { id: "cb", round: 1, turn: 0, combatants: [c], getFlag: (_m, k) => flags[k], setFlag: async () => {} };
  globalThis.game.combat = c.combat;
  const eff = pack("feat-effects/effect-energy-ward.json");
  globalThis.fromUuid = vi.fn(async (uuid) => ({ name: eff.name, slug: sl(eff.name), system: eff.system, uuid, toObject: () => ({ _id: eff._id, name: eff.name, type: "effect", system: structuredClone(eff.system), flags: {}, _stats: {} }) }));
  return { actor: a };
}
const ward = (entries) => entries.filter((e) => e.slug.startsWith("energy-ward:"));
beforeEach(() => { installGlobals(); });

describe("#4083: the vocabulary's cast context is the build's own turn state", () => {
  it.skipIf(pf2e.missing)("the stored flag does not carry the stamp yet but the build's turn state does: all eight Energy Ward entries at +2 (the first post-cast build)", async () => {
    const { actor } = world(null);
    const entries = await computeSelfEffectVocabularyEntries(actor, 2, { turnState: { actionsRemaining: 2, lastAction: STAMP } });
    expect(ward(entries).map((e) => e.slug).sort()).toEqual(["acid", "cold", "electricity", "fire", "force", "sonic", "vitality", "void"].map((t) => `energy-ward:${t}+2`));
  });
  it.skipIf(pf2e.missing)("no turn state passed: the stored flag is read as before (a caller that has none is unchanged)", async () => {
    const { actor } = world(STAMP);
    expect(ward(await computeSelfEffectVocabularyEntries(actor, 2))).toHaveLength(8);
    const none = world(null);
    expect(ward(await computeSelfEffectVocabularyEntries(none.actor, 2))).toHaveLength(0);
  });
  it.skipIf(pf2e.missing)("the build's turn state wins when the stored flag disagrees (a stored stamp, a build state with no cast: nothing is offered)", async () => {
    const { actor } = world(STAMP);
    expect(ward(await computeSelfEffectVocabularyEntries(actor, 2, { turnState: { actionsRemaining: 2, lastAction: { type: "strike" } } }))).toHaveLength(0);
  });
  it.skipIf(pf2e.missing)("two reads of one state agree: the entries of the first and the second call are identical", async () => {
    const { actor } = world(null);
    const state = { actionsRemaining: 2, lastAction: STAMP };
    const first = await computeSelfEffectVocabularyEntries(actor, 2, { turnState: state });
    const second = await computeSelfEffectVocabularyEntries(actor, 2, { turnState: state });
    expect(first.map((e) => e.slug)).toEqual(second.map((e) => e.slug));
  });
});

describe("#4083: the pending-turn build hands its own turn state to the vocabulary (source pin)", () => {
  it("buildPendingAgentTurn passes { turnState } to computeSelfEffectVocabularyEntries", () => {
    const src = readCombatSource();
    expect(src).toContain("computeSelfEffectVocabularyEntries(combatant.actor, turnState.actionsRemaining, { turnState })");
  });
});
