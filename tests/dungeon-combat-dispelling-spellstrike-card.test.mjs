import { describe, it, expect, beforeEach, vi } from "vitest";
import { computeSpellstrikeVocabularyEntries, executeSpellstrike, applyAgentDecision } from "../scripts/dungeon-combat.mjs";
import { recordAgentAction } from "../scripts/combat-leaves-2.mjs";
import { rollCounteract } from "../scripts/counteract.mjs";
import { describeAgentAction, renderAgentTurnCardHtml } from "../scripts/agent-action-display.mjs";
import { installGlobals, scriptedStrike, spellDoc, magusSetup, targetFixture, real } from "./helpers/magus-fixture.mjs";

// #2226 (AI path): the AI-turn card of a performed Dispelling Spellstrike must show the counteract line (a hit, a hold, the GM note).
// #2226: Dispelling Spellstrike (pf2e 8.7.2 level 16 Magus feat, 3 actions) through the real executor: a hit also counteracts one spell
// effect on the target at rank ceil(level / 2); the effect is removed only when counteracted. The effect has the live shape (derived
// `remainingDuration`, the `origin` getter with a spellcasting Collection, a uuid-string origin actor).

// Spy on the counteract roll but keep the real one (dungeon-combat calls it through dispelling-spellstrike's default dep).
vi.mock("../scripts/counteract.mjs", async (orig) => { const m = await orig(); return { ...m, rollCounteract: vi.fn(m.rollCounteract) }; });

const MODULE = "pf2e-dungeon-crawl";
beforeEach(() => {
  installGlobals();
  globalThis.CONFIG.Dice.rolls = [class DamageRoll { constructor(formula) { this.formula = formula; } async evaluate() { this.total = 7; return this; } }];
  globalThis.ChatMessage.create = vi.fn(async () => {});
  rollCounteract.mockClear();
});

const asFoe = (c, d = 1) => ({ id: c.id, name: c.id, hasLineOfSight: true, distanceSquares: d, distanceFeet: d * 5, token: c.token, actor: c.actor });
const effect = ({ name = "Haste", rank = 3, dc = 20, del = vi.fn(async () => {}) } = {}) => ({
  name, delete: del,
  system: { rank: { value: rank }, context: { origin: { actor: "Actor.caster", spellcasting: { id: "sc1" }, rollOptions: ["item:type:spell"] } } },
  remainingDuration: { remaining: 600 },
  get origin() { return { spellcasting: { contents: [{ id: "sc1", statistic: { dc: { value: dc } } }], get: () => ({ statistic: { dc: { value: dc } } }) } }; },
});

function dispel({ level = 16, outcome = "success", die = 0.95, eff = effect(), mod = 18, effects = [eff] } = {}) {
  const strike = scriptedStrike("longsword", [outcome]);
  const orc = targetFixture({ id: "orc", gx: 1, gy: 0 });
  orc.actor.uuid = "Actor.orc";
  orc.actor.itemTypes.effect = effects;
  const spell = spellDoc("ray-of-frost", { rank: 2 });
  const base = magusSetup({ strikes: [strike], spells: [spell], foes: [orc], picks: [], feats: [real("dispelling-spellstrike")] });
  base.magus.actor.system.details = { level: { value: level } };
  base.magus.actor.uuid = "Actor.mag";
  base.entry.counteraction = { check: { mod } };
  vi.spyOn(Math, "random").mockReturnValue(die);
  const entries = computeSpellstrikeVocabularyEntries(base.magus.actor, [asFoe(orc)], 3, {
    featureCtx: { spellstrikeCharged: true, lastAction: null, lastSpellstrike: null }, gridDistanceFt: 5, adjacent: () => true,
  });
  const entry = entries.find((e) => e.baseSlug === "spellstrike:dispelling-spellstrike");
  const ts = base.combat.getFlag(MODULE, "agentTurnState");
  ts.actionsRemaining = 3;
  if (entry) ts.maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
  const id = entry ? `feat:${entry.itemId}:${entry.targetId}:${entry.slug}` : null;
  const candidate = entry && { type: "feat", kind: "spellstrike", slug: entry.baseSlug, itemId: entry.itemId, cost: 3, targetId: "orc", weaponSlug: "longsword", spellId: entry.spellId, entryId: "e1", spellRank: 2 };
  return { ...base, strike, spell, orc, entry, id, candidate, eff };
}


const cardFor = (t, result) => {
  const candidate = { id: t.id, type: "feat", kind: "spellstrike", slug: "spellstrike", cost: 3, targetId: "orc" };
  const display = describeAgentAction(candidate, result, { nameOf: (id) => id });
  const html = renderAgentTurnCardHtml({ round: 1, records: [{ index: 0, cost: 3, summary: display.summary, target: { id: "orc", name: "orc" }, result: display.result, gmNote: display.gmNote, visibility: "all" }] });
  return { display, html };
};

describe("Dispelling Spellstrike on the AI-turn card", () => {
  it("a critical hit that counteracts shows the dispel line on the card", async () => {
    const t = dispel({ outcome: "criticalSuccess" });
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(t.eff.delete).toHaveBeenCalledTimes(1);
    expect(cardFor(t, result).html).toMatch(/Dispelling Spellstrike.*Haste.*dispelled/);
  });
  it("a failed counteract shows the 'holds' line on the card", async () => {
    const t = dispel({ outcome: "criticalSuccess", die: 0, mod: 0, eff: effect({ dc: 30 }) });
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(cardFor(t, result).html).toMatch(/Haste holds/);
  });
  it("the GM line 'nothing to counteract' reaches the card", async () => {
    const t = dispel();
    t.strike.variants.forEach((v) => { const orig = v.roll; v.roll = vi.fn(async (...a) => { t.orc.actor.itemTypes.effect = []; return orig(...a); }); });
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(cardFor(t, result).html).toMatch(/nothing to counteract/);
  });
  it("a miss gives the '<spell>: miss' line and no dispel line", async () => {
    const t = dispel({ outcome: "failure" });
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    const { html } = cardFor(t, result);
    expect(html).toMatch(/Ray of Frost: miss|ray-of-frost: miss|: miss/i);
    expect(html).not.toMatch(/dispelled|holds/);
  });
  it("a plain hit shows the '<spell>: hit' line", async () => {
    const t = dispel({ outcome: "success", eff: effect({ dc: 30 }), mod: 0, die: 0 });
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(cardFor(t, result).html).toMatch(/: hit/);
  });
  it("the card built from the STORED record (recordAgentAction -> agentLog -> card) shows the dispel line", async () => {
    const t = dispel({ outcome: "criticalSuccess" });
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    await recordAgentAction(t.combat, t.magus, { id: t.id, ...t.candidate }, result, "r");
    const stored = t.combat.getFlag(MODULE, "agentLog");
    expect(stored).toHaveLength(1);
    expect(stored[0].kind).toBe("spellstrike");
    expect(stored[0].result.text).toMatch(/Haste.*dispelled/);
    const content = globalThis.ChatMessage.create.mock.calls.at(-1)[0].content;
    expect(content).toMatch(/Dispelling Spellstrike.*Haste.*dispelled/);
  });
  it("the stored record shows the holds line for a failed counteract", async () => {
    const t = dispel({ outcome: "criticalSuccess", die: 0, mod: 0, eff: effect({ dc: 30 }) });
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    await recordAgentAction(t.combat, t.magus, { id: t.id, ...t.candidate }, result, "r");
    expect(globalThis.ChatMessage.create.mock.calls.at(-1)[0].content).toMatch(/Haste holds/);
  });
});

// Only a performed Spellstrike renders its results; every other feat keeps the default "done" (the pin).
describe("other feats with a results array render them too (#2802; was pinned as 'done' under #2226)", () => {
  const featCard = (candidate, result) => describeAgentAction({ type: "feat", cost: 2, targetId: "orc", ...candidate }, result, { nameOf: (id) => id }).result;
  const results = [{ targetId: "orc", text: "Sneaky: 5 damage", tone: "success" }];
  it.each([
    ["a feat with no kind", { slug: "meteoric-spellstrike" }],
    ["a feat of another kind", { kind: "shattering", slug: "shattering-strike" }],
    ["a split feat", { kind: "split", slug: "split-shot" }],
    ["a whirlwind feat", { kind: "whirlwind", slug: "whirlwind-strike" }],
  ])("%s lists its results", (_n, candidate) => {
    expect(featCard(candidate, { performed: true, results })).toEqual({ text: "orc: Sneaky: 5 damage", tone: "success" });
  });
  it("a spellstrike with an empty results array still reads done", () => {
    expect(featCard({ kind: "spellstrike" }, { performed: true, results: [] })).toEqual({ text: "done", tone: "neutral" });
  });
});

// The ops-verifier's path: the real applyAgentDecision with the offered `feat:<itemId>:<targetId>:<slug>` id and the maneuverPicks entry,
// a critical hit on a live-shaped Magus and target; the record stored in agentLog and the posted card carry the line.
describe("through the real applyAgentDecision (#2226)", () => {
  const cardContent = () => globalThis.ChatMessage.create.mock.calls.map((c) => c[0].content).filter((c) => /pf2edc-agent-turn/.test(c)).at(-1);
  it("the id has the exact offered shape", () => {
    const t = dispel({ outcome: "criticalSuccess" });
    expect(t.id).toMatch(/^feat:[^:]+:orc:spellstrike:dispelling-spellstrike:/);
    expect(t.combat.getFlag(MODULE, "agentTurnState").maneuverPicks[0]).toMatchObject({ type: "feat", slug: t.entry.slug, targetId: "orc" });
  });
  it("a counteracted effect: the roll is made once, the effect is removed and the card says dispelled", async () => {
    const t = dispel({ outcome: "criticalSuccess" });
    await applyAgentDecision(t.combat, "mag", t.id, "r");
    expect(rollCounteract).toHaveBeenCalledTimes(1);
    expect(t.eff.delete).toHaveBeenCalledTimes(1);
    expect(t.combat.getFlag(MODULE, "agentLog").at(-1).result.text).toMatch(/Haste.*dispelled/);
    expect(cardContent()).toMatch(/Dispelling Spellstrike.*Haste.*dispelled/);
  });
  it("a failed counteract: one roll, the effect stays and the card says holds", async () => {
    const t = dispel({ outcome: "criticalSuccess", die: 0, mod: 0, eff: effect({ dc: 30 }) });
    await applyAgentDecision(t.combat, "mag", t.id, "r");
    expect(rollCounteract).toHaveBeenCalledTimes(1);
    expect(t.eff.delete).not.toHaveBeenCalled();
    expect(cardContent()).toMatch(/Haste holds/);
  });
  it("nothing to counteract: no roll and the GM line is recorded", async () => {
    const t = dispel({ outcome: "criticalSuccess" });
    t.strike.variants.forEach((v) => { const orig = v.roll; v.roll = vi.fn(async (...a) => { t.orc.actor.itemTypes.effect = []; return orig(...a); }); }); // the effect ends during the Strike
    await applyAgentDecision(t.combat, "mag", t.id, "r");
    expect(rollCounteract).not.toHaveBeenCalled();
    expect(t.combat.getFlag(MODULE, "agentLog").at(-1).gmNote).toMatch(/nothing to counteract/);
  });
  it("a miss: no roll and no dispel line", async () => {
    const t = dispel({ outcome: "failure" });
    await applyAgentDecision(t.combat, "mag", t.id, "r");
    expect(rollCounteract).not.toHaveBeenCalled();
    expect(cardContent()).toMatch(/: miss/);
    expect(cardContent()).not.toMatch(/dispelled|holds/);
  });
});
