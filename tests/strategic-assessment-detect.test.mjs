import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { detectQualifyingHit } from "../scripts/strategic-assessment.mjs";

const shapes = JSON.parse(readFileSync(new URL("./fixtures/strike-message-shapes.json", import.meta.url), "utf8"));

const actors = {
  "Actor.inv": { uuid: "Actor.inv", name: "Inv", feats: ["strategic-assessment"] },
  "Actor.foe": { uuid: "Actor.foe", name: "Foe", feats: [] },
  "Actor.plain": { uuid: "Actor.plain", name: "Plain", feats: [] },
};
const deps = {
  isActiveGM: true,
  actorFromUuid: (u) => actors[u] ?? null,
  hasFeat: (actor, slug) => (actor?.feats ?? []).includes(slug),
};
const msg = (ctx, extra = {}) => ({ id: "m1", flags: { pf2e: { context: { ...ctx } } }, ...extra });

describe("detectQualifyingHit (#1109)", () => {
  it("qualifies a substituted hit by an investigator with the feat", () => {
    const r = detectQualifyingHit(msg(shapes.deviseSubstitutedHit), deps);
    expect(r.skip).toBeUndefined();
    expect(r.investigator.uuid).toBe("Actor.inv");
    expect(r.target.uuid).toBe("Actor.foe");
    expect(r.targetTokenUuid).toBe("Scene.s.Token.foeTok");
  });

  it("qualifies a critical success", () => {
    expect(detectQualifyingHit(msg({ ...shapes.deviseSubstitutedHit, outcome: "criticalSuccess" }), deps).skip).toBeUndefined();
  });

  it.each(["failure", "criticalFailure", undefined])("does not qualify a %s", (outcome) => {
    const r = detectQualifyingHit(msg({ ...shapes.deviseSubstitutedHit, outcome }), deps);
    expect(r.skip).toMatch(/hit/);
  });

  it("does not qualify a normal Strike (no substitution)", () => {
    expect(detectQualifyingHit(msg(shapes.normalStrike), deps).skip).toMatch(/substitution/);
  });

  it("does not qualify when the substitution was offered but declined", () => {
    expect(detectQualifyingHit(msg(shapes.substitutionDeclined), deps).skip).toMatch(/substitution/);
  });

  it("does not qualify a non-attack roll or a non-Strike action", () => {
    expect(detectQualifyingHit(msg({ ...shapes.deviseSubstitutedHit, type: "skill-check" }), deps).skip).toMatch(/strike/i);
    expect(detectQualifyingHit(msg({ ...shapes.deviseSubstitutedHit, action: "trip" }), deps).skip).toMatch(/strike/i);
  });

  it("does not qualify an attacker without the feat", () => {
    const r = detectQualifyingHit(msg({ ...shapes.deviseSubstitutedHit, origin: { actor: "Actor.plain" } }), deps);
    expect(r.skip).toMatch(/feat/);
  });

  it("does not qualify a substitution from some other effect", () => {
    const ctx = { ...shapes.deviseSubstitutedHit, substitutions: [{ slug: "other", selected: true }] };
    expect(detectQualifyingHit(msg(ctx), deps).skip).toMatch(/substitution/);
  });

  it("evaluates on the active GM client only", () => {
    expect(detectQualifyingHit(msg(shapes.deviseSubstitutedHit), { ...deps, isActiveGM: false }).skip).toMatch(/GM/);
  });

  it("skips (with a reason) when the context is unreadable or the actors are missing", () => {
    expect(detectQualifyingHit({ flags: {} }, deps).skip).toBeTruthy();
    expect(detectQualifyingHit(msg({ ...shapes.deviseSubstitutedHit, target: {} }), deps).skip).toMatch(/target/);
    expect(detectQualifyingHit(msg({ ...shapes.deviseSubstitutedHit, origin: { actor: "Actor.nope" } }), deps).skip).toMatch(/attacker/);
  });

  it("falls back to the message actor when the context has no origin", () => {
    const ctx = { ...shapes.deviseSubstitutedHit, origin: undefined };
    const r = detectQualifyingHit(msg(ctx, { actor: actors["Actor.inv"] }), deps);
    expect(r.skip).toBeUndefined();
  });
});
