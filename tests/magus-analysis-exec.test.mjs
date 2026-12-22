import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, computeSpellstrikeVocabularyEntries, executeSpellstrikeSupport } from "../scripts/dungeon-combat.mjs";
import { isSpellstrikeCharged } from "../scripts/agent-feature-state.mjs";
import { getCreatureLog, setCreatureLog } from "../scripts/creature-events.mjs";
import { installGlobals, turnState, scriptedStrike, spellDoc, magusSetup, targetFixture, real } from "./helpers/magus-fixture.mjs";
import { foundrySetFlag } from "./helpers/foundry-flag-store.mjs";

// #1874: Magus's Analysis executes a Recall Knowledge check through the system's own action, recharges the Spellstrike on
// every degree, and records a 1-day immunity on the Magus keyed by the analysed creature's token UUID.
//
// LIVE SHAPES this test mirrors (pf2e 8.7.2 bundle, /srv/foundry/data/Data/systems/pf2e/pf2e.mjs):
//  - game.pf2e.actions is a Collection keyed by slug (118668): `.get("recall-knowledge")` is the action, `.use(options)` its call.
//  - RecallKnowledgeActionVariant.use (116781): needs options.statistic; it fills a hidden `difficultyClass` itself from the target
//    NPC's `identificationDCs` ONLY when `options.target` is an ActorPF2e or a TokenPF2e placeable (a plain { actor, token } object
//    is neither and falls back to the user's own targets), so the executor passes the token placeable (`token.object`) or the actor.
//  - use() returns an Array of the callback arguments `{ actor, message, outcome, roll }` (SingleCheckActionVariant.use, 114395-
//    114412); `outcome` is the degree string, null/undefined when the check had no DC.
//  - `actor.skills[slug]` is a Statistic whose `mod` is a getter (14872); `target.actor.identificationDCs` an NPC getter returning
//    { skills: Array, standard: { dc }, lore } (37826).
//  - The immunity flag is `npcAbilityImmunity` { "<token uuid, dots as _>": { "<slug>": <world-time expiry> } } written with a
//    Foundry-like setFlag (helpers/foundry-flag-store.mjs).

const MODULE = "pf2e-dungeon-crawl";
const DAY = 86400;
const NOW = 1000;
let use;
beforeEach(() => {
  installGlobals();
  use = vi.fn(async () => [{ actor: {}, outcome: "success" }]);
  globalThis.game.pf2e = { actions: { get: vi.fn((slug) => (slug === "recall-knowledge" ? { use } : undefined)), has: (slug) => slug === "recall-knowledge" } };
  globalThis.game.time.worldTime = NOW;
});
afterEach(() => vi.useRealTimers());

class LiveStatistic {
  constructor(mod) { this.check = { mod }; }
  get mod() { return this.check.mod; }
}

/** A magus (spent Spellstrike by default) facing `ids`; the Magus actor gets a Foundry-like flag store and live Statistics. */
function setup({ ids = ["orc"], charged = false, mods = { arcana: 4, occultism: 9, society: 6 }, dcSkills = ["occultism"], item = real("maguss-analysis"), tokenObject = false } = {}) {
  const foes = ids.map((id, i) => {
    const f = targetFixture({ id, gx: 1 + i, gy: 0 });
    if (dcSkills) Object.defineProperty(f.actor, "identificationDCs", { get: () => ({ skills: [...dcSkills], standard: { dc: 20 }, lore: [{ dc: 18 }, { dc: 16 }] }) });
    if (tokenObject) f.token.object = { actor: f.actor, document: f.token, isTokenPlaceable: true };
    return f;
  });
  const base = magusSetup({ strikes: [scriptedStrike("longsword", [])], spells: [spellDoc("ray-of-frost", { rank: 0 })], foes, picks: [], charged, feats: [item] });
  const flags = {};
  base.magus.actor.getFlag = (_m, key) => flags[key];
  base.magus.actor.setFlag = vi.fn(async (_m, key, value) => foundrySetFlag(flags, key, value));
  base.magus.actor.skills = Object.fromEntries(Object.entries(mods).map(([k, v]) => [k, new LiveStatistic(v)]));
  base.flags = flags;
  return base;
}
const candidate = (targetId = "orc", over = {}) => ({
  type: "feat", kind: "magusAnalysis", slug: "spellstrike:maguss-analysis", itemId: "id-maguss-analysis", name: "Magus's Analysis", targetId, cost: 1, ...over,
});
const run = (base, c = candidate()) => executeSpellstrikeSupport(base.combat, base.magus, c);
const hitEvent = (target, outcome = "success") => ({ round: 1, index: 0, worldTime: NOW, kind: "strike", name: "longsword", outcome, targetIds: [target], damagedIds: [target], limb: "longsword" });
const seedLog = (base, ...events) => setCreatureLog(base.combat, "mag", { current: events, previous: [], heldHpAtTurnEnd: {} });
const charged = (base) => isSpellstrikeCharged(base.combat, "mag");
const respent = (base) => base.combat.setFlag(MODULE, "agentFeatureState", { harmed: {}, oath: {}, course: {}, spellstrike: { mag: { charged: false } } });

/** The roll options the ability itself adds (#3326 also adds the module's recall-target marker to every check it rolls). */
const ownOptions = (arg) => arg.rollOptions.filter((o) => !o.startsWith("pf2e-dungeon-crawl:recall-target:"));

describe("the check", () => {
  it("rolls the system's recall-knowledge action once with the best allowed skill, the actor, the target and no manual DC or modifier", async () => {
    const base = setup();
    const result = await run(base);
    expect(use).toHaveBeenCalledTimes(1);
    const arg = use.mock.calls[0][0];
    expect(arg).toMatchObject({ actors: [base.magus.actor], statistic: "occultism", event: null });
    expect(ownOptions(arg)).toEqual([]);
    expect(arg.rollOptions.filter((o) => o.startsWith("pf2e-dungeon-crawl:recall-target:"))).toHaveLength(1); // #3326: the module marks its own check's target
    expect(arg.target).toBe(base.foes[0].actor); // no token placeable in this fixture: the actor (an ActorPF2e is a valid target)
    expect(arg).not.toHaveProperty("difficultyClass"); // the system fills the hidden DC
    expect(arg).not.toHaveProperty("modifiers"); // the +1 is the item's own FlatModifier, never a module modifier
    expect(result).toMatchObject({ performed: true, attacks: 0, tone: "success" });
  });
  it("passes the target's token placeable when it has one (a TokenPF2e target, not a plain { actor, token })", async () => {
    const base = setup({ tokenObject: true });
    await run(base);
    expect(use.mock.calls[0][0].target).toBe(base.foes[0].token.object);
  });
  it("adds the maguss-analysis roll option only after a Strike that hit that creature this turn", async () => {
    const hit = setup();
    await seedLog(hit, hitEvent("orc"));
    await run(hit);
    expect(ownOptions(use.mock.calls[0][0])).toEqual(["maguss-analysis"]);

    for (const [name, event] of [["a miss", hitEvent("orc", "failure")], ["another creature", hitEvent("goblin")]]) {
      use.mockClear();
      const base = setup({ ids: ["orc", "goblin"] });
      await seedLog(base, event);
      await run(base);
      expect(ownOptions(use.mock.calls[0][0]), name).toEqual([]);
    }
    use.mockClear();
    const last = setup();
    await setCreatureLog(last.combat, "mag", { current: [], previous: [hitEvent("orc")], heldHpAtTurnEnd: {} });
    await run(last);
    expect(ownOptions(use.mock.calls[0][0])).toEqual([]); // last turn
  });
  it("no readable log means no bonus", async () => {
    const base = setup();
    base.combat.setFlag(MODULE, "creatureEvents", "garbage");
    await run(base);
    expect(ownOptions(use.mock.calls[0][0])).toEqual([]);
  });
  it("a magus with no knowledge skill trained still rolls its best statistic (a target with no DC list uses the seven)", async () => {
    const base = setup({ mods: { arcana: 0, crafting: 0, medicine: 0, nature: 0, occultism: 0, religion: 0, society: 0 }, dcSkills: null });
    await run(base);
    expect(typeof use.mock.calls[0][0].statistic).toBe("string");
  });
  it("the GM note carries the skill and the degree (the roll card is secret)", async () => {
    const base = setup();
    use.mockResolvedValue([{ actor: {}, outcome: "criticalSuccess" }]);
    const result = await run(base);
    expect(result.gmNote).toContain("occultism");
    expect(result.gmNote).toContain("criticalSuccess");
  });
});

describe("the recharge happens whatever the degree", () => {
  it.each(["criticalSuccess", "success", "failure", "criticalFailure"])("%s recharges the Spellstrike and spends nothing but the action", async (outcome) => {
    const base = setup();
    use.mockResolvedValue([{ actor: {}, outcome }]);
    expect(charged(base)).toBe(false);
    const result = await run(base);
    expect(result.performed).toBe(true);
    expect(charged(base)).toBe(true);
  });
  it("a target with no identification DC (a character) still recharges and records the immunity, with a GM note saying no DC", async () => {
    const base = setup({ dcSkills: null });
    use.mockResolvedValue([{ actor: {}, outcome: undefined }]);
    const result = await run(base);
    expect(charged(base)).toBe(true);
    expect(result.gmNote).toMatch(/no DC/i);
    expect(base.flags.npcAbilityImmunity).toBeTruthy();
  });
  it("the action throwing still recharges, with a GM note", async () => {
    const base = setup();
    use.mockRejectedValue(new Error("boom"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await run(base);
    expect(charged(base)).toBe(true);
    expect(result.performed).toBe(true);
    expect(result.gmNote).toMatch(/no (check )?result/i);
  });
  it("the action returning an empty list or no outcome still recharges", async () => {
    for (const returned of [[], undefined, [{}]]) {
      const base = setup();
      use.mockResolvedValue(returned);
      await run(base);
      expect(charged(base)).toBe(true);
    }
  });
  it("the action never returning (a hung dialog) times out and still recharges", async () => {
    vi.useFakeTimers();
    const base = setup();
    use.mockReturnValue(new Promise(() => {}));
    const pending = run(base);
    await vi.advanceTimersByTimeAsync(30000);
    const result = await pending;
    expect(charged(base)).toBe(true);
    expect(result.gmNote).toMatch(/no (check )?result/i);
  });
  it("no recall-knowledge action in the system still recharges", async () => {
    const base = setup();
    globalThis.game.pf2e = { actions: { get: () => undefined, has: () => false } };
    const result = await run(base);
    expect(charged(base)).toBe(true);
    expect(result.gmNote).toMatch(/no (check )?result/i);
  });
});

describe("the immunity (world time, on the Magus, keyed by the creature's token UUID)", () => {
  it("writes { <encoded uuid>: { maguss-analysis: now + 86400 } } on the Magus actor", async () => {
    const base = setup();
    await run(base);
    expect(base.flags.npcAbilityImmunity).toEqual({ Scene_s_Token_orc: { "maguss-analysis": NOW + DAY } });
    expect(base.magus.actor.setFlag).toHaveBeenCalledWith(MODULE, "npcAbilityImmunity", expect.any(Object));
  });
  it("a second use on that creature is refused with nothing spent; another creature is not", async () => {
    const base = setup({ ids: ["orc", "goblin"] });
    await run(base);
    use.mockClear();
    await respent(base);
    const again = await run(base);
    expect(again).toEqual({ performed: false });
    expect(use).not.toHaveBeenCalled();
    expect(charged(base)).toBe(false);
    const other = await run(base, candidate("goblin"));
    expect(other.performed).toBe(true);
    expect(base.flags.npcAbilityImmunity).toEqual({ Scene_s_Token_orc: { "maguss-analysis": NOW + DAY }, Scene_s_Token_goblin: { "maguss-analysis": NOW + DAY } });
  });
  it("holds in a new combat (the record is on the actor) and ends exactly after 86400 s", async () => {
    const first = setup();
    await run(first);
    const record = structuredClone(first.flags.npcAbilityImmunity);
    const nextCombat = (time) => {
      globalThis.game.time.worldTime = time;
      const base = setup();
      base.flags.npcAbilityImmunity = structuredClone(record);
      return base;
    };
    use.mockClear();
    expect((await run(nextCombat(NOW + DAY - 1))).performed).toBe(false);
    expect(use).not.toHaveBeenCalled();
    expect((await run(nextCombat(NOW + DAY + 1))).performed).toBe(true);
    expect(use).toHaveBeenCalledTimes(1);
  });
  it("the stale entry is pruned and the new one kept when the flag is rewritten later", async () => {
    const base = setup({ ids: ["orc", "goblin"] });
    base.flags.npcAbilityImmunity = { Scene_s_Token_orc: { "maguss-analysis": NOW - 5 } }; // expired
    await run(base, candidate("goblin"));
    expect(base.flags.npcAbilityImmunity).toEqual({ Scene_s_Token_goblin: { "maguss-analysis": NOW + DAY } });
  });
  it("a failed flag write is reported to the GM and the recharge stands", async () => {
    const base = setup();
    base.magus.actor.setFlag = vi.fn(async () => { throw new Error("denied"); });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await run(base);
    expect(charged(base)).toBe(true);
    expect(result.gmNote).toMatch(/immun/i);
  });
});

describe("refusals spend nothing and write nothing", () => {
  it("already charged: performed false, no check, no flag", async () => {
    const base = setup({ charged: true });
    expect(await run(base)).toEqual({ performed: false });
    expect(use).not.toHaveBeenCalled();
    expect(base.magus.actor.setFlag).not.toHaveBeenCalled();
  });
  it("a drifted item text: performed false", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const item = real("maguss-analysis");
    item.system.description.value = item.system.description.value.replace("for 1 day", "for 1 hour");
    const base = setup({ item });
    expect(await run(base)).toEqual({ performed: false });
    expect(use).not.toHaveBeenCalled();
    expect(charged(base)).toBe(false);
  });
  it("the item is gone: performed false", async () => {
    const base = setup();
    expect(await run(base, candidate("orc", { itemId: "id-nothing" }))).toEqual({ performed: false });
  });
  it("the target is gone or defeated: performed false", async () => {
    const base = setup();
    expect(await run(base, candidate("nobody"))).toEqual({ performed: false });
    base.foes[0].isDefeated = true;
    expect(await run(base)).toEqual({ performed: false });
    expect(use).not.toHaveBeenCalled();
    expect(charged(base)).toBe(false);
  });
});

describe("end to end through applyAgentDecision", () => {
  it("the vocabulary entry becomes a pick that spends 1 action, recharges, and leaves the creature immune", async () => {
    const base = setup({ ids: ["orc"] });
    const asFoe = (c) => ({ id: c.id, name: c.id, hasLineOfSight: true, distanceSquares: 1, distanceFeet: 5, tokenUuid: c.token.uuid, token: c.token, actor: c.actor });
    const entries = computeSpellstrikeVocabularyEntries(base.magus.actor, base.foes.map(asFoe), 3, {
      featureCtx: { spellstrikeCharged: false, lastAction: null, lastSpellstrike: null }, gridDistanceFt: 5, worldTime: NOW, adjacent: () => true,
    });
    const entry = entries.find((e) => e.kind === "magusAnalysis");
    expect(entry).toBeTruthy();
    turnState(base.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
    await applyAgentDecision(base.combat, "mag", `feat:${entry.itemId}:${entry.targetId}:${entry.slug}`, "r");
    expect(use).toHaveBeenCalledTimes(1);
    expect(charged(base)).toBe(true);
    expect(turnState(base.combat).actionsRemaining).toBe(2);
    expect(base.flags.npcAbilityImmunity).toEqual({ Scene_s_Token_orc: { "maguss-analysis": NOW + DAY } });
    // the immunity now removes the offer
    const again = computeSpellstrikeVocabularyEntries(base.magus.actor, base.foes.map(asFoe), 3, {
      featureCtx: { spellstrikeCharged: false }, gridDistanceFt: 5, worldTime: NOW + 10, adjacent: () => true,
    });
    expect(again.filter((e) => e.kind === "magusAnalysis")).toEqual([]);
  });
  it("a Spellstrike hit this turn, as the funnel records it, gives the +1 on the next Magus's Analysis", async () => {
    const base = setup();
    // the funnel's own event for a hit Spellstrike: a strike event (creature-events.mjs kindOf), outcome success, the combatant id as target
    await seedLog(base, hitEvent("orc"));
    expect(getCreatureLog(base.combat, "mag").current).toHaveLength(1);
    await run(base);
    expect(ownOptions(use.mock.calls[0][0])).toEqual(["maguss-analysis"]);
  });
});
