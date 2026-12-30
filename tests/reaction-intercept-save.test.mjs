// @vitest-environment jsdom
/**
 * #1392 Task 2: deterministic save-outcome interception BEFORE the card exists.
 * Messages are the live pf2e 8.7.2 shape (tests/helpers/save-card-live-shape.mjs,
 * which cites pf2e.mjs); the combat machinery is mocked as in
 * reaction-intercept.test.mjs, the real option rows come from the real defs.
 * #3187: the unlinked-saver cases use the live GM-sheet shape (speaker `{ scene, actor, alias }`, no `token`), as recorded in
 * scripts/save-speaker-combatant.mjs; `combat.combatants` is a plain array here and a Foundry collection live (both go through Array.from).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { reactionDefById } from "../scripts/npc-reactions.mjs";
import { liveSaveCard, LIVE_SAVE_FLAVOR } from "./helpers/save-card-live-shape.mjs";

const mocks = vi.hoisted(() => ({
  collectSave: vi.fn(() => []),
  commitSave: vi.fn(async () => true),
  rollingSave: vi.fn(() => false),
  isGm: vi.fn(() => true),
  used: vi.fn(() => false),
}));
vi.mock("../scripts/dungeon-combat.mjs", () => ({
  attackReactionContext: () => ({}),
  attackReactionsInFlight: new Map(),
  collectConditionReactionOptions: () => [],
  collectDefensiveReactionOptions: () => [],
  collectPlayerSpellReactionOptions: () => [],
  collectSaveReactionOptions: mocks.collectSave,
  commitPlayerSpellReaction: vi.fn(),
  commitSaveAdjustmentReaction: mocks.commitSave,
  commitSaveRerollReaction: vi.fn(),
  commitUnveilSecretReveal: vi.fn(),
  executeAcBonusReaction: vi.fn(),
  executeConditionReaction: vi.fn(),
  executeShieldBlock: vi.fn(),
  getReactionUsed: mocks.used,
  isActiveGmClient: mocks.isGm,
  isExcludedFromAutoPlay: () => false,
  isModuleApplyingCondition: () => false,
  isModuleCombat: () => true,
  isModuleRollingSave: mocks.rollingSave,
  partyActorIds: () => new Set(),
  resolveAllyProtection: vi.fn(async () => ({ resistance: 0, negate: false, after: null })),
  applyDamageWithProtection: vi.fn(),
}));
vi.mock("../scripts/dungeon-critical-deck.mjs", () => ({ naturalD20: (roll) => roll?.dice?.[0]?.results?.[0]?.result ?? null }));

const mod = await import("../scripts/reaction-intercept.mjs");

const MODULE = "pf2e-dungeon-crawl";
let setting;
let combat;
let dragon;
let agentControlled;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.collectSave.mockReturnValue([]);
  mocks.commitSave.mockResolvedValue(true);
  mocks.rollingSave.mockReturnValue(false);
  mocks.isGm.mockReturnValue(true);
  mocks.used.mockReturnValue(false);
  setting = true;
  agentControlled = true;
  dragon = { id: "dc", name: "Dragon", tokenId: "dragon-token", actor: { id: "dragon-actor", type: "npc" }, isDefeated: false, getFlag: (_m, k) => (k === "agentControlled" ? agentControlled : undefined) };
  combat = { id: "cmb", round: 2, scene: { id: "scene1" }, combatants: Object.assign([dragon], {}), getFlag: vi.fn(() => ({})), setFlag: vi.fn(async () => {}) };
  globalThis.game = {
    combats: { contents: [combat], get: () => combat },
    settings: { get: vi.fn(() => setting) },
    i18n: { localize: (k) => k },
    users: {},
    user: { isGM: true },
    system: { version: "8.7.2" },
  };
  globalThis.foundry = { utils: { randomID: () => "cid-1", escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm" }] };
  globalThis.ui = { notifications: { warn: vi.fn() } };
  mod.resetInterceptionState({ verified: true });
});

const goldenLuck = () => ({ reactor: dragon, def: reactionDefById("golden-luck"), ctx: { item: {}, saverIsAllyOfReactor: true, subject: dragon } });
const withUpdate = (card) => Object.assign(card, { updateSource: vi.fn() });

describe("interceptSaveMessage (#1392)", () => {
  it("creates the card already corrected: outcome flag, commit record, original/adjusted flags and the patched flavor", () => {
    mocks.collectSave.mockReturnValue([goldenLuck()]);
    const card = withUpdate(liveSaveCard({ outcome: "failure", total: 12, natural: 6 }));
    expect(mod.interceptSaveMessage(card, {})).toBeUndefined();
    expect(card.updateSource).toHaveBeenCalledTimes(1);
    const patch = card.updateSource.mock.calls[0][0];
    expect(patch["flags.pf2e.context.outcome"]).toBe("success");
    expect(patch[`flags.${MODULE}.saveReactionIntercept`]).toMatchObject({
      kind: "save", commitId: "cid-1", combatId: "cmb", reactorId: "dc", defId: "golden-luck", saverId: "dc",
      round: 2, original: "failure", adjusted: "success", total: 12, natural: 6, dc: 20, saveSlug: "reflex",
    });
    expect(patch[`flags.${MODULE}.reactionOriginalOutcome`]).toBe("failure");
    expect(patch[`flags.${MODULE}.reactionAdjustedOutcome`]).toBe("success");
    // The real flavor keeps its DC part and offset; the degree label is the SAVE label, not "Hit".
    expect(patch.flavor).toContain('<span class="success">Success</span>');
    expect(patch.flavor).not.toContain("Hit");
    expect(patch.flavor).toContain("DC 20");
    expect(patch.flavor).toContain("by -8");
  });

  it("asks the collector for the live event: save slug from the domains, DC, traits from the options ARRAY (and a Set), natural d20", () => {
    mocks.collectSave.mockReturnValue([]);
    mod.interceptSaveMessage(withUpdate(liveSaveCard({ outcome: "failure", total: 12, natural: 6, context: { options: ["item:trait:mental", "saving-throw"] } })), {});
    const [, saver, event] = mocks.collectSave.mock.calls[0];
    expect(saver).toBe(dragon);
    expect(event).toMatchObject({ outcome: "failure", total: 12, natural: 6, dc: 20, saveSlug: "reflex", owned: true });
    expect(event.traits).toContain("mental");
    const asSet = withUpdate(liveSaveCard({ context: { options: [] } }));
    asSet.flags.pf2e.context.options = new Set(["item:trait:linguistic"]);
    mod.interceptSaveMessage(asSet, {});
    expect(mocks.collectSave.mock.calls[1][2].traits).toContain("linguistic");
  });

  // #3187: pf2e names the roller's token with getActiveTokens(true, true) (linked tokens only), so a GM-sheet save on an
  // UNLINKED AI creature carries speaker.actor and no speaker.token (the live shape recorded in save-speaker-combatant.mjs).
  describe("an unlinked saver (#3187)", () => {
    const unlinked = (over = {}) => {
      const card = withUpdate(liveSaveCard(over));
      delete card.speaker.token; // live: absent, not null
      delete card.flags.pf2e.context.token;
      return card;
    };

    it("a GM-sheet save with only speaker.actor is intercepted exactly once, for that combatant", () => {
      mocks.collectSave.mockReturnValue([goldenLuck()]);
      const card = unlinked();
      expect(card.speaker.token).toBeUndefined();
      mod.interceptSaveMessage(card, {});
      expect(card.updateSource).toHaveBeenCalledTimes(1);
      expect(card.updateSource.mock.calls[0][0][`flags.${MODULE}.saveReactionIntercept`]).toMatchObject({ saverId: "dc", combatId: "cmb" });
      expect(mocks.collectSave.mock.calls[0][1]).toBe(dragon);
      // the reaction is reserved: a second unlinked card does not spend it again
      const second = unlinked();
      mod.interceptSaveMessage(second, {});
      expect(second.updateSource).not.toHaveBeenCalled();
    });

    it("the same message while the module is rolling the save is left alone (never intercepted twice)", () => {
      mocks.collectSave.mockReturnValue([goldenLuck()]);
      mocks.rollingSave.mockReturnValue(true);
      const card = unlinked();
      mod.interceptSaveMessage(card, {});
      expect(card.updateSource).not.toHaveBeenCalled();
      expect(mocks.collectSave).not.toHaveBeenCalled();
    });

    it("two combatants of one actor cannot be told apart: no interception and one console debug line", () => {
      mocks.collectSave.mockReturnValue([goldenLuck()]);
      const twin = { ...dragon, id: "dc2", tokenId: "dragon-token-2" };
      combat.combatants.push(twin);
      const debug = vi.spyOn(console, "debug").mockImplementation(() => {});
      const card = unlinked();
      mod.interceptSaveMessage(card, {});
      expect(card.updateSource).not.toHaveBeenCalled();
      expect(debug).toHaveBeenCalledTimes(1);
      expect(debug.mock.calls[0].join(" ")).toMatch(/2 combatants|ambiguous/i);
      debug.mockRestore();
    });

    it("a stale speaker.token (the token left the combat) matches nothing, with no actor fallback and no debug line", () => {
      mocks.collectSave.mockReturnValue([goldenLuck()]);
      const debug = vi.spyOn(console, "debug").mockImplementation(() => {});
      const card = withUpdate(liveSaveCard({ tokenId: "gone-token" }));
      mod.interceptSaveMessage(card, {});
      expect(card.updateSource).not.toHaveBeenCalled();
      expect(debug).not.toHaveBeenCalled();
      debug.mockRestore();
    });

    it("a stale speaker.token never reports an actor ambiguity even when two combatants share the actor", () => {
      mocks.collectSave.mockReturnValue([goldenLuck()]);
      combat.combatants.push({ ...dragon, id: "dc2", tokenId: "dragon-token-2" });
      const debug = vi.spyOn(console, "debug").mockImplementation(() => {});
      const card = withUpdate(liveSaveCard({ tokenId: "gone-token" }));
      mod.interceptSaveMessage(card, {});
      expect(card.updateSource).not.toHaveBeenCalled();
      expect(debug).not.toHaveBeenCalled();
      debug.mockRestore();
    });

    it("no speaker.scene, a scene with no module combat, or an unknown actor stay silent", () => {
      mocks.collectSave.mockReturnValue([goldenLuck()]);
      const debug = vi.spyOn(console, "debug").mockImplementation(() => {});
      const noScene = unlinked();
      noScene.speaker.scene = undefined;
      const otherScene = unlinked();
      otherScene.speaker.scene = "scene-without-combat";
      const stranger = unlinked({ actorId: "nobody" });
      for (const c of [noScene, otherScene, stranger]) mod.interceptSaveMessage(c, {});
      for (const c of [noScene, otherScene, stranger]) expect(c.updateSource).not.toHaveBeenCalled();
      expect(debug).not.toHaveBeenCalled();
      debug.mockRestore();
    });

    it("a defeated or player-controlled unlinked saver is still left alone", () => {
      mocks.collectSave.mockReturnValue([goldenLuck()]);
      agentControlled = false;
      const player = unlinked();
      mod.interceptSaveMessage(player, {});
      agentControlled = true;
      dragon.isDefeated = true;
      const defeated = unlinked();
      mod.interceptSaveMessage(defeated, {});
      expect(player.updateSource).not.toHaveBeenCalled();
      expect(defeated.updateSource).not.toHaveBeenCalled();
    });
  });

  it("a second card the same round cannot spend the same reaction before the commit lands", () => {
    mocks.collectSave.mockReturnValue([goldenLuck()]);
    const first = withUpdate(liveSaveCard());
    const second = withUpdate(liveSaveCard());
    mod.interceptSaveMessage(first, {});
    mod.interceptSaveMessage(second, {});
    expect(first.updateSource).toHaveBeenCalledTimes(1);
    expect(second.updateSource).not.toHaveBeenCalled();
  });

  it("leaves alone: the module's own roll, reroll-shaped cards, an already intercepted card, a player-controlled saver", () => {
    mocks.collectSave.mockReturnValue([goldenLuck()]);
    mocks.rollingSave.mockReturnValue(true);
    const own = withUpdate(liveSaveCard());
    mod.interceptSaveMessage(own, {});
    mocks.rollingSave.mockReturnValue(false);
    const cases = [
      withUpdate(liveSaveCard({ flags: { [MODULE]: { saveRerollReaction: { commitId: "x" } } } })),
      withUpdate(liveSaveCard({ flags: { [MODULE]: { unveilSecretReveal: { commitId: "x" } } } })),
      withUpdate(liveSaveCard({ flags: { [MODULE]: { rewriteFate: { commitId: "x" } } } })),
      withUpdate(liveSaveCard({ flags: { [MODULE]: { saveReactionIntercept: { commitId: "x" } } } })),
    ];
    for (const c of cases) mod.interceptSaveMessage(c, {});
    agentControlled = false;
    const player = withUpdate(liveSaveCard());
    mod.interceptSaveMessage(player, {});
    for (const c of [own, ...cases, player]) expect(c.updateSource).not.toHaveBeenCalled();
  });

  it("leaves alone non-save cards, a critical success, a defeated saver, no combat, unreadable contexts", () => {
    mocks.collectSave.mockReturnValue([goldenLuck()]);
    const attack = withUpdate(liveSaveCard());
    attack.flags.pf2e.context.type = "attack-roll";
    const noDc = withUpdate(liveSaveCard());
    noDc.flags.pf2e.context.dc = null;
    const noSlug = withUpdate(liveSaveCard());
    noSlug.flags.pf2e.context.domains = ["all", "saving-throw"];
    const noOutcome = withUpdate(liveSaveCard());
    noOutcome.flags.pf2e.context.outcome = null;
    const crit = withUpdate(liveSaveCard({ outcome: "criticalSuccess", total: 40 }));
    const elsewhere = withUpdate(liveSaveCard({ tokenId: "someone-else" }));
    for (const c of [attack, noDc, noSlug, noOutcome, crit, elsewhere]) mod.interceptSaveMessage(c, {});
    dragon.isDefeated = true;
    const defeated = withUpdate(liveSaveCard());
    mod.interceptSaveMessage(defeated, {});
    for (const c of [attack, noDc, noSlug, noOutcome, crit, elsewhere, defeated]) expect(c.updateSource).not.toHaveBeenCalled();
  });

  it("a reactor this client already reserved (a reroll or an earlier card) is not offered again", () => {
    mocks.collectSave.mockReturnValue([goldenLuck()]);
    mod.reserveSaveRerollReactor(dragon, combat);
    const card = withUpdate(liveSaveCard());
    mod.interceptSaveMessage(card, {});
    expect(card.updateSource).not.toHaveBeenCalled();
  });

  it("never throws or returns a value on malformed data, and a repeated error disables only the saveCard phase", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const bad of [undefined, null, {}, { flags: null }, { flags: { pf2e: { context: { type: "saving-throw", outcome: "failure" } } } }]) {
      expect(mod.interceptSaveMessage(bad, {})).toBeUndefined();
    }
    mocks.collectSave.mockImplementation(() => {
      throw new Error("boom");
    });
    for (let i = 0; i < 3; i++) expect(mod.interceptSaveMessage(withUpdate(liveSaveCard()), {})).toBeUndefined();
    expect(mod.interceptionEnabled("saveCard")).toBe(false);
    expect(mod.interceptionEnabled("attackCard")).toBe(true);
    err.mockRestore();
  });

  it("the kill switch off, or an unverified system version, changes nothing", () => {
    mocks.collectSave.mockReturnValue([goldenLuck()]);
    setting = false;
    const off = withUpdate(liveSaveCard());
    mod.interceptSaveMessage(off, {});
    setting = true;
    mod.resetInterceptionState({ verified: false });
    const unverified = withUpdate(liveSaveCard());
    mod.interceptSaveMessage(unverified, {});
    expect(off.updateSource).not.toHaveBeenCalled();
    expect(unverified.updateSource).not.toHaveBeenCalled();
    expect(mocks.collectSave).not.toHaveBeenCalled();
  });

  it("registers on the preCreateChatMessage hook beside the attack and spell branches", () => {
    const on = vi.fn();
    const once = vi.fn();
    globalThis.Hooks = { on, once };
    globalThis.game.settings.register = vi.fn();
    mod.registerReactionInterception();
    const pre = on.mock.calls.find(([name]) => name === "preCreateChatMessage")[1];
    mocks.collectSave.mockReturnValue([goldenLuck()]);
    const card = withUpdate(liveSaveCard());
    pre(card, {});
    expect(card.updateSource).toHaveBeenCalledTimes(1);
    expect(on.mock.calls.filter(([name]) => name === "createChatMessage")).toHaveLength(6); // #4259: rollAiSpellSaves is the sixth createChatMessage handler (was 5)
  });
});

describe("commitInterceptedSave (#1392)", () => {
  const committed = (over = {}) => ({
    id: "m1",
    flags: { [MODULE]: { saveReactionIntercept: { kind: "save", commitId: "sv1", combatId: "cmb", reactorId: "dc", defId: "golden-luck", saverId: "dc", round: 2, original: "failure", adjusted: "success", total: 12, natural: 6, dc: 20, saveSlug: "reflex", traits: [], ...over } } },
  });

  it("the active GM commits once and is idempotent per commitId", async () => {
    await mod.commitInterceptedSave(committed());
    await mod.commitInterceptedSave(committed());
    expect(mocks.commitSave).toHaveBeenCalledTimes(1);
    expect(mocks.commitSave.mock.calls[0][0]).toBe(combat);
    expect(mocks.commitSave.mock.calls[0][1]).toMatchObject({ reactorId: "dc", defId: "golden-luck", original: "failure" });
    expect(ChatMessage.create).not.toHaveBeenCalled();
  });

  it("a non-GM client, an unflagged card and an unknown combat do nothing", async () => {
    mocks.isGm.mockReturnValue(false);
    await mod.commitInterceptedSave(committed({ commitId: "sv2" }));
    mocks.isGm.mockReturnValue(true);
    await mod.commitInterceptedSave({ id: "m2", flags: {} });
    game.combats.get = () => null;
    await mod.commitInterceptedSave(committed({ commitId: "sv3" }));
    expect(mocks.commitSave).not.toHaveBeenCalled();
  });

  it("a spent reaction at commit time whispers the GM and the corrected card stands", async () => {
    mocks.commitSave.mockResolvedValueOnce(false);
    await mod.commitInterceptedSave(committed({ commitId: "sv4" }));
    expect(ChatMessage.create).toHaveBeenCalledTimes(1);
    expect(ChatMessage.create.mock.calls[0][0].content).toContain("already spent");
    expect(ChatMessage.create.mock.calls[0][0].whisper).toEqual(["gm"]);
  });

  it("a throwing commit never escapes into the hook", async () => {
    mocks.commitSave.mockRejectedValueOnce(new Error("boom"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(mod.commitInterceptedSave(committed({ commitId: "sv5" }))).resolves.toBeUndefined();
    err.mockRestore();
  });
});

// Keeps the helper's flavor constant exercised (a plain, unadjusted card).
describe("live flavor helper", () => {
  it("renders the template shape", () => {
    expect(LIVE_SAVE_FLAVOR("failure", "Failure")).toContain('<span class="failure">Failure</span>');
  });
});
