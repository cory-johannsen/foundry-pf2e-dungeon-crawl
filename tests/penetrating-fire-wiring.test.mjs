// #2283 WIRING (owner lesson from #2663: a step the fixtures skip failed live): Penetrating Fire through the REAL entry
// points the game uses. Offering: getPendingAgentTurn -> buildPendingAgentTurn (computeGunslingerVocabularyEntries with the
// real cover input -> buildFeatVocabulary -> buildFeatCandidates). Execution: applyAgentDecision -> executeFeatCandidate ->
// executeGunslingerFeat -> executePenetratingFire -> the real rollAndApplyStrikeAtVariant. Real feat text, real sizes, a
// real pistol; nothing here calls an executor or builder directly.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { installGlobals, turnState } from "./helpers/feat-execution-fixture.mjs";
import { G, pfSetup } from "./helpers/penetrating-fire-fixture.mjs";

beforeEach(() => {
  installGlobals();
  globalThis.ChatMessage = { ...(globalThis.ChatMessage ?? {}), getSpeaker: () => ({}) };
});
afterEach(() => vi.restoreAllMocks());

const penetrating = (list) => list.filter((e) => e.gunslingerKind === "penetratingFire");

describe("the real turn builder offers Penetrating Fire only with a real lesser-cover pair", () => {
  it("offers one entry per (near, far) pair with the real cover input, at cost 2", async () => {
    const s = pfSetup();
    const pending = await getPendingAgentTurn(s.combat);
    const entries = penetrating(pending.featVocabulary);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ type: "feat", kind: "gunslinger", cost: 2, targetId: "near", secondTargetId: "far", weaponId: s.weapon.id });
    expect(entries[0].slug).toContain("penetrating-fire");
    expect(entries[0].effectSummary).toMatch(/Penetrating Fire/);
  });
  it("offers nothing when no foe stands between (the second foe is off the line)", async () => {
    const s = pfSetup({ foes: [{ id: "near", at: [2, 0], creature: "goblin" }, { id: "far", at: [4, 3], creature: "goblin" }] });
    expect(penetrating((await getPendingAgentTurn(s.combat)).featVocabulary)).toEqual([]);
  });
  it("offers nothing when the near foe is a Huge creature (standard cover, not lesser)", async () => {
    const s = pfSetup({ foes: [{ id: "near", at: [2, 0], creature: "giant" }, { id: "far", at: [6, 0], creature: "goblin" }] });
    expect(penetrating((await getPendingAgentTurn(s.combat)).featVocabulary)).toEqual([]);
  });
  it("still offers the pair when a cover item also covers the far foe (its cover stays)", async () => {
    const s = pfSetup({ covers: [[3, 0]] });
    expect(penetrating((await getPendingAgentTurn(s.combat)).featVocabulary)).toHaveLength(1);
  });
  it("offers nothing behind a wall, unloaded, with 1 action left, after a finisher, or without the feat", async () => {
    const walled = pfSetup({ walls: [{ move: 20, door: 0, ds: 0, c: [3 * G, -G, 3 * G, G] }] });
    expect(penetrating((await getPendingAgentTurn(walled.combat)).featVocabulary)).toEqual([]);
    const unloaded = pfSetup({ loaded: false });
    expect(penetrating((await getPendingAgentTurn(unloaded.combat)).featVocabulary)).toEqual([]);
    const oneAction = pfSetup({ actions: 1 });
    expect(penetrating((await getPendingAgentTurn(oneAction.combat)).featVocabulary)).toEqual([]);
    const finisher = pfSetup();
    turnState(finisher.combat).finisherUsed = true;
    expect(penetrating((await getPendingAgentTurn(finisher.combat)).featVocabulary)).toEqual([]);
    const without = pfSetup({ withFeat: false });
    expect(penetrating((await getPendingAgentTurn(without.combat)).featVocabulary)).toEqual([]);
  });
  it("a persisted pick becomes a real candidate carrying the weapon, both targets and the feat's cost", async () => {
    const s = pfSetup();
    const entry = penetrating((await getPendingAgentTurn(s.combat)).featVocabulary)[0];
    turnState(s.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
    const candidate = (await getPendingAgentTurn(s.combat)).candidates.find((c) => c.type === "feat" && c.gunslingerKind === "penetratingFire");
    expect(candidate).toMatchObject({ kind: "gunslinger", targetId: "near", secondTargetId: "far", weaponId: s.weapon.id, cost: 2 });
  });
});
