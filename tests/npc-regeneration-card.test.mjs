import { describe, it, expect, vi, afterEach } from "vitest";
import { onFastHealingCard, applyHealing } from "../scripts/npc-regeneration.mjs";

// #1671: the turn-start card is applied once, for NPCs, by the active GM client only.
const MODULE_ID = "pf2e-dungeon-crawl";
const LANG = {
  "PF2E.Encounter.Broadcast.FastHealing.fast-healing.ReceivedMessage": "Received fast healing",
  "PF2E.Encounter.Broadcast.FastHealing.regeneration.ReceivedMessage": "Received regeneration",
};
const localize = (k) => LANG[k] ?? k;
let n = 0;
const rule = (type) => ({ key: "FastHealing", type, value: 20, ignored: false, deactivatedBy: type === "regeneration" ? ["fire"] : undefined });
const mkActor = (over = {}) => ({ type: "npc", id: "a1", name: "Troll", rules: [rule("regeneration")], flags: {}, ...over });
function mkMessage({ type = "regeneration", actor = mkActor(), flags = {} } = {}) {
  n += 1;
  const roll = { total: 20, kinds: new Set(["healing"]) };
  const m = {
    id: `msg${n}`,
    flavor: `<div>${LANG[`PF2E.Encounter.Broadcast.FastHealing.${type}.ReceivedMessage`]}</div><div>x</div>`,
    rolls: [roll],
    flags,
    actor,
    token: { id: "t1" },
    update: vi.fn(async (changes) => {
      for (const [k, v] of Object.entries(changes)) foundryLikeSet(m, k, v);
    }),
  };
  return { m, roll };
}
function foundryLikeSet(obj, path, value) {
  const keys = path.split(".");
  let o = obj;
  for (const k of keys.slice(0, -1)) o = o[k] ??= {};
  o[keys.at(-1)] = value;
}
const deps = (over = {}) => ({ isActiveGm: () => true, localize, heal: vi.fn(async () => {}), note: vi.fn(), ...over });

afterEach(() => vi.restoreAllMocks());

describe("onFastHealingCard (#1671)", () => {
  it("heals once with the card's roll and suppresses the apply buttons", async () => {
    const { m, roll } = mkMessage();
    const d = deps();
    await expect(onFastHealingCard(m, d)).resolves.toBe("applied");
    expect(d.heal).toHaveBeenCalledTimes(1);
    expect(d.heal).toHaveBeenCalledWith(m.actor, m.token, roll);
    expect(m.update).toHaveBeenCalledWith({
      "flags.pf2e.suppressDamageButtons": true,
      [`flags.${MODULE_ID}.regenApplied`]: true,
    });
  });

  it("never heals the same message twice (second event, update event, a flag already set)", async () => {
    const { m } = mkMessage();
    const d = deps();
    await onFastHealingCard(m, d);
    await expect(onFastHealingCard(m, d)).resolves.toBe("ignored");
    // Even when the flag write is lost the same message id is not healed again.
    const lost = mkMessage();
    lost.m.update = vi.fn(async () => {});
    await onFastHealingCard(lost.m, d);
    await expect(onFastHealingCard(lost.m, d)).resolves.toBe("ignored");
    // A card that already carries the flag.
    const flagged = mkMessage({ flags: { [MODULE_ID]: { regenApplied: true } } });
    await expect(onFastHealingCard(flagged.m, d)).resolves.toBe("ignored");
    expect(d.heal).toHaveBeenCalledTimes(2);
  });

  it("two simultaneous events for one message heal once", async () => {
    const { m } = mkMessage();
    let release;
    const d = deps({ heal: vi.fn(() => new Promise((r) => (release = r))) });
    const first = onFastHealingCard(m, d);
    const second = await onFastHealingCard(m, d);
    expect(second).toBe("ignored");
    release();
    await expect(first).resolves.toBe("applied");
    expect(d.heal).toHaveBeenCalledTimes(1);
  });

  it("ignores a character's card (a player applies it by hand)", async () => {
    const { m } = mkMessage({ actor: mkActor({ type: "character" }) });
    const d = deps();
    await expect(onFastHealingCard(m, d)).resolves.toBe("ignored");
    expect(d.heal).not.toHaveBeenCalled();
    expect(m.update).not.toHaveBeenCalled();
  });

  it("ignores the card on a client that is not the active GM", async () => {
    const { m } = mkMessage();
    const d = deps({ isActiveGm: () => false });
    await expect(onFastHealingCard(m, d)).resolves.toBe("ignored");
    expect(d.heal).not.toHaveBeenCalled();
  });

  it("ignores a plain message, a card with no matching live rule, and a message with no actor", async () => {
    const d = deps();
    await expect(onFastHealingCard({ id: "p", flavor: "<div>Hi</div>", rolls: [{ total: 1 }], flags: {} }, d)).resolves.toBe("ignored");
    const noRule = mkMessage({ actor: mkActor({ rules: [] }) });
    await expect(onFastHealingCard(noRule.m, d)).resolves.toBe("ignored");
    const ignoredRule = mkMessage({ actor: mkActor({ rules: [{ ...rule("regeneration"), ignored: true }] }) });
    await expect(onFastHealingCard(ignoredRule.m, d)).resolves.toBe("ignored");
    const noActor = mkMessage({ actor: null });
    await expect(onFastHealingCard(noActor.m, d)).resolves.toBe("ignored");
    expect(d.heal).not.toHaveBeenCalled();
  });

  it("skips a deactivated regeneration with a note and no heal, and suppresses the buttons", async () => {
    const actor = mkActor({ flags: { [MODULE_ID]: { regeneration: { phase: "pending" } } } });
    const { m } = mkMessage({ actor });
    const d = deps();
    await expect(onFastHealingCard(m, d)).resolves.toBe("skipped");
    expect(d.heal).not.toHaveBeenCalled();
    expect(d.note).toHaveBeenCalledTimes(1);
    expect(String(d.note.mock.calls[0][0])).toContain("Troll");
    expect(String(d.note.mock.calls[0][0])).toMatch(/deactivated/i);
    expect(m.update).toHaveBeenCalledWith({
      "flags.pf2e.suppressDamageButtons": true,
      [`flags.${MODULE_ID}.regenApplied`]: true,
    });
  });

  it("fast healing is never skipped by a regeneration mark", async () => {
    const actor = mkActor({ rules: [rule("fast-healing")], flags: { [MODULE_ID]: { regeneration: { phase: "turn" } } } });
    const { m } = mkMessage({ type: "fast-healing", actor });
    const d = deps();
    await expect(onFastHealingCard(m, d)).resolves.toBe("applied");
    expect(d.heal).toHaveBeenCalledTimes(1);
  });

  it("a failed heal logs, leaves regenApplied unset, and can be retried", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { m } = mkMessage();
    const d = deps({ heal: vi.fn().mockRejectedValueOnce(new Error("boom")).mockResolvedValue(undefined) });
    await expect(onFastHealingCard(m, d)).resolves.toBe("ignored");
    expect(err).toHaveBeenCalled();
    expect(m.update).not.toHaveBeenCalled();
    await expect(onFastHealingCard(m, d)).resolves.toBe("applied");
    expect(d.heal).toHaveBeenCalledTimes(2);
  });

  it("a thrown deps.isActiveGm never escapes", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { m } = mkMessage();
    const d = deps({ isActiveGm: () => { throw new Error("x"); } });
    await expect(onFastHealingCard(m, d)).resolves.toBe("ignored");
  });
});

describe("applyHealing (#1671)", () => {
  it("applies the system's own healing path: a negative number, IWR skipped", async () => {
    const actor = { applyDamage: vi.fn(async () => {}) };
    const token = { id: "t" };
    await applyHealing(actor, token, { total: 13 });
    expect(actor.applyDamage).toHaveBeenCalledWith({ damage: -13, token, skipIWR: true });
  });
});
