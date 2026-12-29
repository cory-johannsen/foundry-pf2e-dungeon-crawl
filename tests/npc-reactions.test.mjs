import { describe, it, expect, vi, afterEach } from "vitest";
import {
  REACTION_DEFS,
  REACTION_DECISION_TIMEOUT_MS,
  reactionDefById,
  reactionItemsFor,
  moveTriggerIndex,
  degreeOfSuccess,
  acBonusTurnsHitToMiss,
  decideReaction,
  fallbackReaction,
  defensiveReactionMode,
  reactionConfirmActionFor,
  isGmLessRunState,
  reactionGmNoteHtml,
} from "../scripts/npc-reactions.mjs";

const reaction = (name) => ({ type: "action", name, system: { actionType: { value: "reaction" } } });

describe("REACTION_DEFS", () => {
  it("covers the first-slice reactions, each with triggers, a kind, a priority and a policy", () => {
    expect(REACTION_DEFS.map((d) => d.id).sort()).toEqual(
      [
        "dying-strike", "electric-reflexes", "ferocity", "ghost-dodge", "material-leap", "preserve-prey", "reactive-strike",
        "reawaken", "responsive-recovery", "self-destruct", "exit-stage", // #2458
         "shield-block", "soul-feast",
        "swat-projectile", "twisting-tail", "wing-deflection", "wing-rebuff",
        "all-this-has-happened-before", "warning-howl", "spring-upon-prey", "rise-up",
        "golden-luck", "reality-twist", "abrogation-of-consequences", "cats-luck", "shift-fate",
        "distracting-frolic", "free-mind", "slough-skin", "frenzy", // #1669
        "divine-weapon", // #1700
        "debilitating-strike", "kharostan-wicked-bite", // #1701
        "bloodletting", // #2088
        "grit-and-tenacity", // #2289
        "sustaining-steel", // #1872
        "imperious-aura", "effortless-impulse", // #2166
        "unleash-psyche", // #2845
        "cloak-of-high-tide", // #3729
        "energy-ward", // #3336
        "hit-the-dirt", "deflecting-shot", // #1880
        "capture-spell", "canceling-rune", "reflect-spell", "retune", "counterspell", "alter-dweomer", // #1021
        "nimble-dodge", "retributive-strike", "flash-of-grandeur", // #962
        "slink", "crumble", "overwhelming-light", // #1027
        "glimpse-of-redemption", "iron-command", "liberating-step", // #1030
        "scuttle-away", // #1156
        "never-fall", "lifedrinker", "thus-always-to-tyrants", "numbing-strike", "warded-casting", "pallid-curse", // #1699
        "diplomatic-solution", // #1903
        "frightful-strike", "exquisite-pain", // #2379
        "censorious-lash", // #3290
        "icy-protection", // #2149
        "retract-body", "shell-block", "archons-protection", "archons-aegis", "glimpse-of-redemption-npc", // #1887
        "iron-command-npc", // #4189
        "instant-backup", // #2290
        "instant-return", "fake-out", "redirecting-shot", // #2288
        "nervous-retreat", // #3626
      ].sort(),
    );
    for (const def of REACTION_DEFS) {
      expect(def.triggers.length).toBeGreaterThan(0);
      expect(["strike", "acBonus", "damageReduction", "cancelDefeat", "dyingStrike", "delayedBlast", "exitStage",
        "healOnDeath", "saveAlly", "preserveDowned", "resurrect", "planarLeap",
        "initiativeBonus", "frightenNearby", "preInitiativeApproach", "damageGrapple",
        "ownSaveAdjust", "otherSaveAdjust", "conditionNegate",
        "counteractForSelf", "counteractRedirect", "counterCasting", "traditionPreEffect", "allyProtect",
        "escapeMove", "burrowAway", "counteractEffect",
        "allyProtectChoice", "selfChoice", "allyFree" /* #1030 */, "scuttleAway" /* #1156 */, "stepThenSelfEffect" /* #3626 */,
        "freeCancelDefeat", "healOnKill", "killAura", "ownStrikeEffect", "wardedCasting", "curseOnDamage" /* #1699 */, "frenzy" /* #1669 */, "divineWeapon" /* #1700 */, "debilitate", "chooseOneStrike" /* #1701 */, "nearbyBleedEffect" /* #2088 */, "allyAcBonus" /* #1880 */, "sustainingSteel" /* #1872 */, "initiativeSpell" /* #1903 */, "weaponSwap" /* #2290 */, "turnStartStance", "turnStartSustain", "unleashPsyche" /* #2845 */ /* #2166 */, "cloakOfHighTide" /* #3729 */, "resistTriggeringType" /* #3336 */, "bodyguardEffect" /* #2149 */, "instantReturn", "fakeOut", "redirectingShot" /* #2288 */, "strikeSaveRider" /* #2379 */]).toContain(def.kind);
      expect(typeof def.priority).toBe("number");
      expect(typeof def.policy).toBe("function");
    }
  });

  it("reactive-strike matches #202's names and limb variants, anchored at the start", () => {
    const def = reactionDefById("reactive-strike");
    expect(def.match.test("Reactive Strike")).toBe(true);
    expect(def.match.test("Attack of Opportunity (Jaws Only)")).toBe(true);
    expect(def.match.test("Attack of Opportunity (Special)")).toBe(true);
    expect(def.match.test("Not Reactive Strike")).toBe(false);
  });

  it("only Reactive Strike answers a ranged attack or an AI Stride's end (#202's triggers)", () => {
    const ids = (t) => REACTION_DEFS.filter((d) => d.triggers.includes(t)).map((d) => d.id);
    expect(ids("rangedAttack")).toEqual(["reactive-strike"]);
    expect(ids("strideEnd")).toEqual(["reactive-strike"]);
    expect(ids("manual").sort()).toEqual(["reactive-strike", "twisting-tail"]);
    expect(ids("move").sort()).toEqual(["reactive-strike", "twisting-tail", "wing-rebuff"]);
  });

  it("#960's save and condition rows answer only their own triggers, with matching names", () => {
    const ids = (t) => REACTION_DEFS.filter((d) => d.triggers.includes(t)).map((d) => d.id).sort();
    expect(ids("saveRolled")).toEqual([
      "abrogation-of-consequences", "capture-spell", "cats-luck", "distracting-frolic", "free-mind", "golden-luck", "grit-and-tenacity", "reality-twist",
      "reflect-spell", "shift-fate", // #1021: capture-spell / reflect-spell answer the reactor's own save
    ]);
    expect(ids("spellCast")).toEqual(["alter-dweomer", "canceling-rune", "counterspell", "reflect-spell", "retune"]);
    expect(ids("conditionIncoming")).toEqual(["slough-skin"]);
    expect(reactionDefById("cats-luck").match.test("Cat's Luck")).toBe(true);
    expect(reactionDefById("cats-luck").match.test("Cats Luck")).toBe(true);
    expect(reactionDefById("golden-luck").match.test("Golden Luck")).toBe(true);
    expect(reactionDefById("golden-luck").match.test("Not Golden Luck")).toBe(false);
  });

  it("the #959 death reactions answer only reducedToZero (#959)", () => {
    // #1019's subject-model rows answer another creature's drop.
    const ids = REACTION_DEFS.filter((d) => d.triggers.includes("reducedToZero") && !d.subject).map((d) => d.id);
    expect(ids.sort()).toEqual(["dying-strike", "exit-stage", "ferocity", "never-fall", "self-destruct"]); // #1699: Never Fall is a free row
    expect(reactionDefById("ferocity").match.test("Mortic Ferocity")).toBe(true);
    expect(reactionDefById("dying-strike").match.test("Death Slam")).toBe(true);
    expect(reactionDefById("self-destruct").match.test("Self-Destruct")).toBe(true);
  });

  it("the #1019 other-creature rows carry a subject filter and match their real item names", () => {
    const names = { "soul-feast": "Soul Feast", "responsive-recovery": "Responsive Recovery", "preserve-prey": "Preserve Prey", reawaken: "Reawaken!", "material-leap": "Material Leap" };
    for (const [id, name] of Object.entries(names)) {
      const def = reactionDefById(id);
      expect(def.subject).toBeTruthy();
      expect(def.match.test(name)).toBe(true);
      expect(def.match.test(`Not ${name}`)).toBe(false);
    }
    expect(reactionDefById("reawaken").match.test("Reawakening")).toBe(false);
    expect(REACTION_DEFS.filter((d) => d.triggers.includes("died")).map((d) => d.id).sort()).toEqual(["lifedrinker", "material-leap", "reawaken", "soul-feast", "thus-always-to-tyrants"]); // #1699
  });

  it("twisting-tail uses the item's own roll option, a tail Strike, and disrupts on a hit", () => {
    const def = reactionDefById("twisting-tail");
    expect(def).toMatchObject({ limb: "tail", rollOption: "twisting-tail", penalty: -2, disrupts: "hit" });
    expect(reactionDefById("wing-rebuff")).toMatchObject({ limb: "wing", disrupts: "push", moveTrigger: "entersReach" });
  });
});

describe("reactionItemsFor", () => {
  it("finds every registry reaction on the actor, ignoring non-reaction items and unknown reactions", () => {
    const actor = {
      items: [
        reaction("Attack of Opportunity (Tail Only)"),
        reaction("Shield Block"),
        reaction("Rage"),
        { type: "action", name: "Twisting Tail", system: { actionType: { value: "action" } } },
      ],
    };
    expect(reactionItemsFor(actor).map((r) => r.def.id)).toEqual(["reactive-strike", "shield-block"]);
  });

  it("returns nothing for a missing actor or item list", () => {
    expect(reactionItemsFor(null)).toEqual([]);
    expect(reactionItemsFor({})).toEqual([]);
  });
});

describe("moveTriggerIndex", () => {
  it("withinReach fires at the origin when the move starts in reach (uses a move action within reach)", () => {
    expect(moveTriggerIndex("withinReach", [true, false, false])).toBe(0);
  });

  it("withinReach fires when the mover leaves a square within reach mid-move", () => {
    expect(moveTriggerIndex("withinReach", [false, true, true])).toBe(1);
  });

  it("withinReach does not fire when the mover only ends its move in reach", () => {
    expect(moveTriggerIndex("withinReach", [false, false, true])).toBe(-1);
  });

  it("entersReach fires at the first square within reach when the origin was beyond it", () => {
    expect(moveTriggerIndex("entersReach", [false, false, true, true])).toBe(2);
  });

  it("entersReach never fires for a move that starts within reach", () => {
    expect(moveTriggerIndex("entersReach", [true, false, true])).toBe(-1);
  });

  it("a path with no movement never fires", () => {
    expect(moveTriggerIndex("withinReach", [true])).toBe(-1);
    expect(moveTriggerIndex("entersReach", [])).toBe(-1);
  });
});

describe("degreeOfSuccess", () => {
  it("uses the +/-10 critical bands", () => {
    expect(degreeOfSuccess(30, 20)).toBe("criticalSuccess");
    expect(degreeOfSuccess(20, 20)).toBe("success");
    expect(degreeOfSuccess(19, 20)).toBe("failure");
    expect(degreeOfSuccess(10, 20)).toBe("criticalFailure");
  });

  it("steps up on a natural 20 and down on a natural 1", () => {
    expect(degreeOfSuccess(19, 20, 20)).toBe("success");
    expect(degreeOfSuccess(20, 20, 1)).toBe("failure");
    expect(degreeOfSuccess(30, 20, 20)).toBe("criticalSuccess");
  });
});

describe("acBonusTurnsHitToMiss (AC-bonus policy)", () => {
  it("is true when the bonus turns a hit into a miss", () => {
    expect(acBonusTurnsHitToMiss({ rollTotal: 21, dcValue: 20, outcome: "success", natural: 10 }, 2)).toBe(true);
  });

  it("is false when the attack still hits with the bonus", () => {
    expect(acBonusTurnsHitToMiss({ rollTotal: 25, dcValue: 20, outcome: "success", natural: 10 }, 2)).toBe(false);
  });

  it("is false for an attack that already missed", () => {
    expect(acBonusTurnsHitToMiss({ rollTotal: 18, dcValue: 20, outcome: "failure", natural: 10 }, 2)).toBe(false);
  });

  it("is false for a critical hit that would only drop to a hit", () => {
    expect(acBonusTurnsHitToMiss({ rollTotal: 31, dcValue: 20, outcome: "criticalSuccess", natural: 15 }, 2)).toBe(false);
  });

  it("accounts for the natural 20 step-up (a 20 that still hits after the bonus stays a hit)", () => {
    expect(acBonusTurnsHitToMiss({ rollTotal: 21, dcValue: 20, outcome: "criticalSuccess", natural: 20 }, 2)).toBe(false);
  });

  it("is false without a DC (unknown AC)", () => {
    expect(acBonusTurnsHitToMiss({ rollTotal: 21, dcValue: null, outcome: "success" }, 2)).toBe(false);
  });

  it("swat-projectile's policy uses +4", () => {
    const ctx = { rollTotal: 23, dcValue: 20, outcome: "success", natural: 8 };
    expect(reactionDefById("swat-projectile").policy(ctx)).toBe(true);
    expect(reactionDefById("wing-deflection").policy(ctx)).toBe(false);
  });
});

describe("shield-block policy", () => {
  it("blocks only when the incoming damage exceeds the shield's Hardness", () => {
    const def = reactionDefById("shield-block");
    expect(def.policy({ incomingDamage: 9, shieldHardness: 5 })).toBe(true);
    expect(def.policy({ incomingDamage: 5, shieldHardness: 5 })).toBe(false);
  });
});

function option(id, { priority = 10, policy = true } = {}) {
  return { def: { id, label: id, priority, policy: () => policy }, ctx: {} };
}

describe("decideReaction (the hybrid)", () => {
  afterEach(() => vi.useRealTimers());

  it("does nothing with no eligible reaction", async () => {
    const requestDecision = vi.fn();
    expect(await decideReaction([], { reactorId: "r1", requestDecision })).toEqual({ choice: null, source: "policy", rationale: null });
    expect(requestDecision).not.toHaveBeenCalled();
  });

  it("uses the deterministic policy for exactly one eligible reaction, never calling the service", async () => {
    const requestDecision = vi.fn();
    const only = option("a");
    expect((await decideReaction([only], { reactorId: "r1", requestDecision })).choice).toBe(only);
    expect((await decideReaction([option("a", { policy: false })], { reactorId: "r1", requestDecision })).choice).toBeNull();
    expect(requestDecision).not.toHaveBeenCalled();
  });

  it("asks the service with every eligible reaction plus decline when several are eligible, and runs its pick", async () => {
    const a = option("a", { priority: 5 });
    const b = option("b", { priority: 20 });
    const requestDecision = vi.fn(async () => ({ candidateId: "reaction:a:r1", rationale: "because" }));
    const result = await decideReaction([a, b], { reactorId: "r1", requestDecision });
    expect(requestDecision).toHaveBeenCalledOnce();
    expect(requestDecision.mock.calls[0][0].candidates.map((c) => c.id)).toEqual(["reaction:a:r1", "reaction:b:r1", "decline"]);
    expect(result).toEqual({ choice: a, source: "model", rationale: "because" });
  });

  it("respects a decline pick", async () => {
    const requestDecision = vi.fn(async () => ({ candidateId: "decline", rationale: "save it" }));
    const result = await decideReaction([option("a"), option("b")], { reactorId: "r1", requestDecision });
    expect(result).toEqual({ choice: null, source: "declined", rationale: "save it" });
  });

  it("falls back to the highest-priority reaction whose policy says yes when the service throws", async () => {
    const low = option("low", { priority: 5 });
    const highNo = option("highNo", { priority: 30, policy: false });
    const mid = option("mid", { priority: 20 });
    const requestDecision = vi.fn(async () => {
      throw new Error("boom");
    });
    const result = await decideReaction([low, highNo, mid], { reactorId: "r1", requestDecision });
    expect(result.choice).toBe(mid);
    expect(result.source).toBe("fallback");
  });

  it("falls back after the 5 s timeout when the service never answers", async () => {
    vi.useFakeTimers();
    const a = option("a", { priority: 5 });
    const b = option("b", { priority: 20 });
    const requestDecision = vi.fn(() => new Promise(() => {}));
    const pending = decideReaction([a, b], { reactorId: "r1", requestDecision });
    await vi.advanceTimersByTimeAsync(REACTION_DECISION_TIMEOUT_MS - 1);
    let settled = false;
    pending.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    const result = await pending;
    expect(REACTION_DECISION_TIMEOUT_MS).toBe(5000);
    expect(result.choice).toBe(b);
    expect(result.source).toBe("fallback");
  });

  it("falls back immediately with no service configured", async () => {
    const b = option("b", { priority: 20 });
    expect((await decideReaction([option("a"), b], { reactorId: "r1", requestDecision: null })).choice).toBe(b);
    expect((await decideReaction([option("a"), b], { reactorId: "r1", requestDecision: async () => null })).choice).toBe(b);
  });

  it("falls back when the service picks an id it was never offered", async () => {
    const b = option("b", { priority: 20 });
    const result = await decideReaction([option("a"), b], { reactorId: "r1", requestDecision: async () => ({ candidateId: "strike:x" }) });
    expect(result.choice).toBe(b);
  });

  it("fallbackReaction returns null when no policy says yes", () => {
    expect(fallbackReaction([option("a", { policy: false })])).toBeNull();
  });
});

describe("defensiveReactionMode", () => {
  it("is automatic for an AI-driven attacker regardless of mode", () => {
    expect(defensiveReactionMode({ attackerIsPlayerDriven: false, gmLess: false })).toBe("automatic");
    expect(defensiveReactionMode({ attackerIsPlayerDriven: false, gmLess: true })).toBe("automatic");
  });

  it("is automatic -- never a confirm card -- for a player attack in a GM-less run", () => {
    expect(defensiveReactionMode({ attackerIsPlayerDriven: true, gmLess: true })).toBe("automatic");
  });

  it("asks the GM to confirm a player attack's reaction when a human GM runs the table", () => {
    expect(defensiveReactionMode({ attackerIsPlayerDriven: true, gmLess: false })).toBe("confirm");
  });
});

describe("isGmLessRunState", () => {
  it("is true only for a hosted, unfinished run", () => {
    expect(isGmLessRunState({ hostUserId: "u1" })).toBe(true);
    expect(isGmLessRunState({ hostUserId: "u1", completed: true })).toBe(false);
    expect(isGmLessRunState({ hostUserId: null })).toBe(false);
    expect(isGmLessRunState(null)).toBe(false);
  });
});

describe("reactionConfirmActionFor", () => {
  const message = { flags: { "pf2e-dungeon-crawl": { reactionConfirm: { combatId: "c1", confirmId: "k1" } } } };

  it("is enabled for a GM on a pending card", () => {
    expect(reactionConfirmActionFor(message, { isGM: true })).toEqual({ combatId: "c1", confirmId: "k1", enabled: true });
  });

  it("is disabled for a non-GM or a resolved card", () => {
    expect(reactionConfirmActionFor(message, { isGM: false }).enabled).toBe(false);
    const resolved = { flags: { "pf2e-dungeon-crawl": { reactionConfirm: { combatId: "c1", confirmId: "k1", resolved: true } } } };
    expect(reactionConfirmActionFor(resolved, { isGM: true }).enabled).toBe(false);
  });

  it("is null for any other message", () => {
    expect(reactionConfirmActionFor({ flags: {} }, { isGM: true })).toBeNull();
  });
});

describe("reactionGmNoteHtml", () => {
  it("wraps the note GM-only and escapes it", () => {
    expect(reactionGmNoteHtml("a <b>")).toBe('<div data-visibility="gm" class="pf2edc-agent-rationale"><em>a &lt;b&gt;</em></div>');
    expect(reactionGmNoteHtml(null)).toBe("");
  });
});
