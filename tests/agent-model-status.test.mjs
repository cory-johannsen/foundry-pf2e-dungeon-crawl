import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  formatModelWarning,
  formatModelStatusLines,
  announceAgentModels,
  fetchAgentHealth,
} from "../scripts/agent-model-status.mjs";

const T = "2026-12-07T10:00:00.000Z";
const ok = { status: "ok", detail: "reachable", checkedAt: T };
const degraded = { status: "degraded", detail: "HTTP 401", checkedAt: T };
const misconf = { status: "misconfigured", detail: "environment variable OPENROUTER_API_KEY is not set", checkedAt: T };

function stubGame({ isGM = true, url = "http://agent:8787/" } = {}) {
  const create = vi.fn(async () => ({}));
  vi.stubGlobal("game", {
    user: { isGM },
    settings: { get: vi.fn(() => url) },
    i18n: {
      localize: (k) => k,
      format: (k, data) => `${k}|${JSON.stringify(data)}`,
    },
  });
  vi.stubGlobal("ChatMessage", {
    getWhisperRecipients: () => [{ id: "gm1" }],
    create,
  });
  return create;
}

const healthFetch = (models, okFlag = true) =>
  vi.fn(async () => ({ ok: okFlag, json: async () => ({ ok: true, models }) }));

afterEach(() => vi.unstubAllGlobals());

describe("formatModelWarning", () => {
  beforeEach(() => stubGame());

  it("is null for null, empty or all-ok models", () => {
    expect(formatModelWarning(null)).toBeNull();
    expect(formatModelWarning({})).toBeNull();
    expect(formatModelWarning({ fast: ok, reasoning: ok })).toBeNull();
  });

  it("names a degraded tier and its reason", () => {
    const msg = formatModelWarning({ fast: ok, reasoning: degraded });
    expect(msg).toContain("PF2EDC.Dungeon.Combat.AgentModelWarning");
    expect(msg).toContain("reasoning");
    expect(msg).toContain("HTTP 401");
    expect(msg).not.toContain("fast:");
  });

  it("names a misconfigured tier", () => {
    const msg = formatModelWarning({ fast: misconf, reasoning: ok });
    expect(msg).toContain("fast");
    expect(msg).toContain("OPENROUTER_API_KEY");
  });

  it("lists two failing tiers", () => {
    const msg = formatModelWarning({ fast: misconf, reasoning: degraded });
    expect(msg).toContain("fast");
    expect(msg).toContain("reasoning");
    expect(msg).toContain("HTTP 401");
    expect(msg).toContain("OPENROUTER_API_KEY");
  });
});

describe("formatModelStatusLines", () => {
  it("is empty for null models", () => {
    expect(formatModelStatusLines(null)).toEqual([]);
  });
  it("returns one line per tier", () => {
    expect(formatModelStatusLines({ fast: ok, reasoning: degraded })).toEqual([
      "fast: ok (reachable)",
      "reasoning: degraded (HTTP 401)",
    ]);
  });
});

describe("fetchAgentHealth", () => {
  it("requests ?recheck=1 when asked and strips a trailing slash", async () => {
    const f = healthFetch({ fast: ok });
    const r = await fetchAgentHealth("http://a:1/", { recheck: true, fetchImpl: f });
    expect(f).toHaveBeenCalledWith("http://a:1/v1/health?recheck=1");
    expect(r).toEqual({ reachable: true, models: { fast: ok } });
  });
  it("reports unreachable on a failed fetch", async () => {
    const r = await fetchAgentHealth("http://a:1", { fetchImpl: vi.fn(async () => { throw new Error("x"); }) });
    expect(r).toEqual({ reachable: false, models: null });
  });
});

describe("announceAgentModels", () => {
  it("whispers once to the GM when a tier is degraded", async () => {
    const create = stubGame();
    await announceAgentModels({ fetchImpl: healthFetch({ fast: ok, reasoning: degraded }) });
    expect(create).toHaveBeenCalledTimes(1);
    const arg = create.mock.calls[0][0];
    expect(arg.whisper).toEqual(["gm1"]);
    expect(arg.content).toContain("reasoning");
  });

  it("says nothing when all tiers are ok", async () => {
    const create = stubGame();
    await announceAgentModels({ fetchImpl: healthFetch({ fast: ok, reasoning: ok }) });
    expect(create).not.toHaveBeenCalled();
  });

  it("says nothing while models is still null", async () => {
    const create = stubGame();
    await announceAgentModels({ fetchImpl: healthFetch(null) });
    expect(create).not.toHaveBeenCalled();
  });

  it("says nothing when the fetch fails or returns not-ok", async () => {
    const create = stubGame();
    await announceAgentModels({ fetchImpl: vi.fn(async () => { throw new Error("down"); }) });
    await announceAgentModels({ fetchImpl: healthFetch({ fast: degraded }, false) });
    expect(create).not.toHaveBeenCalled();
  });

  it("says nothing when the URL is empty, without fetching", async () => {
    const create = stubGame({ url: "" });
    const f = healthFetch({ fast: degraded });
    await announceAgentModels({ fetchImpl: f });
    expect(f).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("says nothing for a non-GM user, without fetching", async () => {
    const create = stubGame({ isGM: false });
    const f = healthFetch({ fast: degraded });
    await announceAgentModels({ fetchImpl: f });
    expect(f).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
});

import { readFileSync } from "node:fs";

describe("#1656 wiring (source)", () => {
  const mod = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
  const en = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));

  it("registers the world-load announcement on ready", () => {
    expect(mod).toMatch(/Hooks\.once\("ready",\s*announceAgentModels\)/);
  });

  it("postAgentLoopStatus requests a recheck and appends the status lines", () => {
    const body = mod.match(/postAgentLoopStatus: async \(\) => \{[\s\S]*?\n    \},/)[0];
    expect(body).toMatch(/recheck: true/);
    expect(body).toMatch(/formatModelStatusLines\(/);
  });

  it("defines the AgentModel* lang keys", () => {
    expect(en["PF2EDC.Dungeon.Combat.AgentModelWarning"]).toContain("{details}");
    expect(en["PF2EDC.Dungeon.Combat.AgentModelTierLine"]).toBeTruthy();
    expect(en["PF2EDC.Dungeon.Combat.AgentModelStatusHeader"]).toBeTruthy();
  });
});
