// #4108: a spell attack (the single castAttack, Split Shot, Split Hex's attack form, Cascading Ray) against an opponent the light model reads as
// hidden. RAW (pf2e 8.7.2 conditions, Hidden): the attacker "must succeed at a flat check (DC 11) when targeting you with an attack, spell, or other
// effect or it fails to affect you. Area effects aren't subject to this flat check." #4081 and #4107 put that flat check in every spell-attack executor;
// what was missing is the target pool (the candidate builders read the observed opponents only) and the resolver at execution. #4130 was the single
// Elemental Blast: its vocabulary was fixed and the pick was still dropped by buildFeatCandidates, so EVERY effect here is run END TO END: the real turn path
// (getPendingAgentTurn builds the vocabulary and the candidates, applyAgentDecision resolves and executes), not only the vocabulary builder.
// Not in this ticket (named limits, #4132): the single-target save and debuff spells (`cast`, `castDebuff`) roll no flat check and stay observed-only.
import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("../scripts/light-adapter.mjs", async (orig) => ({ ...(await orig()), visibilityBetween: vi.fn(() => "clear") }));
import { visibilityBetween } from "../scripts/light-adapter.mjs";
import { readFileSync } from "node:fs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { castSplitHex } from "../scripts/spellshape-extra-targets.mjs";
import { buildAttackSpellCandidates, buildCandidateList } from "../scripts/agent-candidates.mjs";
import { resolveOpponentForTurn, resolveAttackTargetForTurn } from "../scripts/combat-leaves-4.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";
import { installGlobals as installMagus, magusSetup, scriptedStrike, spellDoc, targetFixture, real } from "./helpers/magus-fixture.mjs";

const { packsDir } = requirePf2eDataDir();
const pack = (rel) => JSON.parse(readFileSync(`${packsDir}/feats/class/${rel}.json`, "utf8"));
const HIDDEN_NOTE = /hidden.*DC 11/i;

let flatTotals; // one flat-check total per roll, in order
let log;
function installLog() {
  log = [];
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { log.push(["flat"]); this.total = flatTotals.shift() ?? 20; return this; }
    async toMessage() {}
  };
  globalThis.ChatMessage = { ...(globalThis.ChatMessage ?? {}), create: vi.fn(async (d) => { log.push(["chat", d.content]); }), getWhisperRecipients: () => [], getSpeaker: ({ token } = {}) => ({ token }) };
  globalThis.foundry = { ...(globalThis.foundry ?? {}), utils: { ...(globalThis.foundry?.utils ?? {}), escapeHTML: (s) => s } };
}
/** `hiddenIds`: the combatant ids the light model reads as hidden to the caster (by token id `tok-<id>` or the fixture's own token id). */
const hide = (...tokens) => visibilityBetween.mockImplementation((_c, _a, token) => (tokens.includes(token) || tokens.includes(token?.id) ? "hidden" : "clear"));
const attackMsg = (outcome) => ({ flags: { pf2e: { context: { outcome } } }, rolls: [{ total: 17, dice: [{ faces: 20, results: [{ result: 12, active: true }] }] }] });
const damageRoll = (alters = []) => ({ total: 10, alter: async (m) => { alters.push(m); return { total: 10 * m, mult: m }; } });
const order = () => log.map((l) => l[0]).filter((k) => k !== "chat"); // the AI turn cards are chat too; the order of the rolls is what is pinned

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: () => undefined };
  globalThis.CONFIG.Dice = { rolls: [class { constructor(f) { this.formula = f; } async evaluate() { return this; } async alter(m) { return { mult: m }; } }] };
  installLog();
  flatTotals = [];
  visibilityBetween.mockReset();
  visibilityBetween.mockReturnValue("clear");
});

// ---- the single castAttack, Split Shot and Split Hex (the attack form): the real turn path -------------------------------------------------
function liveFeat(doc, id) {
  const sys = doc.system;
  return {
    id, slug: sys.slug ?? doc.name.toLowerCase().replace(/ /g, "-"), name: doc.name, type: "feat", uuid: `Actor.atk.Item.${id}`, img: "x.webp",
    system: { actionType: sys.actionType, actions: sys.actions, traits: { value: [...sys.traits.value] }, frequency: null, selfEffect: null, rules: [], description: { value: sys.description.value } },
    flags: { pf2e: { rulesSelections: {} } }, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}
/** foes: [{ id, gx }] ; `spellSystem` overrides the spell's system fields. */
function setup({ feat = null, level = 5, foes = [{ id: "seen", gx: 2 }, { id: "hid", gx: 1 }], spellSystem = {}, spellExtra = {}, outcome = "success", picks = [] } = {}) {
  const alters = [];
  const sp = {
    id: "sp1", slug: "ray", name: "Ray",
    system: { traits: { value: [] }, level: { value: 1 }, location: {}, area: null, target: { value: "1 creature" }, time: { value: "2" }, range: { value: "60 feet" }, duration: { value: "", sustained: false }, damage: { d1: { type: "fire" } }, defense: { passive: { statistic: "ac" } }, ...spellSystem },
    rollAttack: vi.fn(async () => { log.push(["attack"]); game.messages.contents.push(attackMsg(outcome)); }),
    rollDamage: vi.fn(async () => damageRoll(alters)),
    loadVariant: vi.fn(() => null),
    ...spellExtra,
  };
  const entry = { id: "e1", tradition: "arcane", system: { prepared: { value: "innate" } }, statistic: { dc: { value: 20 } }, cast: vi.fn(async () => { log.push(["cast"]); }), spells: { contents: [sp] } };
  const attacker = makeCombatant({ id: "atk", gx: 0, gy: 0, disposition: -1, type: "character", actions: [makeStrike(makeWeapon({ id: "w", slug: "fist" }))] });
  attacker.actor.spellcasting = { contents: [entry] };
  attacker.actor.level = level;
  attacker.actor.getActiveTokens = () => [{}];
  if (feat) attacker.actor.itemTypes.feat = [feat];
  const mk = ({ id, gx }) => {
    const f = makeCombatant({ id, gx, gy: 0, disposition: 1 });
    Object.assign(f.actor, { conditions: [], getCondition: () => null, armorClass: { value: 15 }, size: "med", isImmuneTo: () => false });
    f.actor.attributes.ac = { value: 15 };
    f.actor.saves = { will: { roll: async () => { game.messages.contents.push({ flags: { pf2e: { context: { outcome: "failure" } } } }); } } };
    f.actor.applyDamage = vi.fn(async () => {});
    f.toggleDefeated = vi.fn(async () => {});
    return f;
  };
  const foeList = foes.map(mk);
  const combat = makeCombat(attacker, foeList, { picks });
  combat.turns = [attacker, ...foeList];
  for (const c of [attacker, ...foeList]) c.parent = combat;
  attacker.combat = combat;
  const by = Object.fromEntries(foeList.map((f) => [f.id, f]));
  return { attacker, combat, entry, sp, alters, by, ...by };
}

describe("the single castAttack against a hidden foe, through the real turn path", () => {
  it("control: the light model reads the foe as hidden (a Strike is offered with the DC 11 note and the observed foe is unmarked)", async () => {
    const w = setup();
    hide(w.hid.token);
    const { candidates } = await getPendingAgentTurn(w.combat);
    expect(candidates.find((c) => c.id.includes("strike") && c.targetId === "hid")?.summary).toMatch(HIDDEN_NOTE);
  });
  it("is offered with the DC 11 note, and the observed foe's offer is unchanged", async () => {
    const w = setup();
    hide(w.hid.token);
    const { candidates } = await getPendingAgentTurn(w.combat);
    const hid = candidates.find((c) => c.id === "castAttack:ray:hid");
    expect(hid).toBeTruthy();
    expect(hid.summary).toMatch(HIDDEN_NOTE);
    expect(candidates.find((c) => c.id === "castAttack:ray:seen").summary).toBe("Ray vs seen");
  });
  it("executes: the DC 11 flat check is rolled BEFORE the attack; a pass rolls the attack once", async () => {
    const w = setup();
    hide(w.hid.token);
    flatTotals = [11];
    await getPendingAgentTurn(w.combat);
    log.length = 0;
    await applyAgentDecision(w.combat, "atk", "castAttack:ray:hid", "r");
    expect(order()).toEqual(["cast", "flat", "attack"]);
    expect(w.sp.rollAttack).toHaveBeenCalledTimes(1);
    expect(w.hid.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
  it("a failed flat check (10) spends the action, rolls no attack and deals no damage", async () => {
    const w = setup();
    hide(w.hid.token);
    flatTotals = [10];
    await getPendingAgentTurn(w.combat);
    log.length = 0;
    await applyAgentDecision(w.combat, "atk", "castAttack:ray:hid", "r");
    expect(order()).toEqual(["cast", "flat"]);
    expect(log.filter((l) => l[0] === "chat").map((l) => String(l[1])).join(" ")).toMatch(/spell attack/);
    expect(w.sp.rollAttack).not.toHaveBeenCalled();
    expect(w.hid.actor.applyDamage).not.toHaveBeenCalled();
    expect(turnState(w.combat).actionsRemaining).toBe(1);
  });
  it("a hidden foe beyond the spell's range is not offered (the observed one is)", async () => {
    const w = setup({ foes: [{ id: "seen", gx: 1 }, { id: "hid", gx: 20 }] }); // 60 ft = 12 squares
    hide(w.hid.token);
    const { candidates } = await getPendingAgentTurn(w.combat);
    expect(candidates.some((c) => c.id === "castAttack:ray:hid")).toBe(false);
    expect(candidates.some((c) => c.id === "castAttack:ray:seen")).toBe(true);
  });
  it("a hidden foe with no line of sight is not offered (the pure builder, the summary shape of hiddenOpponentFacts)", () => {
    const blind = { id: "h", name: "Shade", distanceSquares: 2, hasLineOfSight: false, visibility: "hidden" };
    const spell = { id: "sp", slug: "ray", label: "Ray", entryId: "e", cost: 2, rangeSquares: 12 };
    expect(buildAttackSpellCandidates({ readyAttackSpells: [spell], opponents: [blind], actionsRemaining: 3 })).toEqual([]);
    expect(buildAttackSpellCandidates({ readyAttackSpells: [spell], opponents: [{ ...blind, hasLineOfSight: true }], actionsRemaining: 3 })[0].summary).toMatch(HIDDEN_NOTE);
  });
  it("a stealth-matrix hidden foe is still not offered (named limit of #4075)", async () => {
    const w = setup();
    const matrix = { hid: { atk: "hidden" } };
    w.combat.getFlag = ((orig) => (m, k) => (k === "detection" ? matrix : orig(m, k)))(w.combat.getFlag);
    hide(w.hid.token);
    const { candidates } = await getPendingAgentTurn(w.combat);
    expect(candidates.some((c) => c.id === "castAttack:ray:hid")).toBe(false);
  });
  it("cast and castDebuff (single-target save and debuff spells) never name a hidden foe, and the resolver refuses its id there (#4132)", async () => {
    const w = setup({ spellSystem: { defense: { save: { statistic: "will", basic: false } } } });
    hide(w.hid.token);
    const { candidates } = await getPendingAgentTurn(w.combat);
    expect(candidates.some((c) => c.targetId === "hid" && /^cast/.test(c.type))).toBe(false);
    expect(resolveOpponentForTurn(w.combat, w.attacker, "hid")).toBeUndefined(); // cast / castDebuff keep this observed-only resolver
    expect(resolveAttackTargetForTurn(w.combat, w.attacker, "hid")?.id).toBe("hid");
  });
});

describe("Split Shot through the real turn path with a hidden foe", () => {
  const FEAT = liveFeat(pack("sorcerer/level-4/split-shot"), "ss1");
  async function pair(w, firstId) {
    w.combat.getFlag(MODULE_ID, "agentTurnState").maneuverPicks = [{ type: "feat", slug: "split-shot", targetId: null, rationale: "r" }];
    await getPendingAgentTurn(w.combat);
    await applyAgentDecision(w.combat, "atk", "feat:ss1", "r");
    const { candidates } = await getPendingAgentTurn(w.combat);
    return candidates.find((c) => c.id === `castAttack:ray:${firstId}`);
  }
  it("a hidden primary with an observed second: ONE attack roll, the hidden target's own flat check first; the observed target rolls none", async () => {
    const w = setup({ feat: FEAT });
    hide(w.hid.token);
    flatTotals = [15];
    const c = await pair(w, "hid");
    expect(c.spellshape.extraTargets).toMatchObject({ mode: "singleRollHalf", secondTargetId: "seen" });
    log.length = 0;
    await applyAgentDecision(w.combat, "atk", c.id, "r");
    expect(order()).toEqual(["cast", "flat", "attack"]);
    expect(w.sp.rollAttack).toHaveBeenCalledTimes(1);
    expect(w.hid.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(w.seen.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
  it("an observed primary with a hidden second: the hidden second rolls its own check, a miss leaves it unaffected and the first is still hit", async () => {
    const w = setup({ feat: FEAT });
    hide(w.hid.token);
    flatTotals = [3];
    const c = await pair(w, "seen");
    expect(c.spellshape.extraTargets).toMatchObject({ secondTargetId: "hid" });
    log.length = 0;
    await applyAgentDecision(w.combat, "atk", c.id, "r");
    expect(order()).toEqual(["cast", "flat", "attack"]);
    expect(w.seen.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(w.hid.actor.applyDamage).not.toHaveBeenCalled();
  });
  it("both hidden: each target rolls its own check; the first missing and the second passing rolls the attack at the second only", async () => {
    const w = setup({ feat: FEAT, foes: [{ id: "h1", gx: 1 }, { id: "h2", gx: 2 }] });
    hide(w.h1.token, w.h2.token);
    flatTotals = [4, 12];
    const c = await pair(w, "h1");
    log.length = 0;
    await applyAgentDecision(w.combat, "atk", c.id, "r");
    expect(order()).toEqual(["cast", "flat", "flat", "attack"]);
    expect(w.sp.rollAttack.mock.calls[0][2].target).toBe(w.h2.actor);
    expect(w.h1.actor.applyDamage).not.toHaveBeenCalled();
    expect(w.h2.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
});

describe("Split Hex through the real turn path with a hidden foe", () => {
  const FEAT = liveFeat(pack("witch/level-18/split-hex"), "sh1");
  const hexSystem = { traits: { value: ["hex", "curse"] }, duration: { value: "1 minute", sustained: false }, range: { value: "30 feet" } };
  async function pair(w, firstId) {
    w.combat.getFlag(MODULE_ID, "agentTurnState").maneuverPicks = [{ type: "feat", slug: "split-hex", targetId: null, rationale: "r" }];
    await getPendingAgentTurn(w.combat);
    await applyAgentDecision(w.combat, "atk", "feat:sh1", "r");
    return (await getPendingAgentTurn(w.combat)).candidates;
  }
  it("the attack form: a hidden primary is offered and resolved, its flat check comes before the attack", async () => {
    const w = setup({ feat: FEAT, level: 9, spellSystem: hexSystem });
    const variant = { ...w.sp, isVariant: true };
    w.sp.loadVariant = vi.fn(() => variant);
    hide(w.hid.token);
    flatTotals = [14];
    const candidates = await pair(w);
    const c = candidates.find((x) => x.id === "castAttack:ray:hid");
    expect(c.spellshape.extraTargets).toMatchObject({ mode: "lowerRank", secondTargetId: "seen" });
    log.length = 0;
    await applyAgentDecision(w.combat, "atk", c.id, "r");
    expect(order()).toEqual(["cast", "flat", "attack", "attack"]); // the hidden primary, then the observed second (no flat check)
    expect(w.hid.actor.applyDamage).toHaveBeenCalled();
  });
  it("the save form (a `cast` hex) never pairs with a hidden foe: no flat check exists for it (#4132)", async () => {
    const w = setup({ feat: FEAT, level: 9, spellSystem: { ...hexSystem, defense: { save: { statistic: "will", basic: false } } } });
    w.sp.loadVariant = vi.fn(() => ({ ...w.sp, isVariant: true }));
    hide(w.hid.token);
    const candidates = await pair(w);
    expect(candidates.some((c) => /^cast(Debuff)?$/.test(c.type) && (c.targetId === "hid" || c.spellshape?.extraTargets?.secondTargetId === "hid"))).toBe(false);
  });
});

describe("the executor boundary keeps the save form observed-only (added late: a model-supplied id cannot reach castSplitHex's `cast` branch through the turn path)", () => {
  it("castSplitHex with a `cast` candidate naming a hidden id resolves nothing and casts nothing; the attack form resolves it", async () => {
    const FEAT = liveFeat(pack("witch/level-18/split-hex"), "sh1");
    const w = setup({ feat: FEAT, level: 9, spellSystem: { traits: { value: ["hex", "curse"] }, duration: { value: "1 minute", sustained: false }, range: { value: "30 feet" } } });
    hide(w.hid.token);
    const core = { castSpellEntry: vi.fn(async () => { log.push(["cast"]); }), applyAttackSpellOutcome: vi.fn(async () => {}), applySaveSpellOutcome: vi.fn(async () => "failure"), inRangeAndSight: () => true };
    const cand = (type) => ({ type, id: `${type}:ray:hid`, spellId: "sp1", entryId: "e1", targetId: "hid", save: "will", spellshape: { slug: "split-hex", modification: { kind: "extraTargets", count: 1, mode: "lowerRank" }, extraTargets: { mode: "lowerRank", secondTargetId: "seen" } } });
    w.attacker.actor.spellcasting.contents[0].spells.contents[0].loadVariant = () => w.sp;
    w.hid.actor.saves = { will: {} };
    expect(await castSplitHex(w.combat, w.attacker, cand("cast"), core)).toBeNull();
    expect(core.castSpellEntry).not.toHaveBeenCalled();
    flatTotals = [15, 15];
    await castSplitHex(w.combat, w.attacker, cand("castAttack"), core);
    expect(core.castSpellEntry).toHaveBeenCalledTimes(1);
  });
});

// ---- Cascading Ray: the real turn path of the magus fixture ----------------------------------------------------------------------------------
describe("Cascading Ray against a hidden foe, through the real turn path", () => {
  function ray({ picks = [] } = {}) {
    installMagus();
    installLog();
    globalThis.game.settings = { get: () => undefined };
    globalThis.CONFIG.Dice.rolls = [class DamageRoll { constructor(f) { this.formula = f; } async evaluate() { this.total = 7; return this; } async alter() { return this; } }];
    const spell = spellDoc("ray-of-frost", { rank: 2, attackOutcome: "success" });
    const hit = targetFixture({ id: "hit", gx: 1, gy: 0 });
    const hid = targetFixture({ id: "hid", gx: 6, gy: 0 });
    const base = magusSetup({ strikes: [scriptedStrike("longsword", [])], spells: [spell], foes: [hit, hid], picks, feats: [real("cascading-ray")] });
    installLog();
    const last = { hit: true, spellRank: 2, fromSlot: true, damageTypes: ["fire"], targetIds: ["hit"], spellId: spell.id, entryId: "e1", mapVariant: 1 };
    const ts = base.combat.getFlag(MODULE_ID, "agentTurnState");
    ts.lastAction = { type: "spellstrike", index: 0, strike: null, spellstrike: last };
    ts.mapIncrement = 3;
    ts.actionsRemaining = 1;
    return { ...base, spell, hid, hit, last };
  }
  it("is offered against a hidden foe within 120 ft with the DC 11 note, and executes: the flat check first, a miss rolls no ray", async () => {
    const r = ray({ picks: [{ type: "feat", slug: "spellstrike:cascading-ray", targetId: "hid", rationale: "r" }] });
    visibilityBetween.mockImplementation((_c, _a, token) => (token === r.hid.token ? "hidden" : "clear"));
    flatTotals = [5];
    const { candidates } = await getPendingAgentTurn(r.combat);
    const c = candidates.find((x) => x.kind === "cascadingRay" && x.targetId === "hid");
    expect(c).toBeTruthy();
    expect(c.summary).toMatch(HIDDEN_NOTE);
    log.length = 0;
    await applyAgentDecision(r.combat, "mag", c.id, "r");
    expect(order()).toEqual(["flat"]);
    expect(log.filter((l) => l[0] === "chat").map((l) => String(l[1])).join(" ")).toMatch(/spell attack/);
    expect(r.spell.rollAttack).not.toHaveBeenCalled();
    expect(r.hid.actor.applyDamage).not.toHaveBeenCalled();
  });
  it("a passed flat check rolls the ray once and deals damage", async () => {
    const r = ray({ picks: [{ type: "feat", slug: "spellstrike:cascading-ray", targetId: "hid", rationale: "r" }] });
    visibilityBetween.mockImplementation((_c, _a, token) => (token === r.hid.token ? "hidden" : "clear"));
    flatTotals = [11];
    const { candidates } = await getPendingAgentTurn(r.combat);
    log.length = 0;
    await applyAgentDecision(r.combat, "mag", candidates.find((x) => x.kind === "cascadingRay" && x.targetId === "hid").id, "r");
    expect(order()).toEqual(["flat"]);
    expect(r.spell.rollAttack).toHaveBeenCalledTimes(1);
    expect(r.hid.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
});

describe("computeSpellstrikeVocabularyEntries: only cascadingRay reads ctx.hiddenOpponents", async () => {
  const { computeSpellstrikeVocabularyEntries } = await import("../scripts/combat-leaves-4.mjs");
  const foe = (id, distanceFeet = 30) => ({ id, name: id, hasLineOfSight: true, distanceFeet, distanceSquares: distanceFeet / 5, token: { id: `t-${id}` }, actor: { id: `a-${id}` } });
  function entries(kindSlug, hidden) {
    installMagus();
    const spell = spellDoc("ray-of-frost", { rank: 2 });
    const base = magusSetup({ strikes: [scriptedStrike("longsword", [])], spells: [spell], foes: [targetFixture({ id: "hit", gx: 1, gy: 0 })], picks: [], feats: [real(kindSlug)], charged: kindSlug === "cascading-ray" });
    const featureCtx = { spellstrikeCharged: kindSlug === "cascading-ray", lastSpellstrike: { hit: true, targetIds: ["hit"], spellId: spell.id, entryId: "e1", damageTypes: ["fire"], spellRank: 2 } };
    return computeSpellstrikeVocabularyEntries(base.magus.actor, [foe("seen")], 1, { featureCtx, gridDistanceFt: 5, worldTime: 0, hiddenOpponents: hidden, adjacent: () => false, sideIds: new Set() });
  }
  it("Cascading Ray names the hidden foe (with the note) and the observed one", () => {
    const out = entries("cascading-ray", [foe("hid")]).filter((e) => e.kind === "cascadingRay");
    expect(out.map((e) => e.targetId).sort()).toEqual(["hid", "seen"]);
    expect(out.find((e) => e.targetId === "hid").summary).toMatch(HIDDEN_NOTE);
    expect(out.find((e) => e.targetId === "seen").summary).not.toMatch(/hidden/i);
  });
  it("a hidden foe beyond 120 ft, with no line of sight, or already damaged by the Spellstrike is not offered", () => {
    const out = entries("cascading-ray", [foe("far", 130), { ...foe("blind"), hasLineOfSight: false }, foe("hit")]).filter((e) => e.kind === "cascadingRay");
    expect(out.map((e) => e.targetId)).toEqual(["seen"]);
  });
  it("magusAnalysis does NOT see a hidden foe (and does see the observed one, so the check is not vacuous)", () => {
    const out = entries("maguss-analysis", [foe("hid")]).filter((e) => e.kind === "magusAnalysis");
    expect(out.map((e) => e.targetId)).toEqual(["seen"]);
  });
});
