// #2301: Claim Corpse end to end through the REAL candidate-building call (computeNpcSelfEntries) and the real executor
// (executeNpcSelfCandidate), the collapse at the defeat seam, the end-of-turn wisp loss and the hidden-corpse cleanup guard.
// Items and effects are the real pf2e 8.7.2 pack data (tests/fixtures/corpselight-real.json); corpse records and the world clock use the live shape.
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { setCorpseTable } from "../scripts/npc-corpse-table.mjs";
import { computeNpcSelfEntries, executeNpcSelfCandidate, applyDefeatIfReducedToZero } from "../scripts/dungeon-combat.mjs";
import { wispEndOfTurn, markWispTurnStart } from "../scripts/corpselight-hooks.mjs";
import { isRemovableCorpse } from "../scripts/corpse-cleanup.mjs";
import { installGlobals, corpseToken, rec, MODULE } from "./helpers/corpse-exception-harness.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

const REAL = JSON.parse(readFileSync(new URL("./fixtures/corpselight-real.json", import.meta.url), "utf8"));
const FLESHY = "Compendium.pf2e.bestiary-effects.Item.auJ02rr1Jr88oD3Z";
const SKELETAL = "Compendium.pf2e.bestiary-effects.Item.3np7EyJ8pyrVlpie";
const effectDoc = (k) => ({ ...REAL.effects[k], slug: `effect-claim-corpse-${k}`, toObject() { return structuredClone({ _id: this._id, name: this.name, type: this.type, img: this.img, system: this.system }); } });
const docs = () => ({ [FLESHY]: effectDoc("fleshy"), [SKELETAL]: effectDoc("skeletal") });

let state;
beforeEach(() => {
  state = installGlobals(docs());
  globalThis.game.pf2e = {};
});
afterEach(() => {
  setCorpseTable(null);
  delete globalThis.game;
});

const realItem = (name, id) => ({ id, type: REAL.items[name].type, name, slug: null, uuid: `Actor.cl.Item.${id}`, system: structuredClone(REAL.items[name].system), update: vi.fn(), toMessage: vi.fn(async () => {}) });

/** A corpselight combatant on a scene with `tokens`; flags live in `actor.flagStore`. */
function corpselightScene({ tokens = [], merge = null, hp = 20, maxHp = 40, environment, names = ["Wisp Form", "Claim Corpse", "Sunlight Powerlessness"] } = {}) {
  const items = names.map((n, i) => realItem(n, `it${i}`));
  const flagStore = merge ? { corpselightMerge: merge } : {};
  const actor = {
    type: "npc", name: "Corpselight", uuid: "Actor.cl", id: "cl", level: 1, items, itemTypes: { action: items, effect: [], melee: [] }, conditions: [],
    system: { attributes: { hp: { value: hp, max: maxHp, temp: 0 } }, traits: { value: ["undead"], size: { value: "tiny" } } },
    flagStore,
    getFlag: (m, k) => (m === MODULE ? flagStore[k] : undefined),
    setFlag: vi.fn(async (m, k, v) => { flagStore[k] = v; }),
    unsetFlag: vi.fn(async (m, k) => { delete flagStore[k]; }),
    getRollData: () => ({ actor: { level: 1 } }),
    applyDamage: vi.fn(async ({ damage }) => { actor.system.attributes.hp.value = Math.min(maxHp, actor.system.attributes.hp.value - damage); }),
    update: vi.fn(async (patch) => { if ("system.attributes.hp.value" in patch) actor.system.attributes.hp.value = patch["system.attributes.hp.value"]; }),
    createEmbeddedDocuments: vi.fn(async (_t, docs2) => docs2.map((d, i) => ({ id: `fx${i + 1}`, ...d }))),
    deleteEmbeddedDocuments: vi.fn(async () => []),
  };
  const token = {
    id: "tk", uuid: "Scene.s.Token.tk", x: 0, y: 0, width: 1, height: 1, disposition: -1,
    update: vi.fn(async (patch) => { Object.assign(token, patch); }),
  };
  const combatant = { id: "c1", name: "Corpselight", actor, token, isDefeated: false, toggleDefeated: vi.fn(async () => { combatant.isDefeated = true; }), getFlag: () => undefined };
  const scene = { id: "s", grid: { size: 100, distance: 5 }, tokens, ...(environment === undefined ? {} : { environment }) };
  scene.tokens.get = (id) => tokens.find((t) => t.id === id);
  const combat = { round: 3, turn: 0, turns: [combatant], scene, combatants: [combatant], getFlag: () => undefined, setFlag: vi.fn() };
  combatant.parent = combat;
  combatant.combat = combat;
  return { combat, combatant, actor, token, items };
}

const withHide = (t) => Object.assign(t, { hidden: false, update: vi.fn(async (patch) => { Object.assign(t, patch); }) });
const corpse = (id, x, record) => withHide(corpseToken(id, x, 0, record));
const lit = { darknessLevel: 0, globalLight: { enabled: false, darkness: { min: 0, max: 0.749 } } };
const sunlit = { darknessLevel: 0, globalLight: { enabled: true, darkness: { min: 0, max: 0.749 } } };
const cand = (id) => ({ type: "npcSelf", itemId: "it1", family: "corpseClaim", targetId: id });

describe("Claim Corpse is offered through computeNpcSelfEntries (#2301)", () => {
  it("offers one entry for an adjacent Medium corpse to a wisp-form corpselight", async () => {
    const c = corpse("c", 100, rec(state.worldTime - 5000));
    const { combat, combatant } = corpselightScene({ tokens: [c], environment: lit });
    const entries = await computeNpcSelfEntries(combat, combatant, 3);
    expect(entries.map((e) => [e.name, e.family, e.targetId, e.cost])).toEqual([["Claim Corpse", "corpseClaim", "c", 1]]);
    expect(entries[0].summary).toMatch(/corpse/i);
  });

  it("offers a Small corpse and never a Tiny, Large or non-adjacent one", async () => {
    const tokens = [corpse("sm", 100, rec(state.worldTime - 60, { size: "sm" })), corpse("tiny", 100, rec(state.worldTime - 60, { size: "tiny" })), corpse("lg", 100, rec(state.worldTime - 60, { size: "lg" })), corpse("far", 300, rec(state.worldTime - 60))];
    const { combat, combatant } = corpselightScene({ tokens, environment: lit });
    expect((await computeNpcSelfEntries(combat, combatant, 3)).map((e) => e.targetId)).toEqual(["sm"]);
  });

  it("is not offered once merged, in a sunlit scene, or for a corpse claimed in the past 24 hours", async () => {
    const merge = { corpseTokenId: "x", effectKind: "fleshy", effectItemId: "fx1", claimedAt: 1 };
    let ctx = corpselightScene({ tokens: [corpse("c", 100, rec(state.worldTime - 60))], merge, environment: lit });
    expect(await computeNpcSelfEntries(ctx.combat, ctx.combatant, 3)).toEqual([]);
    ctx = corpselightScene({ tokens: [corpse("c", 100, rec(state.worldTime - 60))], environment: sunlit });
    expect(await computeNpcSelfEntries(ctx.combat, ctx.combatant, 3)).toEqual([]);
    ctx = corpselightScene({ tokens: [corpse("c", 100, rec(state.worldTime - 60, { claimedByCorpselightAt: state.worldTime - 3600 }))], environment: lit });
    expect(await computeNpcSelfEntries(ctx.combat, ctx.combatant, 3)).toEqual([]);
    ctx = corpselightScene({ tokens: [corpse("c", 100, rec(state.worldTime - 60, { claimedByCorpselightAt: state.worldTime - 86400 }))], environment: lit });
    expect(await computeNpcSelfEntries(ctx.combat, ctx.combatant, 3)).toHaveLength(1);
  });

  it("offers the corpse of an undead (a skeleton) and never a construct's, spirit's or elemental's", async () => {
    const tokens = [corpse("undead", 100, rec(state.worldTime - 60, { traits: ["undead", "skeleton"], name: "Skeleton Guard" })), corpse("golem", 100, rec(state.worldTime - 60, { traits: ["construct"] })), corpse("fire", 100, rec(state.worldTime - 60, { traits: ["elemental"] }))];
    const { combat, combatant } = corpselightScene({ tokens, environment: lit });
    expect((await computeNpcSelfEntries(combat, combatant, 3)).map((e) => e.targetId)).toEqual(["undead"]);
  });

  it("an unreadable scene still offers it (the card carries the sunlight note)", async () => {
    const { combat, combatant } = corpselightScene({ tokens: [corpse("c", 100, rec(state.worldTime - 60))] });
    expect(await computeNpcSelfEntries(combat, combatant, 3)).toHaveLength(1);
  });
});

describe("executing Claim Corpse (#2301)", () => {
  it("merges: moves into the corpse's cell, heals 3d6, applies exactly the Fleshy effect, hides (not deletes) the corpse and stamps it", async () => {
    const c = corpse("c", 100, rec(state.worldTime - 60));
    const { combat, combatant, actor, token, items } = corpselightScene({ tokens: [c], environment: lit });
    const result = await executeNpcSelfCandidate(combat, combatant, cand("c"));
    expect(result).toMatchObject({ performed: true });
    expect(result.text).toMatch(/Fleshy/);
    expect(globalThis.Roll.last.formula).toBe("3d6");
    expect(actor.applyDamage).toHaveBeenCalledWith({ damage: -7, token });
    expect(actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [, [source]] = actor.createEmbeddedDocuments.mock.calls[0];
    expect(source.name).toBe("Effect: Claim Corpse - Fleshy");
    expect(source.flags[MODULE].agentSelfEffect).toBe(true);
    expect(token.update).toHaveBeenCalledWith({ x: 100, y: 0 }, { pf2edcScripted: true });
    expect(c.update).toHaveBeenCalledWith({ hidden: true });
    expect(c.hidden).toBe(true);
    expect(actor.flagStore.corpselightMerge).toMatchObject({ corpseTokenId: "c", effectKind: "fleshy", effectItemId: "fx1", claimedAt: state.worldTime });
    expect(c.flag.claimedByCorpselightAt).toBe(state.worldTime);
    expect(c.flag.consumedBy).toEqual([]); // the claim window, not the per-eater list, limits it
    expect(items[1].toMessage).toHaveBeenCalledTimes(1); // the usage card
    expect(globalThis.ChatMessage.create).not.toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringMatching(/devours/) }));
  });

  it("applies the Skeletal effect for a skeleton corpse", async () => {
    const c = corpse("c", 100, rec(state.worldTime - 60, { name: "Skeleton Guard", traits: ["skeleton", "undead"] }));
    c.flag.traits; // record read below allows undead through allowNonFlesh
    const { combat, combatant, actor } = corpselightScene({ tokens: [c], environment: lit });
    expect(await executeNpcSelfCandidate(combat, combatant, cand("c"))).toMatchObject({ performed: true });
    expect(actor.createEmbeddedDocuments.mock.calls[0][1][0].name).toBe("Effect: Claim Corpse - Skeletal");
    expect(actor.flagStore.corpselightMerge.effectKind).toBe("skeletal");
  });

  it("refuses a second claim of the same corpse inside 24 hours, and allows it after", async () => {
    const c = corpse("c", 100, rec(state.worldTime - 60));
    const first = corpselightScene({ tokens: [c], environment: lit });
    expect(await executeNpcSelfCandidate(first.combat, first.combatant, cand("c"))).toMatchObject({ performed: true });
    const second = corpselightScene({ tokens: [c], environment: lit });
    expect(await executeNpcSelfCandidate(second.combat, second.combatant, cand("c"))).toEqual({ performed: false });
    expect(second.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    state.worldTime += 86400;
    const third = corpselightScene({ tokens: [c], environment: lit });
    expect(await executeNpcSelfCandidate(third.combat, third.combatant, cand("c"))).toMatchObject({ performed: true });
  });

  it("refuses with nothing spent for a Large corpse, a merged claimant and a sunlit scene", async () => {
    const cases = [
      corpselightScene({ tokens: [corpse("c", 100, rec(state.worldTime - 60, { size: "lg" }))], environment: lit }),
      corpselightScene({ tokens: [corpse("c", 100, rec(state.worldTime - 60))], merge: { corpseTokenId: "x", effectKind: "fleshy", effectItemId: "fx9", claimedAt: 1 }, environment: lit }),
      corpselightScene({ tokens: [corpse("c", 100, rec(state.worldTime - 60))], environment: sunlit }),
    ];
    for (const ctx of cases) {
      expect(await executeNpcSelfCandidate(ctx.combat, ctx.combatant, cand("c"))).toEqual({ performed: false });
      expect(ctx.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
      expect(ctx.actor.applyDamage).not.toHaveBeenCalled();
      expect(ctx.token.update).not.toHaveBeenCalled();
      expect(ctx.items[1].toMessage).not.toHaveBeenCalled();
    }
  });

  it("with an unreadable scene it claims and the GM note asks to confirm sunlight", async () => {
    const { combat, combatant } = corpselightScene({ tokens: [corpse("c", 100, rec(state.worldTime - 60))] });
    const result = await executeNpcSelfCandidate(combat, combatant, cand("c"));
    expect(result.performed).toBe(true);
    expect(result.gmNote).toMatch(/Sunlight Powerlessness/);
  });

  it("a failed effect creation undoes everything: no merge flag, no move, the corpse left alone", async () => {
    const c = corpse("c", 100, rec(state.worldTime - 60));
    const { combat, combatant, actor, token } = corpselightScene({ tokens: [c], environment: lit });
    actor.createEmbeddedDocuments.mockRejectedValue(new Error("no"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await executeNpcSelfCandidate(combat, combatant, cand("c"))).toMatchObject({ performed: false });
    err.mockRestore();
    expect(actor.flagStore.corpselightMerge).toBeUndefined();
    expect(token.x).toBe(0);
    expect(c.hidden).toBe(false);
    expect(c.flag.claimedByCorpselightAt).toBeUndefined();
  });

  it("a failure after the merge (the move) removes the flag and the effect and puts the token back", async () => {
    const c = corpse("c", 100, rec(state.worldTime - 60));
    const { combat, combatant, actor, token } = corpselightScene({ tokens: [c], environment: lit });
    token.update.mockImplementationOnce(async () => { throw new Error("blocked"); });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await executeNpcSelfCandidate(combat, combatant, cand("c"))).toMatchObject({ performed: false });
    err.mockRestore();
    expect(actor.flagStore.corpselightMerge).toBeUndefined();
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["fx1"]);
    expect(c.hidden).toBe(false);
  });
});

describe("collapse at the defeat seam (#2301)", () => {
  const merged = (extra = {}) => ({ corpseTokenId: "c", effectKind: "fleshy", effectItemId: "fx1", claimedAt: 1, ...extra });

  it("a merged corpselight at 0 HP stays at 1 HP in wisp form: effect removed, flag cleared, corpse back, not defeated", async () => {
    const c = Object.assign(corpse("c", 100, rec(1)), { hidden: true });
    const { combatant, actor } = corpselightScene({ tokens: [c], merge: merged(), hp: 0 });
    await applyDefeatIfReducedToZero(combatant);
    expect(actor.system.attributes.hp.value).toBe(1);
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["fx1"]);
    expect(actor.flagStore.corpselightMerge).toBeUndefined();
    expect(c.update).toHaveBeenCalledWith({ hidden: false });
    expect(combatant.toggleDefeated).not.toHaveBeenCalled();
    expect(combatant.isDefeated).toBe(false);
  });

  it("a wisp-form corpselight at 0 HP is defeated as usual", async () => {
    const { combatant } = corpselightScene({ tokens: [], hp: 0 });
    await applyDefeatIfReducedToZero(combatant);
    expect(combatant.toggleDefeated).toHaveBeenCalled();
  });

  it("another creature at 0 HP is untouched by the collapse check", async () => {
    const { combatant, actor } = corpselightScene({ tokens: [], hp: 0, names: ["Claim Corpse"] });
    await applyDefeatIfReducedToZero(combatant);
    expect(actor.update).not.toHaveBeenCalled();
    expect(combatant.toggleDefeated).toHaveBeenCalled();
  });
});

describe("wisp form at the end of the turn (#2301)", () => {
  const rollTotal = (n) => { globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = n; return this; } async toMessage() {} }; };

  it("a wisp that started its turn in wisp form loses 1 HP on a failed flat DC 16 and nothing on a success", async () => {
    const ctx = corpselightScene({ tokens: [], hp: 10 });
    await markWispTurnStart(ctx.combatant);
    expect(ctx.actor.flagStore.wispAtTurnStart).toBe(true);
    rollTotal(15);
    expect(await wispEndOfTurn(ctx.combat, ctx.combatant, { applyDefeat: vi.fn() })).toMatch(/loses 1 HP/);
    expect(ctx.actor.system.attributes.hp.value).toBe(9);
    rollTotal(16);
    expect(await wispEndOfTurn(ctx.combat, ctx.combatant, { applyDefeat: vi.fn() })).toBeNull();
    expect(ctx.actor.system.attributes.hp.value).toBe(9);
  });

  it("is skipped for a corpselight that did not start in wisp form, that is merged now, or that is not a corpselight", async () => {
    rollTotal(1);
    const noStart = corpselightScene({ tokens: [], hp: 10 });
    expect(await wispEndOfTurn(noStart.combat, noStart.combatant, { applyDefeat: vi.fn() })).toBeNull();
    const claimed = corpselightScene({ tokens: [], hp: 10, merge: { corpseTokenId: "c", effectKind: "fleshy", effectItemId: "fx1", claimedAt: 1 } });
    claimed.actor.flagStore.wispAtTurnStart = true; // started as a wisp, claimed during the turn
    expect(await wispEndOfTurn(claimed.combat, claimed.combatant, { applyDefeat: vi.fn() })).toBeNull();
    expect(claimed.actor.system.attributes.hp.value).toBe(10);
    const other = corpselightScene({ tokens: [], hp: 10, names: ["Claim Corpse"] });
    other.actor.flagStore.wispAtTurnStart = true;
    expect(await wispEndOfTurn(other.combat, other.combatant, { applyDefeat: vi.fn() })).toBeNull();
  });

  it("markWispTurnStart records false for a merged corpselight", async () => {
    const ctx = corpselightScene({ tokens: [], merge: { corpseTokenId: "c", effectKind: "fleshy", effectItemId: "fx1", claimedAt: 1 } });
    await markWispTurnStart(ctx.combatant);
    expect(ctx.actor.flagStore.wispAtTurnStart).toBe(false);
  });

  it("at 1 HP the loss reaches 0 and the defeat runs (a wisp is destroyed)", async () => {
    rollTotal(2);
    const ctx = corpselightScene({ tokens: [], hp: 1 });
    ctx.actor.flagStore.wispAtTurnStart = true;
    const applyDefeat = vi.fn();
    await wispEndOfTurn(ctx.combat, ctx.combatant, { applyDefeat });
    expect(ctx.actor.system.attributes.hp.value).toBe(0);
    expect(applyDefeat).toHaveBeenCalledWith(ctx.combatant);
  });
});

describe("a hidden claimed corpse is never swept while merged (#2301)", () => {
  const lootActor = { id: "loot1", type: "loot", items: [], inventory: { coins: { pp: 0, gp: 0, sp: 0, cp: 0 } } };
  const corpseDoc = (record) => ({ id: "c", actor: lootActor, getFlag: (m, k) => (m === MODULE && k === "corpse" ? record : undefined) });
  const living = (merge) => ({ id: "tk", uuid: "Scene.s.Token.tk", actor: { uuid: "Actor.cl", items: [], getFlag: (m, k) => (m === MODULE && k === "corpselightMerge" ? merge : undefined) } });

  it("is not removable while a corpselight's merge references it, and is once the merge is gone", () => {
    const record = rec(1, { claimedByCorpselightAt: 1 });
    const merge = { corpseTokenId: "c", effectKind: "fleshy", effectItemId: "fx1", claimedAt: 1 };
    expect(isRemovableCorpse(corpseDoc(record), [living(merge)], 100000)).toBe(false);
    expect(isRemovableCorpse(corpseDoc(record), [living(undefined)], 100000)).toBe(true);
    expect(isRemovableCorpse(corpseDoc(record), [living({ ...merge, corpseTokenId: "other" })], 100000)).toBe(true);
  });
});

describe("the wisp-form restriction is wired into the candidate list (#2301)", () => {
  it("dungeon-combat.mjs wraps the final candidate list in dropWispRestricted with the combatant's actor", () => {
    const src = readCombatSource();
    // #2127: the mist-escape restriction wraps it, outermost.
    expect(src).toMatch(/const candidates = mistEscapeCandidates\(dropWispRestricted\(bondedCandidateFilter\(/);
    expect(src).toMatch(/combat\.scene\), combatant\.actor\), combat, combatant\); \/\/ #2127/);
  });
  it("module.mjs runs the wisp bookkeeping on the turn hooks", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/Hooks\.on\("pf2e\.startTurn", function corpselightStartTurn[\s\S]*markWispTurnStart\(combatant\)/);
    expect(src).toMatch(/wispEndOfTurn\(encounter \?\? combatant\?\.combat, combatant, \{ applyDefeat: applyDefeatIfReducedToZero \}\)/);
  });
});
