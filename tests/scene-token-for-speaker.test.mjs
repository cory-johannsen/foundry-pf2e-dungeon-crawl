import { describe, it, expect } from "vitest";
import { findSceneTokenForSpeaker } from "../scripts/save-speaker-combatant.mjs";
import { FakeCollection } from "./helpers/hazard-pack.mjs";

// #3186. Live shape (read-only live check, 2026-12-20): message.speaker = { scene, actor, token, alias }, all id strings;
// speaker.token is present for a linked token (and an unlinked token rolled from the token) and absent for an unlinked
// actor's roll and a base-actor script roll; scene.tokens is an EmbeddedCollection (Array.from, .get(id)); token.actor.id
// is the base actor id (== token.actorId), shared by every unlinked token of one actor. FakeCollection is Map-like.
const tok = (id, actorId) => ({ id, actorId, actorLink: false, actor: { id: actorId, type: "npc" } });
const sceneOf = (...tokens) => ({ id: "s1", tokens: new FakeCollection(tokens.map((t) => [t.id, t])) });
const msg = (speaker) => ({ speaker: { scene: "s1", alias: "Goblin", ...speaker } });

describe("#3186 findSceneTokenForSpeaker", () => {
  it("a speaker.token on the scene decides (linked token)", () => {
    const a = tok("t1", "A");
    const r = findSceneTokenForSpeaker(msg({ actor: "A", token: "t1" }), sceneOf(a, tok("t2", "A")));
    expect(r).toEqual({ token: a, ambiguous: [] });
  });

  it("a stale speaker.token matches nothing even when the actor matches a scene token", () => {
    const r = findSceneTokenForSpeaker(msg({ actor: "A", token: "gone" }), sceneOf(tok("t1", "A")));
    expect(r).toEqual({ token: null, ambiguous: [] });
  });

  it("no speaker.token and one scene token of the actor: that token (unlinked actor)", () => {
    const a = tok("t1", "A");
    expect(findSceneTokenForSpeaker(msg({ actor: "A" }), sceneOf(a, tok("t2", "B")))).toEqual({ token: a, ambiguous: [] });
  });

  it("a base-actor script roll with one token resolves it", () => {
    const a = tok("t1", "A");
    expect(findSceneTokenForSpeaker(msg({ actor: "A", token: undefined }), sceneOf(a)).token).toBe(a);
  });

  it("two matching tokens, triggers true for exactly one: that one", () => {
    const a = tok("t1", "A");
    const b = tok("t2", "A");
    const r = findSceneTokenForSpeaker(msg({ actor: "A" }), sceneOf(a, b), { triggers: (t) => t === b });
    expect(r).toEqual({ token: b, ambiguous: [] });
  });

  it("two matching tokens, triggers true for both: ambiguous", () => {
    const a = tok("t1", "A");
    const b = tok("t2", "A");
    const r = findSceneTokenForSpeaker(msg({ actor: "A" }), sceneOf(a, b), { triggers: () => true });
    expect(r.token).toBeNull();
    expect(r.ambiguous).toEqual([a, b]);
  });

  it("two matching tokens, no triggers given: ambiguous holds both", () => {
    const a = tok("t1", "A");
    const b = tok("t2", "A");
    const r = findSceneTokenForSpeaker(msg({ actor: "A" }), sceneOf(a, b));
    expect(r.token).toBeNull();
    expect(r.ambiguous).toEqual([a, b]);
  });

  it("two matching tokens, triggers true for none: nothing, nothing to whisper", () => {
    const r = findSceneTokenForSpeaker(msg({ actor: "A" }), sceneOf(tok("t1", "A"), tok("t2", "A")), { triggers: () => false });
    expect(r).toEqual({ token: null, ambiguous: [] });
  });

  it("no actor match: nothing", () => {
    expect(findSceneTokenForSpeaker(msg({ actor: "Z" }), sceneOf(tok("t1", "A")))).toEqual({ token: null, ambiguous: [] });
  });

  it("no speaker.actor and no speaker.token, or a null scene: nothing", () => {
    expect(findSceneTokenForSpeaker(msg({}), sceneOf(tok("t1", "A")))).toEqual({ token: null, ambiguous: [] });
    expect(findSceneTokenForSpeaker(msg({ actor: "A", token: "t1" }), null)).toEqual({ token: null, ambiguous: [] });
    expect(findSceneTokenForSpeaker({}, sceneOf(tok("t1", "A")))).toEqual({ token: null, ambiguous: [] });
  });
});
