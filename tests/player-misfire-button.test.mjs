// #2734: the "Firearm misfired" button on a player Gunslinger's firearm Strike card. Message flags have the pf2e 8.7.2
// live shape (flags.pf2e.context {type, actor id, token id, options Array, outcome}, flags.pf2e.origin {actor, uuid, type,
// rollOptions}, speaker {scene, token, actor}); the Gunslinger is an UNLINKED character (token id differs from actor id,
// synthetic actor) holding the REAL Instant Backup feat item (same text hash) and real compendium weapons (liveWeapon:
// nested system.equipped, module flags through getFlag/setFlag). A wiring group runs the REAL applyMisfire and the
// REAL resolveReactions, so the reaction must be offered by applyMisfire itself, exactly once.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { registerMisfireSocket, shouldOfferMisfireButton, bindMisfireButton, onMisfireClick, sendMisfireRequest, handleMisfireRelay, MISFIRE_BUTTON_ATTR } from "../scripts/player-misfire-button.mjs";
import { applyMisfire, markReactionUsed } from "../scripts/combat-leaves.mjs";
import { resolveReactions } from "../scripts/combat-leaves-3.mjs";
import { installInstantBackup, offerInstantBackup } from "../scripts/instant-backup.mjs";
import { isJammed, setMisfireRule } from "../scripts/firearm-state.mjs";
import { installGlobals, liveWeapon } from "./helpers/firearm-fixture.mjs";

const FEAT = JSON.parse(readFileSync(new URL("./fixtures/instant-backup-real.json", import.meta.url), "utf8")).feat;
const MODULE = "pf2e-dungeon-crawl";

/** A Collection-like items list (live: a Collection with get/find, iterable). */
function collection(list) {
  return { get: (id) => list.find((i) => i.id === id), find: (fn) => list.find(fn), [Symbol.iterator]: () => list[Symbol.iterator](), contents: list };
}
function swappable(slug, over = {}) {
  const w = liveWeapon(slug, over);
  w.update = vi.fn(async (changes) => {
    for (const [key, value] of Object.entries(changes)) if (key.startsWith("system.equipped.")) w.system.equipped = { ...w.system.equipped, [key.split(".")[2]]: value };
  });
  return w;
}
const carried = (slug, over = {}) => swappable(slug, { carryType: "worn", handsHeld: 0, ...over });
const featItem = () => ({ id: "feat1", name: FEAT.name, type: "feat", system: structuredClone(FEAT.system) });

/** An unlinked Gunslinger combatant (token t1, synthetic actor a1). */
function gunslinger({ weapons, feat = true, type = "character" } = {}) {
  const items = [...weapons, ...(feat ? [featItem()] : [])];
  return {
    id: "cb1", name: "Gunslinger", tokenId: "t1", isDefeated: false, token: { id: "t1" },
    getFlag: (_m, k) => (k === "agentControlled" ? false : undefined),
    actor: { id: "a1", uuid: "Scene.s1.Token.t1.Actor.a1", type, items: collection(items), itemTypes: { weapon: weapons } },
  };
}
/** A live-shaped attack-roll ChatMessage for `weapon` rolled by the actor of token t1. */
function strikeMessage(weapon, { actorId = "a1", tokenId = "t1", flags = {} } = {}) {
  const store = { ...flags };
  return {
    id: "m1",
    speaker: { scene: "s1", token: tokenId, actor: actorId },
    flags: {
      pf2e: {
        context: { type: "attack-roll", sourceType: "attack", actor: actorId, token: tokenId, domains: ["attack"], options: ["action:strike", "item:group:firearm", "item:ranged"], outcome: "failure" },
        origin: { actor: `Scene.s1.Token.${tokenId}.Actor.${actorId}`, uuid: `Scene.s1.Token.${tokenId}.Actor.${actorId}.Item.${weapon.id}`, type: "weapon", rollOptions: ["origin:item:group:firearm"] },
      },
      ...(store[MODULE] ? { [MODULE]: store[MODULE] } : {}),
    },
    getFlag(_m, k) { return this.flags[MODULE]?.[k]; },
    setFlag: vi.fn(async function (_m, k, v) { this.flags = { ...this.flags, [MODULE]: { ...this.flags[MODULE], [k]: v } }; }),
  };
}

let combat, marks, cb, pistol, sword;
function world(opts = {}) {
  pistol = swappable("flintlock-pistol", opts.pistol);
  sword = carried("longsword");
  const weapons = opts.noBackup ? [pistol] : [pistol, sword];
  cb = gunslinger({ weapons, ...opts.gs });
  combat = { id: "c", round: 2, getFlag: () => ({}), combatants: collection([cb]) };
  combat.combatants.contents = [cb];
}
const deps = (over = {}) => ({
  getCombat: () => combat,
  isGm: () => false,
  canUse: () => true,
  applyMisfire: vi.fn(async () => ({ text: "jam" })),
  getReactionUsed: (_c, id, round) => marks.some((m) => m[0] === id && m[1] === round),
  say: vi.fn(async () => {}),
  ...over,
});

beforeEach(() => { installGlobals(); marks = []; world(); });
afterEach(() => { setMisfireRule(null); installInstantBackup(null); vi.restoreAllMocks(); });

describe("shouldOfferMisfireButton", () => {
  it("shows on a firearm Strike card of a character holding the Instant Backup feat", () => {
    expect(shouldOfferMisfireButton(strikeMessage(pistol), deps())).toBe(true);
  });
  it("does not show on a melee Strike card (a held sword)", () => {
    const melee = swappable("longsword");
    cb.actor.items = collection([pistol, melee, featItem()]);
    expect(shouldOfferMisfireButton(strikeMessage(melee), deps())).toBe(false);
  });
  it("does not show on a crossbow card (not a firearm: it cannot misfire)", () => {
    const xbow = swappable("crossbow", { rounds: 1 });
    cb.actor.items = collection([pistol, xbow, featItem()]);
    expect(shouldOfferMisfireButton(strikeMessage(xbow), deps())).toBe(false);
  });
  it("does not show without the feat", () => {
    world({ gs: { feat: false } });
    expect(shouldOfferMisfireButton(strikeMessage(pistol), deps())).toBe(false);
  });
  it("does not show with a feat whose text drifted (not the reviewed Instant Backup)", () => {
    const drifted = featItem();
    drifted.system.description.value += "<p>x</p>";
    cb.actor.items = collection([pistol, sword, drifted]);
    expect(shouldOfferMisfireButton(strikeMessage(pistol), deps())).toBe(false);
  });
  it("does not show on another creature's card (an NPC with a firearm, or a card whose token is in no combat)", () => {
    world({ gs: { type: "npc" } });
    expect(shouldOfferMisfireButton(strikeMessage(pistol), deps())).toBe(false);
    world();
    expect(shouldOfferMisfireButton(strikeMessage(pistol, { tokenId: "other" }), deps())).toBe(false);
  });
  it("does not show when the firearm is not held, outside a module combat, or on a non-attack message", () => {
    pistol.system.equipped = { carryType: "worn", handsHeld: 0 };
    expect(shouldOfferMisfireButton(strikeMessage(pistol), deps())).toBe(false);
    world();
    expect(shouldOfferMisfireButton(strikeMessage(pistol), deps({ getCombat: () => null }))).toBe(false);
    const dmg = strikeMessage(pistol);
    dmg.flags.pf2e.context.type = "damage-roll";
    expect(shouldOfferMisfireButton(dmg, deps())).toBe(false);
  });
  it("a non-owner, non-GM viewer does not get it; the GM does", () => {
    expect(shouldOfferMisfireButton(strikeMessage(pistol), deps({ canUse: () => false }))).toBe(false);
    expect(shouldOfferMisfireButton(strikeMessage(pistol), deps({ canUse: () => true, isGm: () => true }))).toBe(true);
  });
});

describe("onMisfireClick (leaf behaviour, applyMisfire injected)", () => {
  it("calls applyMisfire exactly once with (combat, combatant, weapon), never offerInstantBackup itself, and marks the card used", async () => {
    const d = deps();
    const msg = strikeMessage(pistol);
    const out = await onMisfireClick(msg, d);
    expect(out).toMatchObject({ done: true });
    expect(d.applyMisfire).toHaveBeenCalledTimes(1);
    expect(d.applyMisfire).toHaveBeenCalledWith(combat, cb, pistol);
    expect(msg.getFlag(MODULE, "misfireDeclared")).toBe(true);
    expect(d.say).toHaveBeenCalledWith(expect.stringContaining("jam"), expect.anything());
  });
  it("a second click does nothing", async () => {
    const d = deps();
    const msg = strikeMessage(pistol);
    await onMisfireClick(msg, d);
    const again = await onMisfireClick(msg, d);
    expect(again).toMatchObject({ done: false, reason: "used" });
    expect(d.applyMisfire).toHaveBeenCalledTimes(1);
  });
  it("is refused when the reaction is already spent or the weapon already jammed", async () => {
    const d = deps();
    marks.push(["cb1", 2]);
    expect(await onMisfireClick(strikeMessage(pistol), d)).toMatchObject({ done: false, reason: "reaction-spent" });
    marks = [];
    await pistol.setFlag(MODULE, "jammed", true);
    expect(await onMisfireClick(strikeMessage(pistol), d)).toMatchObject({ done: false, reason: "jammed" });
    expect(d.applyMisfire).not.toHaveBeenCalled();
  });
  it("is a no-op while the misfire rule is unpinned (nothing marked, applyMisfire not called)", async () => {
    setMisfireRule({ pinned: false, text: "", reviewer: null, flatCheckDc: null, effect: "jam" });
    const d = deps();
    const msg = strikeMessage(pistol);
    expect(await onMisfireClick(msg, d)).toMatchObject({ done: false, reason: "unpinned" });
    expect(d.applyMisfire).not.toHaveBeenCalled();
    expect(msg.setFlag).not.toHaveBeenCalled();
  });
  it("refuses a card that should not offer the button (no feat)", async () => {
    world({ gs: { feat: false } });
    const d = deps();
    expect(await onMisfireClick(strikeMessage(pistol), d)).toMatchObject({ done: false, reason: "not-offered" });
    expect(d.applyMisfire).not.toHaveBeenCalled();
  });
});

describe("through the REAL applyMisfire and resolveReactions (the Use/Decline card to the owner)", () => {
  /** The real collaborators; the player prompt and the owners are injected exactly as offerInstantBackup's own tests do. */
  function install(answer) {
    const asked = [];
    installInstantBackup(Object.freeze({
      getReactionUsed: (_c, id, round) => marks.some((m) => m[0] === id && m[1] === round),
      markReactionUsed: async (_c, id, round) => { marks.push([id, round]); },
      resolveReactions: (c, ev, ex) => resolveReactions(c, ev, ex, {
        ownersFor: () => [{ id: "u1" }],
        requestPlayerDecisionFor: async (_c, _r, _o, { candidates }) => {
          asked.push(candidates.map((x) => x.id));
          return answer === "use" ? { choiceId: candidates[0].id, source: "player" } : { choiceId: "decline", source: "player" };
        },
      }),
    }));
    return asked;
  }
  const real = () => deps({ applyMisfire });

  it("Use: jams the firearm, posts ONE Use/Decline card, swaps the weapons and spends the reaction", async () => {
    const asked = install("use");
    const out = await onMisfireClick(strikeMessage(pistol), real());
    expect(out.done).toBe(true);
    expect(isJammed(pistol)).toBe(true);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("decline");
    expect(sword.system.equipped).toMatchObject({ carryType: "held" });
    expect(pistol.system.equipped.carryType).toBe("worn");
    expect(marks).toEqual([["cb1", 2]]);
  });
  it("Decline: the firearm stays jammed and in hand, the reaction is unspent", async () => {
    const asked = install("decline");
    const out = await onMisfireClick(strikeMessage(pistol), real());
    expect(out.done).toBe(true);
    expect(isJammed(pistol)).toBe(true);
    expect(asked).toHaveLength(1);
    expect(pistol.system.equipped.carryType).toBe("held");
    expect(sword.system.equipped.carryType).toBe("worn");
    expect(marks).toEqual([]);
  });
  it("with no backup carried the click still jams but no card is posted and no reaction is spent", async () => {
    world({ noBackup: true });
    const asked = install("use");
    const out = await onMisfireClick(strikeMessage(pistol), real());
    expect(out.done).toBe(true);
    expect(isJammed(pistol)).toBe(true);
    expect(asked).toHaveLength(0);
    expect(marks).toEqual([]);
  });
  it("a second click on the same card offers nothing more", async () => {
    const asked = install("decline");
    const msg = strikeMessage(pistol);
    await onMisfireClick(msg, real());
    await onMisfireClick(msg, real());
    expect(asked).toHaveLength(1);
  });
});

describe("bindMisfireButton and the owner / GM routes", () => {
  const htmlOf = () => {
    const button = { attrs: {}, disabled: false, listeners: {}, addEventListener(t, f) { this.listeners[t] = f; }, setAttribute(k, v) { this.attrs[k] = v; }, textContent: "" };
    const container = { children: [], append(el) { this.children.push(el); } };
    const root = { querySelector: () => container, ownerDocument: { createElement: () => button }, container, button };
    return root;
  };

  it("adds one button on an offered card and none otherwise", () => {
    const yes = htmlOf();
    bindMisfireButton(strikeMessage(pistol), yes, deps());
    expect(yes.container.children).toHaveLength(1);
    expect(yes.button.attrs[MISFIRE_BUTTON_ATTR]).toBeDefined();
    const no = htmlOf();
    world({ gs: { feat: false } });
    bindMisfireButton(strikeMessage(pistol), no, deps());
    expect(no.container.children).toHaveLength(0);
  });
  it("the button is disabled on a card already used", () => {
    const html = htmlOf();
    bindMisfireButton(strikeMessage(pistol, { flags: { [MODULE]: { misfireDeclared: true } } }), html, deps());
    expect(html.button.disabled).toBe(true);
  });
  it("a GM click runs the misfire locally; an owner (non-GM) click only sends the relay and runs nothing", async () => {
    const gmDeps = deps({ isGm: () => true });
    const gm = htmlOf();
    bindMisfireButton(strikeMessage(pistol), gm, gmDeps);
    await gm.button.listeners.click({ preventDefault() {} });
    expect(gmDeps.applyMisfire).toHaveBeenCalledTimes(1);

    const relay = vi.fn();
    const ownerDeps = deps({ isGm: () => false, relay });
    const owner = htmlOf();
    bindMisfireButton(strikeMessage(pistol), owner, ownerDeps);
    await owner.button.listeners.click({ preventDefault() {} });
    expect(relay).toHaveBeenCalledWith({ type: "player-misfire", messageId: "m1" });
    expect(ownerDeps.applyMisfire).not.toHaveBeenCalled();
    expect(owner.button.disabled).toBe(true);
  });
  it("the relayed owner request reaches the same result as a GM click", async () => {
    const d = deps({ isGm: () => true, getMessage: () => msg, ownsActor: () => true });
    const msg = strikeMessage(pistol);
    const out = await handleMisfireRelay({ type: "player-misfire", messageId: "m1" }, "u1", d);
    expect(out).toMatchObject({ ran: true });
    expect(d.applyMisfire).toHaveBeenCalledWith(combat, cb, pistol);
  });
  it("the relay is refused from a sender who does not own the actor, for a malformed message, or on a non-GM client", async () => {
    const msg = strikeMessage(pistol);
    const base = { getMessage: () => msg, ownsActor: () => true };
    const bad = deps({ ...base, isGm: () => true, ownsActor: () => false });
    expect(await handleMisfireRelay({ type: "player-misfire", messageId: "m1" }, "u2", bad)).toMatchObject({ ran: false });
    const ok = deps({ ...base, isGm: () => true });
    expect(await handleMisfireRelay({ type: "player-misfire", messageId: "m1", extra: 1 }, "u1", ok)).toMatchObject({ ran: false });
    expect(await handleMisfireRelay({ type: "player-misfire" }, "u1", ok)).toMatchObject({ ran: false });
    const notGm = deps({ ...base, isGm: () => false });
    expect(await handleMisfireRelay({ type: "player-misfire", messageId: "m1" }, "u1", notGm)).toMatchObject({ ran: false });
    expect(bad.applyMisfire).not.toHaveBeenCalled();
    expect(ok.applyMisfire).not.toHaveBeenCalled();
    expect(notGm.applyMisfire).not.toHaveBeenCalled();
  });
  it("sendMisfireRequest emits the closed message through the injected relay", () => {
    const relay = vi.fn();
    expect(sendMisfireRequest(strikeMessage(pistol), { relay })).toBe(true);
    expect(relay).toHaveBeenCalledWith({ type: "player-misfire", messageId: "m1" });
  });
});

describe("concurrency and the socket receiver", () => {
  it("two clicks landing before the one-shot flag is written run applyMisfire once", async () => {
    const d = deps();
    const msg = strikeMessage(pistol);
    const real = msg.setFlag;
    msg.setFlag = vi.fn(async function (...a) { await new Promise((r) => setTimeout(r, 10)); return real.apply(this, a); });
    const [a, b] = await Promise.all([onMisfireClick(msg, d), onMisfireClick(msg, d)]);
    expect([a.done, b.done].sort()).toEqual([false, true]);
    expect(d.applyMisfire).toHaveBeenCalledTimes(1);
  });
  it("the receiver handles only player-misfire messages", async () => {
    let handler;
    const socket = { on: (_c, f) => { handler = f; } };
    const msg = strikeMessage(pistol);
    const d = deps({ isGm: () => true, getMessage: () => msg, ownsActor: () => true });
    registerMisfireSocket(socket, d);
    handler({ type: "other", messageId: "m1" }, "u1");
    await new Promise((r) => setTimeout(r, 5));
    expect(d.applyMisfire).not.toHaveBeenCalled();
    handler({ type: "player-misfire", messageId: "m1" }, "u1");
    await new Promise((r) => setTimeout(r, 5));
    expect(d.applyMisfire).toHaveBeenCalledTimes(1);
  });
});

describe("the module wiring", () => {
  it("module.mjs registers the hook and the GM receiver through safeRegister, injecting applyMisfire and no combat core import in the leaf", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/PLAYER_MISFIRE_DEPS = \{[\s\S]*?\n  applyMisfire,/);
    expect(src).toMatch(/safeRegister\("installPlayerMisfireButton", \(\) => installPlayerMisfireButton\(Hooks, PLAYER_MISFIRE_DEPS\)\)/);
    expect(src).toMatch(/safeRegister\("registerMisfireSocket"/);
    const leaf = readFileSync(new URL("../scripts/player-misfire-button.mjs", import.meta.url), "utf8");
    expect(leaf).not.toMatch(/from "\.\/(dungeon-combat|combat-leaves[\w-]*)\.mjs"/);
    expect(leaf).not.toMatch(/offerInstantBackup\(/);
  });
});
