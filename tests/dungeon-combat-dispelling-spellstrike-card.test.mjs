import { describe, it, expect, beforeEach, vi } from "vitest";
import { computeSpellstrikeVocabularyEntries, executeSpellstrike } from "../scripts/dungeon-combat.mjs";
import { describeAgentAction, renderAgentTurnCardHtml } from "../scripts/agent-action-display.mjs";
import { installGlobals, scriptedStrike, spellDoc, magusSetup, targetFixture, real } from "./helpers/magus-fixture.mjs";

// #2226 (AI path): the AI-turn card of a performed Dispelling Spellstrike must show the counteract line (a hit, a hold, the GM note).
// #2226: Dispelling Spellstrike (pf2e 8.7.2 level 16 Magus feat, 3 actions) through the real executor: a hit also counteracts one spell
// effect on the target at rank ceil(level / 2); the effect is removed only when counteracted. The effect has the live shape (derived
// `remainingDuration`, the `origin` getter with a spellcasting Collection, a uuid-string origin actor).

const MODULE = "pf2e-dungeon-crawl";
beforeEach(() => {
  installGlobals();
  globalThis.CONFIG.Dice.rolls = [class DamageRoll { constructor(formula) { this.formula = formula; } async evaluate() { this.total = 7; return this; } }];
  globalThis.ChatMessage.create = vi.fn(async () => {});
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
});
