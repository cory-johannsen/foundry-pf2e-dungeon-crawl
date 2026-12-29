// #4107: Cascading Ray, Split Shot and Split Hex (the attack form) roll their own spell attacks outside castAttackSpellAndApplyRoll, so #4081's concealed (DC 5) /
// hidden (DC 11) flat check never reached them. Pack text (pf2e 8.7.2 conditions): Concealed "must succeed at a flat check (DC 5) when targeting you with an attack, spell, or
// other effect. If the check fails, you aren't affected."; Hidden DC 11. Same helper as #4081 (lightFlatCheckMisses, attackName "spell attack"): the check comes BEFORE the attack
// roll, a miss spends the attack (the action and the cast already happened) and rolls nothing. (#4132 later added the same per-target check to Split Hex's save form.)
import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("../scripts/light-adapter.mjs", async (orig) => ({ ...(await orig()), visibilityBetween: vi.fn(() => "clear") }));
import { visibilityBetween } from "../scripts/light-adapter.mjs";
import { castSplitShot, castSplitHex } from "../scripts/spellshape-extra-targets.mjs";
import { executeSpellstrikeSupport } from "../scripts/dungeon-combat.mjs";
import { installGlobals as installMagus, magusSetup, scriptedStrike, spellDoc, targetFixture, real } from "./helpers/magus-fixture.mjs";

const MODULE = "pf2e-dungeon-crawl";
let flatTotals; // one flat-check total per roll, in order
let log;
function install() {
  log = [];
  globalThis.foundry = { ...(globalThis.foundry ?? {}), utils: { ...(globalThis.foundry?.utils ?? {}), escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: vi.fn(async (d) => { log.push(["chat", d.content]); }), getWhisperRecipients: () => [] };
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { log.push(["flat"]); this.total = flatTotals.shift() ?? 20; return this; }
    async toMessage() {}
  };
}
const visibilityByTarget = (map) => visibilityBetween.mockImplementation((_c, _a, token) => map[token?.id] ?? "clear");

// ---- Split Shot / Split Hex at the executor boundary (live shapes as tests/spellshape-extra-targets-execute.test.mjs) ----
const attackMessage = (outcome, total, natural) => ({ flags: { pf2e: { context: { outcome } } }, rolls: [{ total, dice: [{ faces: 20, results: [{ result: natural, active: true }] }] }] });
function splitTarget(id) {
  return { id, name: id, token: { id: `tok-${id}` }, actor: { saves: { will: {} }, applyDamage: vi.fn(async () => {}), attributes: { immunities: [], ac: { value: 15 } } } };
}
function splitWorld({ hex = false } = {}) {
  const rollDamage = vi.fn(async () => ({ total: 10, alter: vi.fn(async (m) => ({ total: 10 * m })) }));
  const variant = { id: "sp1", isVariant: true, system: {}, rollDamage };
  const spell = {
    id: "sp1", name: "Spell", rank: 3, system: { traits: { value: hex ? ["hex"] : ["attack"] }, duration: { value: "", sustained: false }, level: { value: 1 }, range: { value: "30 feet" }, location: {} },
    loadVariant: vi.fn(() => variant), rollDamage,
    rollAttack: vi.fn(async () => { log.push(["attack"]); game.messages.contents.push(attackMessage("success", 17, 12)); }),
  };
  variant.rollAttack = spell.rollAttack;
  const entry = { id: "e1", statistic: { dc: { value: 20 } }, system: { prepared: { value: "innate" }, slots: {} }, spells: { contents: [spell] } };
  const combat = { scene: { grid: { size: 100, distance: 5 } } };
  const combatant = { id: "c1", name: "Mage", token: { id: "tok-c" }, actor: { level: 9, spellcasting: { contents: [entry] } }, combat };
  const all = { A: splitTarget("A"), B: splitTarget("B") };
  const core = {
    castSpellEntry: vi.fn(async () => { log.push(["cast"]); }),
    applyAttackSpellOutcome: vi.fn(async (_c, t) => { log.push(["apply", t.id]); }),
    applySaveSpellOutcome: vi.fn(async (_c, t) => { log.push(["save", t.id]); return "failure"; }),
    applyDefeatIfReducedToZero: vi.fn(async () => {}),
    resolveOpponent: vi.fn((_combat, _c, id) => all[id]),
    inRangeAndSight: vi.fn(() => true),
  };
  const base = { spellId: "sp1", entryId: "e1", targetId: "A", cost: 2, save: "will", summary: "Spell vs A" };
  const candidate = (type, mod, mode) => ({ ...base, type, id: `${type}:spell:A`, spellshape: { slug: "split", modification: mod, baseSummary: "Spell vs A", extraTargets: { mode, secondTargetId: "B", secondTargetName: "B" } } });
  return { spell, combatant, combat, all, core, candidate };
}
const SHOT = { kind: "extraTargets", count: 1, mode: "singleRollHalf" };
const HEX = { kind: "extraTargets", count: 1, mode: "lowerRank" };
const order = () => log.map((l) => l[0] + (l[1] && l[0] !== "chat" ? `:${l[1]}` : ""));

beforeEach(() => {
  install();
  flatTotals = [];
  visibilityBetween.mockReset();
  visibilityBetween.mockReturnValue("clear");
  globalThis.game = { user: { isGM: true, flags: { pf2e: { settings: {} } }, update: vi.fn(async () => {}) }, messages: { contents: [] }, i18n: { format: (k) => k }, packs: { get: () => undefined }, settings: { get: () => undefined } };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("Split Shot", () => {
  it("a concealed first target that fails DC 5 (4): no attack roll when both targets miss, and the card says spell attack", async () => {
    const w = splitWorld();
    visibilityByTarget({ "tok-A": "concealed", "tok-B": "hidden" });
    flatTotals = [4, 10];
    const out = await castSplitShot(w.combat, w.combatant, w.candidate("castAttack", SHOT, "singleRollHalf"), w.core);
    expect(out).toBe("failure");
    expect(w.spell.rollAttack).not.toHaveBeenCalled();
    expect(w.core.applyAttackSpellOutcome).not.toHaveBeenCalled();
    expect(order()).toEqual(["cast", "flat", "chat", "flat", "chat"]);
    expect(log.filter((l) => l[0] === "chat").map((l) => l[1]).join(" ")).toMatch(/spell attack/);
  });
  it("first target misses its check (concealed, 4) but the second passes (hidden, 11): the one roll is made, only the second target is affected", async () => {
    const w = splitWorld();
    visibilityByTarget({ "tok-A": "concealed", "tok-B": "hidden" });
    flatTotals = [4, 11];
    await castSplitShot(w.combat, w.combatant, w.candidate("castAttack", SHOT, "singleRollHalf"), w.core);
    expect(w.spell.rollAttack).toHaveBeenCalledTimes(1);
    expect(w.core.applyAttackSpellOutcome).not.toHaveBeenCalled(); // the first target is not affected
    expect(w.all.B.actor.applyDamage).toHaveBeenCalledTimes(1); // the second takes its half
  });
  it("first passes (5), second fails (hidden, 10): the roll is made, the first is resolved, the second takes nothing", async () => {
    const w = splitWorld();
    visibilityByTarget({ "tok-A": "concealed", "tok-B": "hidden" });
    flatTotals = [5, 10];
    await castSplitShot(w.combat, w.combatant, w.candidate("castAttack", SHOT, "singleRollHalf"), w.core);
    expect(w.spell.rollAttack).toHaveBeenCalledTimes(1);
    expect(w.core.applyAttackSpellOutcome).toHaveBeenCalledTimes(1);
    expect(w.all.B.actor.applyDamage).not.toHaveBeenCalled();
    expect(w.spell.rollDamage).not.toHaveBeenCalled();
  });
  it("clear targets roll no flat check: exactly the old behaviour", async () => {
    const w = splitWorld();
    flatTotals = [1, 1];
    await castSplitShot(w.combat, w.combatant, w.candidate("castAttack", SHOT, "singleRollHalf"), w.core);
    expect(order()).toEqual(["cast", "attack", "apply:A"]);
    expect(w.all.B.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
});

describe("Split Hex (attack form)", () => {
  it("each target gets its own check before its own attack roll; a failed check rolls nothing for that target", async () => {
    const w = splitWorld({ hex: true });
    visibilityByTarget({ "tok-A": "concealed", "tok-B": "hidden" });
    flatTotals = [4, 11];
    await castSplitHex(w.combat, w.combatant, w.candidate("castAttack", HEX, "lowerRank"), w.core);
    expect(order()).toEqual(["cast", "flat", "chat", "flat", "attack", "apply:B"]);
    expect(w.spell.rollAttack).toHaveBeenCalledTimes(1);
  });
  it("first passes, second fails: only the first is rolled and applied", async () => {
    const w = splitWorld({ hex: true });
    visibilityByTarget({ "tok-A": "hidden", "tok-B": "concealed" });
    flatTotals = [11, 4];
    await castSplitHex(w.combat, w.combatant, w.candidate("castAttack", HEX, "lowerRank"), w.core);
    expect(order()).toEqual(["cast", "flat", "attack", "apply:A", "flat", "chat"]);
  });
  it("#4132: the save form (a `cast` hex) rolls the flat check per target too, before that target's save; a miss is unaffected (no save), the other target still resolves", async () => {
    const w = splitWorld({ hex: true });
    visibilityByTarget({ "tok-A": "concealed", "tok-B": "hidden" });
    flatTotals = [4, 11];
    await castSplitHex(w.combat, w.combatant, w.candidate("cast", HEX, "lowerRank"), w.core);
    expect(order()).toEqual(["cast", "flat", "chat", "flat", "save:B"]);
  });
});

// ---- Cascading Ray through the real turn path (the magus fixture of tests/magus-feats-exec.test.mjs) ----
describe("Cascading Ray", () => {
  function ray() {
    installMagus();
    install();
    globalThis.CONFIG.Dice.rolls = [class DamageRoll { constructor(f) { this.formula = f; } async evaluate() { this.total = 7; return this; } async alter() { return this; } }];
    const spell = spellDoc("ray-of-frost", { rank: 2, attackOutcome: "success" });
    const hit = targetFixture({ id: "hit", gx: 1, gy: 0 });
    const far = targetFixture({ id: "far", gx: 6, gy: 0 });
    const base = magusSetup({ strikes: [scriptedStrike("longsword", [])], spells: [spell], foes: [hit, far], picks: [], feats: [real("cascading-ray")] });
    install(); // the magus setup replaces the chat and roll globals: reinstall the logging ones after it
    const last = { hit: true, spellRank: 2, fromSlot: true, damageTypes: ["fire"], targetIds: ["hit"], spellId: spell.id, entryId: "e1", mapVariant: 1 };
    const ts = base.combat.getFlag(MODULE, "agentTurnState");
    ts.lastAction = { type: "spellstrike", index: 0, strike: null, spellstrike: last };
    ts.mapIncrement = 3;
    ts.actionsRemaining = 1;
    return { ...base, spell, far, last };
  }
  // the executor the turn path calls (as tests/magus-feats-exec.test.mjs does): a hidden target is not offered by the candidate builder, so the executor is driven directly
  async function run(r) {
    const item = r.magus.actor.itemTypes.feat.find((f) => f.slug === "cascading-ray");
    return executeSpellstrikeSupport(r.combat, r.magus, { type: "feat", kind: "cascadingRay", slug: "spellstrike:cascading-ray", itemId: item.id, cost: 1, targetId: "far" });
  }
  it("a concealed target that fails DC 5 (4): no attack roll, no damage, the card says spell attack, the attack is spent (a light-hidden target is never resolved by this executor: resolveOpponentForTurn)", async () => {
    const r = ray();
    visibilityBetween.mockImplementation((_c, _a, token) => (token === r.far.token ? "concealed" : "clear"));
    flatTotals = [4];
    const result = await run(r);
    expect(result.performed).toBe(true);
    expect(result.attacks).toBe(1);
    expect(r.spell.rollAttack).not.toHaveBeenCalled();
    expect(r.far.actor.applyDamage).not.toHaveBeenCalled();
    expect(log.filter((l) => l[0] === "chat").map((l) => l[1]).join(" ")).toMatch(/spell attack/);
    expect(log.map((l) => l[0])).toEqual(["flat", "chat"]);
  });
  it("a concealed target that passes DC 5 (5): the ray is rolled and deals damage as before", async () => {
    const r = ray();
    visibilityBetween.mockImplementation((_c, _a, token) => (token === r.far.token ? "concealed" : "clear"));
    flatTotals = [5];
    await run(r);
    expect(r.spell.rollAttack).toHaveBeenCalledTimes(1);
    expect(r.far.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
  it("a clear target rolls no flat check", async () => {
    const r = ray();
    flatTotals = [1];
    await run(r);
    expect(log.filter((l) => l[0] === "flat")).toHaveLength(0);
    expect(r.spell.rollAttack).toHaveBeenCalledTimes(1);
  });
});
