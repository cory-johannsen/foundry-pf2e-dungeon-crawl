import { describe, it, expect, vi, beforeEach } from "vitest";
import { onDefensiveAdviceCard, pendingDefensiveAdvance } from "../scripts/defensive-advance.mjs";
import { TRACKER_NAMESPACE } from "../scripts/defensive-advance-logic.mjs";

// #1278 case (b) live failure: the shield "already raised" is the Raise a Shield EFFECT left over from
// the previous turn. It lasts until the start of the next turn, where pf2e marks it expired: an expired
// effect stays on the actor (`itemTypes.effect`) but its rules are ignored, so `heldShield.isRaised`
// (a getter over attributes.shield.raised, set by the effect's ActiveEffectLike) is FALSE. pf2e's
// raiseAShield is a toggle keyed on the effect's sourceId alone, so it DELETED the stale effect and
// posted no card: the shield ended lowered, no card, tracker leaf unsatisfied, Stride + Strike charged.
// These tests run the real onDefensiveAdviceCard against a live-shaped actor and a raiseAShield that
// has pf2e 8.7.2's toggle semantics (pf2e.mjs raiseAShield), plus the tracker's detector rules.

const RAISE_UUID = "Compendium.pf2e.equipment-effects.Item.2YgXoHvJfrDHucMr";
const GLYPH = ["action", "glyph"].join("-");
const FEAT_ID = "feat1";

function effectItem(id, { sourceId = RAISE_UUID, expired = false, slug = "effect-raise-a-shield" } = {}) {
  // live: sourceId is a getter on the item (derived from _stats.compendiumSource), isExpired a getter.
  return { id, slug, type: "effect", get sourceId() { return sourceId; }, get isExpired() { return expired; }, system: { slug } };
}

function world({ effects = [], shieldPresent = true } = {}) {
  const items = [...effects];
  const itemTypes = { get effect() { return items.filter((i) => i.type === "effect"); } };
  const actor = {
    id: "a1", name: "Herman", itemTypes, system: { actions: [] },
    // live: a Collection-like with get/find/some; deleteEmbeddedDocuments removes by id
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const id of ids) { const i = items.findIndex((x) => x.id === id); if (i >= 0) items.splice(i, 1); } }),
    get heldShield() {
      if (!shieldPresent) return null;
      const active = items.some((e) => e.sourceId === RAISE_UUID && !e.isExpired);
      return { name: "Steel Shield", img: "icons/shield.webp", get isRaised() { return active; } };
    },
  };
  const mover = { id: "c1", tokenId: "t1", token: { id: "t1" }, isDefeated: false, actor, getFlag: () => undefined, flags: { [TRACKER_NAMESPACE]: { log: [] } } };
  const combat = { id: "k1", round: 2, started: true, scene: { id: "s1", grid: { size: 100, distance: 5 } }, combatant: mover,
    combatants: { find: (fn) => [mover].find(fn), get: () => mover } };
  const game = { user: { id: "u1", targets: new Set() }, combats: { contents: [combat], get: () => combat }, combat: null };
  const created = [];
  const log = mover.flags[TRACKER_NAMESPACE].log;
  log.push({ msgId: FEAT_ID, slug: "defensive-advance", cost: 2, ComplexActionState: { leaves: { 0: { type: "action", subtype: "raise-a-shield", childActions: [] }, 2: { type: "move", subtype: "stride", childActions: [] } } } });
  const emit = async (data) => {
    const msg = { id: `msg${created.length + 1}`, flags: {}, whisper: [], ...data };
    created.push(msg);
    // tracker (GM client): a generic glyph card with a Raise a Shield title claims the first leaf
    if (msg.flavor?.includes(`class="${GLYPH}"`) && /Raise a Shield/.test(msg.flavor)) log[0].ComplexActionState.leaves[0].childActions.push(msg.id);
    return msg;
  };
  const deps = {
    game, log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() }, notify: vi.fn(),
    hooks: { on: vi.fn(() => 1), off: vi.fn() }, sleepFn: vi.fn(async () => {}), isModuleCombat: () => true,
    renderTemplate: async (p, d) => (p.endsWith("flavor.hbs") ? `<h4 class="action"><strong>${d.action.title}</strong><span class="${GLYPH}">1</span></h4>` : `<p>${d.message}</p>`),
    localize: (k) => (k === "PF2E.Actions.RaiseAShield.Title" ? "Raise a Shield" : k),
    format: (k, d) => `${d.actor} raises their ${d.shield}.`,
    speakerFor: (a, t) => ({ scene: "s1", actor: a.id, token: t?.id }),
    createChatMessage: vi.fn(emit),
    // pf2e 8.7.2 raiseAShield: the effect (sourceId) present => delete it and return, no card;
    // else create the effect; the card is posted only when game.combat is set (it is not here).
    raiseAShield: vi.fn(async () => {
      const existing = actor.itemTypes.effect.find((e) => e.sourceId === RAISE_UUID);
      if (existing) { await actor.deleteEmbeddedDocuments("Item", [existing.id]); return; }
      items.push(effectItem("new-effect"));
    }),
  };
  const featCard = { id: FEAT_ID, author: { id: "u1" }, speaker: { scene: "s1", actor: "a1", token: "t1" },
    flags: { pf2e: { origin: { type: "feat", rollOptions: ["origin:item:slug:defensive-advance"] } } } };
  const activeEffects = () => items.filter((e) => e.sourceId === RAISE_UUID && !e.isExpired);
  return { actor, created, deps, featCard, log, items, activeEffects };
}
const raiseCards = (w) => w.created.filter((m) => m.flavor?.includes("Raise a Shield"));

beforeEach(() => pendingDefensiveAdvance.clear());

describe("#1278 case (a): no raise effect on the actor", () => {
  it("raises the shield and posts one bookkeeping card the tracker claims", async () => {
    const w = world();
    await onDefensiveAdviceCard(w.featCard, w.deps);
    expect(w.activeEffects()).toHaveLength(1);
    expect(raiseCards(w)).toHaveLength(1);
    expect(w.log[0].ComplexActionState.leaves[0].childActions).toHaveLength(1);
  });
});

describe("#1278 case (b): the previous turn's Raise a Shield effect is still on the actor", () => {
  it("expired (rules ignored, isRaised false): the shield ends RAISED, one active effect, one card", async () => {
    const w = world({ effects: [effectItem("old", { expired: true })] });
    expect(w.actor.heldShield.isRaised).toBe(false);
    await onDefensiveAdviceCard(w.featCard, w.deps);
    expect(w.actor.heldShield.isRaised).toBe(true);
    expect(w.activeEffects()).toHaveLength(1);
    expect(w.items.filter((e) => e.sourceId === RAISE_UUID)).toHaveLength(1); // no duplicate, stale one gone
    expect(raiseCards(w)).toHaveLength(1);
    expect(w.log[0].ComplexActionState.leaves[0].childActions).toHaveLength(1);
  });

  it("still active (isRaised true): not toggled, not doubled, the card is still posted", async () => {
    const w = world({ effects: [effectItem("old")] });
    expect(w.actor.heldShield.isRaised).toBe(true);
    await onDefensiveAdviceCard(w.featCard, w.deps);
    expect(w.deps.raiseAShield).not.toHaveBeenCalled();
    expect(w.activeEffects()).toHaveLength(1);
    expect(raiseCards(w)).toHaveLength(1);
    expect(w.log[0].ComplexActionState.leaves[0].childActions).toHaveLength(1);
  });

  it("an effect with the Raise a Shield slug but another source is left alone", async () => {
    const w = world({ effects: [effectItem("other", { sourceId: "Compendium.pf2e.equipment-effects.Item.other", slug: "effect-raise-a-shield" })] });
    await onDefensiveAdviceCard(w.featCard, w.deps);
    expect(w.items.some((e) => e.id === "other")).toBe(true);
    expect(w.activeEffects()).toHaveLength(1);
    expect(raiseCards(w)).toHaveLength(1);
  });
});

import { staleRaiseEffectIds, RAISE_SHIELD_EFFECT_UUID } from "../scripts/defensive-advance-logic.mjs";
import { defaultDeps } from "../scripts/defensive-advance.mjs";

describe("#1278 staleRaiseEffectIds live shapes", () => {
  it("reads sourceId, then _stats.compendiumSource, then flags.core.sourceId; accepts an iterable (Collection) or an Array", () => {
    const list = [
      { id: "a", sourceId: RAISE_SHIELD_EFFECT_UUID },
      { id: "b", _stats: { compendiumSource: RAISE_SHIELD_EFFECT_UUID } },
      { id: "c", flags: { core: { sourceId: RAISE_SHIELD_EFFECT_UUID } } },
      { id: "d", sourceId: "x" },
    ];
    expect(staleRaiseEffectIds({ itemTypes: { effect: list } })).toEqual(["a", "b", "c"]);
    expect(staleRaiseEffectIds({ itemTypes: { effect: new Set(list) } })).toEqual(["a", "b", "c"]);
    expect(staleRaiseEffectIds({})).toEqual([]);
  });
  it("the default deleteItems deletes embedded Items by id", async () => {
    const actor = { deleteEmbeddedDocuments: vi.fn(async () => {}) };
    await defaultDeps().deleteItems(actor, ["a"]);
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["a"]);
  });
});
