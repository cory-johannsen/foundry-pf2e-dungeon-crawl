import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { applyPreInitiativeActions } from "../scripts/npc-ambush.mjs";
import { useReadTheCardsAtInitiative, rollStealthInitiativeAndDetect } from "../scripts/dungeon-combat.mjs";
import { reactionItemsFor } from "../scripts/npc-reactions.mjs";
import { parseSelfAbility } from "../scripts/npc-self-parse.mjs";
import {
  validateInitiativeActionsTable,
  setInitiativeActionsTable,
  SUITS,
  suitEffectRules,
  useReadTheCards,
} from "../scripts/npc-initiative-actions.mjs";

// #2051 Task 2: Read the Cards, run before the initiative roll. Every case below runs the REAL pack items of the 17
// harrowkin stat blocks (tests/fixtures/npc-initiative-actions-slice.json, pf2e 8.7.2) and the real pack
// Effect: Read the Cards. Live shapes: actor.getRollOptions() is an ARRAY (pf2e ActorPF2e#getRollOptions pushes the
// keys of rollOptions.all; a ChoiceSet rollOption adds `harrow-suit:<selection>` there), actor.items a Collection,
// an effect's module flags a plain object under flags["pf2e-dungeon-crawl"].
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const { entries: slice, packEffect } = load("tests/fixtures/npc-initiative-actions-slice.json");
const { entries: table } = validateInitiativeActionsTable(load("data/npc-initiative-actions.json"));
const cards = slice.filter((e) => e.item.name === "Read the Cards");
const withSuit = cards.filter((e) => e.suitItem);
const ownSuit = (e) => e.suitItem.system.rules.find((r) => r.rollOption === "harrow-suit").selection;

class Collection extends Map {
  [Symbol.iterator]() {
    return this.values();
  }
}
const liveItem = (i, extra = {}) => ({ id: i._id, name: i.name, type: i.type, system: structuredClone(i.system), flags: {}, ...extra });
const MOD = "pf2e-dungeon-crawl";

function harrowkin(e, { options = null, extraItems = [], id = "h1" } = {}) {
  const items = [e.item, ...(e.suitItem ? [e.suitItem] : [])].map((i) => liveItem(i));
  const rollOptions = options ?? ["self:type:npc", "size:medium", ...(e.suitItem ? [`harrow-suit:${ownSuit(e)}`] : [])];
  return {
    id: `cb-${id}`,
    name: e.actor,
    token: { id: `tok-${id}`, uuid: `Scene.s.Token.tok-${id}` },
    actor: { id, uuid: `Actor.${id}`, level: e.level, items: new Collection([...items, ...extraItems].map((i) => [i.id, i])), getRollOptions: () => rollOptions },
  };
}

// The values straight from the item's six lines (and the pack effect's rules, cross-checked below).
const UNDOUBLED = {
  1: [{ key: "FlatModifier", selector: "damage", type: "status", value: 2 }],
  2: [{ key: "FlatModifier", selector: "ac", type: "status", value: 1 }],
  3: [{ key: "FastHealing", type: "fast-healing", value: 5, details: "" }],
  4: [{ key: "FlatModifier", selector: "skill-check", type: "status", value: 1 }],
  5: [{ key: "FlatModifier", selector: "saving-throw", type: "status", value: 1 }],
  6: [{ key: "RollTwice", selector: ["all"], keep: "higher", removeAfterRoll: true, predicate: [{ not: "check:type:initiative" }] }],
};
const DOUBLED = {
  ...UNDOUBLED,
  1: [{ key: "FlatModifier", selector: "damage", type: "status", value: 4 }],
  2: [{ key: "FlatModifier", selector: "ac", type: "status", value: 2 }],
  3: [{ key: "FastHealing", type: "fast-healing", value: 10, details: "" }],
  4: [{ key: "FlatModifier", selector: "skill-check", type: "status", value: 2 }],
  5: [{ key: "FlatModifier", selector: "saving-throw", type: "status", value: 2 }],
};
const SUIT_OF_ROLL = { 1: "hammers", 2: "keys", 3: "shields", 4: "books", 5: "stars", 6: "crowns" };

const mkDeps = (roll, over = {}) => ({
  rollD6: vi.fn(async () => roll),
  createEffect: vi.fn(async () => ({ id: "eff1" })),
  chat: vi.fn(async () => {}),
  esc: (s) => String(s),
  combatId: "c1",
  ...over,
});

beforeEach(() => {
  setInitiativeActionsTable(table);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("SUITS labels and suitEffectRules", () => {
  it("names the six suits as the item text does", () => {
    expect(SUITS.map((s) => s.label)).toEqual(["Hammers", "Keys", "Shields", "Books", "Stars", "Crown"]);
  });
  for (const roll of [1, 2, 3, 4, 5, 6]) {
    it(`roll ${roll} (${SUIT_OF_ROLL[roll]}): the undoubled and doubled rules`, () => {
      expect(suitEffectRules(SUITS[roll - 1], false)).toEqual(UNDOUBLED[roll]);
      expect(suitEffectRules(SUITS[roll - 1], true)).toEqual(DOUBLED[roll]);
    });
  }
  it("agrees with the real pack effect: same selector, type and value per suit, and its doubling is a multiply by 2", () => {
    const rules = packEffect.system.rules;
    const flat = (suit) => rules.find((r) => r.key === "FlatModifier" && r.predicate.includes(`harrow-suit:${suit}`));
    for (const [roll, suit] of [[1, "hammers"], [2, "keys"], [4, "books"], [5, "stars"]]) {
      const r = flat(suit);
      const mine = suitEffectRules(SUITS[roll - 1], false)[0];
      expect([mine.selector, mine.type, mine.value]).toEqual([r.selector, r.type, r.value]);
      const doubled = suitEffectRules(SUITS[roll - 1], true)[0].value;
      expect(doubled).toBe(r.value * rules.find((x) => x.key === "AdjustModifier").value);
    }
    const heals = rules.filter((r) => r.key === "FastHealing");
    expect(heals.map((r) => r.value).sort((a, b) => a - b)).toEqual([5, 10]);
    expect(suitEffectRules(SUITS[2], false)[0].value).toBe(5);
    expect(suitEffectRules(SUITS[2], true)[0].value).toBe(10);
    expect(rules.some((r) => r.key === "RollTwice")).toBe(false); // the pack effect has no Crown rule
    expect(packEffect.system.badge).toMatchObject({ type: "formula", value: "1d6" });
  });
  it("a missing row gives no rules", () => {
    expect(suitEffectRules(null, false)).toEqual([]);
  });
});

describe("useReadTheCards with the real harrowkin items (live Array roll options, Collection items)", () => {
  it("the real suit selections cover 16 of the 17 stat blocks; the Fabled Harrowkin has none", () => {
    expect(withSuit).toHaveLength(16);
    expect(cards.filter((e) => !e.suitItem).map((e) => e.actor)).toEqual(["Fabled Harrowkin"]);
  });

  it("every harrowkin x every d6 roll applies the ROLLED suit's value, doubled only when it is the harrowkin's own", async () => {
    for (const e of withSuit) {
      for (const roll of [1, 2, 3, 4, 5, 6]) {
        const c = harrowkin(e);
        const deps = mkDeps(roll);
        const item = c.actor.items.get(e.item._id);
        const result = await useReadTheCards(c, item, deps);
        const doubled = SUIT_OF_ROLL[roll] === ownSuit(e) && roll !== 6;
        const label = `${e.actor} rolls ${roll} (own ${ownSuit(e)})`;
        expect(result, label).toEqual({ performed: true, suit: SUIT_OF_ROLL[roll], roll, doubled });
        expect(deps.createEffect, label).toHaveBeenCalledTimes(1);
        const [who, usedItem, rules, seconds, opts] = deps.createEffect.mock.calls[0];
        expect(who, label).toBe(c);
        expect(usedItem, label).toBe(item);
        expect(rules, label).toEqual(doubled ? DOUBLED[roll] : UNDOUBLED[roll]);
        expect(seconds, label).toBe(60);
        expect(opts, label).toMatchObject({ name: `Read the Cards (${SUITS[roll - 1].label})`, slug: "read-the-cards" });
        expect(opts.flags[MOD].readTheCards, label).toEqual({ combatId: "c1", suit: SUIT_OF_ROLL[roll], roll, doubled });
      }
    }
  });

  it("a Crown harrowkin rolling its own Crown still gets one reroll, never doubled", async () => {
    const e = withSuit.find((x) => ownSuit(x) === "crowns");
    const c = harrowkin(e);
    const deps = mkDeps(6);
    const result = await useReadTheCards(c, c.actor.items.get(e.item._id), deps);
    expect(result).toEqual({ performed: true, suit: "crowns", roll: 6, doubled: false });
    expect(deps.createEffect.mock.calls[0][2]).toEqual([{ key: "RollTwice", selector: ["all"], keep: "higher", removeAfterRoll: true, predicate: [{ not: "check:type:initiative" }] }]);
  });

  it("posts one public chat line naming the creature, the roll and the suit, and says when the value doubled", async () => {
    const e = withSuit.find((x) => ownSuit(x) === "keys");
    const c = harrowkin(e);
    const deps = mkDeps(2);
    await useReadTheCards(c, c.actor.items.get(e.item._id), deps);
    expect(deps.chat).toHaveBeenCalledTimes(1);
    const html = deps.chat.mock.calls[0][0];
    expect(html).toContain(e.actor);
    expect(html).toMatch(/rolled 2/);
    expect(html).toMatch(/Keys/);
    expect(html).toMatch(/doubled/);
    const other = mkDeps(1);
    await useReadTheCards(c, c.actor.items.get(e.item._id), other);
    expect(other.chat.mock.calls[0][0]).toMatch(/Hammers/);
    expect(other.chat.mock.calls[0][0]).not.toMatch(/doubled/);
  });

  it("an unreadable own suit rolls nothing and creates nothing: no selection (Fabled Harrowkin), none, or two", async () => {
    const fabled = cards.find((e) => e.actor === "Fabled Harrowkin");
    const keys = withSuit[0];
    const cases = [
      harrowkin(fabled),
      harrowkin(keys, { options: [] }),
      harrowkin(keys, { options: ["harrow-suit:keys", "harrow-suit:books"] }),
      harrowkin(keys, { options: ["harrow-suit:swords"] }),
      { ...harrowkin(keys), actor: { ...harrowkin(keys).actor, getRollOptions: () => { throw new Error("boom"); } } },
      { ...harrowkin(keys), actor: { ...harrowkin(keys).actor, getRollOptions: undefined } },
    ];
    for (const c of cases) {
      const deps = mkDeps(3);
      const item = Array.from(c.actor.items).find((i) => i.name === "Read the Cards");
      expect(await useReadTheCards(c, item, deps)).toEqual({ performed: false });
      expect(deps.rollD6).not.toHaveBeenCalled();
      expect(deps.createEffect).not.toHaveBeenCalled();
      expect(deps.chat).not.toHaveBeenCalled();
    }
  });

  it("an unusable roll (0, 7, NaN, a string, null) creates nothing", async () => {
    const e = withSuit[0];
    for (const bad of [0, 7, NaN, "x", null, 2.5]) {
      const c = harrowkin(e);
      const deps = mkDeps(bad);
      expect(await useReadTheCards(c, c.actor.items.get(e.item._id), deps), String(bad)).toEqual({ performed: false });
      expect(deps.createEffect).not.toHaveBeenCalled();
    }
  });

  it("a numeric string roll from the dice total is accepted (Roll#total is a number live; a string is coerced)", async () => {
    const e = withSuit[0];
    const c = harrowkin(e);
    const deps = mkDeps("4");
    expect((await useReadTheCards(c, c.actor.items.get(e.item._id), deps)).roll).toBe(4);
  });

  it("an effect that fails to create is reported, never thrown, and posts no chat line", async () => {
    const e = withSuit[0];
    const c = harrowkin(e);
    const deps = mkDeps(2, { createEffect: vi.fn(async () => { throw new Error("no create"); }) });
    expect(await useReadTheCards(c, c.actor.items.get(e.item._id), deps)).toEqual({ performed: false });
    expect(deps.chat).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalled();
  });

  it("an effect already made at this combat start is not duplicated; one from another combat does not block", async () => {
    const e = withSuit[0];
    const mark = (combatId) => ({ id: "old", name: "Read the Cards (Keys)", type: "effect", slug: "read-the-cards", system: { slug: "read-the-cards" }, flags: { [MOD]: { readTheCards: { combatId } } } });
    const same = harrowkin(e, { extraItems: [mark("c1")] });
    const d1 = mkDeps(2);
    expect(await useReadTheCards(same, same.actor.items.get(e.item._id), d1)).toEqual({ performed: false });
    expect(d1.rollD6).not.toHaveBeenCalled();
    const other = harrowkin(e, { extraItems: [mark("c0")] });
    const d2 = mkDeps(2);
    expect((await useReadTheCards(other, other.actor.items.get(e.item._id), d2)).performed).toBe(true);
  });
});

describe("applyPreInitiativeActions", () => {
  const goblin = { id: "g", actor: { id: "g", items: [] } };
  const party = { id: "p", actor: { id: "p", items: [] } };
  it("calls deps.readTheCards once per non-party combatant and records who used it", async () => {
    const readTheCards = vi.fn(async (c) => ({ performed: c.id === "g" }));
    const r = await applyPreInitiativeActions({}, [goblin, party], { partyIds: new Set(["p"]), readTheCards });
    expect(readTheCards.mock.calls.map((c) => c[0].id)).toEqual(["g"]);
    expect(r).toEqual({ used: ["g"] });
  });
  it("one throwing creature does not stop the next", async () => {
    const readTheCards = vi.fn(async (c) => { if (c.id === "a") throw new Error("boom"); return { performed: true }; });
    const r = await applyPreInitiativeActions({}, [{ id: "a", actor: { id: "a" } }, { id: "b", actor: { id: "b" } }], { readTheCards });
    expect(r.used).toEqual(["b"]);
  });
  it("without the dep nothing happens", async () => {
    expect(await applyPreInitiativeActions({}, [goblin], {})).toEqual({ used: [] });
  });
});

describe("useReadTheCardsAtInitiative: the real wiring (table match, public d6, createTimedEffectFromRules)", () => {
  let messages;
  let chats;
  let nextRoll;
  beforeEach(() => {
    messages = [];
    chats = [];
    nextRoll = 1;
    globalThis.Roll = class {
      constructor(formula) {
        this.formula = formula;
      }
      async evaluate() {
        this.total = nextRoll;
        return this;
      }
      async toMessage(data) {
        messages.push({ formula: this.formula, ...data });
      }
    };
    globalThis.foundry = { utils: { escapeHTML: (v) => String(v) } };
    globalThis.ChatMessage = { create: vi.fn(async (d) => { chats.push(d); }) };
  });
  const withEffects = (c) => {
    const created = [];
    c.actor.createEmbeddedDocuments = vi.fn(async (_t, data) => data.map((d) => { const doc = { id: `eff${created.length}`, ...structuredClone(d) }; created.push(doc); return doc; }));
    return created;
  };

  it("every real harrowkin item is found by the table and drives a rolled-suit effect lasting 1 minute", async () => {
    for (const e of withSuit) {
      nextRoll = 2;
      const c = harrowkin(e);
      const created = withEffects(c);
      const r = await useReadTheCardsAtInitiative({ id: "combat1" }, c);
      expect(r, e.actor).toMatchObject({ performed: true, suit: "keys", roll: 2, doubled: ownSuit(e) === "keys" });
      expect(created, e.actor).toHaveLength(1);
      const src = created[0];
      expect(src.type).toBe("effect");
      expect(src.system.slug).toBe("read-the-cards");
      expect(src.system.duration).toMatchObject({ value: 1, unit: "minutes" });
      expect(src.system.rules).toEqual(ownSuit(e) === "keys" ? DOUBLED[2] : UNDOUBLED[2]);
      expect(src.system.context.origin.actor).toBe(c.actor.uuid);
      expect(src.flags[MOD].readTheCards.combatId).toBe("combat1");
      expect(src.flags[MOD].agentSelfEffect).toBeUndefined(); // the combat-end sweep must not remove a 1 minute boon early
    }
  });
  it("rolls the d6 publicly: one chat roll of 1d6 naming the harrowkin, then one announcement", async () => {
    const e = withSuit[0];
    const c = harrowkin(e);
    withEffects(c);
    nextRoll = 5;
    await useReadTheCardsAtInitiative({ id: "combat1" }, c);
    expect(messages).toHaveLength(1);
    expect(messages[0].formula).toBe("1d6");
    expect(messages[0].flavor).toContain(e.actor);
    expect(chats).toHaveLength(1);
    expect(chats[0].content).toMatch(/Stars/);
  });
  it("a changed text, a creature without the item and the Fabled Harrowkin (no suit) do nothing and roll nothing", async () => {
    const e = withSuit[0];
    const changed = harrowkin(e);
    const it0 = changed.actor.items.get(e.item._id);
    it0.system.description.value += "<p>changed</p>";
    withEffects(changed);
    const none = { id: "cb-x", name: "Goblin", actor: { id: "x", items: new Collection(), getRollOptions: () => [] } };
    const fabled = harrowkin(cards.find((x) => x.actor === "Fabled Harrowkin"));
    withEffects(fabled);
    for (const c of [changed, none, fabled]) expect(await useReadTheCardsAtInitiative({ id: "c" }, c)).toEqual({ performed: false });
    expect(messages).toHaveLength(0);
  });
  it("is not an in-turn ability: neither the reaction lookup nor the self parser offers the real items", () => {
    for (const e of cards) {
      expect(reactionItemsFor(harrowkin(e).actor).filter((f) => f.item.name === "Read the Cards"), e.actor).toHaveLength(0);
      expect(parseSelfAbility(e.item), e.actor).toBeNull();
    }
  });
});

describe("Read the Cards runs BEFORE the first initiative roll, in both start paths (real rollStealthInitiativeAndDetect)", () => {
  let order;
  beforeEach(() => {
    order = [];
    globalThis.Roll = class {
      async evaluate() {
        this.total = 4;
        return this;
      }
      async toMessage() {}
    };
    globalThis.foundry = { utils: { escapeHTML: (v) => String(v) } };
    globalThis.ChatMessage = { create: vi.fn(async () => {}) };
  });
  const makeCombat = () => {
    const flags = {};
    return {
      id: "cbt",
      getFlag: (m, k) => flags[`${m}.${k}`],
      setFlag: vi.fn(async (m, k, v) => { flags[`${m}.${k}`] = v; }),
      unsetFlag: vi.fn(async () => {}),
      rollInitiative: vi.fn(async (ids) => order.push(["rollInitiative", ids])),
      setMultipleInitiatives: vi.fn(async () => order.push(["setMultipleInitiatives"])),
      setInitiative: vi.fn(),
      combatants: new Map(),
    };
  };
  const harrowCombatant = (id = "h1") => {
    const c = harrowkin(withSuit.find((x) => ownSuit(x) === "keys"), { id });
    c.actor.createEmbeddedDocuments = vi.fn(async (_t, data) => { order.push(["effect", data[0].name]); return data; });
    return c;
  };
  const pcActor = (id, sneaking) => ({
    id,
    name: id,
    system: { exploration: sneaking ? [`${id}-an`] : [] },
    items: sneaking ? [{ id: `${id}-an`, slug: "avoid-notice" }] : [],
    perception: { dc: { value: 15 } },
    skills: { stealth: { roll: vi.fn(async () => ({ total: 20 })) } },
  });
  const pcComb = (id, a) => ({ id: `cb-${id}`, name: id, actor: a, token: { disposition: 1 }, isDefeated: false });
  const baseDeps = (partyIds, over = {}) => ({
    partyIds: new Set(partyIds),
    rollStealth: vi.fn(async (a) => a.skills.stealth.roll()),
    hasCondition: vi.fn(() => false),
    setCondition: vi.fn(async () => {}),
    chat: vi.fn(async () => {}),
    ...over,
  });

  it("no sneaker: the effect is made, then the single rollInitiative", async () => {
    const combat = makeCombat();
    const h = harrowCombatant();
    const pc = pcComb("pc1", pcActor("pc1", false));
    await rollStealthInitiativeAndDetect(combat, [h, pc], baseDeps(["pc1"]));
    expect(order.map((o) => o[0])).toEqual(["effect", "rollInitiative"]);
    expect(order[0][1]).toMatch(/^Read the Cards \(/);
  });
  it("a party sneaker: the effect is made before the others' rollInitiative and before the stealth rolls are set", async () => {
    const combat = makeCombat();
    const h = harrowCombatant();
    const pc = pcComb("pc1", pcActor("pc1", true));
    await rollStealthInitiativeAndDetect(combat, [h, pc], baseDeps(["pc1"]));
    expect(order.map((o) => o[0])).toEqual(["effect", "rollInitiative", "setMultipleInitiatives"]);
  });
  it("a harrowkin on the party's own side is skipped", async () => {
    const combat = makeCombat();
    const h = harrowCombatant("h1");
    await rollStealthInitiativeAndDetect(combat, [h], baseDeps(["h1"]));
    expect(order.map((o) => o[0])).toEqual(["rollInitiative"]);
  });
  it("a creature without the item adds nothing to the unchanged start", async () => {
    const combat = makeCombat();
    const goblin = { id: "g", name: "g", actor: { id: "g", items: [] }, token: { disposition: -1 } };
    await rollStealthInitiativeAndDetect(combat, [goblin], baseDeps([]));
    expect(order).toEqual([["rollInitiative", ["g"]]]);
  });
  it("a failing Read the Cards never stops the roll", async () => {
    const combat = makeCombat();
    const h = harrowCombatant();
    h.actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error("no"); });
    await rollStealthInitiativeAndDetect(combat, [h], baseDeps([]));
    expect(order.map((o) => o[0])).toEqual(["rollInitiative"]);
  });
});
