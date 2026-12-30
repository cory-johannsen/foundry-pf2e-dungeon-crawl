// #4268: pure rules: which stamped cast card a spell damage card belongs to, and which AI targets still get its roll applied.
import { describe, it, expect } from "vitest";
import { damageCardLink, aiDamageTargets } from "../scripts/spell-save-auto.mjs";

const F = "pf2e-dungeon-crawl";
const cast = (id, over = {}) => ({ id, speaker: { actor: "A1" }, flags: { pf2e: { origin: { uuid: "U1" } }, [F]: { spellSave: { round: 2, combatId: "c" }, aiSaveOutcomes: { t1: "failure", t2: "success" } } }, ...over });
const dmg = (origin = {}, speaker = { actor: "A1" }) => ({ speaker, flags: { pf2e: { origin: { type: "spell", uuid: "U1", ...origin } } } });

describe("damageCardLink (live shape: the damage card has NO origin.messageId)", () => {
  const live = (over = {}) => ({ ...dmg({ messageId: null }), ...over });
  it("one matching stamped cast card with unapplied outcomes links", () => {
    const a = cast("m1");
    expect(damageCardLink(live(), [a])).toEqual({ cast: a, ambiguous: false });
  });
  it("origin.messageId is never used, even when a card names one", () => {
    const a = cast("m1"), b = cast("m2");
    expect(damageCardLink(dmg({ messageId: "m1" }), [a, b])).toEqual({ cast: null, ambiguous: true });
  });
  it("two candidates (two casts in flight) are ambiguous: neither is chosen", () => {
    expect(damageCardLink(live(), [cast("m1"), cast("m2")])).toEqual({ cast: null, ambiguous: true });
  });
  it("a cast card whose damage was already applied is not a candidate, so the other one links", () => {
    const done = cast("m1"); done.flags[F].aiDamageApplied = ["t1", "t2"];
    const open = cast("m2");
    expect(damageCardLink(live(), [done, open])).toEqual({ cast: open, ambiguous: false });
    expect(damageCardLink(live(), [done])).toEqual({ cast: null, ambiguous: false });
  });
  it("another actor, another spell uuid, a stale round, a card with no stamp or no recorded outcomes are not candidates", () => {
    const wrongActor = cast("m1", { speaker: { actor: "A2" } });
    const wrongSpell = cast("m2"); wrongSpell.flags.pf2e.origin.uuid = "U2";
    const bare = cast("m3"); delete bare.flags[F].spellSave;
    const noOutcomes = cast("m4"); delete noOutcomes.flags[F].aiSaveOutcomes;
    expect(damageCardLink(live(), [wrongActor, wrongSpell, bare, noOutcomes])).toEqual({ cast: null, ambiguous: false });
    const stale = cast("m5");
    expect(damageCardLink(live(), [stale], { liveRound: () => 3 })).toEqual({ cast: null, ambiguous: false });
    expect(damageCardLink(live(), [stale], { liveRound: () => 2 }).cast).toBe(stale);
  });
  it("no uuid, no speaker actor or no card gives nothing", () => {
    const a = cast("m1");
    const noUuid = cast("m2"); delete noUuid.flags.pf2e.origin.uuid;
    expect(damageCardLink(dmg({ uuid: undefined }), [a]).cast).toBeNull();
    expect(damageCardLink(dmg({ uuid: undefined }), [noUuid]).cast).toBeNull(); // two missing uuids are not a match
    expect(damageCardLink(dmg({}, {}), [a]).cast).toBeNull();
    expect(damageCardLink(null, [a])).toEqual({ cast: null, ambiguous: false });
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
