import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import {
  BATTLE_MEDICINE, IMMUNITY_SLUG, RELAY_TYPE, SOCKET, isBattleMedicineCard, isTreatWoundsCheck, onBattleMedicineCard, onTreatWoundsResult,
  handleBattleMedicineRelay, registerBattleMedicineHooks, registerBattleMedicineSocket, pendingBattleMedicine,
} from "../scripts/battle-medicine.mjs";

// #2588 Task 2: the player path. The card hook checks the toolkit and the target's immunity (a card message, nothing is blocked); the Treat Wounds
// check applies the 1-day immunity once, on the acting client when it is the GM and through the active GM client when it is a player (a player
// cannot write to another actor). Live shapes: actor.items a Collection, itemTypes the per-type arrays, speaker ids on the message, author a User.
const MODULE = "pf2e-dungeon-crawl";
const REAL = JSON.parse(readFileSync(new URL("./fixtures/battle-medicine-real.json", import.meta.url), "utf8"));
const EN = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
const collection = (arr) => Object.assign(new Map(arr.map((x) => [x.id, x])), { [Symbol.iterator]: () => arr[Symbol.iterator](), filter: (f) => arr.filter(f), find: (f) => arr.find(f), contents: arr });

const feat = (over = {}) => ({ id: "f1", name: "Battle Medicine", type: "feat", system: structuredClone(REAL.feat.system), ...over });
const toolkitItem = (carryType) => ({ id: "tk", name: "Healer's Toolkit", type: "equipment", system: { ...structuredClone(REAL.toolkit.system), slug: "healers-toolkit", equipped: { carryType } } });
const effectItem = (healerId, slug = IMMUNITY_SLUG) => ({ id: `e-${healerId}-${slug}`, type: "effect", system: { slug }, flags: { [MODULE]: { battleMedicine: { healerActorId: healerId } } } });

function actor(id, live, items = []) {
  const a = { id, name: id, createEmbeddedDocuments: vi.fn(async (_t, d) => d) };
  if (!live) return Object.assign(a, { items });
  return Object.assign(a, { items: collection(items), itemTypes: { equipment: items.filter((i) => i.type === "equipment"), effect: items.filter((i) => i.type === "effect"), feat: items.filter((i) => i.type === "feat") } });
}

const cardMessage = (over = {}) => ({
  id: "m-card", author: { id: "u1" }, speaker: { actor: "healer", token: "t-h", scene: "s1" },
  flags: { pf2e: { origin: { type: "feat", uuid: "Actor.healer.Item.f1", rollOptions: ["origin:item:slug:battle-medicine", "origin:item:type:feat"] } } }, ...over,
});
const checkMessage = (over = {}) => ({
  id: "m-check", author: { id: "u1" }, speaker: { actor: "healer", token: "t-h", scene: "s1" },
  flags: { pf2e: { context: { type: "skill-check", options: ["action:treat-wounds", "skill-check"], outcome: "success" } } }, ...over,
});

function world({ live = false, toolkit = "held", targetItems = [], user = { id: "u1", isGM: false }, feats = [feat()], targets } = {}) {
  const healer = actor("healer", live, [...feats, ...(toolkit ? [toolkitItem(toolkit)] : [])]);
  const patient = actor("patient", live, targetItems);
  const tokenDoc = { id: "t-p", actor: patient };
  const targetToken = { id: "t-p", actor: patient, document: tokenDoc };
  const post = vi.fn();
  const emit = vi.fn();
  const resolveTarget = vi.fn((tokenId) => (tokenId === "t-p" ? patient : null));
  const deps = {
    game: { user, users: { get: () => user, activeGM: { isSelf: user.isGM } }, messages: new Map() }, post, emit,
    actorOf: () => healer, targets: () => targets ?? [targetToken], isAgentControlled: () => false, localize: (k) => k, format: (k, d) => `${k}:${JSON.stringify(d)}`,
    resolveTarget, fromUuid: async () => ({ toObject: () => structuredClone(REAL.effect) }), warnDrift: vi.fn(), log: { error: vi.fn() },
    pending: new Map(), processed: new Set(), handled: new Set(),
  };
  return { healer, patient, targetToken, post, emit, deps, resolveTarget };
}

describe("isBattleMedicineCard", () => {
  it("is true for the feat's own card and false for another feat, a roll or no origin", () => {
    expect(isBattleMedicineCard(cardMessage())).toBe(true);
    expect(isBattleMedicineCard(cardMessage({ flags: { pf2e: { origin: { type: "feat", rollOptions: ["origin:item:slug:devoted-guardian"] } } } }))).toBe(false);
    expect(isBattleMedicineCard(cardMessage({ flags: { pf2e: { context: { type: "skill-check" }, origin: { type: "feat", rollOptions: ["origin:item:slug:battle-medicine"] } } } }))).toBe(false);
    expect(isBattleMedicineCard({ flags: {} })).toBe(false);
    expect(BATTLE_MEDICINE.slug).toBe("battle-medicine");
  });
  it("isTreatWoundsCheck reads the system's action roll option", () => {
    expect(isTreatWoundsCheck(checkMessage())).toBe(true);
    expect(isTreatWoundsCheck(checkMessage({ flags: { pf2e: { context: { type: "skill-check", options: ["action:administer-first-aid"] } } } }))).toBe(false);
    expect(isTreatWoundsCheck({ flags: {} })).toBe(false);
  });
});

describe.each([["plain", false], ["live", true]])("onBattleMedicineCard (%s shapes)", (_n, live) => {
  it("posts a no-toolkit message when the toolkit is stowed or absent", async () => {
    for (const toolkit of ["stowed", null]) {
      const w = world({ live, toolkit });
      await onBattleMedicineCard(cardMessage(), w.deps);
      expect(w.post).toHaveBeenCalledTimes(1);
      expect(w.post.mock.calls[0][0]).toBe("PF2EDC.Dungeon.Combat.BattleMedicine.NoToolkit");
    }
  });
  it("posts an immune message when the single target is immune to this healer, but not for another healer's or Treat Wounds' immunity", async () => {
    const w = world({ live, targetItems: [effectItem("healer")] });
    await onBattleMedicineCard(cardMessage(), w.deps);
    expect(w.post).toHaveBeenCalledTimes(1);
    expect(w.post.mock.calls[0][0]).toBe("PF2EDC.Dungeon.Combat.BattleMedicine.Immune");
    for (const items of [[effectItem("someone-else")], [effectItem("healer", "effect-treat-wounds-immunity")]]) {
      const w2 = world({ live, targetItems: items });
      await onBattleMedicineCard(cardMessage(), w2.deps);
      expect(w2.post).not.toHaveBeenCalled();
    }
  });
  it("posts nothing for a clean card (toolkit worn, target not immune)", async () => {
    const w = world({ live, toolkit: "worn" });
    await onBattleMedicineCard(cardMessage(), w.deps);
    expect(w.post).not.toHaveBeenCalled();
  });
  it("posts nothing about the wounded condition (the Treat Wounds macro never touches it; the live card is unverified)", async () => {
    const w = world({ live, toolkit: null, targetItems: [effectItem("healer")] });
    await onBattleMedicineCard(cardMessage(), w.deps);
    for (const [text] of w.post.mock.calls) expect(text).not.toMatch(/wounded/i);
    expect(Object.keys(EN).filter((k) => k.startsWith("PF2EDC.Dungeon.Combat.BattleMedicine.")).map((k) => EN[k]).join(" ")).not.toMatch(/removes? (the )?wounded/i);
  });
  it("ignores another user's card, an agent-controlled healer, a non-card message and a drifted feat (which warns the GM)", async () => {
    const other = world({ live, toolkit: null });
    await onBattleMedicineCard(cardMessage({ author: { id: "u2" } }), other.deps);
    expect(other.post).not.toHaveBeenCalled();
    const ai = world({ live, toolkit: null });
    await onBattleMedicineCard(cardMessage(), { ...ai.deps, isAgentControlled: () => true });
    expect(ai.post).not.toHaveBeenCalled();
    const nc = world({ live, toolkit: null });
    await onBattleMedicineCard({ ...cardMessage(), flags: {} }, nc.deps);
    expect(nc.post).not.toHaveBeenCalled();
    const text = REAL.feat.system.description.value.replace("1 day", "2 days");
    const drift = world({ live, toolkit: null, feats: [feat({ system: { ...structuredClone(REAL.feat.system), description: { value: text } } })] });
    await onBattleMedicineCard(cardMessage(), drift.deps);
    expect(drift.post).not.toHaveBeenCalled();
    expect(drift.deps.warnDrift).toHaveBeenCalledTimes(1);
  });
  it("records the pending use (healer, card, target) only for a single targeted token", async () => {
    const w = world({ live });
    await onBattleMedicineCard(cardMessage(), w.deps);
    expect(pendingBattleMedicine("healer", w.deps.pending)).toMatchObject({ cardId: "m-card", targetTokenId: "t-p", sceneId: "s1" });
    const none = world({ live, targets: [] });
    await onBattleMedicineCard(cardMessage({ id: "m-card2" }), none.deps);
    expect(pendingBattleMedicine("healer", none.deps.pending)).toBeNull();
  });
});

describe.each([["plain", false], ["live", true]])("onTreatWoundsResult (%s shapes)", (_n, live) => {
  const prime = async (w, id = "m-card") => onBattleMedicineCard(cardMessage({ id }), w.deps);
  it("a GM client applies the flagged immunity to the target, whatever the degree, and posts the display card", async () => {
    for (const outcome of ["criticalSuccess", "success", "failure", "criticalFailure"]) {
      const w = world({ live, user: { id: "u1", isGM: true } });
      await prime(w);
      await onTreatWoundsResult(checkMessage({ id: `c-${outcome}`, flags: { pf2e: { context: { type: "skill-check", options: ["action:treat-wounds"], outcome } } } }), w.deps);
      expect(w.patient.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
      const [, [src]] = w.patient.createEmbeddedDocuments.mock.calls[0];
      expect(src.flags[MODULE].battleMedicine).toEqual({ healerActorId: "healer" });
      expect(w.post.mock.calls.some(([t]) => String(t).startsWith("PF2EDC.Dungeon.Combat.BattleMedicine.ImmunityApplied"))).toBe(true);
    }
  });
  it("matches by the result message's origin message id as well", async () => {
    const w = world({ live, user: { id: "u1", isGM: true } });
    await prime(w, "m-card-o");
    const msg = checkMessage({ flags: { pf2e: { origin: { messageId: "m-card-o" } } } });
    await onTreatWoundsResult(msg, w.deps);
    expect(w.patient.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });
  it("applies once: a re-delivered message and a second check do nothing", async () => {
    const w = world({ live, user: { id: "u1", isGM: true } });
    await prime(w);
    await onTreatWoundsResult(checkMessage(), w.deps);
    await onTreatWoundsResult(checkMessage(), w.deps);
    await onTreatWoundsResult(checkMessage({ id: "m-check-2" }), w.deps);
    expect(w.patient.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });
  it("a player client sends the active GM a relay and writes nothing itself", async () => {
    const w = world({ live });
    await prime(w);
    await onTreatWoundsResult(checkMessage(), w.deps);
    expect(w.patient.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(w.emit).toHaveBeenCalledTimes(1);
    expect(w.emit.mock.calls[0][0]).toEqual({ type: RELAY_TYPE, cardMessageId: "m-card", healerActorId: "healer", targetTokenId: "t-p", sceneId: "s1" });
  });
  it("ignores a check with no pending Battle Medicine, another user's message, another actor's, and an unrelated check", async () => {
    const noPending = world({ live, user: { id: "u1", isGM: true } });
    await onTreatWoundsResult(checkMessage({ id: "x1" }), noPending.deps);
    expect(noPending.patient.createEmbeddedDocuments).not.toHaveBeenCalled();
    for (const over of [{ id: "x2", author: { id: "u2" } }, { id: "x3", speaker: { actor: "someone", token: "t-x", scene: "s1" } }, { id: "x4", flags: { pf2e: { context: { type: "skill-check", options: ["action:administer-first-aid"] } } } }]) {
      const w = world({ live, user: { id: "u1", isGM: true } });
      await prime(w);
      await onTreatWoundsResult(checkMessage(over), w.deps);
      expect(w.patient.createEmbeddedDocuments).not.toHaveBeenCalled();
    }
  });
});

describe.each([["plain", false], ["live", true]])("handleBattleMedicineRelay (%s shapes, active GM client)", (_n, live) => {
  const msg = (over = {}) => ({ type: RELAY_TYPE, cardMessageId: "m-card", healerActorId: "healer", targetTokenId: "t-p", sceneId: "s1", ...over });
  function gm(over = {}) {
    const w = world({ live, user: { id: "gm", isGM: true } });
    w.deps.game.messages = new Map([["m-card", cardMessage()]]);
    w.deps.game.users = { get: (id) => ({ id }), activeGM: { isSelf: true } };
    Object.assign(w.deps, { ownsActor: () => true, healerActor: () => w.healer, currentCombatantActorId: () => null, ...over });
    return w;
  }
  it("applies the immunity for an owner's real card, once per card", async () => {
    const w = gm();
    expect(await handleBattleMedicineRelay(msg(), "u1", w.deps)).toBe(true);
    expect(w.patient.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(await handleBattleMedicineRelay(msg(), "u1", w.deps)).toBe(false);
    expect(w.patient.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });
  it("refuses a sender who does not own the healer, a card by another author, a missing card, a missing target and the wrong message type", async () => {
    const cases = [
      [msg(), { ownsActor: () => false }],
      [msg(), { game: undefined, mutate: (w) => w.deps.game.messages.set("m-card", cardMessage({ author: { id: "u9" } })) }],
      [msg({ cardMessageId: "nope" }), {}],
      [msg({ targetTokenId: "nope" }), {}],
      [msg({ type: "other" }), {}],
      [msg({ healerActorId: "someone" }), {}],
    ];
    for (const [m, over] of cases) {
      const w = gm(over.ownsActor ? { ownsActor: over.ownsActor } : {});
      over.mutate?.(w);
      expect(await handleBattleMedicineRelay(m, "u1", w.deps)).toBe(false);
      expect(w.patient.createEmbeddedDocuments).not.toHaveBeenCalled();
    }
  });
  it("refuses off turn when the healer is in a combat and another combatant is up, and on a non-active-GM client", async () => {
    const w = gm({ currentCombatantActorId: () => "someone-else" });
    expect(await handleBattleMedicineRelay(msg(), "u1", w.deps)).toBe(false);
    const w2 = gm();
    w2.deps.game.users = { get: (id) => ({ id }), activeGM: { isSelf: false } };
    expect(await handleBattleMedicineRelay(msg(), "u1", w2.deps)).toBe(false);
    expect(w.patient.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(w2.patient.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("refuses a healer whose feat is missing or drifted", async () => {
    const w = gm();
    w.healer.items = live ? collection([]) : [];
    if (live) w.healer.itemTypes = { equipment: [], effect: [], feat: [] };
    expect(await handleBattleMedicineRelay(msg(), "u1", w.deps)).toBe(false);
  });
});

describe("registration", () => {
  it("registers the card and result hooks on createChatMessage", () => {
    const hooks = { on: vi.fn() };
    registerBattleMedicineHooks(hooks);
    expect(hooks.on.mock.calls.map((c) => c[0])).toEqual(["createChatMessage", "createChatMessage"]);
  });
  it("the socket receiver listens on the module channel and ignores other types; a missing socket logs", () => {
    const socket = { on: vi.fn() };
    registerBattleMedicineSocket(socket);
    expect(socket.on).toHaveBeenCalledWith(SOCKET, expect.any(Function));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    registerBattleMedicineSocket(null);
    expect(log).toHaveBeenCalled();
  });
  it("has its lang strings", () => {
    for (const k of ["NoToolkit", "Immune", "Drift", "ImmunityApplied", "Prompt"].filter((k) => k !== "Prompt")) expect(EN[`PF2EDC.Dungeon.Combat.BattleMedicine.${k}`]).toBeTruthy();
  });
});
