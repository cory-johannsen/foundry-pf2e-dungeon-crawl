// #3451: the Malevolent Mannequins in the LIVE shape: one hazard actor, several UNLINKED tokens (`actorLink` false) whose `token.actor` is a
// per-token synthetic actor of that same actor (`actor.id` equal), HP read from `token.actor.system.attributes.hp.value`, module-room tiles
// as hazard-area.mjs reads them (flag `dungeonRoomBuilt`), and a part's own flags behind `getFlag`. The pack text comes from the real pack item.
import { vi } from "vitest";
import { liveHazard, FakeCollection } from "./hazard-pack.mjs";

export const MODULE = "pf2e-dungeon-crawl";

export const roomTile = (id, x, y, w = 1000, h = 1000) => ({ id: `tile-${id}`, x, y, width: w, height: h, getFlag: (m, k) => (m === MODULE && k === "dungeonRoomBuilt" ? id : undefined) });

/** A live-shaped unlinked token of `baseActor`: its own synthetic actor (same id, own HP), its own flags. */
export function partToken(baseActor, id, x, y, { hp = 70, flags = {}, actor } = {}) {
  const store = { ...flags };
  const synthetic = actor ?? { ...baseActor, system: { ...baseActor.system, attributes: { ...baseActor.system.attributes, hp: { ...baseActor.system.attributes.hp, value: hp } } } };
  return { id, x, y, width: 1, height: 1, actorLink: false, actor: synthetic, getFlag: (m, k) => (m === MODULE ? store[k] : undefined), setFlag: async (m, k, v) => { store[k] = v; }, update: vi.fn() };
}

/** `n` mannequin tokens in room "r1" at x = 100, 300, 500 ... (token ids sort in the order t-a, t-b, t-c); the anchor is the SECOND id so "anchor first" is a real test. */
export function mannequins({ n = 3, hps = [], flags = [], extraTokens = [], tiles } = {}) {
  const base = liveHazard("malevolent-mannequins");
  const ids = ["t-b", "t-a", "t-c", "t-d"].slice(0, n); // t-b is the anchor
  const tokens = ids.map((id, i) => partToken(base, id, 100 + i * 200, 100, { hp: hps[i] ?? 70, flags: flags[i] ?? {} }));
  const all = [...tokens, ...extraTokens];
  const scene = { id: "sc", grid: { size: 100, distance: 5 }, tiles: new FakeCollection((tiles ?? [roomTile("r1", 0, 0)]).map((t) => [t.id, t])), tokens: new FakeCollection(all.map((t) => [t.id, t])), walls: { contents: [] } };
  return { base, scene, tokens, anchor: tokens[0] };
}
