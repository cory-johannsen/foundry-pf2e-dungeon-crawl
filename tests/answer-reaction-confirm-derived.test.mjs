import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { answerReactionConfirm, handleSaveRollForReactions, getReactionUsed } from "../scripts/dungeon-combat.mjs";
import { reactionItemsFor, resolveReactionDef } from "../scripts/npc-reactions.mjs";
import { checkPf2eDataDir, resolvePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #1031 follow-up: the GM's answer to a confirm card for an ACTOR-DERIVED reaction (Leshy Superstition) must
// re-resolve the def from the reactor's own items; the static registry never holds `character-derived-<id>`.
// Live shape (pf2e 8.7.2 prepared actor): `actor.items` is a Collection (iterable of values), items carry `id`, `slug`.
const MID = "pf2e-dungeon-crawl";
const samples = JSON.parse(readFileSync(new URL("./fixtures/character-reaction-samples.json", import.meta.url), "utf8"));
const { packsDir } = resolvePf2eDataDir();
const havePack = checkPf2eDataDir().ok;
const packLeshy = () => JSON.parse(readFileSync(`${packsDir}/feats/ancestry/leshy/level-1/leshy-superstition.json`, "utf8"));

class Coll extends Map {
  constructor(list) { super(list.map((c) => [c.id, c])); }
  [Symbol.iterator]() { return this.values(); }
  get contents() { return Array.from(this.values()); }
}
const liveFeat = (src, id) => ({ ...src, id, slug: "leshy-superstition", updates: [], update: async () => {} });
const fixtureLeshy = (id) => liveFeat({ name: samples.leshySuperstition.name, type: samples.leshySuperstition.type, system: samples.leshySuperstition.system }, id);
const realLeshy = (id) => liveFeat({ name: packLeshy().name, type: "feat", system: packLeshy().system }, id);

let settings, ChatCalls, messageCounter = 0, combatCounter = 0;
function installStubs() {
  ChatCalls = [];
  settings = { movementStepDelayMs: 0, agentServiceUrl: "", agentServiceApiKey: "", dungeonRuns: {} }; // a human GM is present
  globalThis.foundry = { utils: { randomID: () => `rid${++messageCounter}` } };
  globalThis.ChatMessage = {
    create: async (d) => (ChatCalls.push(d), { id: `chat${ChatCalls.length}`, ...d }),
    getWhisperRecipients: () => [{ id: "gm1" }],
  };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k },
    messages: { contents: [], get(id) { return this.contents.find((m) => m.id === id) ?? null; } },
    combats: { contents: [], get(id) { return this.contents.find((c) => c.id === id) ?? null; } },
    settings: { get: (_m, key) => settings[key] },
  };
}
const d20 = (face) => ({ dice: [{ faces: 20, results: [{ result: face, active: true }] }] });
function pc(items, asCollection) {
  const flags = { agentControlled: true };
  const list = asCollection ? new Coll(items) : items;
  const actor = { id: "pc-actor", type: "character", items: list, itemTypes: { effect: [] }, system: { attributes: { hp: { value: 30 } } } };
  return { id: "pc", name: "zz Leshy", tokenId: "pc-t", isDefeated: false, token: { id: "pc-t", x: 0, y: 0, width: 1, height: 1, disposition: 1 }, getFlag: (_m, k) => flags[k], actor };
}
function makeCombat(cs) {
  const flags = { dungeonSlot: 1 };
  const combat = {
    id: `combat${++combatCounter}`, round: 1, turn: 0, started: true,
    combatants: Object.assign([...cs], { get: (id) => cs.find((c) => c.id === id) }),
    combatant: null, scene: { id: "scene1", grid: { size: 100, distance: 5 }, tokens: [] },
    getFlag: (_m, k) => flags[k], setFlag: async (_m, k, v) => { flags[k] = v; }, flags,
  };
  for (const c of cs) c.combat = combat;
  game.combats.contents.push(combat);
  return combat;
}
/** A failed Will save (14 vs DC 15, arcane spell): Leshy Superstition's +1 turns it into a success. */
function saveMessage() {
  const m = {
    id: `sysmsg${++messageCounter}`, speaker: { token: "pc-t" },
    flags: { pf2e: { context: { type: "saving-throw", outcome: "failure", dc: { value: 15 }, domains: ["will", "saving-throw"], options: ["arcane"] } } },
    rolls: [{ total: 14, ...d20(8) }], updates: [], update: async (u) => m.updates.push(u),
  };
  game.messages.contents.push(m);
  return m;
}
const cardMessage = () => {
  const m = { content: 'x<div class="pf2edc-reaction-confirm"><button>Use</button></div>', updates: [], update: async (u) => { m.updates.push(u); Object.assign(m, u.content ? { content: u.content } : {}); } };
  return m;
};
const pending = (combat) => Object.values(combat.flags.pendingReactions ?? {});
const wired = [["Collection of the fixture feat", () => fixtureLeshy("62V9iCqO95QYTbdv"), true], ["plain array of the fixture feat", () => fixtureLeshy("62V9iCqO95QYTbdv"), false]];
if (havePack) wired.push(["Collection of the real pf2e 8.7.2 pack feat", () => realLeshy("62V9iCqO95QYTbdv"), true]);

beforeEach(installStubs);

describe.each(wired)("answerReactionConfirm on a Leshy Superstition card: %s", (_n, make, asCollection) => {
  async function post() {
    const reactor = pc([make()], asCollection);
    const combat = makeCombat([reactor]);
    const message = saveMessage();
    await handleSaveRollForReactions(message);
    const card = ChatCalls.find((c) => c.flags?.[MID]?.reactionConfirm);
    expect(card).toBeTruthy();
    const { combatId, confirmId } = card.flags[MID].reactionConfirm;
    expect(pending(combat)[0].defId).toBe("character-derived-62V9iCqO95QYTbdv");
    return { reactor, combat, message, combatId, confirmId };
  }

  it("Use applies the +1: the save becomes a success, the reaction is spent, the card says used", async () => {
    const { reactor, combat, message, combatId, confirmId } = await post();
    const card = cardMessage();
    expect(await answerReactionConfirm(combatId, confirmId, true, { cardMessage: card })).toBe("used");
    expect(pending(combat)[0].status).toBe("used");
    expect(getReactionUsed(combat, reactor.id, 1)).toBeTruthy();
    expect(message.updates[0]).toMatchObject({ [`flags.${MID}.reactionAdjustedOutcome`]: "success", [`flags.${MID}.reactionOriginalOutcome`]: "failure" });
    expect(card.content).toContain("Leshy Superstition used.");
    expect(ChatCalls.some((c) => String(c.content).includes("SaveReactionChat"))).toBe(true);
  });

  it("No reaction still declines and applies nothing", async () => {
    const { reactor, combat, message, combatId, confirmId } = await post();
    const card = cardMessage();
    expect(await answerReactionConfirm(combatId, confirmId, false, { cardMessage: card })).toBe("declined");
    expect(pending(combat)[0].status).toBe("declined");
    expect(getReactionUsed(combat, reactor.id, 1)).toBeFalsy();
    expect(message.updates).toEqual([]);
    expect(card.content).toContain("declined by the GM");
  });

  it("No reaction on a defId that matches nothing is still the GM's own decline", async () => {
    const { combat, combatId, confirmId } = await post();
    await combat.setFlag(MID, "pendingReactions", { [confirmId]: { ...combat.flags.pendingReactions[confirmId], defId: "character-derived-nope" } });
    const card = cardMessage();
    expect(await answerReactionConfirm(combatId, confirmId, false, { cardMessage: card })).toBe("declined");
    expect(card.content).toContain("declined by the GM");
  });

  it("an item deleted between the card and the click declines with a reason that is not 'declined by the GM'", async () => {
    const { reactor, combat, combatId, confirmId } = await post();
    reactor.actor.items = asCollection ? new Coll([]) : [];
    const card = cardMessage();
    expect(await answerReactionConfirm(combatId, confirmId, true, { cardMessage: card })).toBe("declined");
    expect(pending(combat)[0].status).toBe("declined");
    expect(getReactionUsed(combat, reactor.id, 1)).toBeFalsy();
    expect(card.content).toMatch(/no longer available/);
    expect(card.content).not.toContain("declined by the GM");
  });

  it("a defId that matches nothing (static or derived) declines with the same non-misleading reason", async () => {
    const { combat, combatId, confirmId } = await post();
    await combat.setFlag(MID, "pendingReactions", { [confirmId]: { ...combat.flags.pendingReactions[confirmId], defId: "character-derived-nope" } });
    const card = cardMessage();
    expect(await answerReactionConfirm(combatId, confirmId, true, { cardMessage: card })).toBe("declined");
    expect(card.content).toMatch(/no longer available/);
  });
});

describe("resolveReactionDef", () => {
  it("returns a static registry def without needing an actor", () => {
    expect(resolveReactionDef("shield-block", null)?.id).toBe("shield-block");
    expect(resolveReactionDef("shield-block", pc([], true).actor)?.id).toBe("shield-block"); // the registry wins even when the actor lacks the item
  });
  it("finds a character-derived def and a #961 derived-<id> NPC def on the reactor's own items", () => {
    const leshy = fixtureLeshy("l1");
    expect(resolveReactionDef("character-derived-l1", pc([leshy], true).actor)).toMatchObject({ id: "character-derived-l1", kind: "saveBonus", label: "Leshy Superstition" });
    const tail = {
      id: "t1", type: "action", name: "Tail Lash",
      system: { actionType: { value: "reaction" }, description: { value: "<p><strong>Trigger</strong> A creature within reach of the dragon's tail takes an action to Strike or attempt a skill check</p>\n<hr />\n<p><strong>Effect</strong> The dragon Strikes with its tail at the triggering creature at a -2 penalty. If it hits, the creature takes a -2 circumstance penalty to the triggering roll.</p>" } },
    };
    const npc = { id: "n", type: "npc", items: new Coll([tail]) };
    expect(reactionItemsFor(npc).map((r) => r.def.id)).toEqual(["derived-t1"]);
    expect(resolveReactionDef("derived-t1", npc)).toMatchObject({ id: "derived-t1", derived: true, label: "Tail Lash" });
  });
  it("is null for an unknown id, a missing actor, or an actor without the item", () => {
    expect(resolveReactionDef("character-derived-zz", pc([fixtureLeshy("l1")], true).actor)).toBeNull();
    expect(resolveReactionDef("character-derived-l1", null)).toBeNull();
    expect(resolveReactionDef("character-derived-l1", pc([], true).actor)).toBeNull();
  });
});

describe("GM-less (automatic) path for the same feat", () => {
  it("handleSaveRollForReactions applies Leshy Superstition with no card: the defs come from the options, not a stored id", async () => {
    settings.dungeonRuns = { scene1: { hostUserId: "p1" } };
    const reactor = pc([fixtureLeshy("l1")], true);
    const combat = makeCombat([reactor]);
    const message = saveMessage();
    await handleSaveRollForReactions(message);
    expect(ChatCalls.some((c) => c.flags?.[MID]?.reactionConfirm)).toBe(false);
    expect(getReactionUsed(combat, reactor.id, 1)).toBeTruthy();
    expect(message.updates[0]).toMatchObject({ [`flags.${MID}.reactionAdjustedOutcome`]: "success" });
  });
});
