import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { onFlurryCard, registerFlurryOfBlowsHooks, registerFlurryOfBlowsSocket, pickFlurryTargets, postFlurryDamage } from "../scripts/flurry-of-blows.mjs";
import { TRACKER_NAMESPACE } from "../scripts/defensive-advance-logic.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

function makeStrike({ outcomes = [2, 2], mod = 7, reach = 1, label = "fist", sharedRolls } = {}) {
  const rolls = [];
  const variants = [0, 1, 2].map((i) => ({
    roll: vi.fn(async (args) => {
      rolls.push(i);
      sharedRolls?.push({ label, variant: i, target: args?.target?.document?.id });
      return { degreeOfSuccess: outcomes[rolls.length - 1] ?? 0 };
    }),
  }));
  return {
    type: "strike", ready: true, totalModifier: mod, reach, label, variants, rolls,
    item: { system: { category: "unarmed" }, isMelee: true },
  };
}

// #1720: live shapes. game.user.targets is a UserTargets (Set subclass) of Token
// objects (id is a getter on the TokenDocument); combat.combatants is an
// EmbeddedCollection (Map subclass with find/get/contents).
class LiveToken { constructor(id) { this.document = { id }; } get id() { return this.document.id; } }
class LiveUserTargets extends Set {}
class LiveCollection extends Map {
  find(fn) { for (const v of this.values()) if (fn(v)) return v; return undefined; }
  get contents() { return [...this.values()]; }
}

function world({ strike = makeStrike(), extraStrikes = [], agent = false, current = true, defeated = false, log = [{ msgId: "m1" }], targets, hostile = true, enemies = ["t2"], live = false } = {}) {
  const enemyCombatants = enemies.map((tid) => ({
    id: `c${tid.slice(1)}`, tokenId: tid, name: `Enemy ${tid}`, isDefeated: false, token: { id: tid }, actor: { attributes: {} },
  }));
  const targetCombatant = enemyCombatants[0];
  const mover = {
    id: "c1", tokenId: "t1", token: { id: "t1" }, isDefeated: defeated, // #4441: a live combatant always has its token; the distance now reads it through the troop segments
    getFlag: (scope, key) => (scope === MODULE_ID && key === "agentControlled" ? agent : undefined),
    flags: { [TRACKER_NAMESPACE]: { log } },
    actor: { system: { actions: [strike, ...extraStrikes] } },
  };
  const all = [mover, ...enemyCombatants];
  const combatants = live
    ? new LiveCollection(all.map((c) => [c.id, c]))
    : { find: (fn) => all.find(fn), get: (id) => all.find((c) => c.id === id) };
  const combat = {
    id: "k1", round: 2, started: true, scene: { id: "s1", grid: { size: 100, distance: 5 } },
    combatant: current ? mover : { id: "other" },
    combatants,
  };
  const tokenOf = live ? (id) => new LiveToken(id) : (id) => ({ id, document: { id } });
  const mkTargets = (ids) => (live ? new LiveUserTargets(ids.map(tokenOf)) : new Set(ids.map(tokenOf)));
  const game = {
    user: { id: "u1", targets: targets ?? mkTargets(enemies) },
    combats: { contents: [combat], get: () => combat },
  };
  return { mover, combat, game, strike, targetCombatant, enemyCombatants, tokenOf, mkTargets };
}
const card = (over = {}) => ({
  id: "m1", author: { id: "u1" }, speaker: { scene: "s1", token: "t1" },
  flags: { pf2e: { origin: { type: "feat", rollOptions: ["origin:item:slug:flurry-of-blows"] } } },
  ...over,
});
const mkDeps = (w, over = {}) => ({
  game: w.game, log: { error: vi.fn(), warn: vi.fn(), debug: vi.fn() }, notify: vi.fn(),
  sleepFn: vi.fn(async () => {}), isModuleCombat: () => true,
  areHostile: () => true, chebyshevSquares: () => 1, actionReachSquares: () => 1,
  withDialogsSuppressed: async (_g, fn) => fn(),
  rollStrikeDamage: vi.fn(async (_s, { outcome }) => ({ total: 6, outcome })),
  postDamage: vi.fn(async () => {}),
  wouldDefeat: () => false,
  isFlourish: () => false,
  pickTargets: vi.fn(async (_eligible, defaults) => defaults),
  announceTargets: vi.fn(async () => {}),
  ...over,
});
const NS = "PF2EDC.Dungeon.Combat.Flurry";

describe("onFlurryCard", () => {
  it("rolls both Strikes at MAP steps [v, v+1] and posts combined damage once", async () => {
    const w = world(); const deps = mkDeps(w);
    await onFlurryCard(card(), deps);
    expect(w.strike.rolls).toEqual([0, 1]);
    expect(deps.rollStrikeDamage).toHaveBeenCalledTimes(2);
    for (const call of deps.rollStrikeDamage.mock.calls) expect(call[1].createMessage).toBe(false);
    expect(deps.postDamage).toHaveBeenCalledTimes(1);
    expect(deps.postDamage.mock.calls[0][0].hits).toHaveLength(2);
  });

  it("starts from the current MAP step", async () => {
    const w = world({ log: [{ msgId: "m1" }, { msgId: "a", isMapRelevant: true, type: "attack" }] });
    await onFlurryCard(card(), mkDeps(w));
    expect(w.strike.rolls).toEqual([1, 2]);
  });

  it("posts a single hit's damage once when only one Strike hits", async () => {
    const w = world({ strike: makeStrike({ outcomes: [0, 3] }) }); const deps = mkDeps(w);
    await onFlurryCard(card(), deps);
    expect(deps.rollStrikeDamage).toHaveBeenCalledTimes(1);
    expect(deps.postDamage.mock.calls[0][0].hits).toHaveLength(1);
    expect(deps.postDamage.mock.calls[0][0].hits[0].outcome).toBe("criticalSuccess");
  });

  it("posts no damage when both Strikes miss", async () => {
    const w = world({ strike: makeStrike({ outcomes: [0, 0] }) }); const deps = mkDeps(w);
    await onFlurryCard(card(), deps);
    expect(w.strike.rolls).toEqual([0, 1]);
    expect(deps.postDamage).not.toHaveBeenCalled();
  });

  it("skips the second Strike when the first hit alone would defeat the target", async () => {
    const w = world(); const deps = mkDeps(w, { wouldDefeat: () => true });
    await onFlurryCard(card(), deps);
    expect(w.strike.rolls).toEqual([0]);
    expect(deps.postDamage).toHaveBeenCalledTimes(1);
    expect(deps.postDamage.mock.calls[0][0].hits).toHaveLength(1);
  });

  it.each([
    ["another user's card", { author: { id: "u2" } }, {}, {}],
    ["an AI-controlled combatant", {}, { agent: true }, {}],
    ["not the combatant's turn", {}, { current: false }, {}],
    ["a defeated combatant", {}, { defeated: true }, {}],
    ["outside a module combat", {}, {}, { isModuleCombat: () => false }],
    ["another feat", { flags: { pf2e: { origin: { type: "feat", rollOptions: ["origin:item:slug:defensive-advance"] } } } }, {}, {}],
  ])("does nothing for %s", async (_n, msgOver, worldOver, depsOver) => {
    const w = world(worldOver); const deps = mkDeps(w, depsOver);
    await onFlurryCard(card(msgOver), deps);
    expect(w.strike.rolls).toEqual([]);
    expect(deps.notify).not.toHaveBeenCalled();
    expect(deps.postDamage).not.toHaveBeenCalled();
  });

  it("logs a debug line at a silent early return", async () => {
    const w = world({ agent: true }); const deps = mkDeps(w);
    await onFlurryCard(card(), deps);
    expect(deps.log.debug).toHaveBeenCalled();
    expect(deps.log.debug.mock.calls[0][0]).toMatch(/^pf2e-dungeon-crawl \| #1718:/);
  });

  it("notifies and rolls nothing with no target", async () => {
    const w = world({ targets: new Set() }); const deps = mkDeps(w);
    await onFlurryCard(card(), deps);
    expect(deps.notify).toHaveBeenCalledWith(`${NS}.NoTarget`);
    expect(w.strike.rolls).toEqual([]);
  });

  it("notifies NoTarget and rolls nothing for an ally, a defeated target or self", async () => {
    const w = world(); const deps = mkDeps(w, { areHostile: () => false });
    await onFlurryCard(card(), deps);
    expect(deps.notify).toHaveBeenCalledWith(`${NS}.NoTarget`);
    expect(w.strike.rolls).toEqual([]);
    const w1 = world(); w1.targetCombatant.isDefeated = true; const deps1 = mkDeps(w1);
    await onFlurryCard(card(), deps1);
    expect(deps1.notify).toHaveBeenCalledWith(`${NS}.NoTarget`);
    const w2 = world(); w2.game.user.targets = w2.mkTargets(["t1"]); const deps2 = mkDeps(w2);
    await onFlurryCard(card(), deps2);
    expect(deps2.notify).toHaveBeenCalledWith(`${NS}.NoTarget`);
    expect(w2.strike.rolls).toEqual([]);
  });

  it("notifies when there is no unarmed Strike in reach", async () => {
    const w = world(); const deps = mkDeps(w, { chebyshevSquares: () => 3 });
    await onFlurryCard(card(), deps);
    expect(deps.notify).toHaveBeenCalledWith(`${NS}.NoStrike`);
    expect(w.strike.rolls).toEqual([]);
    const armed = world({ strike: { ...makeStrike(), item: { system: { category: "martial" }, isMelee: true } } });
    const d2 = mkDeps(armed);
    await onFlurryCard(card(), d2);
    expect(d2.notify).toHaveBeenCalledWith(`${NS}.NoStrike`);
  });

  it("refuses a second flourish this turn", async () => {
    const w = world({ log: [{ msgId: "old" }, { msgId: "m1" }] });
    const deps = mkDeps(w, { isFlourish: (id) => id === "old" });
    await onFlurryCard(card(), deps);
    expect(deps.notify).toHaveBeenCalledWith(`${NS}.FlourishUsed`);
    expect(w.strike.rolls).toEqual([]);
  });

  it("logs a thrown Strike error once and does not escape", async () => {
    const w = world(); const deps = mkDeps(w);
    w.strike.variants[0].roll = vi.fn(async () => { throw new Error("boom"); });
    await expect(onFlurryCard(card(), deps)).resolves.toBeUndefined();
    expect(deps.log.error).toHaveBeenCalledTimes(1);
  });
});

describe.each([["plain Set", false], ["live UserTargets of Tokens", true]])("Flurry target picker (%s)", (_n, live) => {
  it("one eligible target never opens the picker and Strikes it twice", async () => {
    const w = world({ live }); const deps = mkDeps(w);
    await onFlurryCard(card(), deps);
    expect(deps.pickTargets).not.toHaveBeenCalled();
    expect(w.strike.rolls).toEqual([0, 1]);
  });

  it("two eligible targets open the picker once with the nearest two as defaults", async () => {
    const w = world({ live, enemies: ["t2", "t3"] });
    const dist = { t2: 4, t3: 1 };
    const deps = mkDeps(w, { chebyshevSquares: (_a, b) => dist[b.id], actionReachSquares: () => 9 });
    await onFlurryCard(card(), deps);
    expect(deps.pickTargets).toHaveBeenCalledTimes(1);
    const [eligible, defaults] = deps.pickTargets.mock.calls[0];
    expect(eligible.map((e) => e.combatant.tokenId)).toEqual(["t2", "t3"]);
    expect(defaults.first.combatant.tokenId).toBe("t3");
    expect(defaults.second.combatant.tokenId).toBe("t2");
  });

  it("three eligible targets list all three and default the nearest two", async () => {
    const w = world({ live, enemies: ["t2", "t3", "t4"] });
    const dist = { t2: 5, t3: 2, t4: 1 };
    const deps = mkDeps(w, { chebyshevSquares: (_a, b) => dist[b.id], actionReachSquares: () => 9 });
    await onFlurryCard(card(), deps);
    const [eligible, defaults] = deps.pickTargets.mock.calls[0];
    expect(eligible).toHaveLength(3);
    expect([defaults.first.combatant.tokenId, defaults.second.combatant.tokenId]).toEqual(["t4", "t3"]);
  });

  it("a targeted ally beside two enemies is ignored, not an error", async () => {
    const w = world({ live, enemies: ["t2", "t3", "t4"] });
    const deps = mkDeps(w, { areHostile: (_c, _m, target) => target.tokenId !== "t4" });
    await onFlurryCard(card(), deps);
    expect(deps.pickTargets.mock.calls[0][0]).toHaveLength(2);
    expect(deps.notify).not.toHaveBeenCalled();
  });

  it("a cancelled picker posts Cancelled, rolls nothing and does not throw", async () => {
    const w = world({ live, enemies: ["t2", "t3"] });
    const deps = mkDeps(w, { pickTargets: vi.fn(async () => null) });
    await expect(onFlurryCard(card(), deps)).resolves.toBeUndefined();
    expect(deps.notify).toHaveBeenCalledWith(`${NS}.Cancelled`);
    expect(w.strike.rolls).toEqual([]);
    expect(deps.postDamage).not.toHaveBeenCalled();
    expect(deps.log.error).not.toHaveBeenCalled();
  });

  it("opens the picker before the system dialogs are suppressed", async () => {
    const w = world({ live, enemies: ["t2", "t3"] });
    const order = [];
    const deps = mkDeps(w, {
      pickTargets: vi.fn(async (_e, defaults) => { order.push("pick"); return defaults; }),
      withDialogsSuppressed: async (_g, fn) => { order.push("suppress"); return fn(); },
    });
    await onFlurryCard(card(), deps);
    expect(order).toEqual(["pick", "suppress"]);
  });
});

describe("pickFlurryTargets (the DialogV2.prompt contract)", () => {
  afterEach(() => { delete globalThis.foundry; delete globalThis.game; });
  const eligible = [
    { token: { id: "t2" }, combatant: { id: "c2", name: "Ogre" } },
    { token: { id: "t3" }, combatant: { id: "c3", name: "Goblin" } },
    { token: { id: "t4" }, combatant: { id: "c4", name: "Orc" } },
  ];
  const stubPrompt = (impl) => {
    const prompt = vi.fn(impl);
    globalThis.foundry = { applications: { api: { DialogV2: { prompt } } } };
    globalThis.game = { i18n: { localize: (k) => k } };
    return prompt;
  };

  it("prompts with two selects (defaults selected), rejectClose false, and maps the callback value to entries", async () => {
    const prompt = stubPrompt(async (config) => {
      const form = { elements: { first: { value: "c3" }, second: { value: "c4" } } };
      return config.ok.callback(null, { form });
    });
    const r = await pickFlurryTargets(eligible, { first: eligible[1], second: eligible[0] });
    expect(r).toEqual({ first: eligible[1], second: eligible[2] });
    const config = prompt.mock.calls[0][0];
    expect(config.rejectClose).toBe(false);
    expect(config.content).toContain('name="first"');
    expect(config.content).toContain('name="second"');
    for (const e of eligible) expect(config.content).toContain(e.combatant.name);
    expect(config.content).toMatch(/<option value="c3" selected>/);
    expect(config.content).toMatch(/<option value="c2" selected>/);
    expect(config.window.title).toBe(`${NS}.PickerTitle`);
  });

  it("resolves null when the dialog is closed (rejectClose false returns null) or cancelled", async () => {
    stubPrompt(async () => null);
    expect(await pickFlurryTargets(eligible, { first: eligible[0], second: eligible[1] })).toBeNull();
  });

  it("resolves null when the dialog rejects", async () => {
    stubPrompt(async () => { throw new Error("closed"); });
    expect(await pickFlurryTargets(eligible, { first: eligible[0], second: eligible[1] })).toBeNull();
  });
});

describe("Flurry language keys (#1720)", () => {
  const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
  it("has every new key and no MultipleTargets", () => {
    for (const k of ["PickerTitle", "PickFirst", "PickSecond", "Cancelled", "Targets"]) expect(lang[`${NS}.${k}`], k).toBeTruthy();
    expect(lang[`${NS}.Targets`]).toContain("{first}");
    expect(lang[`${NS}.Targets`]).toContain("{second}");
    expect(`${NS}.MultipleTargets` in lang).toBe(false);
    expect(lang[`${NS}.NoTarget`]).not.toMatch(/exactly one/);
    expect(lang[`${NS}.PickFirst`]).toBe("First Strike at");
    expect(lang[`${NS}.PickSecond`]).toBe("Second Strike at");
  });
});

describe.each([["plain Set", false], ["live UserTargets of Tokens", true]])("Flurry at two creatures (%s)", (_n, live) => {
  // t2 is at 1 square, t3 at 2: the fist (mod 9, reach 1) reaches t2 only, the staff (mod 5, reach 3) is the best that reaches t3.
  const DIST = { t2: 1, t3: 2 };
  const setup = ({ outcomes = [2, 2], picks, ...over } = {}) => {
    const sharedRolls = [];
    const fist = makeStrike({ outcomes: [outcomes[0], outcomes[1]], mod: 9, reach: 1, label: "fist", sharedRolls });
    const staff = makeStrike({ outcomes: [outcomes[1], outcomes[1]], mod: 5, reach: 3, label: "staff", sharedRolls });
    const w = world({ live, strike: fist, extraStrikes: [staff], enemies: ["t2", "t3"] });
    const by = (tid) => w.enemyCombatants.find((c) => c.tokenId === tid);
    const deps = mkDeps(w, {
      chebyshevSquares: (_a, b) => DIST[b.id],
      actionReachSquares: (a) => a.reach,
      pickTargets: vi.fn(async (eligible) => {
        const e = (tid) => eligible.find((x) => x.combatant.tokenId === tid);
        const [f, sc] = picks ?? ["t2", "t3"];
        return { first: e(f), second: e(sc) };
      }),
      ...over,
    });
    return { w, deps, fist, staff, sharedRolls, by };
  };

  it("rolls each Strike at its own target at variants [v, v+1] and never combines the damage", async () => {
    const { w, deps, fist, staff, sharedRolls, by } = setup();
    await onFlurryCard(card(), deps);
    expect(sharedRolls).toEqual([
      { label: "fist", variant: 0, target: "t2" },
      { label: "staff", variant: 1, target: "t3" },
    ]);
    expect(deps.postDamage).toHaveBeenCalledTimes(2);
    const [a, b] = deps.postDamage.mock.calls.map((c) => c[0]);
    expect(a.hits).toHaveLength(1); expect(b.hits).toHaveLength(1);
    expect(a.target).toBe(by("t2")); expect(a.strike).toBe(fist);
    expect(b.target).toBe(by("t3")); expect(b.strike).toBe(staff);
    expect(w.strike.rolls).toEqual([0]);
  });

  it("each Strike's damage roll receives its own Strike and target", async () => {
    const { deps, fist, staff, by } = setup();
    await onFlurryCard(card(), deps);
    const calls = deps.rollStrikeDamage.mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0][0]).toBe(fist); expect(calls[0][1].target.document).toBe(by("t2").token);
    expect(calls[1][0]).toBe(staff); expect(calls[1][1].target.document).toBe(by("t3").token);
    for (const c of calls) expect(c[1].createMessage).toBe(false);
  });

  it("starts from the current MAP step for two creatures too", async () => {
    const sharedRolls = [];
    const fist = makeStrike({ outcomes: [2, 2], mod: 9, reach: 1, label: "fist", sharedRolls });
    const staff = makeStrike({ outcomes: [2, 2], mod: 5, reach: 3, label: "staff", sharedRolls });
    const w = world({ live, strike: fist, extraStrikes: [staff], enemies: ["t2", "t3"], log: [{ msgId: "m1" }, { msgId: "a", isMapRelevant: true, type: "attack" }] });
    const deps = mkDeps(w, { chebyshevSquares: (_a, b) => DIST[b.id], actionReachSquares: (a) => a.reach });
    await onFlurryCard(card(), deps);
    expect(sharedRolls.map((r) => r.variant)).toEqual([1, 2]);
  });

  it("the first Strike killing creature A does not skip the second Strike at B", async () => {
    const { deps, sharedRolls } = setup({ wouldDefeat: () => true });
    await onFlurryCard(card(), deps);
    expect(sharedRolls.map((r) => r.target)).toEqual(["t2", "t3"]);
    expect(deps.postDamage).toHaveBeenCalledTimes(2);
  });

  it("A hit and B missed posts one damage message for A", async () => {
    const { deps, by } = setup({ outcomes: [2, 0] });
    await onFlurryCard(card(), deps);
    expect(deps.postDamage).toHaveBeenCalledTimes(1);
    expect(deps.postDamage.mock.calls[0][0].target).toBe(by("t2"));
  });

  it("A missed and B hit posts one damage message for B", async () => {
    const { deps, by } = setup({ outcomes: [0, 3] });
    await onFlurryCard(card(), deps);
    expect(deps.postDamage).toHaveBeenCalledTimes(1);
    expect(deps.postDamage.mock.calls[0][0].target).toBe(by("t3"));
    expect(deps.postDamage.mock.calls[0][0].hits[0].outcome).toBe("criticalSuccess");
  });

  it("both Strikes missing posts no damage", async () => {
    const { deps } = setup({ outcomes: [0, 0] });
    await onFlurryCard(card(), deps);
    expect(deps.postDamage).not.toHaveBeenCalled();
  });

  it("the creature of the first Strike gets its damage first when picked the other way round", async () => {
    const { deps, by } = setup({ picks: ["t3", "t2"] });
    await onFlurryCard(card(), deps);
    expect(deps.postDamage.mock.calls.map((c) => c[0].target)).toEqual([by("t3"), by("t2")]);
  });

  it("a creature out of every Strike's reach posts NoStrike and rolls nothing", async () => {
    const { deps, sharedRolls } = setup({ chebyshevSquares: (_a, b) => (b.id === "t3" ? 9 : 1) });
    await onFlurryCard(card(), deps);
    expect(deps.notify).toHaveBeenCalledWith(`${NS}.NoStrike`);
    expect(sharedRolls).toEqual([]);
    expect(deps.postDamage).not.toHaveBeenCalled();
  });

  it("announces both creatures once", async () => {
    const { deps, by } = setup();
    await onFlurryCard(card(), deps);
    expect(deps.announceTargets).toHaveBeenCalledTimes(1);
    const arg = deps.announceTargets.mock.calls[0][0];
    expect(arg.first).toBe(by("t2")); expect(arg.second).toBe(by("t3"));
  });

  it("the same creature picked twice behaves as today: one combined message, no announcement", async () => {
    const { deps, sharedRolls } = setup({
      picks: ["t2", "t2"],
    });
    await onFlurryCard(card(), deps);
    expect(sharedRolls.map((r) => r.target)).toEqual(["t2", "t2"]);
    expect(deps.postDamage).toHaveBeenCalledTimes(1);
    expect(deps.postDamage.mock.calls[0][0].hits).toHaveLength(2);
    expect(deps.announceTargets).not.toHaveBeenCalled();
  });

  it("the same creature picked twice still skips the second Strike when the first would defeat it", async () => {
    const { deps, sharedRolls } = setup({ picks: ["t2", "t2"], wouldDefeat: () => true });
    await onFlurryCard(card(), deps);
    expect(sharedRolls).toHaveLength(1);
    expect(deps.postDamage).toHaveBeenCalledTimes(1);
    expect(deps.postDamage.mock.calls[0][0].hits).toHaveLength(1);
  });
});

describe("postFlurryDamage names its target", () => {
  afterEach(() => { delete globalThis.CONFIG; delete globalThis.game; delete globalThis.ChatMessage; });
  it("puts the target's name in the flavor", async () => {
    const toMessage = vi.fn(async () => {});
    globalThis.CONFIG = { Dice: { rolls: [] } };
    globalThis.game = { userId: "u1", i18n: { localize: () => "Flurry of Blows damage" }, settings: { get: () => "roll" } };
    globalThis.ChatMessage = { getSpeaker: () => ({}) };
    await postFlurryDamage({
      strike: { item: { type: "weapon" } }, mover: { actor: {}, token: {} },
      target: { name: "Ogre <b>", actor: { uuid: "A" }, token: { uuid: "T" } },
      hits: [{ roll: { toMessage }, outcome: "success" }],
    });
    const flavor = toMessage.mock.calls[0][0].flavor;
    expect(flavor).toContain("Ogre &lt;b&gt;");
    expect(flavor).toContain("Flurry of Blows damage");
  });
});

describe("postFlurryDamage title key (#1754)", () => {
  afterEach(() => { delete globalThis.CONFIG; delete globalThis.game; delete globalThis.ChatMessage; });
  it("uses the caller's title key (Triangle Shot) and Flurry's by default", async () => {
    const toMessage = vi.fn(async () => {});
    globalThis.CONFIG = { Dice: { rolls: [] } };
    globalThis.game = { userId: "u1", i18n: { localize: (k) => k }, settings: { get: () => "roll" } };
    globalThis.ChatMessage = { getSpeaker: () => ({}) };
    const base = { strike: { item: { type: "weapon" } }, mover: { actor: {}, token: {} }, target: { name: "Ogre", actor: { uuid: "A" }, token: { uuid: "T" } }, hits: [{ roll: { toMessage }, outcome: "success" }] };
    await postFlurryDamage({ ...base, titleKey: "PF2EDC.Dungeon.Combat.TriangleShot.DamageTitle" });
    await postFlurryDamage(base);
    expect(toMessage.mock.calls[0][0].flavor).toContain("PF2EDC.Dungeon.Combat.TriangleShot.DamageTitle");
    expect(toMessage.mock.calls[1][0].flavor).toContain("PF2EDC.Dungeon.Combat.Flurry.DamageTitle");
  });
});

describe("registerFlurryOfBlowsHooks", () => {
  it("registers createChatMessage", () => {
    const on = vi.fn();
    registerFlurryOfBlowsHooks({ on });
    expect(on).toHaveBeenCalledWith("createChatMessage", expect.any(Function));
  });
});

describe("registerFlurryOfBlowsSocket (#2642)", () => {
  it("installs the relay listener on the module channel", () => {
    const sockOn = vi.fn();
    registerFlurryOfBlowsSocket({ on: sockOn });
    expect(sockOn).toHaveBeenCalledWith("module.pf2e-dungeon-crawl", expect.any(Function));
  });
});
