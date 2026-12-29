// #4132: the single-target save and debuff spells (`cast`, `castDebuff`, `castDualHarm`) and Split Hex's save form against an opponent the light model
// reads as hidden. RAW (pf2e 8.7.2 conditions, Hidden): the attacker "must succeed at a flat check (DC 11) when targeting you with an attack, spell, or
// other effect or it fails to affect you. Area effects aren't subject to this flat check."; Concealed is DC 5. #4108 did the spell attacks; these paths rolled
// NO flat check, so they were not offered against hidden foes. EVERY effect here runs END TO END through the real turn path (getPendingAgentTurn builds the
// vocabulary and the candidates, applyAgentDecision resolves and executes): #4130 showed a vocabulary-only test misses the gate that drops the pick.
// The result on a flat miss is the "unaffected" one: "success" with nothing applied (these executors return SAVE degrees, where "failure" means the target
// FAILED its save, so "failure" would read as a hit). Consumers of that return, read in Task 1: the action card (SINGLE_SAVE_TYPES -> "saved"), the creature
// event log (a string other than moved/disrupted records nothing), the hazard trigger (a string counts as acted) and spellshapeCastFailed (a string means the
// cast started). None reads it as damage dealt.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

vi.mock("../scripts/light-adapter.mjs", async (orig) => ({ ...(await orig()), visibilityBetween: vi.fn(() => "clear") }));
import { visibilityBetween } from "../scripts/light-adapter.mjs";
import { readFileSync } from "node:fs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { castSpellDegreeRow, setSpellDegreeTable, getSpellDegreeTable } from "../scripts/spell-degree-cast.mjs";
import { castDebuffViaDegreeRow } from "../scripts/cast-debuff-degree-route.mjs";
import { buildCandidateList, buildDualNatureSpellCandidates } from "../scripts/agent-candidates.mjs";
import { resolveOpponentForTurn, resolveAttackTargetForTurn } from "../scripts/combat-leaves-4.mjs";
import { lightFlatCheckMisses } from "../scripts/combat-leaves.mjs";
import { castSpellAndApplySave } from "../scripts/combat-self-and-casts.mjs";
import { castDebuffSpellAndApplyCondition } from "../scripts/combat-strike-reactions.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

const { packsDir } = requirePf2eDataDir();
const pack = (rel) => JSON.parse(readFileSync(`${packsDir}/feats/class/${rel}.json`, "utf8"));
const HIDDEN_NOTE = /hidden.*DC 11/i;

let flatTotals;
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
const mark = (visibility, ...tokens) => visibilityBetween.mockImplementation((_c, _a, token) => (tokens.includes(token) ? visibility : "clear"));
const hide = (...tokens) => mark("hidden", ...tokens);
const damageRoll = () => ({ total: 10, alter: async (m) => ({ total: 10 * m, mult: m }) });
const order = () => log.map((l) => l[0]).filter((k) => k !== "chat");
const chatText = () => log.filter((l) => l[0] === "chat").map((l) => String(l[1]).replace(/<[^>]+>/g, " ")).join(" | ");

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: () => undefined };
  globalThis.CONFIG.Dice = { rolls: [class { constructor(f) { this.formula = f; } async evaluate() { return this; } async alter(m) { return { mult: m }; } }] };
  installLog();
  flatTotals = [];
  visibilityBetween.mockReset();
  visibilityBetween.mockReturnValue("clear");
});

function liveFeat(doc, id) {
  const sys = doc.system;
  return {
    id, slug: sys.slug ?? doc.name.toLowerCase().replace(/ /g, "-"), name: doc.name, type: "feat", uuid: `Actor.atk.Item.${id}`, img: "x.webp",
    system: { actionType: sys.actionType, actions: sys.actions, traits: { value: [...sys.traits.value] }, frequency: null, selfEffect: null, rules: [], description: { value: sys.description.value } },
    flags: { pf2e: { rulesSelections: {} } }, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}
const FRIGHT = "<p><strong>Success</strong> The target is unaffected.</p><p><strong>Failure</strong> The target is @UUID[Compendium.pf2e.conditionitems.Item.TBSHQspnbcqxsmjL]{Frightened 2}.</p>";
const SAVE_SYSTEM = { defense: { save: { statistic: "will", basic: true } }, damage: { d1: { formula: "2d6", type: "fire" } } }; // a basic-save damage spell
const DEBUFF_SYSTEM = { defense: { save: { statistic: "will", basic: false } }, damage: {}, description: { value: FRIGHT } };
const HARM_TEXT = '<p>You channel void energy to harm the living or heal the undead. If the target is a living creature, you deal 1d8 void damage to it, and it gets a basic Fortitude save. If the target is a willing undead creature, you restore that amount of Hit Points. The number of actions you spend when Casting this Spell determines its targets, range, area, and other parameters.</p>\n<p><span class="action-glyph">1</span> The spell has a range of touch.</p>\n<p><span class="action-glyph">2</span> (concentrate) The spell has a range of 30 feet. If you\'re healing an undead creature, increase the Hit Points restored by 8.</p>\n<p><span class="action-glyph">3</span> (concentrate) You disperse void energy in a @Template[emanation|distance:30]. This targets all living and undead creatures in the area.</p>';
const HARM_SYSTEM = { time: { value: "1 to 3" }, defense: { save: { statistic: "fortitude", basic: true } }, damage: { d1: { formula: "1d8", type: "void" } }, target: { value: "one living or undead creature" }, traits: { value: [] }, description: { value: HARM_TEXT } };

function setup({ feat = null, level = 5, foes = [{ id: "seen", gx: 2 }, { id: "hid", gx: 1 }], spellSystem = {}, picks = [], slug = "ray", slotRank = 1 } = {}) {
  const sp = {
    id: "sp1", slug, name: slug === "harm" ? "Harm" : "Ray",
    system: { traits: { value: [] }, level: { value: slotRank }, location: {}, area: null, target: { value: "1 creature" }, time: { value: "2" }, range: { value: "60 feet" }, duration: { value: "", sustained: false }, ...spellSystem },
    rollAttack: vi.fn(async () => {}),
    rollDamage: vi.fn(async () => damageRoll()),
    loadVariant: vi.fn(() => null),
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
    const roll = { roll: vi.fn(async () => { log.push(["save"]); game.messages.contents.push({ flags: { pf2e: { context: { outcome: "failure" } } } }); }) };
    f.actor.saves = { will: roll, fortitude: roll, reflex: roll };
    f.actor.applyDamage = vi.fn(async () => {});
    f.actor.increaseCondition = vi.fn(async () => {});
    f.toggleDefeated = vi.fn(async () => {});
    return f;
  };
  const foeList = foes.map(mk);
  const combat = makeCombat(attacker, foeList, { picks });
  combat.turns = [attacker, ...foeList];
  for (const c of [attacker, ...foeList]) c.parent = combat;
  attacker.combat = combat;
  const by = Object.fromEntries(foeList.map((f) => [f.id, f]));
  return { attacker, combat, entry, sp, by, ...by };
}
const offered = (candidates, id) => candidates.find((c) => c.id === id);
const saves = (w, id) => w[id].actor.saves.will.roll.mock.calls.length;

// ---- the single-target save spell (`cast`) -----------------------------------------------------------------------------------------------
describe("cast (a single-target basic-save damage spell) against a hidden foe, through the real turn path", () => {
  it("is offered with the DC 11 note; the observed foe's offer is unchanged", async () => {
    const w = setup({ spellSystem: SAVE_SYSTEM });
    hide(w.hid.token);
    const { candidates } = await getPendingAgentTurn(w.combat);
    expect(offered(candidates, "cast:ray:hid")?.summary).toMatch(HIDDEN_NOTE);
    expect(offered(candidates, "cast:ray:seen").summary).toBe("Ray vs seen");
  });
  it("a passed flat check (11) rolls the save exactly once and applies the damage; the check comes after the cast and before the save", async () => {
    const w = setup({ spellSystem: SAVE_SYSTEM });
    hide(w.hid.token);
    flatTotals = [11];
    await getPendingAgentTurn(w.combat);
    log.length = 0;
    await applyAgentDecision(w.combat, "atk", "cast:ray:hid", "r");
    expect(order()).toEqual(["cast", "flat", "save"]);
    expect(saves(w, "hid")).toBe(1);
    expect(w.hid.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
  it("a failed flat check (10) spends the action, rolls NO save and applies NO damage (a basic save's half is not taken either); one card says the spell had no effect", async () => {
    const w = setup({ spellSystem: SAVE_SYSTEM });
    hide(w.hid.token);
    flatTotals = [10];
    await getPendingAgentTurn(w.combat);
    log.length = 0;
    await applyAgentDecision(w.combat, "atk", "cast:ray:hid", "r");
    expect(order()).toEqual(["cast", "flat"]);
    expect(saves(w, "hid")).toBe(0);
    expect(w.hid.actor.applyDamage).not.toHaveBeenCalled();
    expect(turnState(w.combat).actionsRemaining).toBe(1);
    expect(chatText()).toMatch(/fails the DC 11 flat check/);
  });
  it("a concealed foe (DC 5): 4 misses, 5 passes (the observed foe keeps being offered without a note)", async () => {
    const w = setup({ spellSystem: SAVE_SYSTEM, foes: [{ id: "seen", gx: 1 }] });
    mark("concealed", w.seen.token);
    flatTotals = [4];
    const { candidates } = await getPendingAgentTurn(w.combat);
    expect(offered(candidates, "cast:ray:seen").summary).toBe("Ray vs seen");
    log.length = 0;
    await applyAgentDecision(w.combat, "atk", "cast:ray:seen", "r");
    expect(order()).toEqual(["cast", "flat"]);
    expect(chatText()).toMatch(/DC 5/);
    expect(saves(w, "seen")).toBe(0);
    const v = setup({ spellSystem: SAVE_SYSTEM, foes: [{ id: "seen", gx: 1 }] });
    mark("concealed", v.seen.token);
    flatTotals = [5];
    await getPendingAgentTurn(v.combat);
    log.length = 0;
    await applyAgentDecision(v.combat, "atk", "cast:ray:seen", "r");
    expect(order()).toEqual(["cast", "flat", "save"]);
  });
  it("a hidden foe beyond the range is not offered (the observed one is)", async () => {
    const w = setup({ spellSystem: SAVE_SYSTEM, foes: [{ id: "seen", gx: 1 }, { id: "hid", gx: 20 }] });
    hide(w.hid.token);
    const { candidates } = await getPendingAgentTurn(w.combat);
    expect(offered(candidates, "cast:ray:hid")).toBeUndefined();
    expect(offered(candidates, "cast:ray:seen")).toBeTruthy();
  });
  it("a stealth-matrix hidden foe is still not offered (named limit of #4075)", async () => {
    const w = setup({ spellSystem: SAVE_SYSTEM });
    const matrix = { hid: { atk: "hidden" } };
    w.combat.getFlag = ((orig) => (m, k) => (k === "detection" ? matrix : orig(m, k)))(w.combat.getFlag);
    hide(w.hid.token);
    expect(offered((await getPendingAgentTurn(w.combat)).candidates, "cast:ray:hid")).toBeUndefined();
  });
});

// ---- castDebuff (the legacy condition route) ---------------------------------------------------------------------------------------------
describe("castDebuff (the legacy parseConditionsByOutcome route) against a hidden foe, through the real turn path", () => {
  it("is offered with the note; a miss applies no condition and rolls no save; a pass applies the failure degree's condition", async () => {
    const w = setup({ spellSystem: DEBUFF_SYSTEM });
    hide(w.hid.token);
    flatTotals = [3];
    const { candidates } = await getPendingAgentTurn(w.combat);
    expect(offered(candidates, "castDebuff:ray:hid")?.summary).toMatch(HIDDEN_NOTE);
    log.length = 0;
    await applyAgentDecision(w.combat, "atk", "castDebuff:ray:hid", "r");
    expect(order()).toEqual(["cast", "flat"]);
    expect(w.hid.actor.increaseCondition).not.toHaveBeenCalled();
    expect(saves(w, "hid")).toBe(0);
    const v = setup({ spellSystem: DEBUFF_SYSTEM });
    hide(v.hid.token);
    flatTotals = [15];
    await getPendingAgentTurn(v.combat);
    log.length = 0;
    await applyAgentDecision(v.combat, "atk", "castDebuff:ray:hid", "r");
    expect(order()).toEqual(["cast", "flat", "save"]);
    expect(v.hid.actor.increaseCondition).toHaveBeenCalledWith("frightened", { value: 2 });
  });
});

// ---- castDualHarm (the harm tier of a dual-nature spell): the pool is built in combat-agent-turn.mjs --------------------------------------------
describe("castDualHarm against a hidden foe, through the real turn path", () => {
  const harm = (extra = {}) => setup({ slug: "harm", spellSystem: HARM_SYSTEM, ...extra });
  it("the harm tier names the hidden foe with the note; the observed foe is unmarked", async () => {
    const w = harm();
    hide(w.hid.token);
    const { candidates } = await getPendingAgentTurn(w.combat);
    expect(offered(candidates, "castDualHarm:harm:2:hid")?.summary).toMatch(HIDDEN_NOTE);
    expect(offered(candidates, "castDualHarm:harm:2:seen").summary).not.toMatch(/hidden/i);
  });
  it("executes: a miss rolls no save and applies no damage; a pass rolls the save once", async () => {
    const w = harm();
    hide(w.hid.token);
    flatTotals = [2];
    await getPendingAgentTurn(w.combat);
    log.length = 0;
    await applyAgentDecision(w.combat, "atk", "castDualHarm:harm:2:hid", "r");
    expect(order()).toEqual(["cast", "flat"]);
    expect(w.hid.actor.applyDamage).not.toHaveBeenCalled();
    const v = harm();
    hide(v.hid.token);
    flatTotals = [12];
    await getPendingAgentTurn(v.combat);
    log.length = 0;
    await applyAgentDecision(v.combat, "atk", "castDualHarm:harm:2:hid", "r");
    expect(order()).toEqual(["cast", "flat", "save"]);
    expect(v.hid.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
  it("a hidden foe beyond the tier's range is not offered; a hidden ALLY never joins the heal side (castDualHeal reads the allies list only)", async () => {
    const w = harm({ foes: [{ id: "seen", gx: 2 }, { id: "hid", gx: 9 }] }); // tier 2 reaches 30 ft = 6 squares
    hide(w.hid.token);
    const { candidates } = await getPendingAgentTurn(w.combat);
    expect(candidates.some((c) => c.targetId === "hid" && /^castDual/.test(c.type))).toBe(false);
    expect(candidates.some((c) => c.type === "castDualHeal" && c.targetId === "hid")).toBe(false);
  });
  it("the pure builder: a harm target flagged hidden is noted; a heal target never is", () => {
    const spell = { id: "s", slug: "harm", label: "Harm", entryId: "e", save: "fortitude", basic: true, singleTargetTiers: [{ cost: 2, bonus: 8, harmTargets: [{ id: "h", name: "Shade", visibility: "hidden" }], healTargets: [{ id: "a", name: "Ally" }] }] };
    const out = buildDualNatureSpellCandidates({ readyDualNatureSpells: [spell], actionsRemaining: 3 });
    expect(out.find((c) => c.type === "castDualHarm").summary).toMatch(HIDDEN_NOTE);
    expect(out.find((c) => c.type === "castDualHeal").summary).not.toMatch(/hidden/i);
  });
});

// ---- Split Hex (the save form) -------------------------------------------------------------------------------------------------------------
describe("Split Hex save form through the real turn path with a hidden foe", () => {
  const FEAT = liveFeat(pack("witch/level-18/split-hex"), "sh1");
  const hexSystem = { ...DEBUFF_SYSTEM, traits: { value: ["hex", "curse"] }, duration: { value: "1 minute", sustained: false }, range: { value: "30 feet" }, damage: { d1: { formula: "1d6", type: "mental" } } };
  async function pair(w) {
    w.combat.getFlag(MODULE_ID, "agentTurnState").maneuverPicks = [{ type: "feat", slug: "split-hex", targetId: null, rationale: "r" }];
    await getPendingAgentTurn(w.combat);
    await applyAgentDecision(w.combat, "atk", "feat:sh1", "r");
    return (await getPendingAgentTurn(w.combat)).candidates;
  }
  const build = (foes) => { const w = setup({ feat: FEAT, level: 9, spellSystem: hexSystem, foes }); w.sp.loadVariant = vi.fn(() => ({ ...w.sp, isVariant: true })); return w; };
  it("a hidden primary pairs with an observed second: each target its own save, only the hidden one rolls a flat check", async () => {
    const w = build([{ id: "seen", gx: 2 }, { id: "hid", gx: 1 }]);
    hide(w.hid.token);
    flatTotals = [14];
    const c = (await pair(w)).find((x) => x.id === "cast:ray:hid");
    expect(c.spellshape.extraTargets).toMatchObject({ mode: "lowerRank", secondTargetId: "seen" });
    log.length = 0;
    await applyAgentDecision(w.combat, "atk", c.id, "r");
    expect(order()).toEqual(["cast", "flat", "save", "save"]);
  });
  it("both hidden: each rolls its own check; a miss on the first leaves the second resolved", async () => {
    const w = build([{ id: "h1", gx: 1 }, { id: "h2", gx: 2 }]);
    hide(w.h1.token, w.h2.token);
    flatTotals = [3, 12];
    const c = (await pair(w)).find((x) => x.id === "cast:ray:h1");
    log.length = 0;
    await applyAgentDecision(w.combat, "atk", c.id, "r");
    expect(order()).toEqual(["cast", "flat", "flat", "save"]);
    expect(saves(w, "h1")).toBe(0);
    expect(saves(w, "h2")).toBe(1);
  });
});

// ---- the reviewed-row route (castSpellDegreeRow's opts.skipTarget) ---------------------------------------------------------------------------------
describe("castSpellDegreeRow opts.skipTarget and castDebuffViaDegreeRow", () => {
  const row = { name: "Test Row", save: "will", area: { kind: "single" }, degrees: { success: { gmNote: null }, failure: { conditions: [{ slug: "frightened", value: 1 }] } } };
  const target = (id) => ({ id, name: id, token: { id: `tok-${id}` }, actor: { saves: { will: {} } } });
  const world = () => {
    const caster = { id: "c", name: "Mage", token: { id: "tok-c" }, actor: { spellcasting: { contents: [{ id: "e1", statistic: { dc: { value: 20 } }, spells: { contents: [{ id: "s1", name: "Test Row", system: {} }] } }] } }, combat: {} };
    const core = { castSpellEntry: vi.fn(async () => { log.push(["cast"]); }), rollSaveWithReactions: vi.fn(async () => { log.push(["save"]); return "failure"; }), applyDegree: vi.fn(async () => "frightened 1"), getImmunityUntil: () => 0 };
    globalThis.game = { ...globalThis.game, time: { worldTime: 0 }, user: { flags: { pf2e: { settings: {} } }, update: async () => {} } };
    return { caster, core };
  };
  it("a skipped target rolls no save and gets no degree; the cast and the other targets are unchanged; the line says unaffected", async () => {
    const { caster, core } = world();
    const posted = [];
    const out = await castSpellDegreeRow(core, caster, [target("a"), target("b")], { entryId: "e1", spellId: "s1" }, row, { post: (h) => posted.push(h), skipTarget: async (t) => t.id === "a" });
    expect(order()).toEqual(["cast", "save"]);
    expect(out.results.map((r) => r.targetId)).toEqual(["b"]);
    expect(core.applyDegree).toHaveBeenCalledTimes(1);
    expect(posted.join(" ")).toMatch(/a: unaffected/);
  });
  it("with no skipTarget (the hazard caller) nothing changes", async () => {
    const { caster, core } = world();
    const out = await castSpellDegreeRow(core, caster, [target("a")], { entryId: "e1", spellId: "s1" }, row, { post: () => {} });
    expect(order()).toEqual(["cast", "save"]);
    expect(out.results).toHaveLength(1);
  });
  it("source pin: hazard-routine-cast.mjs passes no skipTarget", () => {
    expect(readFileSync(new URL("../scripts/hazard-routine-cast.mjs", import.meta.url), "utf8")).not.toMatch(/skipTarget/);
  });
});

describe("a reviewed-row debuff (Paralyze) through the real turn path", () => {
  let savedTable;
  beforeEach(() => { savedTable = getSpellDegreeTable(); setSpellDegreeTable(JSON.parse(readFileSync(new URL("../data/spell-degree-rows.json", import.meta.url), "utf8")).entries); });
  afterEach(() => setSpellDegreeTable(savedTable.length ? savedTable : null));
  const paralyze = () => JSON.parse(readFileSync(`${packsDir}/hellbreakers-bestiary/skirmancer-mage.json`, "utf8")).items.find((i) => i.type === "spell" && i.name === "Paralyze");
  it("rolls the flat check before the save; a miss applies nothing and returns success; a pass runs the row's save", async () => {
    const doc = paralyze();
    const build = () => { const w = setup({ spellSystem: { ...doc.system, level: { value: 2 }, range: { value: "30 feet" }, time: { value: "2" } } }); w.sp.name = doc.name; w.sp.slug = "paralyze"; return w; };
    const w = build();
    hide(w.hid.token);
    flatTotals = [4];
    const { candidates } = await getPendingAgentTurn(w.combat);
    const c = candidates.find((x) => x.type === "castDebuff" && x.targetId === "hid");
    expect(c?.summary).toMatch(HIDDEN_NOTE);
    log.length = 0;
    await applyAgentDecision(w.combat, "atk", c.id, "r");
    expect(order()).toEqual(["cast", "flat"]);
    expect(saves(w, "hid")).toBe(0);
    expect(w.hid.actor.increaseCondition).not.toHaveBeenCalled();
    const v = build();
    hide(v.hid.token);
    flatTotals = [13];
    await getPendingAgentTurn(v.combat);
    log.length = 0;
    await applyAgentDecision(v.combat, "atk", c.id, "r");
    expect(order()).toEqual(["cast", "flat", "save"]);
  });
});

// ---- the return value (added after the first mutation run: M7 and M8 survived because the loop never reads it in these tests) ----------------------------------
describe("the executors' return value on a flat miss is the UNAFFECTED result: \"success\", never \"failure\" or null", () => {
  it("castSpellAndApplySave and castDebuffSpellAndApplyCondition return \"success\" on a miss (and the save outcome on a pass)", async () => {
    const w = setup({ spellSystem: SAVE_SYSTEM });
    hide(w.hid.token);
    flatTotals = [2];
    expect(await castSpellAndApplySave(w.attacker, w.hid, "sp1", "e1", "will")).toBe("success");
    const v = setup({ spellSystem: DEBUFF_SYSTEM });
    hide(v.hid.token);
    flatTotals = [2];
    const conditions = { failure: [{ slug: "frightened", value: 2 }] };
    expect(await castDebuffSpellAndApplyCondition(v.attacker, v.hid, "sp1", "e1", "will", conditions)).toBe("success");
    expect(v.hid.actor.increaseCondition).not.toHaveBeenCalled();
    const p = setup({ spellSystem: SAVE_SYSTEM });
    hide(p.hid.token);
    flatTotals = [15];
    expect(await castSpellAndApplySave(p.attacker, p.hid, "sp1", "e1", "will")).toBe("failure"); // the fixture's save fails: a pass rolls the real save
  });
  it("castDebuffViaDegreeRow returns handled + \"success\" on a miss (not a null save result)", async () => {
    const caster = { id: "c", name: "Mage", token: { id: "tok-c" }, actor: { spellcasting: { contents: [{ id: "e1", statistic: { dc: { value: 20 } }, spells: { contents: [{ id: "s1", name: "Test Row", system: { description: { value: "x" } } }] } }] } }, combat: {} };
    const t = { id: "t", name: "t", token: { id: "tok-t" }, actor: { saves: { will: {} } } };
    const core = { castSpellEntry: vi.fn(async () => {}), rollSaveWithReactions: vi.fn(async () => "failure"), applyDegree: vi.fn(async () => "x"), getImmunityUntil: () => 0 };
    setSpellDegreeTable([{ name: "Test Row", save: "will", area: { kind: "single" }, degrees: {}, descriptionHash: "h" }]);
    const spy = vi.spyOn(await import("../scripts/spell-degree-cast.mjs"), "lookupSpellDegreeRow");
    spy.mockReturnValue({ row: { name: "Test Row", save: "will", area: { kind: "single" }, degrees: { failure: {} } } });
    globalThis.game = { ...globalThis.game, time: { worldTime: 0 }, user: { flags: { pf2e: { settings: {} } }, update: async () => {} } };
    hide(t.token);
    flatTotals = [1];
    const out = await castDebuffViaDegreeRow(core, caster, t, "s1", "e1", { save: "will", post: () => {}, whisper: () => {} });
    spy.mockRestore();
    expect(out).toEqual({ handled: true, outcome: "success" });
    expect(core.rollSaveWithReactions).not.toHaveBeenCalled();
  });
});

// ---- what stays observed-only -----------------------------------------------------------------------------------------------------------------
describe("area spells and castDualHeal stay out; the resolver is hidden-capable only where a flat check rolls", () => {
  it("source pins: castArea still reads detectableOpponents; castDualHeal reads the allies list; the three save executors resolve through resolveAttackTargetForTurn", () => {
    const src = readCombatSource().split("\n");
    const at = (re) => src.findIndex((l) => re.test(l));
    expect(src[at(/candidate\.type === "castArea"\)/) + 1]).toMatch(/detectableOpponents\(/);
    expect(src[at(/candidate\.type === "castDualHeal"/) + 1]).toMatch(/combatantAllies\(/);
    for (const type of ["cast", "castDebuff", "castDualHarm"]) {
      const i = at(new RegExp(`candidate\\.type === "${type}"`));
      expect(i, type).toBeGreaterThan(-1);
      expect(src.slice(i, i + 12).join("\n"), type).toMatch(/resolveAttackTargetForTurn\(combat, combatant, candidate\.targetId\); \/\/ #4132/);
    }
  });
  it("a model-supplied hidden id: the observed-only resolver still refuses it where no flat check is rolled; the hidden-capable one resolves it", async () => {
    const w = setup({ spellSystem: SAVE_SYSTEM });
    hide(w.hid.token);
    expect(resolveOpponentForTurn(w.combat, w.attacker, "hid")).toBeUndefined();
    expect(resolveAttackTargetForTurn(w.combat, w.attacker, "hid")?.id).toBe("hid");
  });
  it("lightFlatCheckMisses names the word the card uses", async () => {
    const w = setup({ spellSystem: SAVE_SYSTEM });
    hide(w.hid.token);
    flatTotals = [1];
    await lightFlatCheckMisses(w.combat, w.attacker, w.hid, { attackName: "spell" });
    expect(chatText()).toMatch(/'s spell against hid fails the DC 11 flat check/);
  });
});
