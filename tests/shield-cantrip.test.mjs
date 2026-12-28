import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  isShieldCantrip, setShieldCantripPin, shieldOfferRefusal, shieldCandidates, shieldOfferFor, executeShieldCantrip, afterShieldBlock, shieldBlockStateOf,
  SHIELD_CANDIDATE_TYPE, SHIELD_EFFECT_UUID, SHIELD_IMMUNITY_UUID, FILLER_BLOCKERS,
} from "../scripts/shield-cantrip.mjs";
import { setBarrierShieldPin, BARRIER_OPTION, BARRIER_SHIELD_FLAG } from "../scripts/barrier-shield.mjs";
import { applyDamageWithProtection } from "../scripts/combat-leaves-3.mjs";
import { buildCandidateList } from "../scripts/agent-candidates.mjs";
import { CANDIDATE_TYPE_CLASS } from "../scripts/form-state.mjs";
import { describeAgentAction } from "../scripts/agent-action-display.mjs";

// #4026: the AI casts the Shield cantrip on itself. Real pf2e 8.7.2 pack data (the spell's real text, so its pin really matches; the two real effects),
// live-shaped actors: `attributes.shield` {raised, hardness, itemId}, `heldShield`, `itemTypes.effect` and `items` Arrays, `rollOptions.all` an object and
// `getRollOptions()` an Array, a spellcasting entry whose `spells.contents` holds a real cantrip item (level 1 + the `cantrip` trait, `rank` the auto-heightened rank).
const PACK = checkPf2eDataDir();
const packFile = (rel) => JSON.parse(readFileSync(`${PACK.packsDir}/${rel}`, "utf8"));
const spellJson = () => packFile("spells/spells/cantrip/shield.json");
const effectJson = () => packFile("spell-effects/spell-effect-shield.json");
const immunityJson = () => packFile("spell-effects/effect-shield-immunity.json");
const barrierFeatJson = () => packFile("feats/archetype/spell-trickster/barrier-shield.json");
const MODULE_ID = "pf2e-dungeon-crawl";

const PIN = () => ({ name: spellJson().name, itemId: spellJson()._id, descriptionHash: descriptionHash(spellJson().system.description.value) });
const BARRIER_PIN = () => ({ name: "Barrier Shield", itemId: barrierFeatJson()._id, descriptionHash: descriptionHash(barrierFeatJson().system.description.value) });

let SEQ = 0;
function spellItem({ rank = 6 } = {}) {
  const json = spellJson();
  return { id: `sp${++SEQ}`, name: json.name, slug: "shield", type: "spell", rank, isCantrip: true, system: { ...structuredClone(json.system), location: { value: "e1" } } };
}
const effectItem = (json, over = {}) => ({ id: `ef${++SEQ}`, type: "effect", name: json.name, slug: null, sourceId: `Compendium.pf2e.spell-effects.Item.${json._id}`, system: structuredClone(json.system), flags: {}, ...over });
function actorOf({ type = "character", shield = { raised: false, hardness: 0, itemId: null }, held = null, effects = [], feats = [], rank = 6, options = [] } = {}) {
  const spell = spellItem({ rank });
  const entry = { id: "e1", system: { prepared: { value: "innate" }, slots: {} }, spells: { contents: [spell] } };
  const items = [...effects, ...feats];
  const actor = {
    type, name: "Caster", id: "actor1", uuid: "Actor.actor1", level: 11,
    attributes: { shield },
    heldShield: held,
    spellcasting: { contents: [entry] },
    items, itemTypes: { effect: effects, feat: feats },
    rollOptions: { all: Object.fromEntries(options.map((o) => [o, true])) },
    getRollOptions: () => [...options],
    toggleRollOption: vi.fn(async () => null),
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d, i) => ({ id: `new${i}`, ...d }))),
    deleteEmbeddedDocuments: vi.fn(async () => []),
  };
  return { actor, entry, spell };
}
const combatantOf = (actor) => ({ id: "cb1", name: actor.name, actor, token: { id: "tok1", document: { id: "tok1" } }, combat: { id: "c1" } });
const strike = { id: "strike:sword", type: "strike" };

beforeEach(() => {
  setShieldCantripPin(PIN());
  setBarrierShieldPin(BARRIER_PIN());
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { setShieldCantripPin(null); setBarrierShieldPin(null); vi.restoreAllMocks(); });

describe("the pinned spell", () => {
  it.skipIf(PACK.missing)("the real Shield cantrip matches; a drifted text, another name, or no pin does not", () => {
    const spell = spellItem();
    expect(isShieldCantrip(spell)).toBe(true);
    const drift = { ...spell, system: { ...spell.system, description: { value: `${spell.system.description.value} (changed)` } } };
    expect(isShieldCantrip(drift)).toBe(false);
    expect(isShieldCantrip({ ...spell, name: "Shields" })).toBe(false);
    expect(isShieldCantrip({ ...spell, type: "feat" })).toBe(false);
    setShieldCantripPin(null);
    expect(isShieldCantrip(spell)).toBe(false);
  });
  it.skipIf(PACK.missing)("the shipped pin file is the pack's name, id and description hash, and the effect uuids are id-style", () => {
    const shipped = JSON.parse(readFileSync(new URL("../data/shield-cantrip-pin.json", import.meta.url), "utf8"));
    expect(shipped).toEqual(PIN());
    expect(SHIELD_EFFECT_UUID).toBe(`Compendium.pf2e.spell-effects.Item.${effectJson()._id}`);
    expect(SHIELD_IMMUNITY_UUID).toBe(`Compendium.pf2e.spell-effects.Item.${immunityJson()._id}`);
  });
});

describe("the offer policy (a last-action filler)", () => {
  it.skipIf(PACK.missing)("a character and an NPC with no shield are offered Shield (cost 1) before End turn", () => {
    for (const type of ["character", "npc"]) {
      const { actor, entry, spell } = actorOf({ type });
      const list = shieldCandidates(actor, { spellCandidates: [{ type: "endTurn" }], actionsRemaining: 2 });
      expect(list, type).toHaveLength(1);
      expect(list[0]).toMatchObject({ type: SHIELD_CANDIDATE_TYPE, cost: 1, spellId: spell.id, entryId: entry.id, castRank: 6, label: "Shield" });
      expect(SHIELD_CANDIDATE_TYPE).toBe("castShield");
    }
  });
  it.skipIf(PACK.missing)("refused with a raised shield, Spell Effect: Shield already up, Shield Immunity present, or a real shield in hand", () => {
    const raised = actorOf({ shield: { raised: true, hardness: 3, itemId: "shield1" } });
    expect(shieldOfferRefusal(raised.actor, [], 2)).toMatch(/raised/);
    const up = actorOf({ effects: [effectItem(effectJson(), { slug: "spell-effect-shield" })] });
    expect(shieldOfferRefusal(up.actor, [], 2)).toMatch(/already/);
    const immune = actorOf({ effects: [effectItem(immunityJson())] });
    expect(shieldOfferRefusal(immune.actor, [], 2)).toMatch(/immun/i);
    const byName = actorOf({ effects: [{ id: "x", type: "effect", name: "Effect: Shield Immunity", system: {}, flags: {} }] });
    expect(shieldOfferRefusal(byName.actor, [], 2)).toMatch(/immun/i);
    const held = actorOf({ held: { id: "ws", name: "Wooden Shield", isBroken: false, isDestroyed: false } });
    expect(shieldOfferRefusal(held.actor, [], 2)).toMatch(/real shield/);
    for (const a of [raised, up, immune, byName, held]) expect(shieldCandidates(a.actor, { spellCandidates: [], actionsRemaining: 2 })).toEqual([]);
  });
  it.skipIf(PACK.missing)("a broken or destroyed held shield cannot be raised, so Shield is offered", () => {
    expect(shieldOfferRefusal(actorOf({ held: { id: "ws", isBroken: true, isDestroyed: false } }).actor, [], 2)).toBeNull();
    expect(shieldOfferRefusal(actorOf({ held: { id: "ws", isBroken: false, isDestroyed: true } }).actor, [], 2)).toBeNull();
  });
  it.skipIf(PACK.missing)("never ahead of a Strike or an attack, debuff or heal spell; any other candidate (a move, a buff) leaves it offered", () => {
    const { actor } = actorOf();
    for (const type of ["strike", "multiStrike", "npcStrike", "castAttack", "castDebuff", "castHeal"]) {
      expect(FILLER_BLOCKERS, type).toContain(type);
      expect(shieldOfferRefusal(actor, [{ type }], 2), type).toMatch(/Strike|attack|debuff|heal/i);
    }
    expect(shieldOfferRefusal(actor, [{ type: "stride" }, { type: "castBuff" }, { type: "endTurn" }], 2)).toBeNull();
  });
  it.skipIf(PACK.missing)("not for no action left, a non-creature actor, a drifted text, or a spell it cannot cast", () => {
    const { actor, spell } = actorOf();
    expect(shieldOfferRefusal(actor, [], 0)).toMatch(/action/);
    expect(shieldOfferRefusal({ ...actor, type: "hazard" }, [], 2)).toBeTruthy();
    spell.system.description.value += " drift";
    expect(shieldCandidates(actor, { spellCandidates: [], actionsRemaining: 2 })).toEqual([]);
    const unusable = actorOf();
    unusable.entry.system.prepared.value = "prepared"; // a prepared entry whose cantrip is in no slot... a cantrip needs none, so it is still castable
    expect(shieldCandidates(unusable.actor, { spellCandidates: [], actionsRemaining: 2 })).toHaveLength(1);
    const ritual = actorOf();
    ritual.entry.system.prepared.value = "focus";
    expect(shieldCandidates(ritual.actor, { spellCandidates: [], actionsRemaining: 2 })).toHaveLength(0);
  });
  it.skipIf(PACK.missing)("buildCandidateList takes the offer as a closure: before End turn, and not beside a Strike", () => {
    const { actor } = actorOf();
    const offer = shieldOfferFor(combatantOf(actor));
    const list = buildCandidateList({ opponents: [], readyActions: [], turnState: { actionsRemaining: 3, mapIncrement: 0 }, shieldOffer: offer });
    expect(list.map((c) => c.type)).toEqual(["castShield", "endTurn"]);
    const withAttack = buildCandidateList({
      opponents: [{ id: "o", name: "Orc", distanceSquares: 1, hasLineOfSight: true }], readyActions: [{ id: "s", slug: "sword", label: "Sword", cost: 1, variantCount: 3, reachSquares: 1, traits: [], isRanged: false }],
      turnState: { actionsRemaining: 3, mapIncrement: 0 }, shieldOffer: offer,
    });
    expect(withAttack.some((c) => c.type === "castShield")).toBe(false);
  });
  it.skipIf(PACK.missing)("an offer that throws offers nothing and never breaks the turn", () => {
    const offer = shieldOfferFor({ actor: { type: "character", get spellcasting() { throw new Error("boom"); } } });
    expect(offer([], 2)).toEqual([]);
  });
  it("the candidate type is a spell for the form restrictions, and the card names it", () => {
    expect(CANDIDATE_TYPE_CLASS.castShield).toBe("spell");
    expect(describeAgentAction({ type: "castShield", label: "Shield", summary: "Shield: a shield of force" }).summary).toBe("Shield");
  });
});

describe("casting it", () => {
  function core(over = {}) {
    const user = { flags: { pf2e: { settings: { showCheckDialogs: true } } }, update: vi.fn(async () => {}) };
    return {
      castSpellEntry: vi.fn(async () => {}),
      fromUuid: vi.fn(async (uuid) => (uuid === SHIELD_EFFECT_UUID ? { name: effectJson().name, uuid, toObject: () => structuredClone({ ...effectJson(), _id: "x" }) } : null)),
      user: () => user,
      loadBarrierPin: vi.fn(async () => BARRIER_PIN()),
      sleep: vi.fn(async () => {}),
      userDoc: user,
      ...over,
    };
  }
  const candidateFor = (actor, entry, spell, castRank = 6) => ({ id: `castShield:${spell.id}`, type: "castShield", cost: 1, spellId: spell.id, entryId: entry.id, castRank });

  it.skipIf(PACK.missing)("casts the entry once with the dialogs off (restored), then creates a copy of the effect on the caster at the CAST rank (level 1 / 3 / 5)", async () => {
    for (const rank of [1, 3, 5]) {
      const { actor, entry, spell } = actorOf({ rank });
      const c = core();
      const out = await executeShieldCantrip({ id: "c1" }, combatantOf(actor), candidateFor(actor, entry, spell, rank), c);
      expect(out).toMatchObject({ performed: true, attacks: 0, tone: "success" });
      expect(c.castSpellEntry).toHaveBeenCalledTimes(1);
      expect(c.castSpellEntry.mock.calls[0][3]).toMatchObject({ createMessage: true });
      expect(c.userDoc.update.mock.calls.map((x) => x[0]["flags.pf2e.settings.showCheckDialogs"])).toEqual([false, true]);
      expect(actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
      const [, docs] = actor.createEmbeddedDocuments.mock.calls[0];
      expect(docs[0].system.level.value).toBe(rank);
      expect(docs[0]._id).toBeUndefined();
      expect(docs[0].name).toBe("Spell Effect: Shield");
      expect(c.fromUuid).toHaveBeenCalledWith(SHIELD_EFFECT_UUID);
    }
  });
  it.skipIf(PACK.missing)("the real effect's hardness rule is 5 * ceil(level / 2): 5, 10, 15 for copy levels 1, 3, 5 (the verifier's live reads)", () => {
    const rules = JSON.stringify(effectJson().system.rules);
    expect(rules).toContain("5*ceil(@item.level/2)");
    const hardness = (level) => 5 * Math.ceil(level / 2);
    expect([1, 3, 5].map(hardness)).toEqual([5, 10, 15]);
  });
  it.skipIf(PACK.missing)("a stale pick is not performed: the spell gone, a shield now raised, or Shield Immunity now present", async () => {
    const a = actorOf();
    const c = core();
    expect(await executeShieldCantrip({}, combatantOf(a.actor), { ...candidateFor(a.actor, a.entry, a.spell), spellId: "gone" }, c)).toEqual({ performed: false });
    a.actor.attributes.shield = { raised: true, hardness: 3, itemId: "s" };
    expect(await executeShieldCantrip({}, combatantOf(a.actor), candidateFor(a.actor, a.entry, a.spell), c)).toEqual({ performed: false });
    expect(c.castSpellEntry).not.toHaveBeenCalled();
  });
  it.skipIf(PACK.missing)("a failure after the cast is a GM note to create the effect by hand (the cast happened); a cast that throws is not performed", async () => {
    const a = actorOf();
    const lost = core({ fromUuid: vi.fn(async () => null) });
    const out = await executeShieldCantrip({}, combatantOf(a.actor), candidateFor(a.actor, a.entry, a.spell), lost);
    expect(out).toMatchObject({ performed: true, tone: "failure" });
    expect(out.gmNote).toMatch(/by hand/);
    const b = actorOf();
    const refuses = core({ castSpellEntry: vi.fn(async () => { throw new Error("no"); }) });
    expect(await executeShieldCantrip({}, combatantOf(b.actor), candidateFor(b.actor, b.entry, b.spell), refuses)).toEqual({ performed: false });
    expect(b.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it.skipIf(PACK.missing)("the dialogs are restored even when the effect creation throws", async () => {
    const a = actorOf();
    a.actor.createEmbeddedDocuments.mockRejectedValue(new Error("boom"));
    const c = core();
    const out = await executeShieldCantrip({}, combatantOf(a.actor), candidateFor(a.actor, a.entry, a.spell), c);
    expect(out.performed).toBe(true);
    expect(c.userDoc.update.mock.calls.at(-1)[0]["flags.pf2e.settings.showCheckDialogs"]).toBe(true);
  });

  describe("Barrier Shield (the #3984 policy)", () => {
    const barrierFeat = () => ({ id: "feat-bs", type: "feat", name: "Barrier Shield", system: structuredClone(barrierFeatJson().system) });
    const shieldBlockFeat = () => ({ id: "feat-sb", type: "feat", name: "Shield Block", slug: "shield-block", system: { description: { value: "" } } });
    function run(actor, entry, spell, c) { return executeShieldCantrip({}, combatantOf(actor), candidateFor(actor, entry, spell), c); }

    it.skipIf(PACK.missing)("a holder WITHOUT Shield Block sets the toggle before the effect is created and clears it only after the Barrier Shield effect exists", async () => {
      const a = actorOf({ feats: [barrierFeat()] });
      const log = [];
      a.actor.toggleRollOption = vi.fn(async (_d, option, itemId, value, sub) => { log.push(`toggle:${option}:${itemId}:${value}:${sub}`); });
      a.actor.createEmbeddedDocuments = vi.fn(async (_t, docs) => { log.push("create"); a.actor.items.push({ id: "shield-copy", type: "effect", name: docs[0].name, flags: {} }); return [{ id: "shield-copy", ...docs[0] }]; });
      let polls = 0;
      const c = core({ sleep: vi.fn(async () => { polls += 1; log.push("wait"); if (polls === 2) a.actor.items.push({ id: "barrier", type: "effect", name: "Barrier Shield", flags: { [MODULE_ID]: { [BARRIER_SHIELD_FLAG]: true, shieldEffectId: "shield-copy" } } }); }) });
      const out = await run(a.actor, a.entry, a.spell, c);
      expect(out.performed).toBe(true);
      expect(log[0]).toBe("toggle:spell-trickster:feat-bs:true:barrier-shield");
      expect(log[1]).toBe("create");
      expect(log.at(-1)).toBe("toggle:spell-trickster:feat-bs:false:barrier-shield");
      expect(log.filter((x) => x === "wait")).toHaveLength(2); // waited until the GM client made the barrier, no longer
    });
    it.skipIf(PACK.missing)("the toggle is cleared even when the barrier never appears, and the GM is told", async () => {
      const a = actorOf({ feats: [barrierFeat()] });
      const c = core();
      const out = await run(a.actor, a.entry, a.spell, c);
      expect(a.actor.toggleRollOption.mock.calls.map((x) => x[3])).toEqual([true, false]);
      expect(out.gmNote ?? "").toMatch(/Barrier Shield/);
    });
    it.skipIf(PACK.missing)("a holder WITH Shield Block keeps the default: no toggle", async () => {
      const a = actorOf({ feats: [barrierFeat(), shieldBlockFeat()] });
      await run(a.actor, a.entry, a.spell, core());
      expect(a.actor.toggleRollOption).not.toHaveBeenCalled();
    });
    it.skipIf(PACK.missing)("a caster without the feat, or with a drifted feat text, keeps the default", async () => {
      const plain = actorOf();
      await run(plain.actor, plain.entry, plain.spell, core());
      expect(plain.actor.toggleRollOption).not.toHaveBeenCalled();
      const drifted = actorOf({ feats: [{ ...barrierFeat(), system: { description: { value: "changed" } } }] });
      await run(drifted.actor, drifted.entry, drifted.spell, core());
      expect(drifted.actor.toggleRollOption).not.toHaveBeenCalled();
      expect(BARRIER_OPTION).toBe("spell-trickster:barrier-shield");
    });
  });
});

describe("a Shield Block ends the spell (after the damage, never before)", () => {
  const spellEffect = () => effectItem(effectJson(), { id: "shieldfx", slug: "spell-effect-shield" });
  function blocked({ itemId = "shieldfx", raised = true, effects = [spellEffect()] } = {}) {
    const a = actorOf({ effects, shield: { raised, hardness: 10, itemId } });
    const order = [];
    a.actor.applyDamage = vi.fn(async () => { order.push(`damage:effect-present=${a.actor.items.some((i) => i.id === "shieldfx")}`); });
    a.actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { order.push(`delete:${ids.join(",")}`); a.actor.items = a.actor.items.filter((i) => !ids.includes(i.id)); return []; });
    a.actor.createEmbeddedDocuments = vi.fn(async (_t, docs) => { order.push(`create:${docs[0].name}`); return docs; });
    globalThis.fromUuid = vi.fn(async (uuid) => ({ name: immunityJson().name, uuid, toObject: () => structuredClone({ ...immunityJson(), _id: "y" }) }));
    return { ...a, order };
  }
  it.skipIf(PACK.missing)("through the damage funnel: the effect is still up while the damage is applied, then deleted, then Effect: Shield Immunity (10 minutes) is created", async () => {
    const b = blocked();
    await applyDamageWithProtection(b.actor, { damage: { total: 12 }, token: {}, shieldBlockRequest: true }, null);
    expect(b.order).toEqual(["damage:effect-present=true", "delete:shieldfx", "create:Effect: Shield Immunity"]);
    const [, docs] = b.actor.createEmbeddedDocuments.mock.calls[0];
    expect(docs[0].system.duration).toMatchObject({ unit: "minutes", value: 10 });
    expect(docs[0]._id).toBeUndefined();
  });
  it.skipIf(PACK.missing)("no shield block request, a real shield's block (itemId differs), a shield not raised, or no effect: nothing is deleted or created", async () => {
    for (const [label, args, over] of [
      ["no request", { damage: {}, token: {} }, {}],
      ["real shield", { damage: {}, token: {}, shieldBlockRequest: true }, { itemId: "wooden-shield-id" }],
      ["not raised", { damage: {}, token: {}, shieldBlockRequest: true }, { raised: false }],
      ["no effect", { damage: {}, token: {}, shieldBlockRequest: true }, { effects: [] }],
    ]) {
      const b = blocked(over);
      await applyDamageWithProtection(b.actor, args, null);
      expect(b.order.some((o) => o.startsWith("delete") || o.startsWith("create")), label).toBe(false);
      expect(b.order, label).toHaveLength(1);
    }
  });
  it.skipIf(PACK.missing)("a protection that negates the damage runs no block step; a failing deletion never breaks the damage (it is logged)", async () => {
    const b = blocked();
    expect(await applyDamageWithProtection(b.actor, { damage: {}, token: {}, shieldBlockRequest: true }, { negate: true })).toBeUndefined();
    expect(b.actor.applyDamage).not.toHaveBeenCalled();
    const c = blocked();
    c.actor.deleteEmbeddedDocuments = vi.fn(async () => { throw new Error("boom"); });
    await expect(applyDamageWithProtection(c.actor, { damage: {}, token: {}, shieldBlockRequest: true }, null)).resolves.not.toThrow();
  });
  it.skipIf(PACK.missing)("shieldBlockStateOf names the spell shield (itemId equal to the Spell Effect: Shield id) and nothing else; afterShieldBlock returns whether it closed the loop", async () => {
    const b = blocked();
    expect(shieldBlockStateOf(b.actor)).toEqual({ itemId: "shieldfx" });
    expect(shieldBlockStateOf(blocked({ itemId: "other" }).actor)).toBeNull();
    expect(shieldBlockStateOf(blocked({ raised: false }).actor)).toBeNull();
    expect(await afterShieldBlock(b.actor, { itemId: "shieldfx" })).toBe(true);
    expect(await afterShieldBlock(b.actor, { itemId: "shieldfx" })).toBe(false); // already gone
  });
});

describe("wiring (source pins on the files the candidate list and the loop live in)", () => {
  const src = (f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8");
  it("the turn builder passes the offer closure, the loop executes castShield, and the damage funnel runs the block step after the damage", () => {
    expect(src("combat-agent-turn.mjs")).toContain("shieldOffer: shieldOfferFor(combatant)");
    expect(src("combat-agent-loop.mjs")).toMatch(/candidate\.type === "castShield"\) \{ const result = await executeShieldCantrip\(combat, combatant, candidate, /);
    const funnel = src("combat-leaves-3.mjs");
    const body = funnel.slice(funnel.indexOf("export async function applyDamageWithProtection"));
    expect(body.indexOf("applyDamageWithAllyResistance(")).toBeLessThan(body.indexOf("afterShieldBlock("));
    expect(src("agent-candidates.mjs")).toMatch(/shieldOffer/);
    expect(src("module.mjs")).toContain("loadShieldCantripPin");
  });
});
