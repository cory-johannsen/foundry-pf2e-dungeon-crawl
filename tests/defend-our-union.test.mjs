// #4089: Defend Our Union (Beast Lord, level 16, reaction): "You and your companion are within 15 feet of each other, and a foe successfully Strikes your united companion. ...
// You can immediately Stride toward the triggering enemy and can make a Strike against them if they would be ... within your melee reach. If this Strike is successful, reduce the
// damage to your companion by your level, or twice your level if the Strike was a critical success."
// The feat is the REAL pf2e 8.7.2 pack item (its real text, so the pin's descriptionHash really matches). Live shapes (#4015/#4077/#4113): the pair flag { actorId, tokenId } on
// both actors; a minion companion is an NPC with no combatant, reached through `unitedLordOf`/the token stand-in; `args.item` is the weapon/melee item of the card, `args.damage` a
// DamageRoll (total + instances). The Stride and Strike primitives are the module's own (strideByPosture, npcStrikeSeries), injected: Task 1's static read found they accept the stand-in
// (NOT proven live). Made-up names.
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { buildPin, FEAT_PATH } from "../tools/gen-defend-our-union-pin.mjs";
import { hasDefendOurUnion, setDefendOurUnionPin, unionReduction, defendOurUnionFor } from "../scripts/defend-our-union.mjs";
import { UNITED_FLAG } from "../scripts/united-companions.mjs";

const MODULE = "pf2e-dungeon-crawl";
const PACK = checkPf2eDataDir();
const FEAT = PACK.ok ? JSON.parse(readFileSync(`${PACK.packsDir}/${FEAT_PATH}`, "utf8")) : null;
const featItem = (over = {}) => ({ type: "feat", name: FEAT.name, slug: "defend-our-union", system: structuredClone(FEAT.system), ...over });

const mkActor = (id, { flags = {}, items = [], hp = 20, level = 16, type = "character" } = {}) => {
  const f = { [MODULE]: { ...flags } };
  return { id, name: id, type, level, flags: f, getFlag: (m, k) => f[m]?.[k], items, statuses: new Set(), system: { details: { level: { value: level } }, attributes: { hp: { value: hp } }, movement: { speeds: { land: { value: 30 } } } } };
};
function world({ feat = true, agent = true, companionHasCombatant = false, gapSquares = 1, foeSquares = 6, reactionUsed = false, hp = 20, pair = true, level = 16 } = {}) {
  const lordActor = mkActor("lord-actor", { level, items: feat ? [featItem()] : [], flags: { agentControlled: agent, [UNITED_FLAG]: { actorId: "wolf-base", tokenId: "ct1" } } });
  const wolfActor = mkActor("wolf-base", { type: "npc", hp, flags: pair ? { [UNITED_FLAG]: { actorId: "lord-actor", tokenId: "lt1" } } : {} });
  const foeActor = mkActor("goblin", { type: "npc", level: 3 });
  const tok = (id, actor, gx, disposition) => ({ id, name: id, x: gx * 100, y: 0, width: 1, height: 1, actor, disposition });
  const lordToken = tok("lt1", lordActor, 0, 1);
  const wolfToken = tok("ct1", wolfActor, gapSquares, 1);
  const foeToken = tok("ft1", foeActor, foeSquares, -1);
  const scene = { id: "s1", grid: { size: 100, distance: 5 }, tokens: [lordToken, wolfToken, foeToken] };
  [lordToken, wolfToken, foeToken].forEach((t) => { t.parent = scene; });
  const lord = { id: "lord", name: "lord", token: lordToken, tokenId: "lt1", actor: lordActor, isDefeated: false, getFlag: (_m, k) => lordActor.flags[MODULE][k] };
  const foe = { id: "foe", name: "goblin", token: foeToken, tokenId: "ft1", actor: foeActor, isDefeated: false, getFlag: () => undefined };
  const members = [lord, foe];
  if (companionHasCombatant) members.push({ id: "wolfc", name: "wolf", token: wolfToken, tokenId: "ct1", actor: wolfActor, isDefeated: false, getFlag: () => undefined });
  const combat = { id: "c1", round: 3, scene, combatants: members };
  const target = companionHasCombatant ? members[2] : { id: "ct1", token: wolfToken, actor: wolfActor, name: "ct1", isDefeated: false, tokenOnly: true };
  return { combat, lord, foe, target, lordActor, wolfActor, lordToken, foeToken };
}
const strikeAction = { slug: "sword", reachSquares: 1, melee: true };
function coreOf(w, { outcome = "success", inReach = (squares) => squares >= 1, distanceAfterStride = 1 } = {}) {
  return {
    getReactionUsed: vi.fn(() => false),
    markReactionUsed: vi.fn(async () => {}),
    detectableOpponents: vi.fn(() => [w.foe]),
    pf2eDistanceFeet: vi.fn((a, b) => Math.abs(a.x - b.x) / 100 * 5),
    npcStrikeActions: vi.fn(() => [strikeAction]),
    inStrikeReach: vi.fn((_c, _m, _t, squares) => (w.strided ? distanceAfterStride <= squares : false)),
    strideByPosture: vi.fn(async () => { w.strided = true; return "moved"; }),
    npcStrikeSeries: vi.fn(async () => [outcome]),
  };
}
const hit = (over = {}) => ({ total: 20, args: { damage: { total: 20, instances: [{ type: "slashing" }] }, item: { type: "weapon", actor: { id: "goblin" } }, token: { id: "ct1" } }, ...over });
const run = (w, core, over = {}) => defendOurUnionFor({ combat: w.combat, target: w.target, attacker: w.foe, args: hit().args, total: 20, core, ...over });

beforeEach(() => { if (PACK.ok) setDefendOurUnionPin(buildPin(PACK.packsDir)); });

describe.skipIf(!PACK.ok)("#4089: the pin and the reduction", () => {
  it("hasDefendOurUnion: the real pack feat counts, a drifted text, a feat by another name or no pin does not", () => {
    expect(hasDefendOurUnion({ items: [featItem()] })).toBe(true);
    const drifted = featItem();
    drifted.system.description.value += "<p>edited</p>";
    expect(hasDefendOurUnion({ items: [drifted] })).toBe(false);
    expect(hasDefendOurUnion({ items: [featItem({ name: "Something Else" })] })).toBe(false);
    expect(hasDefendOurUnion({ items: [] })).toBe(false);
    setDefendOurUnionPin(null);
    expect(hasDefendOurUnion({ items: [featItem()] })).toBe(false);
  });
  it("unionReduction: the level on a success, twice the level on a critical success, nothing on a miss", () => {
    expect(unionReduction(16, "success")).toBe(16);
    expect(unionReduction(16, "criticalSuccess")).toBe(32);
    expect(unionReduction(16, "failure")).toBe(0);
    expect(unionReduction(16, "criticalFailure")).toBe(0);
    expect(unionReduction(16, null)).toBe(0);
    expect(unionReduction(NaN, "success")).toBe(0);
  });
});

describe.skipIf(!PACK.ok)("#4089: the reaction", () => {
  it("a hit on the companion within 15 feet: the lord Strides toward the foe, Strikes at variant 0, the reaction is spent; a success reduces by the level", async () => {
    const w = world();
    const core = coreOf(w);
    const out = await run(w, core);
    expect(out).toMatchObject({ reduction: 16 });
    expect(core.strideByPosture).toHaveBeenCalledTimes(1);
    expect(core.strideByPosture.mock.calls[0][1]).toBe(w.lord);
    expect(core.strideByPosture.mock.calls[0][3]).toBe(w.foe);
    expect(core.strideByPosture.mock.calls[0][4]).toMatchObject({ suppressReactions: true });
    expect(core.npcStrikeSeries).toHaveBeenCalledTimes(1);
    expect(core.npcStrikeSeries.mock.calls[0].slice(1, 5)).toEqual([w.lord, w.foe, "sword", [0]].slice(0, 4));
    expect(core.markReactionUsed).toHaveBeenCalledWith(w.combat, "lord", 3);
  });
  it("a critical success reduces by twice the level; a miss reduces nothing but the reaction is spent", async () => {
    const crit = world();
    expect(await run(crit, coreOf(crit, { outcome: "criticalSuccess" }), { total: 100 })).toMatchObject({ reduction: 32 });
    const miss = world();
    const core = coreOf(miss, { outcome: "failure" });
    expect(await run(miss, core)).toMatchObject({ reduction: 0 });
    expect(core.markReactionUsed).toHaveBeenCalledTimes(1);
  });
  it("the reduction is never more than the damage (never below 0)", async () => {
    const w = world();
    expect(await run(w, coreOf(w, { outcome: "criticalSuccess" }), { total: 10 })).toMatchObject({ reduction: 10 });
  });
  it("a minion companion with no combatant and a companion with a combatant both trigger it", async () => {
    for (const companionHasCombatant of [false, true]) {
      const w = world({ companionHasCombatant });
      expect(await run(w, coreOf(w)), `combatant ${companionHasCombatant}`).toMatchObject({ reduction: 16 });
    }
  });
  it("nothing is offered: a companion 20 feet away, a spent reaction, no feat, a drifted feat, no Strike reachable after the Stride, damage 0, a spell, not united", async () => {
    const far = world({ gapSquares: 4 });
    expect(await run(far, coreOf(far))).toBeNull();
    const spent = world();
    const spentCore = coreOf(spent);
    spentCore.getReactionUsed = vi.fn(() => true);
    expect(await run(spent, spentCore)).toBeNull();
    const none = world({ feat: false });
    expect(await run(none, coreOf(none))).toBeNull();
    const out = world({ foeSquares: 40 });
    const outCore = coreOf(out);
    expect(await run(out, outCore)).toBeNull(); // 200 feet: beyond Speed 30 + reach 5
    expect(outCore.strideByPosture).not.toHaveBeenCalled();
    const zero = world();
    expect(await run(zero, coreOf(zero), { total: 0 })).toBeNull();
    const spell = world();
    expect(await run(spell, coreOf(spell), { args: { ...hit().args, item: { type: "spell", actor: { id: "goblin" } } } })).toBeNull();
    const notUnited = world({ pair: false });
    expect(await run(notUnited, coreOf(notUnited))).toBeNull();
  });
  it("a hit that is not a foe's (the attacker is no opponent of the lord) triggers nothing", async () => {
    const w = world();
    const core = coreOf(w);
    core.detectableOpponents = vi.fn(() => []);
    expect(await run(w, core)).toBeNull();
    expect(core.markReactionUsed).not.toHaveBeenCalled();
  });
  it("a lord that cannot get the Strike after the Stride still spends the reaction and reduces nothing", async () => {
    const w = world();
    const core = coreOf(w, { distanceAfterStride: 5 }); // still 5 squares away after the Stride
    expect(await run(w, core)).toMatchObject({ reduction: 0 });
    expect(core.npcStrikeSeries).not.toHaveBeenCalled();
    expect(core.markReactionUsed).toHaveBeenCalledTimes(1);
  });
  it("a player-controlled lord gets a note and no action", async () => {
    const w = world({ agent: false });
    const core = coreOf(w);
    const note = vi.fn();
    const out = await run(w, core, { note });
    expect(out).toBeNull();
    expect(note).toHaveBeenCalledTimes(1);
    expect(String(note.mock.calls[0][0])).toMatch(/Defend Our Union/);
    expect(core.strideByPosture).not.toHaveBeenCalled();
    expect(core.markReactionUsed).not.toHaveBeenCalled();
  });
  it("never throws: a failing Stride or Strike spends the reaction, reduces nothing, and returns", async () => {
    const w = world();
    const core = coreOf(w);
    core.npcStrikeSeries = vi.fn(async () => { throw new Error("boom"); });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await run(w, core)).toMatchObject({ reduction: 0 });
    } finally { spy.mockRestore(); }
    expect(await defendOurUnionFor({ combat: null, target: null, attacker: null, args: null, total: 5, core })).toBeNull();
  });
});

// The seam: a PC's Strike on the united minion companion (no combatant) through interceptDamage reaches the lord, and the reduction rides the champion's resistance slot.
import * as inter from "../scripts/reaction-intercept.mjs";
import { applyDamageWithProtection } from "../scripts/dungeon-combat.mjs";

function installStubs() {
  globalThis.foundry = { utils: { randomID: () => "rid", escapeHTML: (s) => s } };
  globalThis.ChatMessage = { calls: [], create: async (d) => { ChatMessage.calls.push(d); return { id: "m", ...d }; }, getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.ui = { notifications: { warn: vi.fn() } };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} }, users: { activeGM: { isSelf: true } },
    i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k },
    messages: { contents: [], get() { return null; } }, combats: { contents: [], get(id) { return this.contents.find((c) => c.id === id) ?? null; } },
    actors: { party: { members: [{ id: "pc-actor" }] } },
    settings: { get: (_m, key) => (key === "reactionInterception" ? true : ({ movementStepDelayMs: 0, agentServiceUrl: "", dungeonRuns: {} })[key]) },
    packs: { get: () => null }, system: { version: "8.7.2" }, pf2e: { Modifier: class { constructor(d) { Object.assign(this, d); } } },
  };
  inter.resetInterceptionState({ verified: true });
}
describe.skipIf(!PACK.ok)("#4089: through interceptDamage", () => {
  beforeEach(() => { installStubs(); });
  const scene = (over = {}) => {
    const w = world(over);
    const pcActor = mkActor("pc-actor", { level: 5 });
    pcActor.hasPlayerOwner = true;
    const pcToken = { id: "pt1", name: "pc", x: 700, y: 0, width: 1, height: 1, actor: pcActor, disposition: -1, parent: w.combat.scene };
    // the PC is the foe here (a human-driven attacker): it replaces the NPC goblin
    const pc = { id: "pc", name: "pc", token: pcToken, tokenId: "pt1", actor: pcActor, isDefeated: false, getFlag: (_m, k) => (k === "agentControlled" ? false : undefined) };
    w.combat.combatants.splice(1, 1, pc);
    w.combat.scene.tokens.push(pcToken);
    w.combat.getFlag = (_m, k) => (k === "dungeonSlot" ? 1 : w.combat.flags?.[k]);
    w.combat.setFlag = async (_m, k, v) => { (w.combat.flags ??= {})[k] = v; };
    w.combat.flags = {};
    w.combat.combatants.get = (id) => w.combat.combatants.find((c) => c.id === id);
    game.combats.contents.push(w.combat);
    w.pc = pc;
    w.pcActor = pcActor;
    return w;
  };
  const cardArgs = (w, over = {}) => ({ damage: { total: 20, instances: [{ type: "slashing" }] }, token: { id: "ct1" }, item: { type: "weapon", actor: w.pcActor }, skipIWR: false, rollOptions: new Set(["origin:item:type:weapon"]), shieldBlockRequest: false, outcome: "success", ...over });
  it("a hit on the minion companion token: the lord reacts, the damage carries a fixed reduction (not a resistance), the GM is told", async () => {
    const w = scene();
    const core = coreOf({ ...w, foe: w.pc });
    core.detectableOpponents = vi.fn(() => [w.pc]);
    inter.setDefendOurUnionCore(() => core);
    try {
      const out = await inter.interceptDamage(w.wolfActor, cardArgs(w));
      expect(out?.__allyProtection?.reduction).toBe(16);
      expect(out?.__allyProtection?.resistance ?? 0).toBe(0); // #4159: the per-instance resistance slot is left alone
      expect(core.strideByPosture).toHaveBeenCalledTimes(1);
      expect(core.markReactionUsed).toHaveBeenCalledTimes(1);
      expect(ChatMessage.calls.some((c) => /Defend Our Union/.test(String(c.content)))).toBe(true);
    } finally { inter.setDefendOurUnionCore(null); }
  });
  it("a miss spends the reaction, adds no reduction and leaves the hit as it was", async () => {
    const w = scene();
    const core = coreOf({ ...w, foe: w.pc }, { outcome: "failure" });
    core.detectableOpponents = vi.fn(() => [w.pc]);
    inter.setDefendOurUnionCore(() => core);
    try {
      const out = await inter.interceptDamage(w.wolfActor, cardArgs(w));
      expect(out?.__allyProtection?.reduction ?? 0).toBe(0);
      expect(core.markReactionUsed).toHaveBeenCalledTimes(1);
    } finally { inter.setDefendOurUnionCore(null); }
  });
  it("a hit on a creature that is not a united companion never reaches the core", async () => {
    const w = scene({ pair: false });
    const core = coreOf({ ...w, foe: w.pc });
    inter.setDefendOurUnionCore(() => core);
    try {
      await inter.interceptDamage(w.wolfActor, cardArgs(w));
      expect(core.strideByPosture).not.toHaveBeenCalled();
    } finally { inter.setDefendOurUnionCore(null); }
  });
  // #4159: the union's fixed reduction and a champion's per-instance resistance are separate fields: neither overwrites the other.
  const withChampion = (w, level) => {
    const champActor = mkActor("champ-actor", { level, flags: { agentControlled: true }, items: [{ type: "action", name: "Retributive Strike", system: { actionType: { value: "reaction" }, rules: [] } }] });
    champActor.hasPlayerOwner = false;
    champActor.attributes = { shield: null };
    champActor.conditions = [];
    champActor.hasCondition = () => false;
    champActor.system.actions = [{ type: "strike", ready: true, slug: "sword", label: "sword", traits: [], item: { slug: "sword", isRanged: false, system: { attackEffects: { value: [] } } }, variants: [{ roll: async () => {} }], damage: async () => ({ total: 6 }) }];
    const tok = { id: "cht1", name: "champ", x: 200, y: 0, width: 1, height: 1, actor: champActor, disposition: 1, parent: w.combat.scene };
    const champ = { id: "champ", name: "champ", token: tok, tokenId: "cht1", actor: champActor, isDefeated: false, getFlag: (_m, k) => (k === "agentControlled" ? true : undefined) };
    w.combat.combatants.push(champ);
    w.combat.scene.tokens.push(tok);
  };
  it("with a champion's Retributive Strike on the same hit: both are kept, neither overwrites the other", async () => {
    for (const [lordLevel, champLevel, wantRes, wantRed] of [[16, 5, 7, 16], [3, 16, 18, 3]]) { // champion resistance is 2+level
      installStubs();
      const w = scene({ level: lordLevel });
      withChampion(w, champLevel);
      const core = coreOf({ ...w, foe: w.pc });
      core.detectableOpponents = vi.fn(() => [w.pc]);
      inter.setDefendOurUnionCore(() => core);
      try {
        const out = await inter.interceptDamage(w.wolfActor, cardArgs(w));
        expect(out?.__allyProtection?.resistance, `resistance, union ${lordLevel} vs champion ${champLevel}`).toBe(wantRes);
        expect(out?.__allyProtection?.reduction, `reduction, union ${lordLevel} vs champion ${champLevel}`).toBe(wantRed);
      } finally { inter.setDefendOurUnionCore(null); }
    }
  });
  // The whole path: interceptDamage's protection reaches pf2e as typed Resistance rules on a temporary effect.
  const pipeline = async (outcome, total) => {
    const w = scene();
    const core = coreOf({ ...w, foe: w.pc }, outcome ? { outcome } : {});
    core.detectableOpponents = vi.fn(() => [w.pc]);
    inter.setDefendOurUnionCore(() => core);
    try {
      const insts = [{ type: "fire", total: 20 }, { type: "cold", total: 5 }];
      const args = cardArgs(w, { damage: { total, get instances() { return insts; } } });
      const out = await inter.interceptDamage(w.wolfActor, args);
      const created = [];
      const actor = {
        createEmbeddedDocuments: async (_t, srcs) => { created.push(...srcs); return srcs.map(() => ({ id: "e" })); },
        applyDamage: async () => {}, deleteEmbeddedDocuments: async () => {},
      };
      await applyDamageWithProtection(actor, out, out.__allyProtection);
      return created.map((c) => c.system.rules);
    } finally { inter.setDefendOurUnionCore(null); }
  };
  it("20 fire + 5 cold: a success (16) is one fire-16 rule; a critical (32) is fire 20 + cold 5", async () => {
    expect(await pipeline(undefined, 25)).toEqual([[{ key: "Resistance", type: "fire", value: 16 }]]);
    installStubs();
    expect(await pipeline("criticalSuccess", 25)).toEqual([[{ key: "Resistance", type: "fire", value: 20 }, { key: "Resistance", type: "cold", value: 5 }]]);
  });
});
