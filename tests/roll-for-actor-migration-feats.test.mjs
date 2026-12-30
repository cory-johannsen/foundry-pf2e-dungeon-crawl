/**
 * #2863 Tasks 3-4: the module-built rolls that can be a PLAYER's. The module drives only agent-controlled NPCs itself, so most of its
 * `new Roll(...).evaluate()` / `new DamageRoll(...).evaluate()` sites roll for an AI actor and stay digital by design (rollForActor would send
 * nothing for them anyway). The sites below can roll for a player's character and go through rollForActor: the Triangle Shot bleed, the surgical
 * wound follow-up, the Gunslinger shot-feat damage (Alchemical Shot), Redirecting Shot's d20 and Battle Medicine's healing dice.
 * The rest are listed on the ticket as NPC-only or without an actor.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { applyBleedWith } from "../scripts/triangle-shot-logic.mjs";
import { applyBleedNow } from "../scripts/triangle-shot.mjs";
import { setPhysicalDiceState, resetPhysicalDiceForTests, handlePhysicalDiceMessage } from "../scripts/roll-for-actor.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";

const PLAYER = { id: "u-monk", name: "Monk", active: true, isGM: false };
const GM = { id: "u-gm", name: "GM", active: true, isGM: true };
const playerActor = () => ({ name: "Kora", ownership: { [PLAYER.id]: 3, [GM.id]: 3 } });
const aiActor = () => ({ name: "Gob", ownership: { [GM.id]: 3 } });
let emitted;
class DamageRoll {
  constructor(formula) { this.formula = formula; this.options = {}; }
  toJSON() { return { class: "DamageRoll", formula: this.formula, evaluated: false, terms: [{ faces: 6 }] }; }
  async evaluate() { this.total = 2; this._evaluated = true; return this; }
  static fromData(json) { const r = new DamageRoll(json.formula); r.total = json.total; r.options = json.options ?? {}; return r; }
}
const target = () => ({ isDefeated: false, token: { id: "t" }, actor: { applyDamage: vi.fn(async () => {}) }, defeated: false });

beforeEach(() => {
  installGlobals();
  resetPhysicalDiceForTests();
  emitted = [];
  Object.assign(globalThis.game, {
    users: [GM, PLAYER], userId: GM.id, user: { ...globalThis.game.user, id: GM.id, isGM: true },
    socket: { emit: (_c, m) => emitted.push(m), on: vi.fn() },
    settings: { get: (_scope, key) => (key === "agentUserId" ? "" : 60) },
  });
  globalThis.Roll = DamageRoll; // rollForActor rebuilds a reply with Roll.fromData
  globalThis.CONFIG = { ...(globalThis.CONFIG ?? {}), Dice: { rolls: [DamageRoll] } };
  globalThis.foundry.utils.randomID = () => "rid1";
  setPhysicalDiceState(PLAYER.id, true);
});
afterEach(() => resetPhysicalDiceForTests());

describe("the Triangle Shot bleed rolls with the Monk's own dice", () => {
  const reply = (id, total) => handlePhysicalDiceMessage({ type: "physicalDice-response", id, userId: PLAYER.id, roll: { class: "DamageRoll", formula: "1d6[persistent,bleed]", evaluated: true, total, terms: [{ faces: 6, results: [{ result: total, active: true }] }], options: {} } });
  it("applyBleedWith for a player's Monk sends one request and applies the entered roll", async () => {
    const t = target();
    const done = applyBleedWith(t, DamageRoll, playerActor());
    await vi.waitFor(() => expect(emitted).toHaveLength(1));
    expect(emitted[0]).toMatchObject({ type: "physicalDice-request", userId: PLAYER.id });
    reply(emitted[0].id, 5);
    expect(await done).toBe(true);
    expect(t.actor.applyDamage.mock.calls[0][0].damage.total).toBe(5);
  });
  it("applyBleedNow passes the Monk through to the roll", async () => {
    const t = target();
    const done = applyBleedNow(t, playerActor());
    await vi.waitFor(() => expect(emitted).toHaveLength(1));
    reply(emitted[0].id, 4);
    expect(await done).toBe(true);
    expect(t.actor.applyDamage.mock.calls[0][0].damage.total).toBe(4);
  });
  it("an AI actor, or none, rolls digitally and sends nothing", async () => {
    const t = target();
    expect(await applyBleedWith(t, DamageRoll, aiActor())).toBe(true);
    expect(await applyBleedWith(target(), DamageRoll)).toBe(true);
    expect(emitted).toEqual([]);
    expect(t.actor.applyDamage.mock.calls[0][0].damage.total).toBe(2);
  });
});

describe("source pins for the sites that are not driven above", () => {
  const read = (f) => readFileSync(join(import.meta.dirname, "..", "scripts", f), "utf8");
  it.each([
    ["battle-medicine.mjs", /rollForActor\(combatant\?\.actor, new globalThis\.Roll\(formula\)\)/],
    ["combat-leaves.mjs", /rollForActor\(damageCardAttacker\(message\), new DamageRollClass\(precisionFormula\(follow\)\)\)/],
    ["gunslinger-shot-feats.mjs", /rollForActor\(rollerActor, new DamageRoll\(formula\)\)/],
    ["gunslinger-shot-feats.mjs", /applyDamageFormula\(actor, token, formula, rollerActor = actor\) \{/], // the backlash burn is the shooter's own roll
    ["gunslinger-shot-feats.mjs", /applyDamageFormula\(target\.actor, target\.token, `\(\$\{dice\}\)\[persistent,\$\{type\}\]`, actor\)/],
    ["gunslinger-ally-reactions.mjs", /rollForActor\(reactor\.actor, new Roll\("1d20"\)\)/],
    ["triangle-shot-logic.mjs", /rollForActor\(rollerActor, new DamageRoll\(BLEED_DAMAGE_FORMULA\)\)/],
    ["triangle-shot.mjs", /applyBleedNow\)\(target, mover\?\.actor \?\? null\)/],
    ["triangle-shot.mjs", /applyBleedNow\)\(target, monk\.actor\)/],
  ])("%s", (file, re) => expect(re.test(read(file)), `${file}: ${re}`).toBe(true));
  it.each([
    ["battle-medicine.mjs", /new globalThis\.Roll\(formula\)\.evaluate\(\)/],
    ["triangle-shot-logic.mjs", /new DamageRoll\(BLEED_DAMAGE_FORMULA\)\.evaluate\(\)/],
    ["gunslinger-shot-feats.mjs", /new DamageRoll\(formula\)\.evaluate\(\)/],
  ])("%s has no bare evaluate left at the migrated site", (file, re) => expect(re.test(read(file)), `${file}: ${re}`).toBe(false));
});
