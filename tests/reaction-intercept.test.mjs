// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { reactionDefById } from "../scripts/npc-reactions.mjs";

const mocks = vi.hoisted(() => ({
  collectDef: vi.fn(() => []),
  collectCond: vi.fn(() => []),
  execAc: vi.fn(async () => ({})),
  execCond: vi.fn(async () => ({ negated: true })),
  execShield: vi.fn(async () => ({ shieldBlock: true })),
  used: vi.fn(() => false),
  isGm: vi.fn(() => true),
  excluded: vi.fn(() => true),
  applyingCondition: vi.fn(() => false),
  collectSave: vi.fn(() => []),
  commitReroll: vi.fn(async () => true),
  commitReveal: vi.fn(async () => true),
  allyProtection: vi.fn(async () => ({ resistance: 0, negate: false, after: null })),
}));
vi.mock("../scripts/dungeon-combat.mjs", () => ({
  attackReactionContext: (msg, outcome) => ({
    rollTotal: msg.rolls?.[0]?.total ?? null,
    dcValue: msg.flags.pf2e.context.dc?.value ?? null,
    natural: 12,
    outcome,
    isPhysicalRanged: false,
  }),
  attackReactionsInFlight: new Map(),
  collectConditionReactionOptions: mocks.collectCond,
  collectDefensiveReactionOptions: mocks.collectDef,
  collectSaveReactionOptions: mocks.collectSave,
  commitSaveRerollReaction: mocks.commitReroll,
  commitUnveilSecretReveal: mocks.commitReveal,
  executeAcBonusReaction: mocks.execAc,
  executeConditionReaction: mocks.execCond,
  executeShieldBlock: mocks.execShield,
  getReactionUsed: mocks.used,
  isActiveGmClient: mocks.isGm,
  isExcludedFromAutoPlay: mocks.excluded,
  isModuleApplyingCondition: mocks.applyingCondition,
  isModuleCombat: () => true,
  partyActorIds: () => new Set(),
  resolveAllyProtection: mocks.allyProtection, // #962
  applyDamageWithProtection: vi.fn(async (actor, args, protection) => {
    if (protection?.negate) return undefined;
    const out = await actor.applyDamage(args);
    await protection?.after?.();
    return out;
  }),
}));
vi.mock("../scripts/dungeon-critical-deck.mjs", () => ({ naturalD20: () => 12 }));

const mod = await import("../scripts/reaction-intercept.mjs");

const FLAVOR =
  '<div class="target-dc-result"><div class="target-dc">vs AC 18</div><div class="result degree-of-success"><span class="success">Hit</span></div></div>';

let setting;
let combat;
let reactor;
let attacker;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.collectDef.mockReturnValue([]);
  mocks.collectCond.mockReturnValue([]);
  mocks.used.mockReturnValue(false);
  mocks.isGm.mockReturnValue(true);
  mocks.excluded.mockReturnValue(true);
  mocks.applyingCondition.mockReturnValue(false);
  setting = true;
  reactor = { id: "rc", name: "Gargoyle", tokenId: "tok-t", actor: { id: "a-r", type: "npc" }, isDefeated: false };
  attacker = { id: "ac", name: "Fighter", tokenId: "tok-a", actor: { id: "a-a" }, isDefeated: false };
  combat = {
    id: "cmb",
    round: 2,
    scene: { id: "sc" },
    combatant: { id: "ac" },
    combatants: Object.assign([attacker, reactor], {}),
    getFlag: vi.fn(() => ({})),
    setFlag: vi.fn(async () => {}),
  };
  globalThis.game = {
    combats: { contents: [combat], get: () => combat },
    settings: { get: vi.fn(() => setting) },
    i18n: { localize: (k) => k },
    users: {},
    user: { isGM: true },
    system: { version: "8.5.0" },
  };
  globalThis.foundry = { utils: { randomID: () => "cid-1", escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm" }] };
  globalThis.ui = { notifications: { warn: vi.fn() } };
  mod.resetInterceptionState({ verified: true });
});

function attackMsg(over = {}) {
  return {
    id: "m1",
    flavor: FLAVOR,
    speaker: { scene: "sc", token: "tok-a" },
    rolls: [{ total: 18 }],
    flags: {
      pf2e: {
        context: {
          type: "attack-roll",
          action: "strike",
          outcome: "success",
          dc: { value: 18 },
          options: [],
          target: { token: "Scene.sc.Token.tok-t" },
          ...over,
        },
      },
    },
    updateSource: vi.fn(),
  };
}
const wingOption = () => ({ reactor, def: reactionDefById("wing-deflection"), ctx: { isPhysicalRanged: true } });

describe("interceptChatMessage (#963)", () => {
  it("turns a hit the bonus negates into a miss: outcome flag, flavor and commit flag", () => {
    mocks.collectDef.mockReturnValue([wingOption()]);
    const m = attackMsg();
    mod.interceptChatMessage(m, {});
    expect(m.updateSource).toHaveBeenCalledTimes(1);
    const patch = m.updateSource.mock.calls[0][0];
    expect(patch["flags.pf2e.context.outcome"]).toBe("failure");
    expect(patch["flags.pf2e-dungeon-crawl.reactionIntercept"]).toMatchObject({
      commitId: "cid-1", reactorId: "rc", defId: "wing-deflection", original: "success", adjusted: "failure", round: 2,
    });
    expect(patch.flavor).toContain('class="failure"');
    expect(patch.flavor).toContain("vs AC 18");
  });
  it("leaves non-attack, miss, AI-attacker and no-reaction messages untouched", () => {
    mocks.collectDef.mockReturnValue([wingOption()]);
    for (const m of [attackMsg({ type: "damage-roll" }), attackMsg({ outcome: "failure" }), attackMsg({ action: "cast-a-spell" })]) {
      mod.interceptChatMessage(m, {});
      expect(m.updateSource).not.toHaveBeenCalled();
    }
    mocks.excluded.mockReturnValue(false);
    const ai = attackMsg();
    mod.interceptChatMessage(ai, {});
    expect(ai.updateSource).not.toHaveBeenCalled();
    mocks.excluded.mockReturnValue(true);
    mocks.collectDef.mockReturnValue([]);
    const none = attackMsg();
    mod.interceptChatMessage(none, {});
    expect(none.updateSource).not.toHaveBeenCalled();
  });
  it("#1726: the verified-version list includes the live pf2e 8.7.2", () => {
    expect(mod.VERIFIED_INTERCEPT_PF2E_VERSIONS).toContain("8.7.2");
  });
  it("kill switch and unverified version disable it atomically; malformed data never throws", () => {
    mocks.collectDef.mockReturnValue([wingOption()]);
    setting = false;
    const off = attackMsg();
    mod.interceptChatMessage(off, {});
    expect(off.updateSource).not.toHaveBeenCalled();
    setting = true;
    mod.resetInterceptionState({ verified: false });
    mod.interceptChatMessage(off, {});
    expect(off.updateSource).not.toHaveBeenCalled();
    mod.resetInterceptionState({ verified: true });
    expect(() => mod.interceptChatMessage({ flags: {} }, {})).not.toThrow();
    expect(() => mod.interceptChatMessage(null, null)).not.toThrow();
  });
  it("a second attack the same round cannot spend the same reaction before the commit lands", () => {
    mocks.collectDef.mockReturnValue([wingOption()]);
    const a = attackMsg();
    const b = attackMsg();
    mod.interceptChatMessage(a, {});
    mod.interceptChatMessage(b, {});
    expect(a.updateSource).toHaveBeenCalled();
    expect(b.updateSource).not.toHaveBeenCalled();
  });
});

describe("commitInterceptedAttack (#963)", () => {
  const committed = (over = {}) => ({
    id: "m1",
    flags: {
      pf2e: { context: { options: [] } },
      "pf2e-dungeon-crawl": {
        reactionIntercept: {
          commitId: "c1", combatId: "cmb", reactorId: "rc", defId: "wing-deflection", attackerId: "ac",
          round: 2, original: "success", adjusted: "failure", rollTotal: 18, dcValue: 18, natural: 12, ...over,
        },
      },
    },
  });
  it("commits once: executes the reaction with the attack message id, idempotent on commitId", async () => {
    mocks.collectDef.mockReturnValue([wingOption()]);
    await mod.commitInterceptedAttack(committed());
    await mod.commitInterceptedAttack(committed());
    expect(mocks.execAc).toHaveBeenCalledTimes(1);
    expect(mocks.execAc.mock.calls[0][4]).toEqual({ attackMessageId: "m1" });
  });
  it("on a race (reaction already used) keeps the miss, posts a GM note, never retracts", async () => {
    mocks.used.mockReturnValue(true);
    await mod.commitInterceptedAttack(committed({ commitId: "c2" }));
    expect(mocks.execAc).not.toHaveBeenCalled();
    expect(combat.setFlag).toHaveBeenCalledWith("pf2e-dungeon-crawl", "reactionAttackMisses", expect.objectContaining({ m1: expect.any(Object) }));
    expect(ChatMessage.create).toHaveBeenCalled();
  });
  it("does nothing on a non-GM client or a message without the flag", async () => {
    mocks.isGm.mockReturnValue(false);
    await mod.commitInterceptedAttack(committed({ commitId: "c3" }));
    mocks.isGm.mockReturnValue(true);
    await mod.commitInterceptedAttack({ flags: {} });
    expect(mocks.execAc).not.toHaveBeenCalled();
  });
});

describe("interceptCreateItem (#963)", () => {
  const condition = (over = {}) => ({ type: "condition", slug: "frightened", parent: { documentName: "Actor", id: "a-r", type: "npc" }, ...over });
  const negateOption = () => ({ reactor, def: { id: "slough-skin", kind: "conditionNegate", priority: 1, policy: () => true }, ctx: {} });
  it("cancels a negated condition and commits on the GM client", async () => {
    combat.combatant = { id: "ac" };
    mocks.collectCond.mockReturnValue([negateOption()]);
    expect(mod.interceptCreateItem(condition(), {})).toBe(false);
    await Promise.resolve();
    expect(mocks.execCond).toHaveBeenCalledTimes(1);
  });
  it("does not cancel for non-conditions, no reaction, the module's own application, non-GM, or the reactor's own turn", () => {
    mocks.collectCond.mockReturnValue([negateOption()]);
    expect(mod.interceptCreateItem(condition({ type: "effect" }), {})).toBeUndefined();
    mocks.applyingCondition.mockReturnValue(true);
    expect(mod.interceptCreateItem(condition(), {})).toBeUndefined();
    mocks.applyingCondition.mockReturnValue(false);
    mocks.isGm.mockReturnValue(false);
    expect(mod.interceptCreateItem(condition(), {})).toBeUndefined();
    mocks.isGm.mockReturnValue(true);
    combat.combatant = { id: "rc" };
    expect(mod.interceptCreateItem(condition(), {})).toBeUndefined();
    combat.combatant = { id: "ac" };
    mocks.collectCond.mockReturnValue([]);
    expect(mod.interceptCreateItem(condition(), {})).toBeUndefined();
  });
  it("fails open when a lookup throws", () => {
    mocks.collectCond.mockImplementation(() => { throw new Error("boom"); });
    expect(mod.interceptCreateItem(condition(), {})).toBeUndefined();
  });
});

describe("interceptDamage and the applyDamage wrapper (#963)", () => {
  const sbOption = () => ({ reactor, def: reactionDefById("shield-block"), ctx: { shieldHardness: 3 } });
  const dmgArgs = (over = {}) => ({
    damage: { total: 10, instances: [{ type: "slashing" }] },
    token: { id: "tok-t" },
    item: { type: "weapon", actor: { id: "a-a" } },
    ...over,
  });
  it("commits Shield Block then requests it for physical weapon damage", async () => {
    mocks.collectDef.mockReturnValue([sbOption()]);
    const r = await mod.interceptDamage(reactor.actor, dmgArgs());
    expect(r.shieldBlockRequest).toBe(true);
    expect(mocks.execShield).toHaveBeenCalledTimes(1);
  });
  it("skips module-owned calls (no item), spells, a requested block, non-GM and ineligible reactors", async () => {
    mocks.collectDef.mockReturnValue([sbOption()]);
    expect(await mod.interceptDamage(reactor.actor, dmgArgs({ item: undefined }))).toBeNull();
    expect(await mod.interceptDamage(reactor.actor, dmgArgs({ item: { type: "spell", actor: { id: "a-a" } } }))).toBeNull();
    expect(await mod.interceptDamage(reactor.actor, dmgArgs({ shieldBlockRequest: true }))).toBeNull();
    mocks.isGm.mockReturnValue(false);
    expect(await mod.interceptDamage(reactor.actor, dmgArgs())).toBeNull();
    mocks.isGm.mockReturnValue(true);
    mocks.collectDef.mockReturnValue([]);
    expect(await mod.interceptDamage(reactor.actor, dmgArgs())).toBeNull();
    expect(mocks.execShield).not.toHaveBeenCalled();
  });
  it("applies nothing extra when the commit throws", async () => {
    mocks.collectDef.mockReturnValue([sbOption()]);
    mocks.execShield.mockRejectedValueOnce(new Error("x"));
    expect(await mod.interceptDamage(reactor.actor, dmgArgs())).toBeNull();
  });

  it("wraps once, passes adjusted args, always calls the original, never blocks on failure", async () => {
    const original = vi.fn().mockResolvedValue("ok");
    const documentClass = { prototype: { applyDamage: original } };
    expect(mod.installApplyDamageWrapper({ documentClass })).toBe(true);
    const wrapped = documentClass.prototype.applyDamage;
    expect(wrapped).not.toBe(original);
    mod.installApplyDamageWrapper({ documentClass });
    expect(documentClass.prototype.applyDamage).toBe(wrapped);

    mocks.collectDef.mockReturnValue([sbOption()]);
    await wrapped.call(reactor.actor, dmgArgs());
    expect(original.mock.calls[0][0].shieldBlockRequest).toBe(true);

    mocks.collectDef.mockImplementation(() => { throw new Error("boom"); });
    const args = dmgArgs();
    await expect(wrapped.call(reactor.actor, args)).resolves.toBe("ok");
    expect(original.mock.calls[1][0]).toBe(args);
  });
  describe("ally protection result (#1030)", () => {
    const wrapAndRun = async (protection) => {
      const original = vi.fn().mockResolvedValue("ok");
      const documentClass = { prototype: { applyDamage: original } };
      mod.installApplyDamageWrapper({ documentClass });
      mocks.allyProtection.mockResolvedValue(protection);
      const out = await documentClass.prototype.applyDamage.call(reactor.actor, dmgArgs());
      return { original, out };
    };
    it("Repent (negate) never calls the original applyDamage and does not run after", async () => {
      const after = vi.fn();
      const { original } = await wrapAndRun({ resistance: 0, negate: true, after });
      expect(original).not.toHaveBeenCalled();
      expect(after).not.toHaveBeenCalled();
    });
    it("Refuse calls the original with clean args (no marker leaks), then runs after", async () => {
      const after = vi.fn();
      const { original } = await wrapAndRun({ resistance: 5, negate: false, after });
      expect(original).toHaveBeenCalledTimes(1);
      expect(Object.keys(original.mock.calls[0][0])).not.toContain("__allyProtection");
      expect(Object.keys(original.mock.calls[0][0])).not.toContain("__allyResistance");
      expect(after).toHaveBeenCalledTimes(1);
    });
    it("no protection leaves the args untouched", async () => {
      const { original } = await wrapAndRun({ resistance: 0, negate: false, after: null });
      expect(Object.keys(original.mock.calls[0][0])).not.toContain("__allyProtection");
    });
    it("hands the damage total to the protection seam", async () => {
      await wrapAndRun({ resistance: 0, negate: false, after: null });
      expect(mocks.allyProtection).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.anything(), { incomingDamage: 10, allowNpc: true });
    });
  });
  it("does not install without applyDamage", () => {
    const documentClass = { prototype: {} };
    expect(mod.installApplyDamageWrapper({ documentClass })).toBe(false);
    expect(documentClass.prototype.applyDamage).toBeUndefined();
  });
});

describe("save reroll commit and hold (#1035)", () => {
  const flagged = (over = {}) => ({
    id: "m1",
    flags: { "pf2e-dungeon-crawl": { saveRerollReaction: { commitId: "sr1", combatId: "cmb", reactorId: "rc", defId: "cats-luck", saverId: "ac", round: 2, ...over } } },
  });

  it("the active GM commits a flagged save card exactly once (idempotent per commitId)", async () => {
    await mod.commitSaveReroll(flagged());
    await mod.commitSaveReroll(flagged());
    expect(mocks.commitReroll).toHaveBeenCalledTimes(1);
    expect(mocks.commitReroll.mock.calls[0][1]).toMatchObject({ reactorId: "rc", defId: "cats-luck" });
  });

  it("a non-GM client never commits, and an unflagged card is ignored", async () => {
    mocks.isGm.mockReturnValue(false);
    await mod.commitSaveReroll(flagged());
    mocks.isGm.mockReturnValue(true);
    await mod.commitSaveReroll({ id: "m2", flags: {} });
    expect(mocks.commitReroll).not.toHaveBeenCalled();
  });

  it("whispers the GM when the commit is no longer valid (the card stands)", async () => {
    mocks.commitReroll.mockResolvedValueOnce(false);
    await mod.commitSaveReroll(flagged({ commitId: "sr2" }));
    expect(ChatMessage.create).toHaveBeenCalledTimes(1);
    expect(ChatMessage.create.mock.calls[0][0].content).toContain("already spent");
  });

  it("a throwing commit never escapes", async () => {
    mocks.commitReroll.mockRejectedValueOnce(new Error("boom"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(mod.commitSaveReroll(flagged({ commitId: "sr3" }))).resolves.toBeUndefined();
    err.mockRestore();
  });

  it("#1612: the active GM commits an Unveil Secret reveal card exactly once (idempotent per commitId)", async () => {
    const card = (over = {}) => ({ id: "u1", flags: { "pf2e-dungeon-crawl": { unveilSecretReveal: { commitId: "us1", combatId: "cmb", dragonId: "d", rollerId: "r", markerId: "m", round: 2, ...over } } } });
    await mod.commitUnveilSecret(card());
    await mod.commitUnveilSecret(card());
    expect(mocks.commitReveal).toHaveBeenCalledTimes(1);
    expect(mocks.commitReveal.mock.calls[0][1]).toMatchObject({ dragonId: "d", markerId: "m" });
    mocks.isGm.mockReturnValue(false);
    await mod.commitUnveilSecret(card({ commitId: "us2" }));
    mocks.isGm.mockReturnValue(true);
    await mod.commitUnveilSecret({ id: "u3", flags: {} });
    expect(mocks.commitReveal).toHaveBeenCalledTimes(1);
  });

  it("#1612: a reveal whose reaction was already spent is whispered to the GM; a throwing commit never escapes", async () => {
    mocks.commitReveal.mockResolvedValueOnce(false);
    await mod.commitUnveilSecret({ id: "u4", flags: { "pf2e-dungeon-crawl": { unveilSecretReveal: { commitId: "us4", combatId: "cmb", dragonId: "d", rollerId: "r", markerId: "m", round: 2 } } } });
    expect(ChatMessage.create.mock.calls.at(-1)[0].content).toContain("already spent");
    mocks.commitReveal.mockRejectedValueOnce(new Error("boom"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(mod.commitUnveilSecret({ id: "u5", flags: { "pf2e-dungeon-crawl": { unveilSecretReveal: { commitId: "us5", combatId: "cmb" } } } })).resolves.toBeUndefined();
    err.mockRestore();
  });

  it("the hold timeout comes from the setting, and is 0 when the kill switch is off or a phase errored out", () => {
    setting = 2500;
    expect(mod.saveRerollHoldMs()).toBe(2500);
    setting = 0;
    expect(mod.saveRerollHoldMs()).toBe(0);
    setting = false; // kill switch (reactionInterception === false) -- the hold setting reads false too
    expect(mod.saveRerollHoldMs()).toBe(0);
    mod.resetInterceptionState({ verified: false });
    setting = 2500;
    expect(mod.saveRerollHoldMs()).toBe(0);
  });

  it("collectSaveRerollOptions hides a reactor this client already reserved", () => {
    const opt = { reactor: { id: "rc" }, def: { id: "cats-luck" } };
    mocks.collectSave.mockReturnValue([opt]);
    expect(mod.collectSaveRerollOptions(combat, {}, {})).toEqual([opt]);
    mod.reserveSaveRerollReactor({ id: "rc" }, combat);
    expect(mod.collectSaveRerollOptions(combat, {}, {})).toEqual([]);
  });
});

// #3187: pf2e names only LINKED tokens in speaker.token, so a human-driven unlinked attacker's Strike card carries
// speaker.actor and no token (the live shape recorded in scripts/save-speaker-combatant.mjs).
describe("interceptChatMessage, an unlinked attacker (#3187)", () => {
  const unlinkedAttack = (over = {}) => {
    const m = attackMsg(over);
    m.speaker = { scene: "sc", actor: "a-a", alias: "Fighter" };
    return m;
  };
  it("a speaker with only the actor is intercepted once, the attacker still required to be human-driven", () => {
    mocks.collectDef.mockReturnValue([wingOption()]);
    const m = unlinkedAttack();
    mod.interceptChatMessage(m, {});
    expect(m.updateSource).toHaveBeenCalledTimes(1);
    expect(m.updateSource.mock.calls[0][0]["flags.pf2e-dungeon-crawl.reactionIntercept"]).toMatchObject({ attackerId: "ac", reactorId: "rc" });
    expect(mocks.collectDef.mock.calls[0][2]).toBe(attacker);
    mocks.excluded.mockReturnValue(false);
    const ai = unlinkedAttack();
    mod.interceptChatMessage(ai, {});
    expect(ai.updateSource).not.toHaveBeenCalled();
  });
  it("two combatants of the attacker's actor intercept nothing and log one debug line; a stale token falls back to nothing", () => {
    mocks.collectDef.mockReturnValue([wingOption()]);
    combat.combatants.push({ ...attacker, id: "ac2", tokenId: "tok-a2" });
    const debug = vi.spyOn(console, "debug").mockImplementation(() => {});
    const twin = unlinkedAttack();
    mod.interceptChatMessage(twin, {});
    expect(twin.updateSource).not.toHaveBeenCalled();
    expect(debug).toHaveBeenCalledTimes(1);
    const stale = attackMsg();
    stale.speaker.token = "gone";
    mod.interceptChatMessage(stale, {});
    expect(stale.updateSource).not.toHaveBeenCalled();
    expect(debug).toHaveBeenCalledTimes(1);
    debug.mockRestore();
  });
  it("the target is still found by the target uuid's token id, and a message with no scene is silent", () => {
    mocks.collectDef.mockReturnValue([wingOption()]);
    const noTarget = unlinkedAttack({ target: { token: "Scene.sc.Token.nobody" } });
    const noScene = unlinkedAttack();
    noScene.speaker.scene = undefined;
    for (const m of [noTarget, noScene]) mod.interceptChatMessage(m, {});
    expect(noTarget.updateSource).not.toHaveBeenCalled();
    expect(noScene.updateSource).not.toHaveBeenCalled();
  });
});
