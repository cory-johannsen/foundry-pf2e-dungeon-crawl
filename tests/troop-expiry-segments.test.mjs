import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { segmentStamp, entryActorOf, creaturesBySegment } from "../scripts/troop-area-fanout.mjs";
import { troopTokens, segmentViewOf } from "../scripts/troop-segments.mjs";
import { buildConditionRemovalEntry } from "../scripts/condition-timers.mjs";
import { removeTrackedCondition } from "../scripts/combat-leaves.mjs";
import { whileConditionEnded } from "../scripts/combat-primitives.mjs";
import { grantDegreeEffectItem } from "../scripts/npc-degree-effect-item.mjs";
import { executeWarningHowl } from "../scripts/npc-ambush.mjs";

// #4431: an `npcAbilityExpiry` entry written for a troop SEGMENT carries the segment token id, and everything that reads it acts on that segment's own actor.
// LIVE SHAPE: one combatant (`token` = the lead), `tokens` = [lead, lead, other]; each segment has its own synthetic actor and they all SHARE the base actor's id,
// so nothing here may be keyed on the actor id.
function makeTroop() {
  const mkActor = () => ({
    id: "base-actor", type: "npc", system: { traits: { value: ["troop"] } },
    conditions: [], decreaseCondition: vi.fn(async () => {}), items: new Map(), itemTypes: { effect: [] },
  });
  const seg = (tid, gx) => ({ id: tid, x: gx * 100, y: 0, width: 1, height: 1, actor: mkActor() });
  const lead = seg("t-lead", 40);
  const other = seg("t-other", 2);
  const troop = { id: "cb-troop", name: "Troop", isDefeated: false, actor: lead.actor, token: lead };
  Object.defineProperty(troop, "tokens", { get: () => [lead, lead, other], configurable: true });
  return { troop, lead, other };
}
const combatOf = (...combatants) => ({ combatants });

describe("segmentStamp / entryActorOf", () => {
  it("a segment view stamps its token id; a plain combatant and a one-token troop stamp nothing", () => {
    const { troop, other } = makeTroop();
    expect(segmentStamp(segmentViewOf(troop, other))).toEqual({ segmentTokenId: "t-other" });
    expect(segmentStamp(troop)).toEqual({});
    expect(segmentStamp(null)).toEqual({});
  });
  it("the entry's actor is the named segment's own actor (not the lead's, though the actor ids are shared); no or unknown segment: the combatant's own", () => {
    const { troop, lead, other } = makeTroop();
    expect(entryActorOf(troop, { segmentTokenId: "t-other" })).toBe(other.actor);
    expect(entryActorOf(troop, { segmentTokenId: "t-other" })).not.toBe(lead.actor);
    expect(entryActorOf(troop, {})).toBe(lead.actor);
    expect(entryActorOf(troop, { segmentTokenId: "gone" })).toBe(lead.actor);
  });
});

describe("buildConditionRemovalEntry stamps a segment view", () => {
  const combat = { round: 2, turn: 1 };
  const endOfNextTurn = () => ({ round: 3, turn: 1 });
  it("a segment view: segmentTokenId on the entry", () => {
    const { troop, other } = makeTroop();
    const e = buildConditionRemovalEntry(combat, segmentViewOf(troop, other), "frightened", "endOfNextTurn", { endOfNextTurn, source: "X" });
    expect(e).toEqual({ targetId: "cb-troop", conditionSlug: "frightened", expiry: { untilRoundTurn: { round: 3, turn: 1 } }, expiresAtWorldTime: null, source: "X", segmentTokenId: "t-other" });
  });
  it("a plain combatant: no segmentTokenId key (the entry is exactly as before)", () => {
    const e = buildConditionRemovalEntry(combat, { id: "c1" }, "frightened", "startOfNextTurn", { endOfNextTurn, source: null });
    expect(Object.keys(e)).not.toContain("segmentTokenId");
  });
});

describe("removeTrackedCondition acts on the segment's own actor", () => {
  it("a condition entry: lifted from the non-lead segment, not the lead", async () => {
    const { troop, lead, other } = makeTroop();
    await removeTrackedCondition(combatOf(troop), { targetId: "cb-troop", segmentTokenId: "t-other", conditionSlug: "frightened", expiry: {} });
    expect(other.actor.decreaseCondition).toHaveBeenCalledWith("frightened", { forceRemove: true });
    expect(lead.actor.decreaseCondition).not.toHaveBeenCalled();
  });
  it("an effect-item entry: deleted from the segment's own actor", async () => {
    const { troop, lead, other } = makeTroop();
    const del = vi.fn(async () => {});
    other.actor.items = new Map([["eff1", { delete: del }]]);
    const leadDel = vi.fn(async () => {});
    lead.actor.items = new Map([["eff1", { delete: leadDel }]]);
    await removeTrackedCondition(combatOf(troop), { targetId: "cb-troop", segmentTokenId: "t-other", effectItemId: "eff1", conditionSlug: null, expiry: { whileCondition: "frightened" } });
    expect(del).toHaveBeenCalledTimes(1);
    expect(leadDel).not.toHaveBeenCalled();
  });
  it("an entry with no segment still acts on the combatant's own actor", async () => {
    const { troop, lead } = makeTroop();
    await removeTrackedCondition(combatOf(troop), { targetId: "cb-troop", conditionSlug: "frightened", expiry: {} });
    expect(lead.actor.decreaseCondition).toHaveBeenCalledTimes(1);
  });
});

describe("whileConditionEnded reads the segment's own actor", () => {
  const entry = (segmentTokenId) => ({ targetId: "cb-troop", ...(segmentTokenId ? { segmentTokenId } : {}), expiry: { whileCondition: "frightened" } });
  it("the non-lead segment still has the condition: not ended, though the lead has none", () => {
    const { troop, other } = makeTroop();
    other.actor.conditions = [{ slug: "frightened" }];
    other.actor.getCondition = (s) => other.actor.conditions.find((c) => c.slug === s) ?? null;
    expect(whileConditionEnded(combatOf(troop), entry("t-other"))).toBe(false);
  });
  it("the segment's copy is gone: ended", () => {
    const { troop } = makeTroop();
    expect(whileConditionEnded(combatOf(troop), entry("t-other"))).toBe(true);
  });
});

describe("grantDegreeEffectItem records the target segment", () => {
  beforeEach(() => { globalThis.foundry = { utils: { escapeHTML: (s) => s } }; });
  it("a segment view: the effect item is created on its actor and the entry names the segment", async () => {
    const { troop, other } = makeTroop();
    other.actor.createEmbeddedDocuments = vi.fn(async () => [{ id: "made1" }]);
    const recordExpiry = vi.fn(async () => {});
    const fromUuid = vi.fn(async () => ({ name: "Effect: X", toObject: () => ({ name: "Effect: X", flags: {} }) }));
    await grantDegreeEffectItem({ combat: combatOf(troop), item: { name: "X" }, target: segmentViewOf(troop, other), degree: { effectItem: "Compendium.x", conditions: [{ slug: "frightened" }] }, deps: { fromUuid, recordExpiry } });
    expect(other.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(recordExpiry).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ targetId: "cb-troop", effectItemId: "made1", segmentTokenId: "t-other" }));
  });
});

describe("Warning Howl frightens each segment in range by itself (#4431)", () => {
  const near = (a, b) => Math.abs(a.x - b.x) / 100 * 5 <= 30;
  it("creatures built per segment: the far lead is out of range, the near segment rolls, is Frightened and made immune on its OWN actor", async () => {
    const { troop, lead, other } = makeTroop();
    const howler = { id: "hound", name: "Hound", token: { id: "th", x: 0, y: 0 } };
    const flags = new Map();
    const deps = {
      creatures: creaturesBySegment([howler, troop], troopTokens, segmentViewOf, () => true),
      distanceFeet: (a, b) => (near(a, b) ? 5 : 500),
      rollWill: vi.fn(async () => "failure"),
      applyCondition: vi.fn(async () => true),
      getImmunity: (c) => flags.get(c.token.id) ?? null,
      setImmunity: vi.fn(async (c, v) => flags.set(c.token.id, v)),
      now: 1000, combatId: "cb",
    };
    const res = await executeWarningHowl(howler, deps);
    expect(res).toEqual({ frightened: 1, rolled: 1, skipped: 0 });
    expect(deps.applyCondition).toHaveBeenCalledWith(other.actor, { slug: "frightened", value: 1 });
    expect(deps.applyCondition).not.toHaveBeenCalledWith(lead.actor, expect.anything());
    expect([...flags.keys()]).toEqual(["t-other"]);
  });
  it("source pins: the howl and the initiative spell both build their targets per segment, in the live wiring", () => {
    const src = readFileSync("scripts/combat-ability-reactions.mjs", "utf8");
    expect(src).toContain("creatures: creaturesBySegment(Array.from(combat.combatants ?? []), troopTokens, segmentViewOf, () => true)");
    expect(src).toContain("enemies: (c) => creaturesBySegment(combatantOpponents(combat, c), troopTokens, segmentViewOf, () => true)");
  });
});

describe("the other recording sites stamp the target segment (source pins)", () => {
  const pin = (file, text) => expect(readFileSync(`scripts/${file}`, "utf8")).toContain(text);
  it("applyNpcAbilityDegree's recordExpiry, panic-the-dead, the event-history expiry", () => {
    pin("combat-ability-reactions.mjs", "{ ...entry, ...segmentStamp(target), ...(sustain ? { sustain } : {}) }");
    pin("panic-the-dead.mjs", "{ targetId: target.id, ...segmentStamp(target), conditionSlug: \"fleeing\"");
    pin("npc-event-history-apply.mjs", "...segmentStamp(target), // #4431");
  });
});
