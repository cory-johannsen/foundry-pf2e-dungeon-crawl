// #3599: an effect that ends on the next incoming attack. Fixtures: the real pf2e 8.7.2 Effect: Create Opening (tests/fixtures/create-opening-effect.json),
// a live-shaped bearer (itemTypes.effect Array of effect docs with flags and delete) and attack-roll chat messages as pf2e writes them
// (flags.pf2e.context with a target token UUID; an unlinked attacker has no speaker.token, #3154).
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { DISTRACTING_HALFLING_TEXT, distractingHalflingEffectSource } from "../scripts/tumble-through.mjs";
import {
  validateIncomingEndsTable, incomingEndsFor, stampIncomingEnds, attackKindOf, attackMatches, endedEffectsFor,
  makeIncomingAttackHandler, registerIncomingAttackLifecycle, setIncomingEndsTable, getIncomingEndsTable, LEFT_OUT,
} from "../scripts/incoming-attack-lifecycle.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const real = JSON.parse(readFileSync(new URL("./fixtures/create-opening-effect.json", import.meta.url), "utf8")).effect;
const shipped = JSON.parse(readFileSync(new URL("../data/effect-incoming-attack-ends.json", import.meta.url), "utf8"));
const { entries, problems } = validateIncomingEndsTable(shipped);
// the live creation data (item.toObject()): system.slug set live, the pack's `_id` kept
const liveSource = () => ({ _id: real._id, name: real.name, type: "effect", system: { ...structuredClone(real.system), slug: "effect-create-opening" }, flags: {} });
afterEach(() => setIncomingEndsTable(null));

describe("the shipped table", () => {
  it("validates with no problems and holds the Create Opening row, pinned to the real pack text", () => {
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(4); // #3627: + the module-built Threatening Dance; #3610: + the module-built Distracting Halfling; #3626: + Nervous Retreat
    expect(entries[0]).toMatchObject({ effectSlug: "effect-create-opening", attackKinds: ["strike"], attacker: "any", ends: "afterAnyOutcome" });
    expect(descriptionHash(real.system.description.value)).toBe(entries[0].descriptionHash);
  });
  it("#3610: the Distracting Halfling row ends on a Strike or a spell attack from anyone, and pins the module's own fixed text", () => {
    expect(entries[1]).toMatchObject({ effectSlug: "effect-distracting-halfling", attackKinds: ["strike", "spell"], attacker: "any", ends: "afterAnyOutcome" });
    expect(descriptionHash(DISTRACTING_HALFLING_TEXT)).toBe(entries[1].descriptionHash);
    setIncomingEndsTable(entries);
    expect(stampIncomingEnds(distractingHalflingEffectSource("krell"), "krell").flags[MODULE_ID].endsOnIncomingAttack).toEqual({ attackKinds: ["strike", "spell"], attacker: "any", sourceId: "krell" });
    const edited = distractingHalflingEffectSource("krell");
    edited.system.description.value += "<p>Changed.</p>";
    expect(stampIncomingEnds(edited, "krell")).toBe(edited);
  });
  it("the real effect is a -2 status FlatModifier on ac for 1 round with nothing that ends it on an attack", () => {
    expect(real.system.rules).toEqual([{ key: "FlatModifier", selector: "ac", type: "status", value: -2 }]);
    expect(real.system.duration).toMatchObject({ unit: "rounds", value: 1, expiry: "turn-start" });
  });
  it("rejects a bad or duplicate row and keeps the rest", () => {
    const good = entries[0];
    const r = validateIncomingEndsTable({ entries: [good, { ...good }, { ...good, effectSlug: "effect-x", attackKinds: ["melee"] }, { ...good, effectSlug: "effect-y", attacker: "me" }, { ...good, effectSlug: "effect-z", extra: 1 }, "no", { ...good, effectSlug: "effect-w", ends: "onHit" }] });
    expect(r.entries).toEqual([good]);
    expect(r.problems).toHaveLength(6);
    expect(validateIncomingEndsTable({}).problems).toHaveLength(1);
  });
  it("names the abilities it leaves out, each with a reason", () => {
    expect(LEFT_OUT.map((l) => l.ability).join("|")).not.toMatch(/Threatening Dance/); // #3627: now modelled (its own module-built effect)
    expect(LEFT_OUT.map((l) => l.ability).join("|")).not.toMatch(/Distracting Halfling/); // #3610: now modelled (its own module-built effect)
    for (const l of LEFT_OUT) expect(l.reason.length, l.ability).toBeGreaterThan(20);
  });
});

describe("stamping", () => {
  it("a listed effect source gets the stamp with the source actor, and the input is not mutated", () => {
    setIncomingEndsTable(entries);
    const src = liveSource();
    const out = stampIncomingEnds(src, "weaponmaster");
    expect(out.flags[MODULE_ID].endsOnIncomingAttack).toEqual({ attackKinds: ["strike"], attacker: "any", sourceId: "weaponmaster" });
    expect(src.flags).toEqual({});
  });
  it("matches by the slug from the name when the live slug is absent (the pack shape)", () => {
    setIncomingEndsTable(entries);
    const { slug, ...system } = liveSource().system;
    expect(incomingEndsFor({ name: real.name, system })).toEqual({ attackKinds: ["strike"], attacker: "any" });
  });
  it("an unlisted effect, a changed pack text and an unloaded table are left alone", () => {
    setIncomingEndsTable(entries);
    const other = { ...liveSource(), name: "Effect: Something", system: { ...liveSource().system, slug: "effect-something" } };
    expect(stampIncomingEnds(other, "a")).toBe(other);
    const changed = liveSource();
    changed.system.description.value += "<p>Changed.</p>";
    expect(stampIncomingEnds(changed, "a")).toBe(changed);
    setIncomingEndsTable(null);
    const s = liveSource();
    expect(stampIncomingEnds(s, "a")).toBe(s);
    expect(getIncomingEndsTable()).toEqual([]);
  });
});

const ctx = (over = {}) => ({ type: "attack-roll", action: "strike", outcome: "failure", options: ["action:strike"], domains: ["attack-roll"], target: { token: "Scene.s1.Token.t1", actor: "Actor.bearer" }, ...over });

describe("attackKindOf and attackMatches", () => {
  it("a Strike is strike, a spell attack is spell (both card shapes), a skill check or save is nothing", () => {
    expect(attackKindOf(ctx())).toBe("strike");
    expect(attackKindOf(ctx({ action: undefined, options: ["action:strike"] }))).toBe("strike");
    expect(attackKindOf(ctx({ action: null, options: ["item:type:spell"], domains: ["spell-attack-roll"] }))).toBe("spell");
    expect(attackKindOf(ctx({ type: "spell-attack-roll", action: null, options: [] }))).toBe("spell");
    expect(attackKindOf(ctx({ action: null, options: [], domains: ["spell-attack-roll"] }))).toBe("spell");
    expect(attackKindOf(ctx({ action: null, options: [], domains: ["attack-roll"] }))).toBeNull();
    expect(attackKindOf({ type: "skill-check", domains: ["athletics"] })).toBeNull();
    expect(attackKindOf({ type: "saving-throw" })).toBeNull();
    expect(attackKindOf(undefined)).toBeNull();
  });
  it("a spell attack ends a [strike, spell] stamp and not a [strike] one; notSource ignores the source's own attack", () => {
    const spell = ctx({ action: null, options: ["item:type:spell"], domains: ["spell-attack-roll"] });
    expect(attackMatches({ attackKinds: ["strike", "spell"], attacker: "any" }, spell)).toBe(true);
    expect(attackMatches({ attackKinds: ["strike"], attacker: "any" }, spell)).toBe(false);
    const stamp = { attackKinds: ["strike"], attacker: "notSource", sourceId: "dancer" };
    expect(attackMatches(stamp, ctx(), { attackerActorId: "dancer" })).toBe(false);
    expect(attackMatches(stamp, ctx(), { attackerActorId: "other" })).toBe(true);
    expect(attackMatches(stamp, ctx(), {})).toBe(true);
    expect(attackMatches(undefined, ctx())).toBe(false);
  });
});

function bearer({ id = "bearer", stamped = true, extra = [] } = {}) {
  const actor = { id, itemTypes: { effect: [] } };
  const fx = (name, flags) => {
    const doc = { id: `${name}-fx`, name, type: "effect", flags, delete: vi.fn(async () => { actor.itemTypes.effect = actor.itemTypes.effect.filter((x) => x !== doc); }) };
    return doc;
  };
  const opening = fx("Effect: Create Opening", stamped ? { [MODULE_ID]: { endsOnIncomingAttack: { attackKinds: ["strike"], attacker: "any", sourceId: "wm" } } } : {});
  actor.itemTypes.effect = [opening, fx("Effect: Unrelated", {}), ...extra];
  return { actor, opening, unrelated: actor.itemTypes.effect[1] };
}
function world(b, { gm = true } = {}) {
  const token = { id: "t1", actor: b.actor };
  const combat = { scene: { id: "s1", tokens: { get: (id) => (id === "t1" ? token : null) } }, combatants: [{ id: "c1", tokenId: "t1", token, actor: b.actor }] };
  return { handler: makeIncomingAttackHandler({ isActiveGm: () => gm, combats: () => [combat] }) };
}
// an unlinked attacker has no speaker.token (#3154)
const msg = (over = {}, id = "m1") => ({ id, speaker: { scene: "s1", actor: "attacker" }, flags: { pf2e: { context: ctx(over) } } });

describe("the handler", () => {
  it.each(["failure", "success", "criticalFailure", "criticalSuccess"])("the first Strike against the bearer ends the effect on a %s", async (outcome) => {
    const b = bearer();
    await world(b).handler(msg({ outcome }));
    expect(b.opening.delete).toHaveBeenCalledTimes(1);
    expect(b.unrelated.delete).not.toHaveBeenCalled();
    expect(b.actor.itemTypes.effect).toEqual([b.unrelated]);
  });
  it("a Strike against another token, a skill check and a save end nothing", async () => {
    const b = bearer();
    const { handler } = world(b);
    await handler(msg({ target: { token: "Scene.s1.Token.other" } }, "m2"));
    await handler({ id: "m3", flags: { pf2e: { context: { type: "skill-check", target: ctx().target } } } });
    await handler({ id: "m4", flags: { pf2e: { context: { type: "saving-throw", target: ctx().target } } } });
    expect(b.opening.delete).not.toHaveBeenCalled();
  });
  it("#3610: Distracting Halfling ends on the first attack from any attacker, a spell attack included, and only that one", async () => {
    const dh = { id: "dh-fx", name: "Effect: Distracting Halfling", type: "effect", flags: { [MODULE_ID]: { endsOnIncomingAttack: { attackKinds: ["strike", "spell"], attacker: "any", sourceId: "krell" } } } };
    const b = bearer({ extra: [dh] });
    dh.delete = vi.fn(async () => { b.actor.itemTypes.effect = b.actor.itemTypes.effect.filter((x) => x !== dh); });
    const { handler } = world(b);
    await handler(msg({ action: null, options: ["item:type:spell"], domains: ["spell-attack-roll"] }, "s1"));
    expect(dh.delete).toHaveBeenCalledTimes(1);
    expect(b.opening.delete).not.toHaveBeenCalled(); // the Strike-only Create Opening is not ended by a spell attack
    await handler(msg({}, "s2"));
    expect(dh.delete).toHaveBeenCalledTimes(1);
  });
  it("a spell attack does not end a Strike-only effect", async () => {
    const b = bearer();
    await world(b).handler(msg({ action: null, options: ["item:type:spell"], domains: ["spell-attack-roll"] }));
    expect(b.opening.delete).not.toHaveBeenCalled();
  });
  it("a replayed message deletes nothing the second time, and a delete that throws is logged, not thrown", async () => {
    const b = bearer();
    const { handler } = world(b);
    await handler(msg());
    await handler(msg());
    expect(b.opening.delete).toHaveBeenCalledTimes(1);
    const c = bearer();
    c.opening.delete = vi.fn(async () => { throw new Error("gone"); });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(world(c).handler(msg({}, "m9"))).resolves.toBeUndefined();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
  it("a replayed card does not end an effect applied after it (the message id is remembered)", async () => {
    const b = bearer();
    const { handler } = world(b);
    await handler(msg());
    const again = bearer().opening;
    b.actor.itemTypes.effect.push(again);
    await handler(msg());
    expect(again.delete).not.toHaveBeenCalled();
  });
  it("a context with no target, an unreadable message and a non-GM client do nothing", async () => {
    const b = bearer();
    const { handler } = world(b);
    await handler(msg({ target: undefined }, "m5"));
    await handler({ id: "m6" });
    await handler(undefined);
    await world(b, { gm: false }).handler(msg({}, "m7"));
    expect(b.opening.delete).not.toHaveBeenCalled();
  });
  it("an unstamped Create Opening (a changed text, or placed by hand) is left to expire on its own", async () => {
    const b = bearer({ stamped: false });
    await world(b).handler(msg());
    expect(b.opening.delete).not.toHaveBeenCalled();
  });
  it("a troop-segment bearer matches through the combatant lookup", async () => {
    const b = bearer();
    const token = { id: "seg2", actor: b.actor, parent: { id: "s1" }, flags: { "pf2e-dungeon-crawl": { troop: "T" } } };
    const combat = { scene: { id: "s1", tokens: { get: () => token } }, combatants: [{ id: "c1", tokenId: "seg1", token: { id: "seg1" }, actor: b.actor }] };
    // combatantForTokenId falls back to the plain tokenId match when the token is not a troop segment: here the segment id IS the combatant's
    combat.combatants[0].tokenId = "seg2";
    const handler = makeIncomingAttackHandler({ isActiveGm: () => true, combats: () => [combat] });
    await handler(msg({ target: { token: "Scene.s1.Token.seg2" } }));
    expect(b.opening.delete).toHaveBeenCalledTimes(1);
  });
  it("endedEffectsFor lists only the matching stamped effects", () => {
    const b = bearer();
    expect(endedEffectsFor(b.actor, ctx(), "x")).toEqual([b.opening]);
    expect(endedEffectsFor({ items: [] }, ctx(), "x")).toEqual([]);
  });
});

describe("loading the shipped table", () => {
  it("fetches data/effect-incoming-attack-ends.json once and caches it; a failed fetch yields no entries and is not cached", async () => {
    const { loadIncomingEndsTable } = await import("../scripts/incoming-attack-lifecycle.mjs");
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 404 }));
    expect(await loadIncomingEndsTable()).toEqual([]);
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => shipped }));
    expect((await loadIncomingEndsTable()).map((e) => e.effectSlug)).toEqual(["effect-create-opening", "effect-distracting-halfling", "effect-sythi-nervous-retreat", "effect-threatening-dance"]);
    await loadIncomingEndsTable();
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch.mock.calls[0][0]).toBe("modules/pf2e-dungeon-crawl/data/effect-incoming-attack-ends.json");
    err.mockRestore();
    delete globalThis.fetch;
  });
});

describe("registration", () => {
  it("registers one createChatMessage handler", () => {
    const hooks = { on: vi.fn() };
    registerIncomingAttackLifecycle(hooks, {});
    expect(hooks.on).toHaveBeenCalledTimes(1);
    expect(hooks.on.mock.calls[0][0]).toBe("createChatMessage");
    expect(typeof hooks.on.mock.calls[0][1]).toBe("function");
  });
  it("module.mjs registers it through safeRegister", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toContain('safeRegister("registerIncomingAttackLifecycle", () => registerIncomingAttackLifecycle());');
  });
});
