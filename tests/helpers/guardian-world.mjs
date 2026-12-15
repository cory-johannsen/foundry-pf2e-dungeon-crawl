// #2360: a bonded guardian and its host on a scene, of the live shape: scene.tokens a Collection, token documents with
// `actor` / `combatant` / `hidden` / `parent`, the bond record behind actor.getFlag, prepared statistics that really
// compute (tests/helpers/pf2e-statistics.mjs), and a Foundry Hooks registry the real registration can write into.
import { vi } from "vitest";
import { Collection, MODULE_ID, makeStatActor } from "./pf2e-statistics.mjs";

export const GUARDIAN_BOND = (hostTokenId = "t-h", state = "bonded") => ({ hostTokenId, state });

export function makeToken(scene, id, actor, { hidden = false, defeated = false, x = 0, y = 0 } = {}) {
  const token = { id, name: actor.name, actor, hidden, x, y, width: 1, height: 1, parent: scene, combatant: { id: `c-${id}`, isDefeated: defeated, token: null, tokenId: id, actor, name: actor.name } };
  token.update = vi.fn(async (changes) => { Object.assign(token, changes); });
  token.combatant.token = token;
  return token;
}

/** `{ scene, guardian, host, gToken, hToken, tokens }`; `guardian` / `host` are the prepared actors. */
export function guardianWorld({ guardian = {}, host = {}, state = "bonded", asArray = false } = {}) {
  const scene = { id: "s", name: "Scene", grid: { size: 100, distance: 5 } };
  const g = makeStatActor({ id: "gA", name: "Chakanaj", ac: 25, ...guardian, flags: { bond: GUARDIAN_BOND("t-h", state), ...(guardian.flags ?? {}) } });
  const h = makeStatActor({ id: "hA", name: "Host", ac: 20, ...host });
  const gToken = makeToken(scene, "t-g", g, { hidden: state === "bonded" });
  const hToken = makeToken(scene, "t-h", h);
  const tokens = [gToken, hToken];
  scene.tokens = asArray ? tokens : new Collection(tokens.map((t) => [t.id, t]));
  return { scene, guardian: g, host: h, gToken, hToken, tokens };
}

/** A Hooks registry: `on` records, `fire(name, ...args)` calls every handler. */
export function fakeHooks() {
  const handlers = new Map();
  return {
    on: vi.fn((name, fn) => { handlers.set(name, [...(handlers.get(name) ?? []), fn]); return handlers.size; }),
    handlers,
    fire: (name, ...args) => Promise.all((handlers.get(name) ?? []).map((fn) => fn(...args))),
  };
}

export function installFoundry({ scenes = [], activeGm = true } = {}) {
  const whispers = [];
  globalThis.ChatMessage = { getWhisperRecipients: () => [{ id: "gm1" }], create: vi.fn(async (d) => { whispers.push(d); }) };
  const prior = globalThis.game ?? {};
  globalThis.game = { combats: { contents: [] }, ...prior, users: { activeGM: { isSelf: activeGm }, get: (id) => ({ id, isGM: id === "gm1" }) }, scenes: new Collection(scenes.map((s) => [s.id, s])), actors: new Collection(), user: prior.user ?? { id: "gm1", isGM: activeGm } };
  return whispers;
}

export const MODULE = MODULE_ID;
