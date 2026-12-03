// #1120: the AI history shows kinetic aura/junction state and spellshape use as
// GM-only clauses (like Mythic Points, #1117); records without the fields and every
// public page are unchanged. Fixture slugs only.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { kineticClause, spellshapeClause } from "../scripts/ui/ai-decision-details.mjs";
import { buildAiLogView } from "../scripts/ui/ai-action-log-view.mjs";
import { buildGmPageHtml, buildPublicPageHtml } from "../scripts/ai-history-pages.mjs";
import { applyAgentDecision, getPendingAgentTurn, setKineticJunctions } from "../scripts/dungeon-combat.mjs";
import { loadJunctions, kineticHistory } from "../scripts/kinetic-state.mjs";
import { spellshapeHistory } from "../scripts/spellshape-state.mjs";
import { FEAT_ALLOWLIST, FEAT_STATE_META } from "../scripts/feat-action-allowlist.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";
import { readFileSync } from "node:fs";

const base = { combatantId: "c1", round: 1, turn: 0, index: 0, summary: "Impulse", target: { id: "c2", name: "Foe" }, result: { text: "hit", tone: "success" }, source: "model", visibility: "all" };
const names = { c1: "Hero" };

describe("clauses", () => {
  it("kineticClause: aura up with element and junction, aura down, and nothing for absent/malformed", () => {
    expect(kineticClause({ kinetic: { auraActive: true, element: "fire", junctionUsed: true } })).toBe("(kinetic aura up (fire), junction used)");
    expect(kineticClause({ kinetic: { auraActive: true, element: "fire", junctionUsed: false } })).toBe("(kinetic aura up (fire))");
    expect(kineticClause({ kinetic: { auraActive: true, element: null, junctionUsed: false } })).toBe("(kinetic aura up)");
    expect(kineticClause({ kinetic: { auraActive: false, element: null, junctionUsed: false } })).toBe("(kinetic aura down)");
    for (const bad of [undefined, null, { kinetic: null }, { kinetic: "x" }, { kinetic: { auraActive: "yes" } }, {}]) expect(kineticClause(bad)).toBeNull();
  });
  it("spellshapeClause: set, and applied to a spell", () => {
    expect(spellshapeClause({ spellshape: { slug: "test-shape" } })).toBe("(Test Shape set for the next spell)");
    expect(spellshapeClause({ spellshape: { slug: "test-shape", consumedBy: "Burn" } })).toBe("(Test Shape applied to Burn)");
    for (const bad of [undefined, null, { spellshape: {} }, { spellshape: { slug: 3 } }, {}]) expect(spellshapeClause(bad)).toBeNull();
  });
});

describe("history field builders", () => {
  const state = { isKineticist: true, auraActive: true, auraElement: "fire", elements: ["fire"] };
  it("kineticHistory: Channel Elements and state-gated impulses only", () => {
    expect(kineticHistory({ kind: "kineticAura" }, {}, state)).toEqual({ auraActive: true, element: "fire", junctionUsed: false });
    expect(kineticHistory({ kind: "targetedAction", requires: [{ type: "auraActive" }], traits: ["fire"] }, { junctionFired: true }, state)).toEqual({ auraActive: true, element: "fire", junctionUsed: true });
    expect(kineticHistory({ kind: "targetedAction" }, {}, state)).toBeNull();
    expect(kineticHistory({ kind: "kineticAura" }, {}, { isKineticist: false })).toBeNull();
  });
  it("spellshapeHistory: the setting feat and the consuming cast only", () => {
    expect(spellshapeHistory({ type: "feat", kind: "spellshape", slug: "s" })).toEqual({ slug: "s" });
    expect(spellshapeHistory({ type: "cast", summary: "X [S: y]", spellshape: { slug: "s", baseSummary: "X" } })).toEqual({ slug: "s", consumedBy: "X" });
    expect(spellshapeHistory({ type: "cast", summary: "X" })).toBeNull();
    expect(spellshapeHistory({ type: "strike" })).toBeNull();
  });
});

describe("GM-only wiring", () => {
  const withState = [{ ...base, kinetic: { auraActive: true, element: "fire", junctionUsed: true }, spellshape: { slug: "test-shape", consumedBy: "Burn" } }];
  const plain = [{ ...base }];
  it("the log view gives the GM both clauses on that row only, and a non-GM never sees them", () => {
    const info = { c1: { name: "Hero", img: "h.webp" }, c2: { name: "Foe", img: "f.webp" } };
    const ALL = { combatantId: null, round: null };
    const gm = buildAiLogView([...withState, ...plain], info, { ...ALL, isGM: true });
    expect(gm.rows[0].kineticText).toBe("(kinetic aura up (fire), junction used)");
    expect(gm.rows[0].spellshapeText).toBe("(Test Shape applied to Burn)");
    expect(gm.rows[1].kineticText).toBeNull();
    expect(gm.rows[1].spellshapeText).toBeNull();
    const pub = buildAiLogView(withState, info, { ...ALL, isGM: false });
    expect(JSON.stringify(pub)).not.toMatch(/kinetic aura|Test Shape/);
  });
  it("the GM history page shows them; the public page is byte-identical to the record without them", () => {
    const gm = buildGmPageHtml(withState, { names });
    expect(gm).toContain("(kinetic aura up (fire), junction used)");
    expect(gm).toContain("(Test Shape applied to Burn)");
    expect(buildPublicPageHtml(withState, { names })).toBe(buildPublicPageHtml(plain, { names }));
    expect(buildPublicPageHtml(withState, { names })).not.toMatch(/kinetic|Test Shape/);
  });
  it("records without the fields are unchanged on the GM page", () => {
    expect(buildGmPageHtml(plain, { names })).not.toMatch(/kinetic aura|applied to/);
  });
});

// --- the executor writes the record fields -------------------------------------------------------------
const RAW = JSON.parse(readFileSync(new URL("../data/kinetic-junctions.json", import.meta.url), "utf8"));
const STRIKE = "Make a melee Strike. If you hit and deal damage, the target is Frightened 1, or Frightened 2 on a critical hit.";
const item = (slug, type) => ({ id: slug, slug, name: slug, type, system: { traits: { value: [] }, description: { value: "" } }, flags: { pf2e: { rulesSelections: {} } } });
const SLUG = "test-earth-impulse";
function kineticSetup() {
  const imp = {
    id: "imp1", slug: SLUG, name: "Test Earth Impulse", uuid: "Actor.atk.Item.imp1", type: "feat", img: "x.webp",
    system: { actionType: { value: "action" }, actions: { value: 2 }, traits: { value: ["kineticist", "impulse", "earth", "primal"] }, frequency: null, selfEffect: null, rules: [], description: { value: `<p><strong>Requirements</strong> Your kinetic aura is active.</p><hr /><p>${STRIKE}</p>` } },
    flags: { pf2e: { rulesSelections: {} } }, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
  const strike = makeStrike(makeWeapon({ id: "w", slug: "fist" }));
  for (const v of strike.variants) v.roll = vi.fn(async () => { game.messages.contents.push({ flags: { pf2e: { context: { outcome: "success" } } }, rolls: [{ total: 20, dice: [{ faces: 20, results: [{ result: 12, active: true }] }] }] }); });
  strike.damage = vi.fn(async () => ({ total: 7, alter: async () => ({ total: 14 }) }));
  strike.critical = strike.damage;
  const attacker = makeCombatant({ id: "atk", gx: 0, gy: 0, disposition: -1, type: "character", feat: [imp], actions: [strike] });
  const a = attacker.actor;
  a.items = ["kinetic-gate", "kinetic-aura", "earth-gate", "effect-kinetic-aura"].map((s) => item(s, s.startsWith("effect-") ? "effect" : "feat"));
  a.itemTypes.feat = [...a.itemTypes.feat, ...a.items.filter((i) => i.type === "feat")];
  a.itemTypes.effect = a.items.filter((i) => i.type === "effect");
  a.flags = { pf2e: { kineticist: { elements: ["earth"] } } };
  a.rollOptions = { all: { "kinetic-gate:initial:single-gate": true } };
  a.level = 5; a.getActiveTokens = () => [{}];
  const flags = {};
  a.getFlag = (_s, k) => flags[k];
  a.setFlag = vi.fn(async (_s, k, v) => { flags[k] = v; });
  a.createEmbeddedDocuments = vi.fn(async (_t, [src]) => [{ id: "e1", ...src }]);
  a.deleteEmbeddedDocuments = vi.fn(async () => []);
  const foe = makeCombatant({ id: "opp", gx: 1, gy: 0, disposition: 1 });
  Object.assign(foe.actor, { conditions: [], getCondition: () => null, armorClass: { value: 18 }, size: "med", isImmuneTo: () => false });
  foe.toggleDefeated = vi.fn(async () => {});
  const combat = makeCombat(attacker, [foe], { picks: [{ type: "feat", slug: SLUG, targetId: "opp", rationale: "r" }] });
  combat.turns = [attacker, foe];
  for (const c of [attacker, foe]) c.parent = combat;
  a.combat = combat;
  return { combat };
}

describe("history record fields", () => {
  beforeEach(() => {
    installGlobals();
    globalThis.game.settings = { get: () => undefined };
    globalThis.fromUuid = vi.fn(async (uuid) => ({ uuid, name: "Effect", slug: "x", toObject: () => ({ name: "Effect", type: "effect", system: { rules: [], slug: "x" }, flags: {} }) }));
    FEAT_ALLOWLIST.kineticist.add(SLUG);
    FEAT_STATE_META[SLUG] = { requires: [{ type: "auraActive" }, { type: "elementIs", element: "earth" }] };
    setKineticJunctions(loadJunctions(RAW));
  });
  afterEach(() => {
    FEAT_ALLOWLIST.kineticist.delete(SLUG);
    delete FEAT_STATE_META[SLUG];
    setKineticJunctions(null);
  });
  it("a state-dependent impulse records the aura, element and that its junction fired", async () => {
    const { combat } = kineticSetup();
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "atk", "feat:imp1:opp", "r");
    const rec = combat.getFlag(MODULE_ID, "agentLog").find((r) => r.candidateId === "feat:imp1:opp");
    expect(rec.kinetic).toEqual({ auraActive: true, element: "earth", junctionUsed: true });
  });
  it("a record for an ordinary action carries neither field", async () => {
    const { combat } = kineticSetup();
    combat.getFlag(MODULE_ID, "agentTurnState").maneuverPicks = [];
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "atk", "endTurn", "r").catch(() => {});
    const recs = combat.getFlag(MODULE_ID, "agentLog") ?? [];
    for (const r of recs) { expect(r).not.toHaveProperty("kinetic"); expect(r).not.toHaveProperty("spellshape"); }
  });
});
