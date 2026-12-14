import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  onDefensiveAdviceCard, onDefensiveAdviceMove, pendingDefensiveAdvance,
} from "../scripts/defensive-advance.mjs";
import { TRACKER_NAMESPACE } from "../scripts/defensive-advance-logic.mjs";

// #1278: the shield DOES go up on a real client (Effect: Raise a Shield, heldShield.isRaised) but
// pf2e 8.7.2 posts no Raise a Shield chat message there, so the tracker's strictly ordered
// activity (raise-a-shield THEN stride THEN optional strike) never satisfies its first leaf, the
// Stride is "Sequence Broken" and charged on its own, then the Strike again. The module now posts
// the card the tracker claims. These tests drive the REAL entry points (onDefensiveAdviceCard and
// onDefensiveAdviceMove) against a tracker double that follows pf2e-auto-action-tracker 0.19.1's
// own rules (main.js: GenericActionDetector.isType/getDetails, ActionManager.addAction,
// ComplexActionEngine._tryClaimGroup), and chat messages in the shape pf2e 8.7.2 builds
// (pf2e.mjs raiseAShield / the raise-a-shield auxiliary action: EMOTE, speaker, templates
// chat/action/flavor.hbs + content.hbs, no origin / item / context flags).

const MODULE_ID = "pf2e-dungeon-crawl";
const FEAT_ID = "feat1";
const GLYPH = ["action", "glyph"].join("-");

// ---- pf2e 8.7.2 chat/action templates, as rendered (header.hbs + flavor.hbs + content.hbs) -------------
const renderTemplate = vi.fn(async (path, data) => {
  if (path.endsWith("flavor.hbs")) {
    const a = data.action;
    return `<h4 class="action">\n    <strong>${a.title}</strong>\n    ${a.glyph ? `<span class="${GLYPH}">${a.glyph}</span>` : ""}\n</h4>\n`;
  }
  return `<hr class="action-divider" />\n<p class="action-content"><img src="${data.imgPath}" /><span>${data.message}</span></p>`;
});
const localize = (key) => ({ "PF2E.Actions.RaiseAShield.Title": "Raise a Shield" }[key] ?? key);
const format = (key, data) => (key === "PF2E.Actions.RaiseAShield.Content" ? `${data.actor} raises their ${data.shield}.` : key);

// ---- tracker double (0.19.1 rules) ------------------------------------------------------------
// Generic detector (main.js GenericActionDetector): claims a message with NO origin / item /
// context and the system glyph class; slug = slugified h4.action title, cost = the glyph digit.
function detectGeneric(msg) {
  const origin = msg.flags?.pf2e?.origin;
  if (origin || msg.item || msg.flags?.pf2e?.item || msg.flags?.pf2e?.context?.type) return null;
  const html = `${msg.flavor || ""} ${msg.content || ""}`.trim();
  if (!html.includes(`class="${GLYPH}"`)) return null;
  const title = /<h4 class="action">\s*<strong>([^<]*)<\/strong>/.exec(html)?.[1] ?? "";
  const glyph = new RegExp(`class="${GLYPH}">([^<]*)<`).exec(html)?.[1];
  return { slug: title.toLowerCase().trim().replace(/\s+/g, "-"), cost: ["1", "2", "3"].includes(glyph) ? Number(glyph) : 0, label: title };
}

const activity = () => ({
  leaves: {
    "0": { id: "0", type: "action", subtype: "raise-a-shield", satisfied: false, isClosed: false, childActions: [] },
    "2": { id: "2", type: "move", subtype: "stride", satisfied: false, isClosed: false, childActions: [] },
    "4": { id: "4", type: "attack", subtype: "strike", satisfied: true, isClosed: false, childActions: [], optional: true },
  },
  completedBy: undefined,
});

function makeTracker(mover, { speedFeet = 25 } = {}) {
  const log = mover.flags[TRACKER_NAMESPACE].log;
  const alerts = [];
  const open = () => log.find((e) => e.ComplexActionState && !e.ComplexActionState.completedBy);
  // ComplexActionEngine._tryClaimGroup: strictly ordered; a leaf is claimable only once every
  // earlier leaf is satisfied; claiming a leaf closes the earlier ones and (max 1) itself.
  function claim(state, a) {
    const order = ["0", "2", "4"];
    const type = a.category === "move" ? "move" : a.category === "attack" ? "attack" : "action";
    for (let i = 0; i < order.length; i++) {
      const leaf = state.leaves[order[i]];
      if (!order.slice(0, i).every((id) => state.leaves[id].satisfied)) return false;
      if (leaf.isClosed || leaf.type !== type) continue;
      if (type !== "move" && leaf.subtype !== a.slug && type !== "attack") continue;
      if (type === "move" && a.slug !== "stride") continue;
      if (leaf.childActions.length >= 1) continue;
      leaf.childActions.push(a);
      leaf.satisfied = true;
      leaf.isClosed = true;
      order.slice(0, i).forEach((id) => { state.leaves[id].isClosed = true; });
      a.cost = 0;
      return true;
    }
    return false;
  }
  function addAction(a) {
    if (a.slug === "defensive-advance") {
      a.ComplexActionState = activity();
      a.label = "Defensive Advance";
      log.push(a);
      return;
    }
    const entry = open();
    if (entry) {
      const state = entry.ComplexActionState;
      if (claim(state, a)) {
        if (["0", "2"].every((id) => state.leaves[id].satisfied) && state.leaves["4"].childActions.length) state.completedBy = a.msgId;
        return;
      }
      const canComplete = ["0", "2", "4"].every((id) => state.leaves[id].satisfied);
      if (canComplete) state.completedBy = state.leaves["4"].childActions.at(-1)?.msgId ?? state.leaves["2"].childActions.at(-1)?.msgId;
      else if ((a.cost ?? 0) > 0) { state.completedBy = a.msgId; alerts.push("Sequence Broken"); }
    }
    log.push(a);
  }
  return {
    log, alerts, addAction,
    // GM client createChatMessage hook (main.js): detector -> addAction.
    onChat(msg) {
      if (msg.speaker?.token !== mover.tokenId) return;
      const d = detectGeneric(msg);
      if (d) addAction({ msgId: msg.id, slug: d.slug, cost: d.cost, label: d.label, category: "action", type: "action" });
    },
    // A keyboard / drag Stride (updateToken -> _processNativeMovement): one move entry for the walked distance.
    stride(msgId, feet) {
      addAction({ msgId, slug: "stride", cost: Math.ceil(feet / speedFeet), label: `Stride: ${feet}ft`, category: "move", type: "action", distance: feet });
    },
    attack(msgId) { addAction({ msgId, slug: "strike", cost: 1, label: "Melee Strike", category: "attack", type: "action", isMapRelevant: true }); },
    spent() { return log.reduce((n, e) => n + (e.cost ?? 0), 0); },
    topLevel() { return log.map((e) => e.slug); },
  };
}

// ---- a world: the player's client ------------------------------------------------------------
function world({ shieldRaised = false, pf2ePostsCard = false, withCard = true } = {}) {
  const shield = { isRaised: shieldRaised, img: "icons/shield.webp", name: "Steel Shield" };
  const actor = { id: "a1", name: "Herman", heldShield: shield, system: { actions: [] } };
  const token = { id: "t1", x: 200, y: 500, width: 1, height: 1 };
  const mover = {
    id: "c1", tokenId: "t1", token, isDefeated: false, actor,
    getFlag: () => undefined,
    flags: { [TRACKER_NAMESPACE]: { log: [] } },
  };
  const combat = {
    id: "k1", round: 2, started: true, scene: { id: "s1", grid: { size: 100, distance: 5 } }, combatant: mover,
    combatants: { find: (fn) => [mover].find(fn), get: (id) => [mover].find((c) => c.id === id) },
  };
  const game = { user: { id: "u1", targets: new Set() }, combats: { contents: [combat], get: () => combat }, combat };
  const tracker = makeTracker(mover);
  const created = []; // every chat message created on this client, in order
  const handlers = [];
  const hooks = { on: vi.fn((n, fn) => { if (n === "createChatMessage") handlers.push(fn); return handlers.length; }), off: vi.fn((n, id) => { handlers[id - 1] = null; }) };
  let seq = 0;
  const emit = async (data) => {
    const msg = { id: `msg${++seq}`, flags: {}, whisper: [], ...data };
    created.push(msg);
    handlers.forEach((h) => h?.(msg));
    tracker.onChat(msg); // the GM client sees it too
    return msg;
  };
  const deps = {
    game, log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() }, notify: vi.fn(), hooks,
    sleepFn: vi.fn(async () => {}), isModuleCombat: () => true,
    renderTemplate, localize, format,
    speakerFor: (a, t) => ({ scene: "s1", actor: a.id, token: t?.id, alias: a.name }),
    createChatMessage: vi.fn(emit),
    // pf2e 8.7.2: the effect always goes up; the card only when game.combat is set on the raising client.
    raiseAShield: vi.fn(async () => {
      shield.isRaised = true;
      if (pf2ePostsCard) {
        await emit({
          style: 2, speaker: { scene: "s1", actor: "a1", token: "t1", alias: "Herman" },
          flavor: await renderTemplate("systems/pf2e/templates/chat/action/flavor.hbs", { action: { title: "Raise a Shield", glyph: "1" } }),
          content: await renderTemplate("systems/pf2e/templates/chat/action/content.hbs", { imgPath: "icons/shield.webp", message: "Herman raises their Steel Shield." }),
        });
      }
    }),
  };
  const featCard = () => ({ id: FEAT_ID, author: { id: "u1" }, speaker: { scene: "s1", actor: "a1", token: "t1" },
    flags: { pf2e: { origin: { type: "feat", rollOptions: ["origin:item:slug:defensive-advance"] } } } });
  // the feat card itself is posted by pf2e, the GM tracker opens the activity from it
  const playFeat = async () => {
    tracker.addAction({ msgId: FEAT_ID, slug: "defensive-advance", cost: 2, category: "action", type: "action" });
    await onDefensiveAdviceCard(featCard(), deps);
  };
  void withCard;
  return { shield, actor, token, mover, combat, game, tracker, created, deps, playFeat, featCard, emit };
}

const raiseCards = (w) => w.created.filter((m) => m.flavor?.includes("Raise a Shield"));
const stride = (w, feet = 20) => w.tracker.stride("move-1", feet);

beforeEach(() => { pendingDefensiveAdvance.clear(); renderTemplate.mockClear(); });

describe("#1278 raise card before the Stride", () => {
  it("control (the live failure): with no raise card the Stride breaks the activity and is charged on its own", async () => {
    const w = world();
    w.tracker.addAction({ msgId: FEAT_ID, slug: "defensive-advance", cost: 2, category: "action", type: "action" });
    w.shield.isRaised = true; // the effect goes up, no message
    stride(w);
    w.tracker.attack("atk1");
    expect(w.tracker.alerts).toContain("Sequence Broken");
    expect(w.tracker.spent()).toBe(2 + 1 + 1);
  });

  it("posts one Raise a Shield card the tracker claims, so the Stride is absorbed: 2 actions in total", async () => {
    const w = world();
    await w.playFeat();
    expect(raiseCards(w)).toHaveLength(1);
    const feat = w.tracker.log[0];
    expect(feat.ComplexActionState.leaves["0"].childActions).toHaveLength(1);
    expect(feat.ComplexActionState.leaves["0"].satisfied).toBe(true);
    stride(w);
    w.tracker.attack("atk1");
    expect(w.tracker.alerts).toEqual([]);
    expect(w.tracker.topLevel()).toEqual(["defensive-advance"]);
    expect(w.tracker.spent()).toBe(2);
    expect(feat.ComplexActionState.leaves["2"].childActions).toHaveLength(1);
    expect(feat.ComplexActionState.leaves["4"].childActions).toHaveLength(1);
  });

  it("orders the card strictly before the Stride: the raise is claimed first, and a Stride first would have broken it", async () => {
    const w = world();
    await w.playFeat();
    const feat = w.tracker.log[0];
    expect(feat.ComplexActionState.leaves["0"].satisfied).toBe(true);
    expect(feat.ComplexActionState.leaves["2"].childActions).toHaveLength(0); // nothing moved yet
    // the same Stride before the card (what the live run did) breaks the chain
    const w2 = world();
    w2.tracker.addAction({ msgId: FEAT_ID, slug: "defensive-advance", cost: 2, category: "action", type: "action" });
    stride(w2);
    expect(w2.tracker.alerts).toContain("Sequence Broken");
  });

  it("the card has the live pf2e shape: speaker token + actor, EMOTE, h4.action title + glyph, no origin / item / context", async () => {
    const w = world();
    await w.playFeat();
    const [msg] = raiseCards(w);
    expect(msg.speaker).toMatchObject({ actor: "a1", token: "t1" });
    expect(msg.style).toBe(2);
    expect(msg.flavor).toContain('<h4 class="action">');
    expect(msg.flavor).toContain(`<span class="${GLYPH}">1</span>`);
    expect(msg.flags?.pf2e).toBeUndefined();
    expect(msg.whisper).toEqual([]);
    expect(msg.content).toContain("Herman raises their Steel Shield.");
    expect(w.deps.createChatMessage.mock.calls[0][0].style).toBe(2);
  });

  it("posts no card when pf2e itself posted one (no double charge)", async () => {
    const w = world({ pf2ePostsCard: true });
    await w.playFeat();
    expect(raiseCards(w)).toHaveLength(1);
    expect(w.deps.createChatMessage).not.toHaveBeenCalled();
    stride(w);
    expect(w.tracker.alerts).toEqual([]);
    expect(w.tracker.spent()).toBe(2);
  });

  it("an already-raised shield is not toggled, but the card is still posted: the feat costs 2 whether or not the shield was up (RAW)", async () => {
    const w = world({ shieldRaised: true });
    await w.playFeat();
    expect(w.deps.raiseAShield).not.toHaveBeenCalled();
    expect(raiseCards(w)).toHaveLength(1);
    expect(w.tracker.log[0].ComplexActionState.leaves["0"].satisfied).toBe(true);
    stride(w);
    w.tracker.attack("atk1");
    expect(w.tracker.alerts).toEqual([]);
    expect(w.tracker.spent()).toBe(2);
  });

  it("an already-raised shield with pf2e's own card never posts a second one", async () => {
    const w = world({ shieldRaised: true, pf2ePostsCard: true });
    await w.playFeat();
    expect(raiseCards(w).length).toBeLessThanOrEqual(1);
  });

  it("posts no card with no shield", async () => {
    const w = world();
    w.actor.heldShield = null;
    await w.playFeat();
    expect(w.deps.createChatMessage).not.toHaveBeenCalled();
  });

  it("posts no card when the shield did not go up (a failed raise)", async () => {
    const w = world();
    w.deps.raiseAShield = vi.fn(async () => {});
    await w.playFeat();
    expect(w.deps.createChatMessage).not.toHaveBeenCalled();
  });

  it("an unrelated glyph card from another creature during the raise does not suppress ours", async () => {
    const w = world();
    w.deps.raiseAShield = vi.fn(async () => {
      w.shield.isRaised = true;
      await w.emit({ speaker: { scene: "s1", actor: "a9", token: "t9" }, flavor: `<h4 class="action"><strong>Raise a Shield</strong><span class="${GLYPH}">1</span></h4>` });
    });
    await w.playFeat();
    expect(w.deps.createChatMessage).toHaveBeenCalledTimes(1);
  });

  it("waits for the tracker to claim the raise before it returns (the Stride must never get ahead of it)", async () => {
    const w = world();
    let polls = 0;
    let pending;
    w.deps.createChatMessage = vi.fn(async (data) => { pending = { id: "late1", flags: {}, whisper: [], ...data }; return pending; });
    w.deps.sleepFn = vi.fn(async () => { if (++polls === 2) w.tracker.onChat(pending); }); // the GM client is slow
    await w.playFeat();
    expect(w.tracker.log[0].ComplexActionState.leaves["0"].childActions).toHaveLength(1);
    expect(polls).toBeGreaterThanOrEqual(2);
  });

  it("never throws when the card cannot be created, and the Strike stays armed", async () => {
    const w = world();
    w.deps.createChatMessage = vi.fn(async () => { throw new Error("nope"); });
    await expect(onDefensiveAdviceCard(w.featCard(), w.deps)).resolves.toBeUndefined();
    expect(w.deps.log.error).toHaveBeenCalled();
    expect(pendingDefensiveAdvance.has("t1")).toBe(true);
  });

  it("end to end through the real move hook: card, keyboard Stride into reach, Strike absorbed, 2 actions", async () => {
    const w = world();
    await w.playFeat();
    const strike = {
      type: "strike", ready: true, label: "Longsword", slug: "longsword",
      variants: [{ roll: vi.fn(async () => { w.tracker.attack("atk1"); return { degreeOfSuccess: 2 }; }) }],
      damage: vi.fn(async () => ({})), critical: vi.fn(async () => ({})),
    };
    w.actor.system.actions = [strike];
    const foe = { id: "t2", x: 700, y: 500, width: 1, height: 1 };
    const foeCombatant = { id: "c2", tokenId: "t2", isDefeated: false, token: foe };
    w.combat.combatants = { find: (fn) => [w.mover, foeCombatant].find(fn), get: (id) => [w.mover, foeCombatant].find((c) => c.id === id) };
    w.game.user.targets = new Set([{ document: foe }]);
    const deps = {
      ...w.deps,
      chebyshevSquares: (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / 100,
      actionReachSquares: () => 1, isMeleeStrikeAction: () => true, areHostile: () => true,
      strideFeet: () => 25, withDialogsSuppressed: async (_g, fn) => fn(),
    };
    // 4 arrow presses (x 200 -> 600): the tracker folds the Stride in on the first press
    for (const x of [300, 400, 500, 600]) {
      if (x === 300) stride(w, 5);
      await onDefensiveAdviceMove({ ...w.token }, { method: "keyboard", destination: { x, y: 500 }, passed: { waypoints: [{ x, y: 500 }] } }, deps);
    }
    expect(strike.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(w.tracker.alerts).toEqual([]);
    expect(w.tracker.spent()).toBe(2);
    expect(w.tracker.log[0].ComplexActionState.leaves["4"].childActions).toHaveLength(1);
  });
});
