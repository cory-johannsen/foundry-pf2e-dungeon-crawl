// #3609: Create Opening's additional Reactive Strike reaction, derived from the stamped effect on the penalised opponent (no flag or timer of its own).
// Live shapes: the effect is an embedded `effect` item on the opponent actor (itemTypes.effect Array, setFlag), its flags under flags[MODULE_ID];
// `reactionUsed` is the combat flag { [combatantId]: round }; the reactor holds a `Reactive Strike` reaction item and a ready melee strike action.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { extraReactionAgainst, spendReactionFor, withCreateOpening, stampedEffectSource, CREATE_OPENING_SLUG } from "../scripts/extra-reaction.mjs";
import { findReactiveStrikeOpportunities, collectStrikeReactionOptions, resolveReactions } from "../scripts/combat-leaves-3.mjs";
import { getReactionUsed } from "../scripts/combat-leaves.mjs";
import { setIncomingEndsTable, validateIncomingEndsTable } from "../scripts/incoming-attack-lifecycle.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const GRID = 100;
const FT = 5;

function effectDoc(sourceActorId, { spent = false, slug = CREATE_OPENING_SLUG } = {}) {
  const doc = { type: "effect", slug, name: "Effect: Create Opening", flags: { [MODULE_ID]: { createOpening: { sourceActorId, extraReactionSpent: spent } } } };
  doc.setFlag = vi.fn(async (_m, key, value) => { doc.flags[MODULE_ID][key] = value; });
  return doc;
}
function strike() {
  return { type: "strike", ready: true, slug: "sword", label: "Sword", traits: [], item: { slug: "sword", isRanged: false, system: {} } };
}
const reactiveItem = () => ({ type: "action", system: { actionType: { value: "reaction" } }, name: "Reactive Strike" });
function reactorOf(id, x, { effects = [], agent = true } = {}) {
  const flags = { agentControlled: agent };
  return { id, isDefeated: false, token: { x, y: 0, disposition: 1 }, getFlag: (_m, k) => flags[k], actor: { id: `A-${id}`, items: [reactiveItem()], itemTypes: { effect: effects }, system: { actions: [strike()] } } };
}
function moverOf(effects = []) {
  return { id: "mover", isDefeated: false, token: { x: 0, y: 0, disposition: -1 }, actor: { id: "A-mover", itemTypes: { effect: effects } } };
}
function combatOf(combatants, { used = {}, round = 2 } = {}) {
  const flags = { reactionUsed: { ...used } };
  return { id: "cb", round, combatants, getFlag: (_m, k) => flags[k], setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }), flags };
}

describe("extraReactionAgainst", () => {
  it("finds the unspent effect the reactor applied on the mover, and nothing for another opponent, another source or a spent one", () => {
    const fx = effectDoc("A-r1");
    const mover = moverOf([fx, effectDoc("A-other")]);
    const reactor = reactorOf("r1", 100);
    expect(extraReactionAgainst(reactor, mover)).toBe(fx);
    expect(extraReactionAgainst(reactorOf("r9", 100), mover)).toBeNull();
    expect(extraReactionAgainst(reactor, moverOf([]))).toBeNull();
    expect(extraReactionAgainst(reactor, moverOf([effectDoc("A-r1", { spent: true })]))).toBeNull();
    expect(extraReactionAgainst(null, mover)).toBeNull();
    expect(extraReactionAgainst(reactor, { actor: null })).toBeNull();
  });
  it("one extra reaction per effect: two penalised opponents are each spendable only against their own", () => {
    const a = moverOf([effectDoc("A-r1")]);
    const b = moverOf([effectDoc("A-r1")]);
    const reactor = reactorOf("r1", 100);
    expect(extraReactionAgainst(reactor, a)).not.toBeNull();
    expect(extraReactionAgainst(reactor, b)).not.toBeNull();
    expect(extraReactionAgainst(reactor, a)).not.toBe(extraReactionAgainst(reactor, b));
  });
  it("it vanishes with the effect (deleted when the penalty ends)", () => {
    const fx = effectDoc("A-r1");
    const mover = moverOf([fx]);
    mover.actor.itemTypes.effect = [];
    expect(extraReactionAgainst(reactorOf("r1", 100), mover)).toBeNull();
  });
});

describe("findReactiveStrikeOpportunities with the extra reaction", () => {
  it("a reactor whose regular reaction is spent still draws against the penalised opponent, and not against another", () => {
    const mover = moverOf([effectDoc("A-r1")]);
    const other = moverOf();
    other.id = "other";
    const reactor = reactorOf("r1", 100);
    const combat = combatOf([mover, other, reactor], { used: { r1: 2 } });
    expect(findReactiveStrikeOpportunities(combat, mover, GRID, FT)).toEqual([{ reactor, actionSlug: "sword" }]);
    expect(findReactiveStrikeOpportunities(combat, other, GRID, FT)).toEqual([]);
  });
  it("after the extra one is spent the used regular reaction excludes it again; a non-agent reactor is still skipped", () => {
    const mover = moverOf([effectDoc("A-r1", { spent: true })]);
    const reactor = reactorOf("r1", 100);
    expect(findReactiveStrikeOpportunities(combatOf([mover, reactor], { used: { r1: 2 } }), mover, GRID, FT)).toEqual([]);
    const player = reactorOf("r2", 100, { agent: false, effects: [] });
    const m2 = moverOf([effectDoc("A-r2")]);
    expect(findReactiveStrikeOpportunities(combatOf([m2, player], { used: { r2: 2 } }), m2, GRID, FT)).toEqual([]);
  });
});

describe("collectStrikeReactionOptions (the live Strike-reaction collector) with the extra reaction", () => {
  const event = { trigger: "manual" };
  it("offers the Reactive Strike only, against the penalised mover, while the regular reaction is spent", () => {
    const mover = moverOf([effectDoc("A-r1")]);
    const reactor = reactorOf("r1", 100);
    const combat = combatOf([mover, reactor], { used: { r1: 2 } });
    const options = collectStrikeReactionOptions(combat, mover, event, GRID, FT);
    expect(options.map((o) => [o.reactor.id, o.def.id])).toEqual([["r1", "reactive-strike"]]);
    const other = moverOf();
    other.id = "other";
    expect(collectStrikeReactionOptions(combatOf([other, reactor], { used: { r1: 2 } }), other, event, GRID, FT)).toEqual([]);
  });
  it("without a spent regular reaction it behaves as before", () => {
    const mover = moverOf();
    const reactor = reactorOf("r1", 100);
    expect(collectStrikeReactionOptions(combatOf([mover, reactor]), mover, event, GRID, FT).map((o) => o.def.id)).toEqual(["reactive-strike"]);
  });
  it("another Strike-kind reaction (Twisting Tail) is not allowed on the extra reaction", () => {
    const mover = moverOf([effectDoc("A-r1")]);
    const reactor = reactorOf("r1", 100);
    reactor.actor.items = [{ type: "action", system: { actionType: { value: "reaction" } }, name: "Twisting Tail" }];
    reactor.actor.system.actions = [{ ...strike(), slug: "tail", label: "Tail", item: { slug: "tail", isRanged: false, system: {} } }];
    expect(collectStrikeReactionOptions(combatOf([mover, reactor]), mover, event, GRID, FT).map((o) => o.def.id)).toEqual(["twisting-tail"]); // offered while the regular reaction is free
    expect(collectStrikeReactionOptions(combatOf([mover, reactor], { used: { r1: 2 } }), mover, event, GRID, FT)).toEqual([]);
  });
});

describe("resolveReactions lets a spent-reaction reactor run its extra Reactive Strike", () => {
  it("runs it for a Reactive Strike against the penalised mover, not for anything else", async () => {
    const mover = moverOf([effectDoc("A-r1")]);
    const reactor = reactorOf("r1", 100);
    const rs = { reactor, def: { id: "reactive-strike", label: "Reactive Strike", kind: "strike", policy: () => ({ react: true }) }, ctx: {} };
    const tail = { reactor, def: { id: "twisting-tail", label: "Twisting Tail", kind: "strike", policy: () => ({ react: true }) }, ctx: {} };
    const ran = vi.fn(async () => ({}));
    await resolveReactions(combatOf([mover, reactor], { used: { r1: 2 } }), { trigger: "manual", mover, options: [tail] }, ran);
    expect(ran).not.toHaveBeenCalled();
    await resolveReactions(combatOf([mover, reactor], { used: { r1: 2 } }), { trigger: "manual", mover, options: [rs] }, ran);
    expect(ran).toHaveBeenCalledTimes(1);
  });
});

describe("spendReactionFor", () => {
  beforeEach(() => { globalThis.game = { settings: { get: () => undefined }, time: { worldTime: 0 } }; });
  it("spends the extra reaction first and leaves the regular one free", async () => {
    const fx = effectDoc("A-r1");
    const mover = moverOf([fx]);
    const reactor = reactorOf("r1", 100);
    const combat = combatOf([mover, reactor]);
    expect(await spendReactionFor(combat, reactor, mover, undefined, { reactiveStrike: true })).toBe("extra");
    expect(fx.flags[MODULE_ID].createOpening.extraReactionSpent).toBe(true);
    expect(getReactionUsed(combat, "r1", 2)).toBe(false);
    expect(extraReactionAgainst(reactor, mover)).toBeNull();
    // a second Reactive Strike against the same opponent needs the regular reaction
    expect(await spendReactionFor(combat, reactor, mover, undefined, { reactiveStrike: true })).toBe("regular");
    expect(getReactionUsed(combat, "r1", 2)).toBe(true);
  });
  it("a non-Reactive-Strike spend, or no effect, uses the regular reaction", async () => {
    const fx = effectDoc("A-r1");
    const mover = moverOf([fx]);
    const reactor = reactorOf("r1", 100);
    const combat = combatOf([mover, reactor]);
    expect(await spendReactionFor(combat, reactor, mover, undefined, {})).toBe("regular");
    expect(fx.setFlag).not.toHaveBeenCalled();
    const c2 = combatOf([moverOf(), reactor]);
    expect(await spendReactionFor(c2, reactor, moverOf(), undefined, { reactiveStrike: true })).toBe("regular");
  });
  it("a failed write of the extra record falls back to the regular reaction (never a free Strike)", async () => {
    const fx = effectDoc("A-r1");
    fx.setFlag = vi.fn(async () => { throw new Error("nope"); });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const mover = moverOf([fx]);
    const reactor = reactorOf("r1", 100);
    const combat = combatOf([mover, reactor]);
    expect(await spendReactionFor(combat, reactor, mover, undefined, { reactiveStrike: true })).toBe("regular");
    expect(getReactionUsed(combat, "r1", 2)).toBe(true);
    warn.mockRestore();
  });
});

describe("the stamps at creation", () => {
  const table = validateIncomingEndsTable(JSON.parse(readFileSync(new URL("../data/effect-incoming-attack-ends.json", import.meta.url), "utf8"))).entries;
  const source = (slug = CREATE_OPENING_SLUG) => ({ name: "Effect: Create Opening", type: "effect", system: { slug, description: { value: "<p>You take a –2 status penalty to AC against the next Strike made against you.</p>" } }, flags: { [MODULE_ID]: { agentSelfEffect: true } } });
  it("withCreateOpening stamps only Create Opening, keeps other flags, and never mutates", () => {
    const src = source();
    const out = withCreateOpening(src, "A-r1");
    expect(out.flags[MODULE_ID]).toEqual({ agentSelfEffect: true, createOpening: { sourceActorId: "A-r1", extraReactionSpent: false } });
    expect(src.flags[MODULE_ID].createOpening).toBeUndefined();
    expect(withCreateOpening(source("effect-other"), "A-r1")).toEqual(source("effect-other"));
    expect(withCreateOpening(src, null)).toBe(src);
  });
  it("stampedEffectSource carries both stamps (the incoming-attack end and the extra reaction) with the creature as source", async () => {
    setIncomingEndsTable(table);
    const out = await stampedEffectSource(source(), { actor: { id: "A-r1" } });
    expect(out.flags[MODULE_ID].endsOnIncomingAttack).toEqual({ attackKinds: ["strike"], attacker: "any", sourceId: "A-r1" });
    expect(out.flags[MODULE_ID].createOpening).toEqual({ sourceActorId: "A-r1", extraReactionSpent: false });
    expect(out.flags[MODULE_ID].agentSelfEffect).toBe(true);
    setIncomingEndsTable(null);
  });
  it("an unlisted effect (a changed pack text) gets neither stamp from the table, and another effect gets none", async () => {
    setIncomingEndsTable(table);
    const changed = source();
    changed.system.description.value += "<p>Changed.</p>";
    const out = await stampedEffectSource(changed, { actor: { id: "A-r1" } });
    expect(out.flags[MODULE_ID].endsOnIncomingAttack).toBeUndefined();
    const other = await stampedEffectSource(source("effect-parry"), { actor: { id: "A-r1" } });
    expect(other.flags[MODULE_ID].createOpening).toBeUndefined();
    setIncomingEndsTable(null);
  });
});
