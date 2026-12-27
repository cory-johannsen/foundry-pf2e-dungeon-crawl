/**
 * #2863 Task 3 slice 2: the damage dice a module-run spell, Spellstrike or feat rolls for a PLAYER's character go through rollForActor
 * (the caster's owner, online and opted in, rolls them by hand). One site is driven end to end (Shattering Spellstrike's force damage:
 * a request for the owner, the entered roll applied to the target); the other migrated sites are pinned by a source guard so a revert
 * to a bare `.evaluate()` fails. Named exclusions stay digital: NPC and AI actors, module-internal rolls, blind rolls, pf2e's own rolls.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { executeSpellstrike, computeSpellstrikeVocabularyEntries } from "../scripts/dungeon-combat.mjs";
import { setPhysicalDiceState, resetPhysicalDiceForTests, handlePhysicalDiceMessage } from "../scripts/roll-for-actor.mjs";
import { installGlobals, scriptedStrike, spellDoc, magusSetup, targetFixture, real } from "./helpers/magus-fixture.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

const MODULE = "pf2e-dungeon-crawl";
const PLAYER = { id: "u-fighter", name: "Fighter", active: true, isGM: false };
const GM = { id: "u-gm", name: "GM", active: true, isGM: true };

let emitted;
class DamageRoll {
  constructor(formula) { this.formula = formula; this.options = {}; }
  toJSON() { return { class: "DamageRoll", formula: this.formula, evaluated: false, terms: [{ faces: 6 }] }; }
  async evaluate() { this.total = 7; this._evaluated = true; return this; }
  static fromData(json) { const r = new DamageRoll(json.formula); r.total = json.total; r.handRolledProbe = true; r.options = json.options ?? {}; return r; }
}

beforeEach(() => {
  installGlobals();
  resetPhysicalDiceForTests();
  emitted = [];
  globalThis.CONFIG.Dice.rolls = [DamageRoll];
  globalThis.Roll = DamageRoll;
  Object.assign(globalThis.game, {
    users: [GM, PLAYER], userId: GM.id,
    socket: { emit: (_c, m) => emitted.push(m), on: vi.fn() },
    settings: { get: (_s, key) => (key === "agentUserId" ? "" : 60) },
  });
  globalThis.foundry.utils.randomID = () => "rid1";
  setPhysicalDiceState(PLAYER.id, true);
});
afterEach(() => resetPhysicalDiceForTests());

const asFoe = (c, d = 1) => ({ id: c.id, name: c.id, hasLineOfSight: true, distanceSquares: d, distanceFeet: d * 5, token: c.token, actor: c.actor });
function shatter({ owned }) {
  const strike = scriptedStrike("table-leg", ["success"]);
  strike.item.name = "Table Leg";
  strike.item.system.hardness = 0;
  strike.item.flags = { [MODULE]: { improvised: true } };
  strike.item.delete = vi.fn(async () => {});
  const orc = targetFixture({ id: "orc", gx: 1, gy: 0 });
  const spell = spellDoc("ray-of-frost", { rank: 2 });
  spell.system.traits.value = ["attack", "concentrate"];
  const base = magusSetup({ strikes: [strike], spells: [spell], foes: [orc], picks: [], feats: [real("shattering-spellstrike")] });
  base.magus.actor.system.details = { level: { value: 6 } };
  base.magus.actor.itemTypes.effect = [{ type: "effect", name: "Stance: Arcane Cascade", slug: "stance-arcane-cascade", system: { slug: null } }];
  base.magus.actor.ownership = owned ? { [PLAYER.id]: 3, [GM.id]: 3 } : { [GM.id]: 3 };
  const entries = computeSpellstrikeVocabularyEntries(base.magus.actor, [asFoe(orc)], 2, {
    featureCtx: { spellstrikeCharged: true, lastAction: null, lastSpellstrike: null }, gridDistanceFt: 5, adjacent: () => true,
  });
  const entry = entries.find((e) => e.baseSlug === "spellstrike:shattering-spellstrike");
  base.combat.getFlag(MODULE, "agentTurnState").actionsRemaining = 2;
  const candidate = { type: "feat", kind: "spellstrike", slug: entry.baseSlug, itemId: entry.itemId, cost: 2, targetId: "orc", weaponSlug: "table-leg", spellId: entry.spellId, entryId: "e1", spellRank: entry.spellRank };
  return { ...base, orc, candidate };
}

describe("Shattering Spellstrike's force damage (executeSpellstrike -> rollForce -> rollForActor)", () => {
  it("a player-owned Magus: asks the owner, and the entered roll is what hits the target", async () => {
    const t = shatter({ owned: true });
    const done = executeSpellstrike(t.combat, t.magus, t.candidate);
    await vi.waitFor(() => expect(emitted.some((m) => m.type === "physicalDice-request")).toBe(true));
    const request = emitted.find((m) => m.type === "physicalDice-request");
    expect(request).toMatchObject({ userId: PLAYER.id, roll: { class: "DamageRoll" } });
    handlePhysicalDiceMessage({ type: "physicalDice-response", id: request.id, userId: PLAYER.id, roll: { class: "DamageRoll", formula: request.roll.formula, evaluated: true, total: 11, terms: [{ faces: 6, results: [{ result: 5, active: true }] }], options: {} } });
    await done;
    const forced = t.orc.actor.applyDamage.mock.calls.map((c) => c[0].damage).find((r) => r?.handRolledProbe);
    expect(forced?.total).toBe(11);
    expect(forced?.options?.handRolled).toBe(true);
  });
  it("an AI Magus (GM-only ownership) rolls digitally and sends nothing", async () => {
    const t = shatter({ owned: false });
    await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(emitted.filter((m) => m.type === "physicalDice-request")).toEqual([]);
    expect(t.orc.actor.applyDamage.mock.calls.some((c) => c[0].damage?.formula?.includes("force"))).toBe(true);
  });
});

describe("the other migrated damage sites (source guard)", () => {
  const src = readCombatSource();
  const body = (name) => {
    const start = src.indexOf(name);
    expect(start, name).toBeGreaterThan(-1);
    const next = src.indexOf("\nasync function ", start + 10);
    const nextExport = src.indexOf("\nexport async function ", start + 10);
    const ends = [next, nextExport].filter((n) => n > 0);
    return src.slice(start, Math.min(...ends));
  };
  it.each([
    ["async function executeSpellstrikeSupportMarked(", /rollForActor\(combatant\.actor, new DamageRollClass\(`\$\{Math\.max\(rank, 1\)\}d/],
    ["export async function applySpellshapeEffects(", /rollForActor\(combatant\.actor, new DamageRollClass\(formula\)\)/],
    ["async function castTierScalingAreaSpellAndApplySavesMarked(", /rollForActor\(combatant\.actor, new DamageRollClass\(formula\)\)/],
    ["async function castAutoHitAreaSpellAndApplyDamageMarked(", /rollForActor\(combatant\.actor, new DamageRollClass\(\s*`\(\$\{tier\.flatDamage\}\)/],
    ["async function castAutoHitAreaSpellAndApplyDamageMarked(", /rollForActor\(combatant\.actor, new DamageRollClass\(formula\)\)/],
  ])("%s rolls its damage through rollForActor", (fn, re) => {
    expect(body(fn)).toMatch(re);
  });
  it("none of the migrated functions still evaluates its damage roll directly", () => {
    for (const fn of ["async function executeSpellstrikeSupportMarked(", "export async function applySpellshapeEffects(", "async function castTierScalingAreaSpellAndApplySavesMarked(", "async function castAutoHitAreaSpellAndApplyDamageMarked("]) {
      expect(body(fn), fn).not.toMatch(/await roll\.evaluate\(\)/);
    }
  });
});
