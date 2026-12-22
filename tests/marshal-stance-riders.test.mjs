// #3326: Marshal stance riders. Fixtures use the LIVE shape: attack-card options are an Array, an unlinked NPC speaker carries no
// `speaker.token` (#3154), effects sit in `itemTypes.effect` with a slug; one compendium-shaped effect has a name only.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { markSlug, chooseStrategistTarget, bindStrategistCard, STRATEGIST_CARD_FLAG, holdsDevrins, devrinsTrigger, onDevrinsAttack, registerMarshalStanceHooks, DEVRINS, STRATEGIST, RECALL_TARGET_OPTION, holdsStrategist, recallTarget, turnKey, onStrategistRecall, onAttackSpendsStrategist, onStanceItemDeleted, consumeStrategist } from "../scripts/marshal-stance-riders.mjs";

const effect = (slug, name) => ({ type: "effect", slug, name });
const actorWith = (effects = [], extra = {}) => ({ id: "a1", type: "npc", itemTypes: { effect: effects }, items: effects, ...extra });

describe("holdsDevrins", () => {
  it("true for the live effect by slug", () => expect(holdsDevrins(actorWith([effect(DEVRINS.effectSlug, "Effect: Devrin's Cunning Stance")]))).toBe(true));
  it("true for a compendium-shaped effect with a name only", () => expect(holdsDevrins(actorWith([{ type: "effect", name: DEVRINS.effectName }]))).toBe(true));
  it("true for the marshal's own Stance item", () => expect(holdsDevrins({ itemTypes: { effect: [] }, items: [{ type: "action", name: DEVRINS.stanceName }] })).toBe(true));
  it("false for another effect or none", () => {
    expect(holdsDevrins(actorWith([effect("effect-strategist-stance", "Effect: Strategist Stance")]))).toBe(false);
    expect(holdsDevrins(actorWith())).toBe(false);
    expect(holdsDevrins(null)).toBe(false);
  });
});

const attackCard = (over = {}, ctx = {}) => ({
  id: "m1",
  speaker: { scene: "s1", actor: "a1" },
  flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome: "success", options: ["target:condition:off-guard", "action:strike"], target: { actor: "Actor.v1", token: "Scene.s1.Token.vt" }, ...ctx } } },
  ...over,
});

describe("devrinsTrigger", () => {
  it("returns the victim token id for a Strike success and critical success with the option", () => {
    expect(devrinsTrigger(attackCard())).toEqual({ victimTokenId: "vt" });
    expect(devrinsTrigger(attackCard({}, { outcome: "criticalSuccess" }))).toEqual({ victimTokenId: "vt" });
  });
  it("reads a Set of options too", () => expect(devrinsTrigger(attackCard({}, { options: new Set(["target:condition:off-guard"]) }))).toEqual({ victimTokenId: "vt" }));
  it("null for a miss, a failure, a spell attack, a hit without the option, a non-attack card", () => {
    expect(devrinsTrigger(attackCard({}, { outcome: "failure" }))).toBeNull();
    expect(devrinsTrigger(attackCard({}, { outcome: "criticalFailure" }))).toBeNull();
    expect(devrinsTrigger(attackCard({}, { action: "cast-a-spell", options: ["target:condition:off-guard", "action:cast-a-spell"] }))).toBeNull();
    expect(devrinsTrigger(attackCard({}, { options: ["action:strike"] }))).toBeNull();
    expect(devrinsTrigger(attackCard({}, { type: "skill-check" }))).toBeNull();
    expect(devrinsTrigger({})).toBeNull();
  });
  it("null when the card has no target token", () => expect(devrinsTrigger(attackCard({}, { target: null }))).toBeNull());
});

describe("onDevrinsAttack", () => {
  let combat, victim, attacker, deps;
  beforeEach(() => {
    vi.resetModules();
    attacker = { id: "c-att", actor: actorWith([effect(DEVRINS.effectSlug, DEVRINS.effectName)]), isDefeated: false };
    victim = { id: "c-vic", tokenId: "vt", name: "Goblin", isDefeated: false, actor: { type: "npc" } };
    combat = { id: "cb", round: 3, scene: { id: "s1", tokens: new Map([["vt", { id: "vt" }]]) }, combatants: [attacker, victim], getFlag: (_m, k) => (k === "dungeonSlot" ? 1 : undefined) };
    deps = { isGm: () => true, markReactionUsed: vi.fn(), post: vi.fn(), whisperGm: vi.fn(), combats: () => [combat] };
    globalThis.game = { combats: { contents: [combat] } };
    attacker.actor.id = "a1";
  });
  const msg = (id) => attackCard({ id, speaker: { scene: "s1", actor: "a1" } });

  it("locks the reaction once with (combat, victim.id, round), and only once per message id", async () => {
    expect(await onDevrinsAttack(msg("mm1"), deps)).toBe(true);
    expect(deps.markReactionUsed).toHaveBeenCalledTimes(1);
    expect(deps.markReactionUsed).toHaveBeenCalledWith(combat, "c-vic", 3);
    expect(deps.post).toHaveBeenCalledTimes(1);
    await onDevrinsAttack(msg("mm1"), deps);
    expect(deps.markReactionUsed).toHaveBeenCalledTimes(1);
  });
  it("an attacker without the effect locks nothing", async () => {
    attacker.actor = actorWith();
    attacker.actor.id = "a1";
    expect(await onDevrinsAttack(msg("mm2"), deps)).toBe(false);
    expect(deps.markReactionUsed).not.toHaveBeenCalled();
  });
  it("a defeated victim is not locked", async () => {
    victim.isDefeated = true;
    expect(await onDevrinsAttack(msg("mm3"), deps)).toBe(false);
    expect(deps.markReactionUsed).not.toHaveBeenCalled();
  });
  it("a player-character victim: no flag write, exactly one GM whisper", async () => {
    victim.actor = { type: "character" };
    expect(await onDevrinsAttack(msg("mm4"), deps)).toBe(false);
    expect(deps.markReactionUsed).not.toHaveBeenCalled();
    expect(deps.whisperGm).toHaveBeenCalledTimes(1);
    expect(deps.post).not.toHaveBeenCalled();
  });
  it("a non-GM client does nothing", async () => {
    deps.isGm = () => false;
    expect(await onDevrinsAttack(msg("mm5"), deps)).toBe(false);
    expect(deps.markReactionUsed).not.toHaveBeenCalled();
  });
  it("a spell attack from the marshal's ally does not lock", async () => {
    const m = attackCard({ id: "mm6" }, { action: "cast-a-spell", options: ["target:condition:off-guard", "action:cast-a-spell"] });
    expect(await onDevrinsAttack(m, deps)).toBe(false);
    expect(deps.markReactionUsed).not.toHaveBeenCalled();
  });
  it("never throws on a dependency failure", async () => {
    deps.markReactionUsed = vi.fn().mockRejectedValue(new Error("boom"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await onDevrinsAttack(msg("mm7"), deps)).toBe(false);
    spy.mockRestore();
  });
});

describe("registration", () => {
  it("registers a createChatMessage hook that reaches the handler", () => {
    const on = vi.fn();
    globalThis.Hooks = { on };
    registerMarshalStanceHooks();
    expect(on).toHaveBeenCalledWith("createChatMessage", expect.any(Function));
  });
  it("module.mjs registers it through safeRegister", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toContain('safeRegister("registerMarshalStanceHooks", () => registerMarshalStanceHooks());');
  });
});

// ---------------------------------------------------------------- Strategist Stance (#3326 Task 2)
const OFF_GUARD = "Compendium.pf2e.conditionitems.Item.AJh5ex99aV6VTggg";
const strat = (aura) => ({ type: "effect", slug: STRATEGIST.effectSlug, name: STRATEGIST.effectName, flags: aura ? { pf2e: { aura: { slug: "marshals-aura", origin: aura } } } : {} });

describe("holdsStrategist / turnKey", () => {
  it("the marshal: its own stance effect or the Stance item; an aura copy does not make a marshal", () => {
    expect(holdsStrategist({ itemTypes: { effect: [strat()] }, items: [] })).toBe(true);
    expect(holdsStrategist({ itemTypes: { effect: [] }, items: [{ name: STRATEGIST.stanceName }] })).toBe(true);
    expect(holdsStrategist({ itemTypes: { effect: [strat("Actor.m")] }, items: [] })).toBe(false);
    expect(holdsStrategist({ itemTypes: { effect: [{ type: "effect", name: STRATEGIST.effectName }] }, items: [] })).toBe(true); // compendium shape: name only
  });
  it("turnKey is round:turn", () => expect(turnKey({ round: 2, turn: 3 })).toBe("2:3"));
});

const recallCard = (ctx = {}, over = {}) => ({
  id: "r1",
  speaker: { scene: "s1", actor: "m1" },
  author: { targets: [] },
  flags: { pf2e: { context: { type: "skill-check", outcome: "success", target: null, options: ["action:recall-knowledge"], ...ctx } } },
  ...over,
});

describe("recallTarget", () => {
  it("reads the option suffix when context.target is null (live shape)", () => expect(recallTarget(recallCard({ options: ["action:recall-knowledge", `${RECALL_TARGET_OPTION}:Scene.s1.Token.t1`] }))).toBe("Scene.s1.Token.t1"));
  it("reads the context target when present", () => expect(recallTarget(recallCard({ target: { token: "Scene.s1.Token.t9" } }))).toBe("Scene.s1.Token.t9"));
  it("falls back to exactly one hostile author target", () => {
    expect(recallTarget(recallCard(), { authorTargets: () => ["u1"], isHostile: () => true })).toBe("u1");
    expect(recallTarget(recallCard(), { authorTargets: () => ["u1", "u2"], isHostile: () => true })).toBeNull();
    expect(recallTarget(recallCard(), { authorTargets: () => ["u1", "u2"], isHostile: (u) => u === "u2" })).toBe("u2");
  });
  it("null with no target at all", () => expect(recallTarget(recallCard())).toBeNull());
});

let cardSeq = 0;
function world() {
  const made = [];
  const mkActor = (id, name, effects) => {
    const a = { id, uuid: `Actor.${id}`, name, type: "npc", level: 3, items: [], itemTypes: { effect: effects } };
    a.createEmbeddedDocuments = vi.fn(async (_t, srcs) => srcs.map((src, i) => { const e = { id: `${id}-e${made.length + i}`, ...src, type: "effect", slug: src.system.slug }; a.itemTypes.effect.push(e); made.push({ a, e }); return e; }));
    a.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { a.itemTypes.effect = a.itemTypes.effect.filter((e) => !ids.includes(e.id)); });
    return a;
  };
  const marshalActor = mkActor("m1", "Marshal", [strat()]);
  const allyIn = mkActor("a1", "Ally", [strat("Actor.m1")]);
  const allyOut = mkActor("a2", "Far Ally", []);
  const allyOther = mkActor("a3", "Other Marshal's Ally", [strat("Actor.someone-else")]); // in another marshal's aura, not this one's
  const enemyActor = mkActor("e1", "Ogre", []);
  const mk = (id, actor, tokenId, disp) => ({ id, actor, name: actor.name, tokenId, token: { id: tokenId, uuid: `Scene.s1.Token.${tokenId}`, disposition: disp }, isDefeated: false });
  const marshal = mk("c-m", marshalActor, "tm", 1), ain = mk("c-a1", allyIn, "ta1", 1), aout = mk("c-a2", allyOut, "ta2", 1), enemy = mk("c-e", enemyActor, "te", -1);
  const flags = {};
  const combat = { id: "cb", round: 2, turn: 0, scene: { id: "s1", tokens: new Map() }, combatants: [marshal, ain, aout, mk("c-a3", allyOther, "ta3", 1), enemy], getFlag: (_m, k) => (k === "dungeonSlot" ? 1 : flags[k]), setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }) };
  globalThis.game = { combats: { contents: [combat] } };
  const deps = { isGm: () => true, post: vi.fn(), whisperGm: vi.fn(), combats: () => [combat], authorTargets: () => [] };
  const card = (id = `r${++cardSeq}`) => recallCard({ options: ["action:recall-knowledge", `${RECALL_TARGET_OPTION}:Scene.s1.Token.te`] }, { id });
  return { combat, deps, marshal, ain, aout, enemy, marshalActor, allyIn, allyOut, allyOther, enemyActor, card, made, flags };
}
const marksOn = (a) => a.itemTypes.effect.filter((e) => e.flags?.["pf2e-dungeon-crawl"]?.marshalStrategist);

describe("onStrategistRecall: says why it made no mark (live miss)", () => {
  it("a Strategist roller on a scene with no module combat gets one GM whisper, once per card", async () => {
    const w = world();
    const c = w.card();
    c.speaker = { scene: "elsewhere", actor: "m1" };
    const deps = { ...w.deps, speakerActor: () => w.marshalActor };
    expect(await onStrategistRecall(c, deps)).toBe(false);
    expect(await onStrategistRecall(c, deps)).toBe(false);
    expect(deps.whisperGm).toHaveBeenCalledTimes(1);
    expect(deps.whisperGm.mock.calls[0][0]).toMatch(/no module combat on this scene/);
  });
  it("a Strategist roller who is not a combatant of the scene's combat gets the other reason", async () => {
    const w = world();
    const c = w.card();
    c.speaker = { scene: "s1", actor: "nobody" };
    const deps = { ...w.deps, speakerActor: () => w.marshalActor };
    await onStrategistRecall(c, deps);
    expect(deps.whisperGm.mock.calls[0][0]).toMatch(/not a combatant/);
  });
  it("a roller not in the stance (or no resolvable roller) stays silent", async () => {
    const w = world();
    const c = w.card();
    c.speaker = { scene: "elsewhere", actor: "m1" };
    await onStrategistRecall(c, { ...w.deps, speakerActor: () => w.enemyActor });
    await onStrategistRecall(w.card(), { ...w.deps, combats: () => [], speakerActor: () => null });
    expect(w.deps.whisperGm).not.toHaveBeenCalled();
  });
});

describe("onStrategistRecall", () => {
  it("success creates the mark on the marshal and the in-aura ally, none outside the aura", async () => {
    const w = world();
    expect(await onStrategistRecall(w.card(), w.deps)).toBe(true);
    expect(marksOn(w.marshalActor)).toHaveLength(1);
    expect(marksOn(w.allyIn)).toHaveLength(1);
    expect(marksOn(w.allyOut)).toHaveLength(0);
    expect(marksOn(w.allyOther)).toHaveLength(0);
    expect(marksOn(w.enemyActor)).toHaveLength(0);
    expect(w.deps.post.mock.calls[0][0]).toMatch(/not covered/);
  });
  it("the created source: TokenMark, EphemeralEffect on the mark, flags, no agentSelfEffect", async () => {
    const w = world();
    await onStrategistRecall(w.card(), w.deps);
    const src = marksOn(w.allyIn)[0];
    const [mark, eph] = src.system.rules;
    expect(mark).toEqual({ key: "TokenMark", slug: "strategist-te", uuid: "Scene.s1.Token.te" });
    expect(eph).toEqual({ key: "EphemeralEffect", affects: "target", selectors: ["attack-roll"], uuid: OFF_GUARD, predicate: ["self:mark:strategist-te"] });
    expect(src.flags["pf2e-dungeon-crawl"]).toEqual({ marshalStrategist: { marshalCombatantId: "c-m", marshalActorUuid: "Actor.m1", targetTokenUuid: "Scene.s1.Token.te" }, endsWithCombat: true });
  });
  it("a critical success counts; a failure and critical failure create nothing", async () => {
    let w = world();
    const crit = w.card();
    crit.flags.pf2e.context.outcome = "criticalSuccess";
    expect(await onStrategistRecall(crit, w.deps)).toBe(true);
    for (const outcome of ["failure", "criticalFailure"]) {
      w = world();
      const c = w.card();
      c.flags.pf2e.context.outcome = outcome;
      expect(await onStrategistRecall(c, w.deps)).toBe(false);
      expect(w.made).toHaveLength(0);
    }
  });
  it("a second success in the same turn creates nothing; a later turn does; another marshal's counter is independent", async () => {
    const w = world();
    await onStrategistRecall(w.card(), w.deps);
    const n = w.made.length;
    expect(await onStrategistRecall(w.card(), w.deps)).toBe(false);
    expect(w.made).toHaveLength(n);
    w.combat.turn = 2;
    expect(await onStrategistRecall(w.card(), w.deps)).toBe(true);
    w.combat.turn = 2;
    const f = world(); // another marshal in the same turn
    await onStrategistRecall(f.card(), f.deps);
    f.flags.marshalStrategist = { ...f.flags.marshalStrategist, "c-other": turnKey(f.combat) };
    expect(await onStrategistRecall(f.card(), f.deps)).toBe(false); // the same marshal still blocked, the other key untouched
    expect(f.flags.marshalStrategist["c-other"]).toBe(turnKey(f.combat));
  });
  it("an ally's aura copy rolling the check creates nothing (not a marshal)", async () => {
    const w = world();
    const c = w.card();
    c.speaker.actor = "a1";
    expect(await onStrategistRecall(c, w.deps)).toBe(false);
  });
  it("a target that is an ally, or no single target, creates nothing (and the latter whispers the GM)", async () => {
    const w = world();
    const c = recallCard({ options: ["action:recall-knowledge", `${RECALL_TARGET_OPTION}:Scene.s1.Token.ta1`] }, { id: "uniq-ally" });
    expect(await onStrategistRecall(c, w.deps)).toBe(false);
    const w2 = world();
    expect(await onStrategistRecall(recallCard({}, { id: "uniq-none" }), w2.deps)).toBe(false);
    expect(w2.deps.whisperGm).toHaveBeenCalledTimes(1);
  });
  it("a non-GM client, or a non-recall card, does nothing; one message is handled once", async () => {
    const w = world();
    expect(await onStrategistRecall(w.card(), { ...w.deps, isGm: () => false })).toBe(false);
    expect(await onStrategistRecall({ ...w.card(), flags: { pf2e: { context: { type: "skill-check", outcome: "success", options: ["action:other"] } } } }, w.deps)).toBe(false);
    expect(await onStrategistRecall(w.card("same"), w.deps)).toBe(true);
    w.combat.turn = 5;
    expect(await onStrategistRecall(w.card("same"), w.deps)).toBe(false);
  });
  it("uses the author's single hostile target when the card has no option", async () => {
    const w = world();
    expect(await onStrategistRecall(recallCard({}, { id: "uniq-author" }), { ...w.deps, authorTargets: () => ["Scene.s1.Token.te"] })).toBe(true);
  });
});

describe("consumeStrategist / attack cards", () => {
  const attack = (actor, token) => ({ id: "at", speaker: { scene: "s1", actor }, flags: { pf2e: { context: { type: "attack-roll", options: [], target: { token } } } } });
  async function marked() {
    const w = world();
    await onStrategistRecall(w.card(), w.deps);
    return w;
  }
  it("an attack by the marshal or by a mark-holding ally on the target spends every mark", async () => {
    let w = await marked();
    expect(await onAttackSpendsStrategist(attack("a1", "Scene.s1.Token.te"), w.deps)).toBe(true);
    expect([w.marshalActor, w.allyIn].map((a) => marksOn(a).length)).toEqual([0, 0]);
    w = await marked();
    expect(await onAttackSpendsStrategist(attack("m1", "Scene.s1.Token.te"), w.deps)).toBe(true);
    expect(marksOn(w.allyIn)).toHaveLength(0);
  });
  it("a stranger, or an attack on a different creature, spends nothing", async () => {
    const w = await marked();
    expect(await onAttackSpendsStrategist(attack("a2", "Scene.s1.Token.te"), w.deps)).toBe(false);
    expect(await onAttackSpendsStrategist(attack("m1", "Scene.s1.Token.other"), w.deps)).toBe(false);
    expect(marksOn(w.marshalActor)).toHaveLength(1);
    expect(await consumeStrategist(w.combat, null, "Scene.s1.Token.te")).toBe(0);
  });
  it("a non-attack card or a non-GM client spends nothing", async () => {
    const w = await marked();
    expect(await onAttackSpendsStrategist({ ...attack("m1", "Scene.s1.Token.te"), flags: { pf2e: { context: { type: "skill-check", target: { token: "Scene.s1.Token.te" } } } } }, w.deps)).toBe(false);
    expect(await onAttackSpendsStrategist(attack("m1", "Scene.s1.Token.te"), { ...w.deps, isGm: () => false })).toBe(false);
  });
  it("the marshal leaving the stance deletes its marks; an ally's copy leaving does not", async () => {
    const w = await marked();
    const copy = w.allyIn.itemTypes.effect.find((e) => e.slug === STRATEGIST.effectSlug);
    copy.parent = w.allyIn;
    expect(await onStanceItemDeleted(copy, w.deps)).toBe(false);
    expect(marksOn(w.marshalActor)).toHaveLength(1);
    const own = w.marshalActor.itemTypes.effect.find((e) => e.slug === STRATEGIST.effectSlug);
    w.marshalActor.itemTypes.effect = w.marshalActor.itemTypes.effect.filter((e) => e !== own);
    own.parent = w.marshalActor;
    expect(await onStanceItemDeleted(own, w.deps)).toBe(true);
    expect([w.marshalActor, w.allyIn].map((a) => marksOn(a).length)).toEqual([0, 0]);
  });
});

describe("stance item deleted while the marshal still holds the stance", () => {
  it("deleting only the effect keeps the marks when the Stance item remains", async () => {
    const w = world();
    await onStrategistRecall(w.card(), w.deps);
    w.marshalActor.items = [{ name: STRATEGIST.stanceName }];
    const gone = { name: STRATEGIST.effectName, parent: w.marshalActor };
    expect(await onStanceItemDeleted(gone, w.deps)).toBe(false);
    expect(marksOn(w.marshalActor)).toHaveLength(1);
  });
});

describe("registration (Strategist)", () => {
  it("the createChatMessage hook runs the Devrin, recall and attack handlers", () => {
    const src = readFileSync(new URL("../scripts/marshal-stance-riders.mjs", import.meta.url), "utf8");
    const body = src.slice(src.indexOf('Hooks.on("createChatMessage"'));
    for (const fn of ["onDevrinsAttack(message)", "onStrategistRecall(message)", "onAttackSpendsStrategist(message)"]) expect(body).toContain(fn);
  });
  it("also registers deleteItem", () => {
    const on = vi.fn();
    globalThis.Hooks = { on };
    registerMarshalStanceHooks();
    expect(on).toHaveBeenCalledWith("deleteItem", expect.any(Function));
  });
  it("runRecallKnowledge adds the target option to its own check", () => {
    const src = readFileSync(new URL("../scripts/combat-leaves.mjs", import.meta.url), "utf8");
    expect(src).toContain("`${RECALL_TARGET_OPTION}:${target.token.uuid}`");
  });
});

// Live shapes read by the ops-verifier (live 481): the marshal holds `Stance: <name> (Critical Success)` (the Aura item) AND the stance effect through its
// own aura; an ally's copy has flags.pf2e.aura { slug: "marshals-aura", origin: "Actor.<marshal>", removeOnExit: true }. A Recall Knowledge card has
// context.target null and no target:* option; message.author.targets is a Set of Token objects (document.uuid), not an array of uuids.
describe("live shapes (#3326)", () => {
  const aura = (origin) => ({ pf2e: { aura: { slug: "marshals-aura", origin, removeOnExit: true } } });
  const marshal = (stance, effectName, effectSlug) => ({
    uuid: "Actor.M",
    items: [{ type: "action", name: `Stance: ${stance} (Critical Success)` }],
    itemTypes: { effect: [{ type: "effect", name: effectName, slug: effectSlug, flags: aura("Actor.M") }] },
  });
  it("Devrin's: the marshal (aura item named with the degree, own aura effect) and an ally copy both hold it", () => {
    expect(holdsDevrins(marshal("Devrin's Cunning Stance", DEVRINS.effectName, DEVRINS.effectSlug))).toBe(true);
    expect(holdsDevrins({ uuid: "Actor.A", items: [], itemTypes: { effect: [{ type: "effect", name: DEVRINS.effectName, slug: DEVRINS.effectSlug, flags: aura("Actor.M") }] } })).toBe(true);
    expect(holdsDevrins({ items: [{ name: "Stance: Strategist Stance (Success)" }], itemTypes: { effect: [] } })).toBe(false);
  });
  it("the degree-named stance item alone is enough", () => {
    expect(holdsDevrins({ items: [{ name: "Stance: Devrin's Cunning Stance (Critical Success)" }], itemTypes: { effect: [] } })).toBe(true);
    expect(holdsStrategist({ items: [{ name: "Stance: Strategist Stance (Success)" }], itemTypes: { effect: [] } })).toBe(true);
  });
  it("Strategist: the marshal holds it by the degree-named item or by its own aura effect; an ally's copy (origin = the marshal) does not make a marshal", () => {
    expect(holdsStrategist(marshal("Strategist Stance", STRATEGIST.effectName, STRATEGIST.effectSlug))).toBe(true);
    expect(holdsStrategist({ uuid: "Actor.M", items: [], itemTypes: { effect: [{ type: "effect", name: STRATEGIST.effectName, slug: STRATEGIST.effectSlug, flags: aura("Actor.M") }] } })).toBe(true);
    expect(holdsStrategist({ uuid: "Actor.A", items: [], itemTypes: { effect: [{ type: "effect", name: STRATEGIST.effectName, slug: STRATEGIST.effectSlug, flags: aura("Actor.M") }] } })).toBe(false);
  });
  it("the real card: one hostile target in author.targets (a Set of Token objects) is used; two go to the GM whisper", async () => {
    const tok = (id) => ({ id, document: { uuid: `Scene.s1.Token.${id}`, disposition: -1 } });
    let w = world();
    let card = recallCard({}, { id: "live-one", author: { targets: new Set([tok("te")]) } });
    expect(await onStrategistRecall(card, w.deps)).toBe(false); // deps.authorTargets is stubbed to [] in world(); use the default reader below
    w = world();
    delete w.deps.authorTargets;
    card = recallCard({}, { id: "live-one-b", author: { targets: new Set([tok("te")]) } });
    expect(await onStrategistRecall(card, w.deps)).toBe(true);
    expect(marksOn(w.marshalActor)).toHaveLength(1);
    w = world();
    delete w.deps.authorTargets;
    w.combat.combatants.push({ id: "c-e2", actor: w.enemyActor, name: "Ogre 2", token: { id: "te2", uuid: "Scene.s1.Token.te2", disposition: -1 }, isDefeated: false });
    card = recallCard({}, { id: "live-two", author: { targets: new Set([tok("te"), tok("te2")]) } });
    expect(await onStrategistRecall(card, w.deps)).toBe(false);
    expect(w.deps.whisperGm).toHaveBeenCalledTimes(1);
    expect(w.made).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- the real secret Recall card (#3326, live v0.134.491)
// What the system posts for a Recall Knowledge: whispered to the GM, a secret check: outcome, dc and target are null, degreeOfSuccess unset,
// the roll total is there, and the author's targets are an EMPTY object at read time.
const secretCard = (id = `sec${++cardSeq}`) => ({
  id,
  whisper: ["gm1"],
  speaker: { scene: "s1", actor: "m1", token: "tm" },
  author: { targets: {} },
  rolls: [{ total: 120 }],
  flags: { pf2e: { context: { type: "skill-check", outcome: null, dc: null, target: null, options: ["action:recall-knowledge", "action:recall-knowledge:arcana", "feat:strategist-stance", "origin:effect:strategist-stance", "self:effect:strategist-stance"] } } },
});
const cardMessage = (call) => ({ id: "card1", flags: call[1], update: vi.fn(async function (patch) { this.flags["pf2e-dungeon-crawl"][STRATEGIST_CARD_FLAG].spent = patch[`flags.pf2e-dungeon-crawl.${STRATEGIST_CARD_FLAG}.spent`]; }) });
const MODULE_ID_ = "pf2e-dungeon-crawl";

describe("a secret Recall Knowledge (no outcome): the GM chooses the enemy", () => {
  it("posts ONE GM-only card with a button per living hostile creature, and marks nothing itself", async () => {
    const w = world();
    expect(await onStrategistRecall(secretCard(), w.deps)).toBe(true);
    expect(w.made).toHaveLength(0);
    expect(w.deps.post).not.toHaveBeenCalled();
    expect(w.deps.whisperGm).toHaveBeenCalledTimes(1);
    const [html, flags] = w.deps.whisperGm.mock.calls[0];
    expect(html).toContain('data-strategist-target="Scene.s1.Token.te"');
    expect(html).toContain("Recall succeeded against Ogre");
    expect(html.match(/<button/g)).toHaveLength(1); // allies are not offered
    expect(flags[MODULE_ID_][STRATEGIST_CARD_FLAG]).toMatchObject({ combatId: "cb", marshalCombatantId: "c-m", spent: false, targets: [{ tokenUuid: "Scene.s1.Token.te", name: "Ogre" }] });
  });
  it("a defeated enemy is not offered; no living enemy whispers a note and posts no card", async () => {
    const w = world();
    w.enemy.isDefeated = true;
    expect(await onStrategistRecall(secretCard(), w.deps)).toBe(false);
    expect(w.deps.whisperGm.mock.calls[0][0]).toMatch(/no hostile creature/);
    expect(w.deps.whisperGm.mock.calls[0][1]).toBeUndefined();
  });
  it("one card per roll: a replayed message posts nothing more", async () => {
    const w = world();
    const c = secretCard("same-secret");
    await onStrategistRecall(c, w.deps);
    await onStrategistRecall(c, w.deps);
    expect(w.deps.whisperGm).toHaveBeenCalledTimes(1);
  });
  it("a non-GM client, an unrelated secret check, and a roller outside the stance post nothing", async () => {
    const w = world();
    expect(await onStrategistRecall(secretCard(), { ...w.deps, isGm: () => false })).toBe(false);
    const other = secretCard();
    other.flags.pf2e.context.options = ["action:seek"];
    expect(await onStrategistRecall(other, w.deps)).toBe(false);
    const stranger = secretCard();
    stranger.speaker = { scene: "s1", actor: "a2" };
    expect(await onStrategistRecall(stranger, w.deps)).toBe(false);
    expect(w.deps.whisperGm).not.toHaveBeenCalled();
  });
  it("the card's button marks the enemy exactly as the automatic path does: marshal and in-aura ally, once-per-turn counter, one announcement", async () => {
    const w = world();
    await onStrategistRecall(secretCard(), w.deps);
    const message = cardMessage(w.deps.whisperGm.mock.calls[0]);
    message.id = "card-a";
    expect(await chooseStrategistTarget(message, "Scene.s1.Token.te", w.deps)).toBe("marked");
    expect(marksOn(w.marshalActor)).toHaveLength(1);
    expect(marksOn(w.allyIn)).toHaveLength(1);
    expect(marksOn(w.allyOut)).toHaveLength(0);
    expect(w.deps.post.mock.calls[0][0]).toMatch(/Off-Guard to the next attack/);
    expect(w.flags.marshalStrategist["c-m"]).toBe(turnKey(w.combat));
  });
  it("is idempotent: a second click (same card) marks nothing more, even after the flag was written", async () => {
    const w = world();
    await onStrategistRecall(secretCard(), w.deps);
    const message = cardMessage(w.deps.whisperGm.mock.calls[0]);
    message.id = "card-b";
    const deps = { ...w.deps, markCardSpent: (m) => m.update({ [`flags.${MODULE_ID_}.${STRATEGIST_CARD_FLAG}.spent`]: true }) };
    expect(await chooseStrategistTarget(message, "Scene.s1.Token.te", deps)).toBe("marked");
    const n = w.made.length;
    expect(await chooseStrategistTarget(message, "Scene.s1.Token.te", deps)).toBe("already");
    expect(w.made).toHaveLength(n);
    expect(message.flags[MODULE_ID_][STRATEGIST_CARD_FLAG].spent).toBe(true);
  });
  it("a card whose spent flag was saved (a reload, a second GM client) refuses a new click; without the flag writer the process remembers the card", async () => {
    const w = world();
    await onStrategistRecall(secretCard(), w.deps);
    const saved = cardMessage(w.deps.whisperGm.mock.calls[0]);
    saved.id = "card-h";
    saved.flags[MODULE_ID_][STRATEGIST_CARD_FLAG].spent = true;
    expect(await chooseStrategistTarget(saved, "Scene.s1.Token.te", w.deps)).toBe("already");
    const fresh = cardMessage(w.deps.whisperGm.mock.calls[0]);
    fresh.id = "card-i";
    fresh.flags[MODULE_ID_][STRATEGIST_CARD_FLAG].spent = false;
    const deps = { ...w.deps, markCardSpent: undefined };
    expect(await chooseStrategistTarget(fresh, "Scene.s1.Token.te", deps)).toBe("marked");
    expect(await chooseStrategistTarget(fresh, "Scene.s1.Token.te", deps)).toBe("already");
    expect(w.made.length).toBe(2);
  });
  it("refuses a non-GM click, a token the card did not offer, and a card with no flag", async () => {
    const w = world();
    await onStrategistRecall(secretCard(), w.deps);
    const message = cardMessage(w.deps.whisperGm.mock.calls[0]);
    message.id = "card-c";
    expect(await chooseStrategistTarget(message, "Scene.s1.Token.te", { ...w.deps, isGm: () => false })).toBe("refused");
    expect(await chooseStrategistTarget(message, "Scene.s1.Token.ta1", w.deps)).toBe("refused");
    expect(await chooseStrategistTarget({ id: "x", flags: {} }, "Scene.s1.Token.te", w.deps)).toBe("refused");
    expect(w.made).toHaveLength(0);
  });
  it("a second pick the same turn is refused by the counter and can be retried later (the card stays usable)", async () => {
    const w = world();
    await onStrategistRecall(secretCard(), w.deps);
    const message = cardMessage(w.deps.whisperGm.mock.calls[0]);
    message.id = "card-d";
    w.flags.marshalStrategist = { "c-m": turnKey(w.combat) }; // already marked this turn
    expect(await chooseStrategistTarget(message, "Scene.s1.Token.te", w.deps)).toBe("failed");
    expect(w.made).toHaveLength(0);
    w.combat.turn = 4;
    expect(await chooseStrategistTarget(message, "Scene.s1.Token.te", w.deps)).toBe("marked");
  });
  it("fails (and stays usable) when the marshal left the stance or the enemy was defeated before the click", async () => {
    const w = world();
    await onStrategistRecall(secretCard(), w.deps);
    const message = cardMessage(w.deps.whisperGm.mock.calls[0]);
    message.id = "card-e";
    w.marshalActor.itemTypes.effect = [];
    expect(await chooseStrategistTarget(message, "Scene.s1.Token.te", w.deps)).toBe("failed");
    w.marshalActor.itemTypes.effect = [strat()];
    w.enemy.isDefeated = true;
    expect(await chooseStrategistTarget(message, "Scene.s1.Token.te", w.deps)).toBe("failed");
  });
  it("a card that DOES carry an outcome (module-rolled, non-secret) still marks automatically", async () => {
    const w = world();
    expect(await onStrategistRecall(w.card(), w.deps)).toBe(true);
    expect(marksOn(w.marshalActor)).toHaveLength(1);
    expect(w.deps.whisperGm).not.toHaveBeenCalled();
  });
});

describe("bindStrategistCard", () => {
  const dom = () => {
    const handlers = [];
    const button = { disabled: false, dataset: { strategistTarget: "Scene.s1.Token.te" }, removed: false, remove() { this.removed = true; }, closest: () => button };
    // the click is delegated from the root (#3326): the handler is the root's own, and receives the clicked element as event.target
    const root = { querySelectorAll: () => [button], addEventListener: (_e, h) => handlers.push((ev) => h({ ...ev, target: button })) };
    return { root, button, handlers };
  };
  it("a GM's click runs the choice and disables the buttons; a player's client has the buttons removed", async () => {
    const w = world();
    await onStrategistRecall(secretCard(), w.deps);
    const message = cardMessage(w.deps.whisperGm.mock.calls[0]);
    message.id = "card-f";
    const gm = dom();
    bindStrategistCard(message, gm.root, { ...w.deps, notify: vi.fn() });
    await gm.handlers[0]({ preventDefault() {} });
    expect(gm.button.disabled).toBe(true);
    expect(marksOn(w.marshalActor)).toHaveLength(1);
    const player = dom();
    bindStrategistCard(message, player.root, { ...w.deps, isGm: () => false });
    expect(player.button.removed).toBe(true);
    expect(player.handlers).toHaveLength(0);
  });
  it("a spent card renders its buttons disabled, a failed click notifies the GM, and a message with no card is ignored", async () => {
    const w = world();
    await onStrategistRecall(secretCard(), w.deps);
    const message = cardMessage(w.deps.whisperGm.mock.calls[0]);
    message.id = "card-g";
    message.flags[MODULE_ID_][STRATEGIST_CARD_FLAG].spent = true;
    const spent = dom();
    bindStrategistCard(message, spent.root, w.deps);
    expect(spent.button.disabled).toBe(true);
    message.flags[MODULE_ID_][STRATEGIST_CARD_FLAG].spent = false;
    w.flags.marshalStrategist = { "c-m": turnKey(w.combat) };
    const notify = vi.fn();
    const failing = dom();
    bindStrategistCard(message, failing.root, { ...w.deps, notify });
    await failing.handlers[0]({ preventDefault() {} });
    expect(notify).toHaveBeenCalled();
    expect(failing.button.disabled).toBe(false);
    const none = dom();
    bindStrategistCard({ id: "z", flags: {} }, none.root, w.deps);
    expect(none.handlers).toHaveLength(0);
  });
  it("registerMarshalStanceHooks also binds the card on renderChatMessageHTML", () => {
    const on = vi.fn();
    globalThis.Hooks = { on };
    registerMarshalStanceHooks();
    expect(on).toHaveBeenCalledWith("renderChatMessageHTML", expect.any(Function));
  });
});

// #3326 (live): creating the mark threw pf2e's "Unexpected rule element passed". TokenMarkRuleElement.preCreate (pf2e 8.7.2) cleans the rule's `slug` through a
// SlugField (lower-case, hyphenated) and throws unless the cleaned slug equals the rule source's own. A token id is MIXED case, so the module's raw id slug failed.
// This fixture applies that same check at creation, with live-shaped (mixed-case, 16-character) token ids.
describe("the mark effect passes pf2e's TokenMark creation check (#3326, live)", () => {
  const pf2eSlug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""); // SlugField / sluggify
  const tokenCheck = (src) => {
    for (const rule of src.system.rules) if (rule.key === "TokenMark" && rule.slug !== pf2eSlug(rule.slug)) throw new Error("Unexpected rule element passed");
  };
  const LIVE_UUID = "Scene.kDsGq1Zx9tWlM3oP.Token.Xy7AbQ2mNcT4RzUe";
  function liveWorld() {
    const w = world();
    w.enemy.token.uuid = LIVE_UUID;
    for (const a of [w.marshalActor, w.allyIn]) {
      const inner = a.createEmbeddedDocuments;
      a.createEmbeddedDocuments = vi.fn(async (t, srcs) => { srcs.forEach(tokenCheck); return inner(t, srcs); });
    }
    return w;
  }
  const secretLive = (w) => ({ ...w.card(), flags: { pf2e: { context: { type: "skill-check", options: ["action:recall-knowledge"], outcome: null } } } });
  it("markSlug is the pf2e-cleaned form of a mixed-case token id", () => {
    expect(markSlug(LIVE_UUID)).toBe("strategist-xy7abq2mnct4rzue");
    expect(markSlug(LIVE_UUID)).toBe(pf2eSlug(markSlug(LIVE_UUID)));
  });
  it("the GM's button creates the marks on a mixed-case token id (marshal and in-aura ally), rule slug and predicate in step", async () => {
    const w = liveWorld();
    const card = { id: "c-live", flags: { [MODULE_ID_]: { [STRATEGIST_CARD_FLAG]: { combatId: "cb", marshalCombatantId: "c-m", sourceMessageId: "x", targets: [{ tokenUuid: LIVE_UUID, name: "Ogre" }], spent: false } } } };
    expect(await chooseStrategistTarget(card, LIVE_UUID, w.deps)).toBe("marked");
    const rules = marksOn(w.marshalActor)[0].system.rules;
    expect(rules[0]).toMatchObject({ key: "TokenMark", slug: "strategist-xy7abq2mnct4rzue", uuid: LIVE_UUID });
    expect(rules[1].predicate).toEqual(["self:mark:strategist-xy7abq2mnct4rzue"]);
    expect(marksOn(w.allyIn)).toHaveLength(1);
  });
  it("the automatic (outcome-bearing) path marks a mixed-case token id too: it shares the same creation", async () => {
    const w = liveWorld();
    const c = w.card();
    c.flags.pf2e.context.options = ["action:recall-knowledge", `${RECALL_TARGET_OPTION}:${LIVE_UUID}`];
    expect(await onStrategistRecall(c, w.deps)).toBe(true);
    expect(marksOn(w.marshalActor)).toHaveLength(1);
  });
  it("a failed creation spends neither the once-per-turn counter nor the card: the GM can click again, and marks already made are taken back", async () => {
    const w = liveWorld();
    const real = w.allyIn.createEmbeddedDocuments;
    w.allyIn.createEmbeddedDocuments = vi.fn(async () => { throw new Error("Unexpected rule element passed"); });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const card = { id: "c-retry", flags: { [MODULE_ID_]: { [STRATEGIST_CARD_FLAG]: { combatId: "cb", marshalCombatantId: "c-m", sourceMessageId: "x", targets: [{ tokenUuid: LIVE_UUID, name: "Ogre" }], spent: false } } } };
    expect(await chooseStrategistTarget(card, LIVE_UUID, w.deps)).toBe("failed");
    err.mockRestore();
    expect(w.flags.marshalStrategist?.["c-m"]).toBeUndefined();
    expect(marksOn(w.marshalActor)).toHaveLength(0); // the marshal's mark made before the ally's failure was removed
    w.allyIn.createEmbeddedDocuments = real;
    expect(await chooseStrategistTarget(card, LIVE_UUID, w.deps)).toBe("marked");
    expect(marksOn(w.marshalActor)).toHaveLength(1);
    expect(w.flags.marshalStrategist["c-m"]).toBe(turnKey(w.combat));
  });
});
