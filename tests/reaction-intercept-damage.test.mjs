// @vitest-environment jsdom
/**
 * #1392 Task 1: pins the ally-resistance contract of `interceptDamage` /
 * `installApplyDamageWrapper` through the REAL dungeon-combat (no mock of it).
 *
 * GATE (evidence-first; the plan asks what reaches `ActorPF2e#applyDamage`).
 * PF2e 8.7.2 (/srv/foundry/data/Data/systems/pf2e/pf2e.mjs) calls
 * `actor.applyDamage` from exactly two places:
 *   - `applyDamageFromMessage` (:55641-55690): `{ damage: DamageRoll (alter()ed
 *     clone), token: ChatMessage#token (a TokenDocument) or, with no actor-is-
 *     target hint, game.user.getActiveTokens() (placeable Tokens), item:
 *     message.item, skipIWR, rollOptions: Set, shieldBlockRequest, outcome }`;
 *   - `modifyTokenAttribute` (:33835-33842): `{ damage: number, token, final:
 *     true }` -- an HP-bar edit; no item.
 * `message.item` (ChatMessagePF2e#item, :30006-30020) is the strike's item, or
 * `fromUuidSync(flags.pf2e.origin.uuid)` (a compendium uuid gives null), or a
 * condition/effect for a self-effect card.
 *
 * Per source (does `args.item?.actor` identify the attacker?):
 *  (a) Strike damage card: yes. The card is created with
 *      `origin: item.getOriginData()` (:18412) = { actor, uuid, type,
 *      rollOptions } of the weapon/melee, so `item.actor` is the striker.
 *  (b) spell damage card: yes. Same `origin` (a spell's getOriginData adds
 *      castRank/variant, :54978); `item` is the spell (a variant clone keeps its
 *      parent actor; a scroll/wand's embedded spell is parented to the speaker
 *      actor, :30011). Nothing is missing here, so no new helper is needed.
 *  (c) basic-save spell damage card: yes, same item as (b); `damage` is the
 *      halved/doubled roll, `outcome` the save degree.
 *  (d) persistent-damage tick: item = the persistent-damage CONDITION on the
 *      damaged creature (ConditionPF2e#onEndTurn, :50862-50880, origin is just
 *      { uuid }), so `item.actor` IS the damaged creature: no attacker, no
 *      protection (the attacker equals the target).
 *  (e) trap/hazard damage card: item.actor is the hazard actor; it is not a
 *      human-driven combatant, so it is unprotected by design (AI sources
 *      resolve their reactions inline).
 *  (f) the module's own `applyDamage` calls and (g) the HP-bar edit: no `item`.
 *  (h) a card whose origin is missing (hand-made roll, deleted item, compendium
 *      uuid): no `item`.
 * The only other identity a card carries is `flags.pf2e.context.actor/token`
 * and the speaker, which `applyDamageFromMessage` does NOT forward, and the
 * DamageRoll's `options` hold `rollerId` (a USER id), `damage`, `critRule`,
 * `bypass`... no origin actor (:18337-18349). `rollOptions` carry only
 * `origin:` roll options, not an actor id. So there is no recoverable source
 * beyond `args.item.actor`: the no-source cases stay unprotected on purpose and
 * the plan's `damageSourceActor` helper is NOT built (nothing for it to read).
 *
 * "Never negative": the resistance is a temporary Resistance rule-element
 * effect and PF2e's applyIWR floors every instance at 0
 * (`Math.max(h + adjustments, 0)`, :32851), so the module never subtracts.
 *
 * Every test here passes on the code as it stands (characterization pins); the
 * plan's "new-source tests fail until the helper exists" has no source to add.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import * as mod from "../scripts/reaction-intercept.mjs";

const GRID = 100;
let idCounter;

function installFoundryStubs({ setting = true } = {}) {
  idCounter = 0;
  globalThis.foundry = { utils: { randomID: () => `rid${++idCounter}`, escapeHTML: (s) => s } };
  globalThis.ChatMessage = {
    calls: [],
    create: async (data) => {
      ChatMessage.calls.push(data);
      return { id: `msg${ChatMessage.calls.length}`, ...data };
    },
    getWhisperRecipients: () => [{ id: "gm1" }],
  };
  globalThis.ui = { notifications: { warn: vi.fn() } };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (key, data) => `${key}|${JSON.stringify(data)}`, localize: (key) => key },
    messages: { contents: [], get(id) { return this.contents.find((m) => m.id === id) ?? null; } },
    combats: { contents: [], get(id) { return this.contents.find((c) => c.id === id) ?? null; } },
    // Live: the party actor's members (Actor documents), keyed by id.
    actors: { party: { members: [{ id: "pc-actor" }] } },
    settings: { get: (_m, key) => (key === "reactionInterception" ? setting : ({ movementStepDelayMs: 0, agentServiceUrl: "", dungeonRuns: {} })[key]) },
    packs: { get: () => null },
    system: { version: "8.7.2" },
    pf2e: { Modifier: class { constructor(d) { Object.assign(this, d); } } },
  };
  mod.resetInterceptionState({ verified: true });
}

function strikeAction() {
  const rollCalls = [];
  return {
    type: "strike",
    ready: true,
    slug: "sword",
    label: "sword",
    traits: [],
    item: { slug: "sword", isRanged: false, system: { attackEffects: { value: [] } } },
    rollCalls,
    variants: [{ roll: async (args) => { rollCalls.push(args); } }],
    damage: async () => ({ total: 6 }),
  };
}

const featItem = (name) => ({ type: "action", name, system: { actionType: { value: "reaction" }, rules: [] } });

function creature({ id, x = 0, y = 0, disposition, type = "character", items = [], strikes = [], agentControlled = true, level = 5, actorId = `${id}-actor`, hasPlayerOwner = false }) {
  const flags = { agentControlled };
  const applyDamageCalls = [];
  const created = [];
  const deleted = [];
  return {
    id,
    name: id,
    tokenId: `${id}-token`,
    isDefeated: false,
    token: { id: `${id}-token`, uuid: `Token.${id}`, x, y, width: 1, height: 1, disposition, move: async function (c) { Object.assign(this, c); } },
    getFlag: (_m, key) => flags[key],
    actor: {
      id: actorId,
      uuid: `Actor.${actorId}`,
      type,
      level,
      items,
      conditions: [],
      hasPlayerOwner,
      hasCondition: () => false,
      attributes: { shield: null },
      system: { details: { level: { value: level } }, actions: strikes, attributes: { hp: { value: 30 } }, movement: { speeds: { land: { value: 30 } } } },
      applyDamage: async (args) => applyDamageCalls.push(args),
      createEmbeddedDocuments: async (_t, docs) => { created.push(...docs); return docs.map((d, i) => ({ id: `fx${i}`, ...d })); },
      deleteEmbeddedDocuments: async (_t, ids) => { deleted.push(...ids); },
    },
    applyDamageCalls,
    created,
    deleted,
  };
}

function makeCombat(combatants, round = 1) {
  const flags = { dungeonSlot: 1 };
  const combat = {
    id: "combat1",
    round,
    turn: 0,
    started: true,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    combatant: null,
    scene: { id: "scene1", grid: { size: GRID, distance: 5 }, tokens: [] },
    getFlag: (_m, key) => flags[key],
    setFlag: async (_m, key, value) => { flags[key] = value; },
    flags,
  };
  game.combats.contents.push(combat);
  return combat;
}

/** AI champion (Retributive Strike) beside an AI ally; the human PC strikes the ally. */
function scene({ championExtra = {}, attackerExtra = {} } = {}) {
  const sword = strikeAction();
  const champion = creature({ id: "paladin", x: 0, y: 0, disposition: -1, items: [featItem("Retributive Strike")], strikes: [sword], ...championExtra });
  const ally = creature({ id: "ally", x: 100, y: 100, disposition: -1 });
  // The attacker is the human-driven PC: a party actor, not agent-controlled.
  const pc = creature({ id: "pc", x: 100, y: 0, disposition: 1, agentControlled: false, actorId: "pc-actor", hasPlayerOwner: true, ...attackerExtra });
  const combat = makeCombat([pc, champion, ally]);
  return { champion, ally, pc, sword, combat };
}

/** Live shape of the damage roll `applyDamageFromMessage` passes: a DamageRoll
 * with a numeric `total` and `instances` (each with a damage `type`). */
const damageRoll = (total = 10, type = "slashing") => ({ total, instances: [{ type }] });

/** Live shape of the args from the chat card's Apply button (:55681). */
function cardArgs(over = {}) {
  return {
    damage: damageRoll(),
    token: { id: "ally-token" }, // ChatMessage#token: a TokenDocument
    item: undefined,
    skipIWR: false,
    rollOptions: new Set(["origin:item:type:weapon"]), // live: a Set
    shieldBlockRequest: false,
    outcome: "success",
    ...over,
  };
}

describe("interceptDamage: ally resistance contract (#1392 Task 1, pins)", () => {
  beforeEach(() => installFoundryStubs());

  it("(a) a human PC's Strike card on an AI ally gets Retributive Strike's resistance (2 + level) and the counter-Strike", async () => {
    const { ally, pc, sword, combat } = scene();
    const item = { type: "weapon", actor: pc.actor };
    const out = await mod.interceptDamage(ally.actor, cardArgs({ item }));
    expect(out.__allyProtection).toMatchObject({ resistance: 7, negate: false });
    expect(out.damage.total).toBe(10); // the module never subtracts itself; PF2e applies the resistance effect
    expect(sword.rollCalls).toHaveLength(1); // the PC is adjacent to the champion: Retributive Strike
    expect(combat.flags.reactionUsed).toEqual({ paladin: 1 });
  });

  it("(b) a spell damage card (item = the spell, actor = the caster) is protected too", async () => {
    const { ally, pc } = scene();
    const item = { type: "spell", actor: pc.actor };
    const out = await mod.interceptDamage(ally.actor, cardArgs({ item, rollOptions: new Set(["origin:item:type:spell"]) }));
    expect(out.__allyProtection.resistance).toBe(7);
  });

  it("(c) a basic-save spell card: the halved roll is what is checked, a fully saved (0) card is skipped", async () => {
    const { ally, pc, combat } = scene();
    const item = { type: "spell", actor: pc.actor };
    const half = await mod.interceptDamage(ally.actor, cardArgs({ item, damage: damageRoll(5, "fire"), outcome: "success" }));
    expect(half.__allyProtection.resistance).toBe(7); // resistance exceeds the damage: PF2e floors it at 0 (applyIWR)
    expect(combat.flags.reactionUsed).toEqual({ paladin: 1 });
    const { ally: ally2, pc: pc2 } = scene();
    const zero = await mod.interceptDamage(ally2.actor, cardArgs({ item: { type: "spell", actor: pc2.actor }, damage: damageRoll(0, "fire"), outcome: "criticalSuccess" }));
    expect(zero).toBeNull();
  });

  it("(d) a persistent-damage tick (item = the damaged creature's own condition) is not protected and does not throw", async () => {
    const { ally, combat } = scene();
    const item = { type: "condition", slug: "persistent-damage", actor: ally.actor };
    expect(await mod.interceptDamage(ally.actor, cardArgs({ item, damage: damageRoll(4, "fire") }))).toBeNull();
    expect(combat.flags.reactionUsed).toBeUndefined();
  });

  it("(e) a trap/hazard card (item on an actor that is no combatant, or an AI combatant) is not protected", async () => {
    const { ally, combat } = scene();
    expect(await mod.interceptDamage(ally.actor, cardArgs({ item: { type: "melee", actor: { id: "hazard-actor", type: "hazard" } } }))).toBeNull();
    const ai = scene({ attackerExtra: { agentControlled: true, actorId: "goblin-actor", hasPlayerOwner: false } });
    expect(await mod.interceptDamage(ai.ally.actor, cardArgs({ item: { type: "melee", actor: ai.pc.actor } }))).toBeNull();
    expect(combat.flags.reactionUsed).toBeUndefined();
  });

  it("(f/g/h) damage with no source never protects and never throws: module call, HP-bar edit, item with no actor, null args", async () => {
    const { ally, combat } = scene();
    const cases = [
      cardArgs({ item: undefined }), // the module's own applyDamage call / a card with no origin
      { damage: 6, token: { id: "ally-token" }, final: true }, // modifyTokenAttribute (:33839): a plain number
      cardArgs({ item: { type: "weapon", actor: null } }), // item with no actor
      cardArgs({ item: null }),
      undefined,
      null,
    ];
    for (const args of cases) {
      await expect(mod.interceptDamage(ally.actor, args)).resolves.toBeNull();
    }
    expect(combat.flags.reactionUsed).toBeUndefined();
  });

  it("accepts the token shapes both callers pass: a TokenDocument, a placeable Token, and no token (actor-id fallback)", async () => {
    for (const token of [{ id: "ally-token" }, { id: "ally-token", document: { id: "ally-token" } }, { document: { id: "ally-token" } }, undefined]) {
      installFoundryStubs(); // a fresh game.combats each pass (an earlier combat would hold the spent reaction)
      const { ally, pc } = scene();
      const out = await mod.interceptDamage(ally.actor, cardArgs({ token, item: { type: "weapon", actor: pc.actor } }));
      expect(out?.__allyProtection?.resistance, JSON.stringify(token)).toBe(7);
    }
  });

  it("a second application of the same roll does not reduce twice: the reaction is spent, the original gets clean args both times", async () => {
    const { ally, pc } = scene();
    const original = vi.fn(async () => "ok");
    const documentClass = { prototype: { applyDamage: original } };
    mod.installApplyDamageWrapper({ documentClass });
    const wrapped = documentClass.prototype.applyDamage;
    const args = cardArgs({ item: { type: "weapon", actor: pc.actor } });
    await wrapped.call(ally.actor, args);
    await wrapped.call(ally.actor, args); // the GM clicks Apply again on the same card
    expect(ally.created).toHaveLength(1); // one temporary Resistance effect in total
    expect(ally.created[0].system.rules[0]).toMatchObject({ key: "Resistance", value: 7 });
    expect(ally.deleted).toEqual(["fx0"]); // removed after the first application
    expect(original).toHaveBeenCalledTimes(2);
    for (const call of original.mock.calls) expect(Object.keys(call[0])).not.toContain("__allyProtection");
  });

  it("the damaged creature being the champion itself gets no ally resistance (only the self-trigger rows exist)", async () => {
    const { champion, pc, combat } = scene();
    const out = await mod.interceptDamage(champion.actor, cardArgs({ token: { id: "paladin-token" }, item: { type: "weapon", actor: pc.actor } }));
    expect(out).toBeNull();
    expect(combat.flags.reactionUsed).toBeUndefined();
  });

  it("a defeated champion, a spent reaction, or a human-controlled champion give no protection", async () => {
    const defeated = scene();
    defeated.champion.isDefeated = true;
    expect(await mod.interceptDamage(defeated.ally.actor, cardArgs({ item: { type: "weapon", actor: defeated.pc.actor } }))).toBeNull();

    const spent = scene();
    spent.combat.flags.reactionUsed = { paladin: spent.combat.round };
    expect(await mod.interceptDamage(spent.ally.actor, cardArgs({ item: { type: "weapon", actor: spent.pc.actor } }))).toBeNull();

    const human = scene({ championExtra: { agentControlled: false } });
    expect(await mod.interceptDamage(human.ally.actor, cardArgs({ item: { type: "weapon", actor: human.pc.actor } }))).toBeNull();
  });

  it("the kill switch off, an unverified version and a non-GM client return null and change nothing", async () => {
    installFoundryStubs({ setting: false });
    const off = scene();
    expect(await mod.interceptDamage(off.ally.actor, cardArgs({ item: { type: "weapon", actor: off.pc.actor } }))).toBeNull();
    expect(off.combat.flags.reactionUsed).toBeUndefined();

    installFoundryStubs();
    mod.resetInterceptionState({ verified: false });
    const unverified = scene();
    expect(await mod.interceptDamage(unverified.ally.actor, cardArgs({ item: { type: "weapon", actor: unverified.pc.actor } }))).toBeNull();

    installFoundryStubs();
    game.users.activeGM = { isSelf: false };
    game.user.isGM = false;
    const nonGm = scene();
    expect(await mod.interceptDamage(nonGm.ally.actor, cardArgs({ item: { type: "weapon", actor: nonGm.pc.actor } }))).toBeNull();
  });
});
