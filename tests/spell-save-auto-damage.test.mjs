// #4268: pure rules: which stamped cast card a spell damage card belongs to, and which AI targets still get its roll applied.
import { describe, it, expect } from "vitest";
import { damageCardLink, aiDamageTargets } from "../scripts/spell-save-auto.mjs";

const F = "pf2e-dungeon-crawl";
const cast = (id, over = {}) => ({ id, speaker: { actor: "A1" }, flags: { pf2e: { origin: { uuid: "U1" } }, [F]: { spellSave: { round: 2, combatId: "c" }, aiSaveOutcomes: { t1: "failure", t2: "success" } } }, ...over });
const dmg = (origin = {}, speaker = { actor: "A1" }) => ({ speaker, flags: { pf2e: { origin: { type: "spell", uuid: "U1", ...origin } } } });

describe("damageCardLink", () => {
  it("origin.messageId names the cast card", () => {
    const a = cast("m1"), b = cast("m2");
    expect(damageCardLink(dmg({ messageId: "m1" }), [a, b])).toBe(a);
  });
  it("a messageId that names no stamped card gives null (no fallback guess)", () => {
    expect(damageCardLink(dmg({ messageId: "zzz" }), [cast("m1")])).toBeNull();
  });
  it("without a messageId: the newest card of the same caster actor and spell uuid", () => {
    const a = cast("m1"), b = cast("m2");
    expect(damageCardLink(dmg(), [a, b])).toBe(b);
  });
  it("the fallback skips a card with no spellSave stamp", () => {
    const bare = cast("m9"); delete bare.flags[F].spellSave;
    expect(damageCardLink(dmg(), [bare])).toBeNull();
  });
  it("the fallback skips another actor, another spell and a stale round; no uuid or actor gives null", () => {
    const wrongActor = cast("m1", { speaker: { actor: "A2" } });
    const wrongSpell = cast("m2"); wrongSpell.flags.pf2e.origin.uuid = "U2";
    const stale = cast("m3");
    expect(damageCardLink(dmg(), [wrongActor, wrongSpell])).toBeNull();
    expect(damageCardLink(dmg(), [stale], { liveRound: () => 3 })).toBeNull();
    expect(damageCardLink(dmg(), [stale], { liveRound: () => 2 })).toBe(stale);
    expect(damageCardLink(dmg({ uuid: undefined }), [stale])).toBeNull();
    expect(damageCardLink(dmg(), [stale].map((m) => ({ ...m })), {}) ).not.toBeNull();
    expect(damageCardLink(dmg({}, {}), [stale])).toBeNull();
    expect(damageCardLink(null, [stale])).toBeNull();
  });
});

describe("aiDamageTargets", () => {
  it("lists the recorded outcomes not yet applied", () => {
    expect(aiDamageTargets(cast("m"), { alreadyApplied: ["t1"] })).toEqual([{ combatantId: "t2", outcome: "success" }]);
    expect(aiDamageTargets(cast("m"))).toEqual([{ combatantId: "t1", outcome: "failure" }, { combatantId: "t2", outcome: "success" }]);
  });
  it("no record, a non-object record or a non-string outcome gives nothing", () => {
    expect(aiDamageTargets({ flags: {} })).toEqual([]);
    expect(aiDamageTargets({ flags: { [F]: { aiSaveOutcomes: "x" } } })).toEqual([]);
    expect(aiDamageTargets({ flags: { [F]: { aiSaveOutcomes: { t: null } } } })).toEqual([]);
    expect(aiDamageTargets(null)).toEqual([]);
  });
});
