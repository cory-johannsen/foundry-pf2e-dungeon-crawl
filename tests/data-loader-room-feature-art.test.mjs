import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { loadRoomFeatureArt, invalidateCaches } from "../scripts/data-loader.mjs";

describe("loadRoomFeatureArt", () => {
  beforeEach(() => invalidateCaches());
  afterEach(() => vi.unstubAllGlobals());

  it("fetches the manifest and caches a successful result", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ undead: { door: [0] } }) }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await loadRoomFeatureArt()).toEqual({ undead: { door: [0] } });
    expect(await loadRoomFeatureArt()).toEqual({ undead: { door: [0] } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("modules/pf2e-dungeon-crawl/data/room-feature-art.json");
  });
  it("returns an empty manifest and does not cache when the fetch rejects", async () => {
    const fetchMock = vi.fn(async () => { throw new Error("offline"); });
    vi.stubGlobal("fetch", fetchMock);
    expect(await loadRoomFeatureArt()).toEqual({});
    expect(await loadRoomFeatureArt()).toEqual({});
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("returns an empty manifest for a non-ok response", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, json: async () => ({}) })));
    expect(await loadRoomFeatureArt()).toEqual({});
  });
  it("returns an empty manifest when the body is not valid JSON", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => { throw new Error("bad json"); } })));
    expect(await loadRoomFeatureArt()).toEqual({});
  });
  it("returns an empty manifest when fetch is not defined", async () => {
    vi.stubGlobal("fetch", undefined);
    expect(await loadRoomFeatureArt()).toEqual({});
  });
});

import { loadCreatureActivity } from "../scripts/data-loader.mjs";

describe("loadCreatureActivity (#903)", () => {
  beforeEach(() => invalidateCaches());
  afterEach(() => vi.unstubAllGlobals());

  it("fetches, normalizes and caches a successful result", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ghoul: "nocturnal", bad: "maybe" }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await loadCreatureActivity()).toEqual({ ghoul: "nocturnal" });
    expect(await loadCreatureActivity()).toEqual({ ghoul: "nocturnal" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("modules/pf2e-dungeon-crawl/data/creature-activity.json");
  });
  it("returns {} for a 404, bad JSON, a wrong shape or no fetch", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, json: async () => ({}) })));
    expect(await loadCreatureActivity()).toEqual({});
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => { throw new Error("bad"); } })));
    expect(await loadCreatureActivity()).toEqual({});
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => [1, 2] })));
    expect(await loadCreatureActivity()).toEqual({});
    vi.stubGlobal("fetch", undefined);
    expect(await loadCreatureActivity()).toEqual({});
  });
  it("invalidateCaches resets the cache", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ ghoul: "nocturnal" }) }));
    vi.stubGlobal("fetch", fetchMock);
    await loadCreatureActivity();
    invalidateCaches();
    await loadCreatureActivity();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
