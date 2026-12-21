import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { setup, mimic, record, useTable, dropTable, MODULE_ID } from "./helpers/sound-mimicry-fixture.mjs";
import { setSoundMimicryHost, spendSoundMimicry } from "../scripts/sound-mimicry.mjs";
import {
  reevaluateListened, reevaluateName, lastSaveRollOf, buildCardContent, postMimicryCard, onListenedButton, onNameButton, bindSoundMimicryCard, cardOf, listenedIsSpent,
} from "../scripts/sound-mimicry-controls.mjs";
import { setOngoingTable } from "../scripts/npc-ongoing-effects.mjs";
import { degreeVsDc } from "../scripts/combat-primitives.mjs";
import { getNpcAbilityImmunityUntil } from "../scripts/combat-leaves.mjs";
import { immunityKey } from "../scripts/immunity-effect.mjs";

// #3294: the GM's correction buttons. Live shapes: the Leucrotta and its listeners are UNLINKED synthetic actors (Will DC at actor.saves.will.dc.value live,
// a number at system.saves.will.dc on the source), combatants a Collection live beside a plain Array, the message flag a plain object at
// flags["pf2e-dungeon-crawl"], the combat record read through getFlag (undefined once spent, never null), the save roll { total, natural }.
beforeEach(() => { useTable(); setOngoingTable([]); });
afterEach(() => { dropTable(); setOngoingTable(null); setSoundMimicryHost(null); vi.restoreAllMocks(); });

describe("reevaluateListened (pure)", () => {
  const ls = [{ id: "a", dc: 17 }, { id: "b", dc: 18 }, { id: "c", dc: 22 }];
  it("adds a listener only when the +4 reaches its DC", () => {
    expect(reevaluateListened({ total: 13, natural: 10, listeners: ls, deceivedIds: [] }, degreeVsDc).addedIds).toEqual(["a"]); // 17 meets 17, 17 misses 18
    expect(reevaluateListened({ total: 14, natural: 10, listeners: ls, deceivedIds: [] }, degreeVsDc).addedIds).toEqual(["a", "b"]);
  });
  it("a natural 20 steps the degree up and a natural 1 down, as degreeVsDc does", () => {
    expect(reevaluateListened({ total: 13, natural: 20, listeners: ls, deceivedIds: [] }, degreeVsDc).addedIds).toEqual(["a", "b", "c"]); // 17 vs 22: failure, a 20 makes it a success
    expect(reevaluateListened({ total: 13, natural: 1, listeners: ls, deceivedIds: [] }, degreeVsDc).addedIds).toEqual([]); // 17 meets 17 but a 1 drops it to a failure
  });
  it("never adds a deceived listener twice, and ignores an unreadable total or DC", () => {
    expect(reevaluateListened({ total: 20, natural: 10, listeners: ls, deceivedIds: ["a"] }, degreeVsDc).addedIds).toEqual(["b", "c"]); // 24 beats 18 and 22; a was already deceived
    expect(reevaluateListened({ total: NaN, listeners: ls }, degreeVsDc).addedIds).toEqual([]);
    expect(reevaluateListened({ total: 20, natural: 10, listeners: [{ id: "x", dc: null }, { id: "y", dc: 10 }, { id: "y", dc: 10 }] }, degreeVsDc).addedIds).toEqual(["y"]);
  });
});

describe("reevaluateName (pure)", () => {
  it("flips a success to a failure at the DC+2 boundary, and not when the total still clears it", () => {
    expect(reevaluateName({ total: 19, natural: 10, dc: 19, nameDcBonus: 2 }, degreeVsDc).flips).toBe(true);
    expect(reevaluateName({ total: 20, natural: 10, dc: 19, nameDcBonus: 2 }, degreeVsDc).flips).toBe(true);
    expect(reevaluateName({ total: 21, natural: 10, dc: 19, nameDcBonus: 2 }, degreeVsDc).flips).toBe(false);
  });
  it("does not flip a creature that already failed", () => {
    expect(reevaluateName({ total: 12, natural: 10, dc: 19, nameDcBonus: 2 }, degreeVsDc).flips).toBe(false);
    expect(reevaluateName({ total: 25, natural: 10, dc: 19, nameDcBonus: 2, succeeded: false }, degreeVsDc).flips).toBe(false);
  });
  it("a natural 20 or 1 still moves the degree", () => {
    expect(reevaluateName({ total: 19, natural: 20, dc: 19, nameDcBonus: 2 }, degreeVsDc).flips).toBe(false); // 19 vs 21 is a failure, a natural 20 lifts it to a success
    expect(reevaluateName({ total: 29, natural: 1, dc: 19, nameDcBonus: 2 }, degreeVsDc).flips).toBe(true); // 29 vs 19 is a critical success, a natural 1 drops it to a success; vs 21 it is a success, dropped to a failure
  });
  it("the stored outcome decides whether the creature succeeded, not a recomputed degree", () => {
    expect(reevaluateName({ total: 20, natural: 10, dc: 19, nameDcBonus: 2, succeeded: false }, degreeVsDc).flips).toBe(false); // it failed (an outcome shift): nothing to flip
    expect(reevaluateName({ total: 15, natural: 10, dc: 19, nameDcBonus: 2, succeeded: true }, degreeVsDc).flips).toBe(true); // it succeeded by a shift: the DC+2 read still fails it
  });
  it("an unreadable total, DC or bonus never flips", () => {
    expect(reevaluateName({ total: null, dc: 19, nameDcBonus: 2 }, degreeVsDc).flips).toBe(false);
    expect(reevaluateName({ total: 19, dc: 19 }, degreeVsDc).flips).toBe(false);
  });
});

describe("lastSaveRollOf", () => {
  const roll = (total, face) => ({ total, dice: [{ faces: 20, results: [{ result: face, active: true }] }] });
  const naturalOf = (r) => r.dice[0].results[0].result;
  it("reads the newest message of that actor, skipping other speakers and rollless messages", () => {
    const messages = [{ speaker: { actor: "a1" }, rolls: [roll(18, 9)] }, { speaker: { actor: "a2" }, rolls: [roll(30, 20)] }, { speaker: { actor: "a1" }, rolls: [] }];
    expect(lastSaveRollOf(messages, { id: "a1" }, naturalOf)).toEqual({ total: 18, natural: 9 });
    expect(lastSaveRollOf(messages, { id: "zz" }, naturalOf)).toBeNull();
    expect(lastSaveRollOf(null, { id: "a1" }, naturalOf)).toBeNull();
  });
});

/** A message stand-in: the flag a plain object, `update` merging the card and the content as the live document does. */
function messageOf(card) {
  const m = { id: `m-${Math.random()}`, content: "", flags: { [MODULE_ID]: { soundMimicryCard: structuredClone(card) } } };
  m.update = vi.fn(async (changes) => {
    await Promise.resolve(); // a document write takes a tick: two clicks fired together both see the card unused until it lands
    if (changes.content !== undefined) m.content = changes.content;
    if (changes.flags) m.flags = { ...m.flags, [MODULE_ID]: { ...m.flags[MODULE_ID], ...changes.flags[MODULE_ID] } };
  });
  return m;
}

/** The board with the host registered: cards captured, the creatures' save rolls scripted. */
function board(opts = {}) {
  const { saves = {}, ...rest } = opts;
  const s = setup(rest);
  s.b.combat.id = "combat1";
  s.b.combat.round = 1;
  s.b.combat.combatant = s.b.src;
  const posted = [];
  setSoundMimicryHost({ postCard: async (c) => { posted.push(structuredClone(c)); }, lastSaveRoll: (target) => saves[target.id] ?? null });
  const immunitySet = vi.fn(async (combat, itemId, targetId, expiry) => {
    const cur = combat.getFlag(MODULE_ID, "npcAbilityImmunity") ?? {};
    await combat.setFlag(MODULE_ID, "npcAbilityImmunity", { ...cur, [itemId]: { ...(cur[itemId] ?? {}), [targetId]: expiry } });
  });
  const notify = vi.fn();
  const deps = (over = {}) => ({
    isGm: () => true, combatById: (id) => (id === "combat1" ? s.b.combat : null), notify,
    core: { degreeVsDc, applyDegree: s.core.applyDegree, createEffect: s.core.createEffect, setImmunity: immunitySet, worldTime: () => globalThis.game.time.worldTime }, ...over,
  });
  return { s, posted, deps, notify, immunitySet };
}

describe.each([[false], [true]])("the Sound Mimicry card +4 button (live shape %s)", (live) => {
  it("the cast posts a card carrying the stored roll, the Will DCs and who was deceived", async () => {
    const t = board({ live, roll: { total: 15, natural: 12 } });
    await mimic(t.s);
    expect(t.posted).toHaveLength(1);
    expect(t.posted[0]).toMatchObject({ kind: "soundMimicry", combatId: "combat1", casterId: "src", itemId: "sm1", round: 1, total: 15, natural: 12, listenedApplied: false, nobodyDeceived: false, used: [] });
    expect(t.posted[0].listeners.map(({ id, dc, deceived }) => [id, dc, deceived])).toEqual([["t1", 15, true], ["t2", 17, false], ["t3", 18, false]]);
  });

  it("adds the newly deceived listeners to the record (read back with getFlag) and nobody twice", async () => {
    const t = board({ live, roll: { total: 15, natural: 12 } });
    await mimic(t.s);
    const m = messageOf(t.posted[0]);
    expect(record(t.s).deceivedIds).toEqual(["t1"]);
    const out = await onListenedButton(m, t.deps());
    expect(out).toEqual({ status: "applied", addedIds: ["t2", "t3"] }); // 19 beats 17 and 18; t1 was already deceived
    expect(record(t.s)).toEqual({ casterId: "src", round: 1, deceivedIds: ["t1", "t2", "t3"] });
    expect(cardOf(m).used).toEqual(["listened"]);
    expect(m.content).toContain("used");
    expect(m.content).not.toContain("data-sm-action");
  });

  it("a second click, or a second at once, does nothing more", async () => {
    const t = board({ live, roll: { total: 15, natural: 12 } });
    await mimic(t.s);
    const m = messageOf(t.posted[0]);
    const flagWrites = () => t.s.b.combat.setFlag.mock.calls.filter(([, k]) => k === "soundMimicry").length;
    const before = flagWrites();
    const both = await Promise.all([onListenedButton(m, t.deps()), onListenedButton(m, t.deps())]);
    expect(both.map((r) => r.status).sort()).toEqual(["applied", "used"]);
    expect(await onListenedButton(m, t.deps())).toEqual({ status: "used" });
    expect(flagWrites() - before).toBe(1);
  });

  it("refuses as spent once the record is gone, or when a NEW Sound Mimicry (another caster or round) overwrote it", async () => {
    for (const how of ["unset", "otherCaster", "otherRound"]) {
      const t = board({ live, roll: { total: 15, natural: 12 } });
      await mimic(t.s);
      const m = messageOf(t.posted[0]);
      if (how === "unset") await spendSoundMimicry(t.s.b.combat, "test");
      if (how === "otherCaster") await t.s.b.combat.setFlag(MODULE_ID, "soundMimicry", { casterId: "t1", round: 1, deceivedIds: ["t2"] });
      if (how === "otherRound") await t.s.b.combat.setFlag(MODULE_ID, "soundMimicry", { casterId: "src", round: 2, deceivedIds: ["t2"] });
      const before = structuredClone(record(t.s));
      expect(await onListenedButton(m, t.deps()), how).toEqual({ status: "spent" });
      expect(record(t.s), how).toEqual(before);
      expect(cardOf(m).used).toEqual([]);
      expect(t.notify).toHaveBeenCalled();
    }
  });

  it("a click from a client that is not the GM does nothing", async () => {
    const t = board({ live, roll: { total: 15, natural: 12 } });
    await mimic(t.s);
    const m = messageOf(t.posted[0]);
    expect(await onListenedButton(m, t.deps({ isGm: () => false }))).toEqual({ status: "refused" });
    expect(record(t.s).deceivedIds).toEqual(["t1"]);
    expect(m.update).not.toHaveBeenCalled();
  });

  it("a natural 20 on the stored roll steps the degree up through degreeVsDc, not a bare total comparison", async () => {
    const t = board({ live, roll: { total: 12, natural: 20 } }); // 12 vs 15/17/18 is a failure each; a natural 20 already makes each a success: all deceived at the cast
    await mimic(t.s);
    expect(t.posted[0].nobodyDeceived).toBe(false);
    const nat1 = board({ live, roll: { total: 12, natural: 1 } }); // 12 + 4 = 16: meets 15, a natural 1 drops it to a failure: nobody
    await mimic(nat1.s);
    const m = messageOf(nat1.posted[0]);
    expect((await onListenedButton(m, nat1.deps())).addedIds ?? []).toEqual([]);
  });

  it("a Sound Mimicry that deceived nobody can still be corrected while that action stands, and not once the caster has acted again", async () => {
    const t = board({ live, roll: { total: 13, natural: 10 } }); // nobody at 13; +4 = 17 meets 15 and 17
    await mimic(t.s);
    expect(record(t.s)).toBeUndefined();
    expect(t.posted[0].nobodyDeceived).toBe(true);
    const m = messageOf(t.posted[0]);
    expect(await onListenedButton(m, t.deps())).toEqual({ status: "applied", addedIds: ["t1", "t2"] });
    expect(record(t.s)).toEqual({ casterId: "src", round: 1, deceivedIds: ["t1", "t2"] });
    const later = board({ live, roll: { total: 13, natural: 10 } });
    await mimic(later.s);
    await later.s.log({ type: "stride" }, { move: { mode: "land", feet: 10 } }); // the caster acted again
    expect(await onListenedButton(messageOf(later.posted[0]), later.deps())).toEqual({ status: "spent" });
    expect(record(later.s)).toBeUndefined();
    expect(listenedIsSpent({ casterId: "src", round: 1, nobodyDeceived: true }, null)).toBe(true);
  });

  it("the actor flag still adds the +4 before the roll: the card then has no +4 button", async () => {
    const t = board({ live, roll: { total: 13, natural: 10 } });
    t.s.b.src.actor.getFlag = (_m, key) => (key === "soundMimicryListened" ? true : undefined);
    await mimic(t.s);
    expect(t.posted[0]).toMatchObject({ listenedApplied: true, total: 17 });
    expect(record(t.s).deceivedIds).toEqual(["t1", "t2"]);
    expect(buildCardContent(t.posted[0])).not.toContain("data-sm-action");
    expect(await onListenedButton(messageOf(t.posted[0]), t.deps())).toEqual({ status: "none" });
  });
});

describe.each([[false], [true]])("the Luring Cry card name button (live shape %s)", (live) => {
  /** Mimic (deceives t1, t2, t3 at total 20), then Luring Cry with scripted saves; returns the board and the Luring Cry card message. */
  async function cried({ degrees, saves, flags = {} } = {}) {
    const t = board({ live, roll: { total: 20, natural: 10 }, degrees, saves });
    if (flags.named) t.s.b.src.actor.getFlag = (_m, key) => (key === "luringCrySpeaksNames" ? true : undefined);
    await mimic(t.s);
    for (const id of ["t1", "t2", "t3"]) t.s.b.byId(id).actor.itemTypes.effect = []; // no stale mirror yet
    const [c] = await t.s.offerLc();
    await t.s.lc(c);
    const card = t.posted.find((p) => p.kind === "luringCry");
    return { t, m: card ? messageOf(card) : null, card };
  }
  const SAVES = { t1: { total: 20, natural: 10 }, t2: { total: 10, natural: 5 }, t3: { total: 19, natural: 20 } };

  it("the card carries each creature's DC, outcome and stored save roll, and the Luring Cry spent the record", async () => {
    const { card, t } = await cried({ degrees: { t1: "success", t2: "failure", t3: "success" }, saves: SAVES });
    expect(card).toMatchObject({ kind: "luringCry", combatId: "combat1", casterId: "src", itemId: "lc1", round: 1, named: false, nameDcBonus: 2, used: [] });
    expect(card.targets).toEqual([
      { id: "t1", name: "t1", dc: 19, outcome: "success", total: 20, natural: 10 },
      { id: "t2", name: "t2", dc: 19, outcome: "failure", total: 10, natural: 5 },
      { id: "t3", name: "t3", dc: 19, outcome: "success", total: 19, natural: 20 },
    ]);
    expect(record(t.s)).toBeUndefined();
  });

  it("a creature that succeeded and now fails at DC+2 gets Fascinated, Off-Guard and the compulsion record through the executor's own calls, and loses its immunity", async () => {
    const { t, m } = await cried({ degrees: { t1: "success", t2: "failure" }, saves: SAVES });
    const t1 = t.s.b.byId("t1");
    expect(getNpcAbilityImmunityUntil(t.s.b.combat, "lc1", "t1")).toBeGreaterThan(globalThis.game.time.worldTime);
    const mirror = { id: "mirror1", flags: { [MODULE_ID]: { immunityMirror: { key: immunityKey(t.s.b.src.actor, t.s.cry) } } } };
    t1.actor.itemTypes.effect = [mirror];
    const appliedBefore = t.s.b.calls.applied.length;
    const effectsBefore = t.s.b.calls.effects.length;
    expect(await onNameButton(m, "t1", t.deps())).toEqual({ status: "applied" });
    expect(t.immunitySet).toHaveBeenCalledWith(t.s.b.combat, "lc1", "t1", 0);
    expect(getNpcAbilityImmunityUntil(t.s.b.combat, "lc1", "t1")).toBe(0);
    expect(t1.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["mirror1"]);
    expect(t.s.b.calls.applied.slice(appliedBefore).map((a) => [a.target, a.degree.none, a.degree.conditions.map((c) => c.slug), a.opts.dc])).toEqual([["t1", false, ["fascinated", "off-guard"], 21]]);
    expect(t1.actor.getCondition("fascinated")).toBeTruthy();
    expect(t1.actor.getCondition("off-guard")).toBeTruthy();
    expect(t.s.b.calls.effects.slice(effectsBefore)).toHaveLength(1);
    const made = t.s.b.calls.effects.at(-1).effect;
    expect(made.flags[MODULE_ID].ongoing).toMatchObject({ key: expect.stringContaining("mimicry|luring-cry"), outcome: "failure", compulsion: { kind: "moveToward" }, save: { stat: "will", dc: 21 } });
    expect(cardOf(m).used).toEqual(["t1"]);
    expect(cardOf(m).targets.find((x) => x.id === "t1").outcome).toBe("failure");
    expect(m.content).toContain("used");
  });

  it("a second click, and two clicks at once, apply the failure exactly once", async () => {
    const { t, m } = await cried({ degrees: { t1: "success" }, saves: SAVES });
    const before = t.s.b.calls.applied.length;
    const both = await Promise.all([onNameButton(m, "t1", t.deps()), onNameButton(m, "t1", t.deps())]);
    expect(both.map((r) => r.status).sort()).toEqual(["applied", "used"]);
    expect(await onNameButton(m, "t1", t.deps())).toEqual({ status: "used" });
    expect(t.s.b.calls.applied.length - before).toBe(1);
    expect(t.s.b.calls.effects.filter((e) => e.target === "t1")).toHaveLength(1);
  });

  it("a second GM whose card still reads unused does not apply a failure the creature already carries", async () => {
    const { t, m } = await cried({ degrees: { t1: "success" }, saves: SAVES });
    const stale = messageOf(cardOf(m)); // a second client's copy of the same card, taken before the first click
    await onNameButton(m, "t1", t.deps());
    const before = t.s.b.calls.applied.length;
    expect(await onNameButton(stale, "t1", t.deps())).toEqual({ status: "unchanged" });
    expect(t.s.b.calls.applied.length).toBe(before);
  });

  it("a creature that already failed is left alone (no condition, no effect, no immunity write) and the button then reads used", async () => {
    const { t, m } = await cried({ degrees: { t1: "success", t2: "failure" }, saves: SAVES });
    const before = [t.s.b.calls.applied.length, t.s.b.calls.effects.length];
    expect(await onNameButton(m, "t2", t.deps())).toEqual({ status: "unchanged" });
    expect([t.s.b.calls.applied.length, t.s.b.calls.effects.length]).toEqual(before);
    expect(t.immunitySet).not.toHaveBeenCalled();
    expect(cardOf(m).used).toEqual(["t2"]);
  });

  it("a natural 20 on the save keeps the success at DC+2 (degreeVsDc steps it up)", async () => {
    const { t, m } = await cried({ degrees: { t3: "success" }, saves: SAVES });
    const before = t.s.b.calls.applied.length;
    expect(await onNameButton(m, "t3", t.deps())).toEqual({ status: "unchanged" }); // 19 vs 21 fails, the natural 20 makes it a success
    expect(t.s.b.calls.applied.length).toBe(before);
    expect(getNpcAbilityImmunityUntil(t.s.b.combat, "lc1", "t3")).toBeGreaterThan(globalThis.game.time.worldTime);
  });

  it("a card whose name is already in the DC (the actor flag) refuses the button", async () => {
    const { t, m, card } = await cried({ degrees: { t1: "success" }, saves: SAVES, flags: { named: true } });
    const before = t.s.b.calls.applied.length;
    expect(await onNameButton(messageOf(card), "t1", t.deps())).toEqual({ status: "none" });
    expect(t.s.b.calls.applied.length).toBe(before);
  });

  it("a non-GM click does nothing; an unrecorded save roll asks for a hand resolution", async () => {
    const { t, m } = await cried({ degrees: { t1: "success" }, saves: SAVES });
    expect(await onNameButton(m, "t1", t.deps({ isGm: () => false }))).toEqual({ status: "refused" });
    expect(m.update).not.toHaveBeenCalled();
    const bare = await cried({ degrees: { t1: "success" }, saves: {} });
    expect(await onNameButton(bare.m, "t1", bare.t.deps())).toEqual({ status: "none" });
    expect(bare.t.notify).toHaveBeenCalled();
    expect(cardOf(bare.m).used).toEqual([]);
  });

  it("reads spent when the caster, the creature or the combat can no longer be found", async () => {
    const { t, m } = await cried({ degrees: { t1: "success" }, saves: SAVES });
    expect(await onNameButton(m, "t1", t.deps({ combatById: () => null }))).toEqual({ status: "spent" });
    expect(cardOf(m).used).toEqual([]);
  });

  it("when the name is already in the DC (the actor flag), the card has no name buttons", async () => {
    const { card } = await cried({ degrees: { t1: "success" }, saves: SAVES, flags: { named: true } });
    expect(card.named).toBe(true);
    expect(buildCardContent(card)).not.toContain("data-sm-action");
  });
});

describe("posting and binding the cards", () => {
  it("postMimicryCard whispers the card to the GMs with the state in a plain message flag", async () => {
    const create = vi.fn(async () => {});
    globalThis.ChatMessage = { create, getWhisperRecipients: () => [{ id: "gm1" }] };
    const card = { kind: "soundMimicry", total: 15, natural: 12, listeners: [{ id: "t1", name: "Goblin", dc: 15, deceived: true }], used: [] };
    expect(await postMimicryCard(card)).toBe(true);
    expect(create.mock.calls[0][0]).toMatchObject({ whisper: ["gm1"], flags: { [MODULE_ID]: { soundMimicryCard: card } } });
    expect(create.mock.calls[0][0].content).toContain("data-sm-action=\"listened\"");
    create.mockRejectedValueOnce(new Error("no chat"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await postMimicryCard(card)).toBe(false);
    delete globalThis.ChatMessage;
  });

  function button(attrs) {
    const listeners = {};
    return { dataset: { smAction: attrs.action, targetId: attrs.target }, disabled: false, textContent: "", removed: false, remove() { this.removed = true; }, addEventListener: (n, fn) => { listeners[n] = fn; }, click: async () => listeners.click({ preventDefault() {} }), listeners };
  }
  const htmlOf = (buttons) => ({ querySelectorAll: () => buttons });

  it("the GM's client binds the buttons and a click runs the correction; a non-GM client has them removed", async () => {
    const t = board({ roll: { total: 15, natural: 12 } });
    await mimic(t.s);
    const m = messageOf(t.posted[0]);
    const gm = button({ action: "listened" });
    bindSoundMimicryCard(m, htmlOf([gm]), t.deps());
    expect(gm.listeners.click).toBeTypeOf("function");
    await gm.click();
    expect(record(t.s).deceivedIds).toEqual(["t1", "t2", "t3"]);
    const player = button({ action: "listened" });
    bindSoundMimicryCard(messageOf(t.posted[0]), htmlOf([player]), t.deps({ isGm: () => false }));
    expect(player.removed).toBe(true);
    expect(player.listeners.click).toBeUndefined();
  });

  it("a spent card's button reads spent and has no handler", async () => {
    const t = board({ roll: { total: 15, natural: 12 } });
    await mimic(t.s);
    await spendSoundMimicry(t.s.b.combat, "test");
    const b = button({ action: "listened" });
    bindSoundMimicryCard(messageOf(t.posted[0]), htmlOf([b]), t.deps());
    expect(b.disabled).toBe(true);
    expect(b.textContent).toBe("spent");
    expect(b.listeners.click).toBeUndefined();
  });

  it("a message without the card, or an html without a root, is ignored", () => {
    expect(() => bindSoundMimicryCard({ flags: {} }, htmlOf([]), { isGm: () => true })).not.toThrow();
    expect(() => bindSoundMimicryCard(messageOf({ kind: "soundMimicry" }), {}, { isGm: () => true })).not.toThrow();
  });
});

describe("wiring", () => {
  it("module.mjs registers the card host and binds the chat card for the GM", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toContain("setSoundMimicryHost({ postCard: postMimicryCard");
    expect(src).toMatch(/Hooks\.on\("renderChatMessageHTML", \(message, html\) =>\s*bindSoundMimicryCard\(message, html, SOUND_MIMICRY_CARD_DEPS\)/);
    const deps = src.slice(src.indexOf("const SOUND_MIMICRY_CARD_DEPS = {"), src.indexOf('safeRegister("setSoundMimicryHost"'));
    expect(deps).toContain("isGm: () => game.user?.isGM === true");
    expect(deps).toContain("applyDegree: ENDED_BY_CORE.applyDegree");
    expect(deps).toContain("createEffect: ENDED_BY_CORE.createEffect");
    expect(deps).toContain("setImmunity: setNpcAbilityImmunityUntil");
  });
  it("lang/en.json carries the four card keys", () => {
    const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    for (const k of ["ListenedButton", "NameButton", "Spent", "Used"]) expect(typeof lang[`PF2EDC.SoundMimicry.${k}`]).toBe("string");
  });
});
