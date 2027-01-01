// #615 Task 3: the narrative customization schema offers the closed effect vocabulary (a pinned copy: the image holds only tools/agent-service), and nothing
// else about the service changes. The module validates whatever comes back, so this only shapes what the model is offered.
import { describe, it, expect, vi } from "vitest";
import { NARRATIVE_EFFECT_KEYS } from "../scripts/narrative-room-effects.mjs";

vi.mock("node:fs", () => ({ readFileSync: () => { throw new Error("ENOENT"); } }));
const { generateCustomization } = await import("../tools/agent-service/customization-generator.mjs");

async function requestFor(kind, ctx = {}) {
  let body;
  const fetchImpl = vi.fn(async (_u, o) => { body = JSON.parse(o.body); return { ok: true, json: async () => ({ choices: [{ message: { tool_calls: [{ function: { arguments: "{}" } }] } }] }) }; });
  await generateCustomization(kind, ctx, { baseUrl: "http://x", fetchImpl });
  return { body, fn: body.tools[0].function, fetchImpl };
}

const TODAY = {"trap":{"parameters":{"type":"object","properties":{"name":{"type":"string"},"description":{"type":"string"}},"required":["name","description"]},"description":"Write flavor text for a Pathfinder 2e dungeon trap. Never invent mechanics — only name/description/summary/flavor text."},"skill_challenge":{"parameters":{"type":"object","properties":{"name":{"type":"string"},"summary":{"type":"string"},"playerDescription":{"type":"string"},"skillFlavor":{"type":"object","additionalProperties":{"type":"string"}}},"required":["name","summary","skillFlavor"]},"description":"Write flavor text for a Pathfinder 2e dungeon skill challenge. Never invent mechanics — only name/summary/skillFlavor/playerDescription. playerDescription: 2-4 sentences describing what the party sees on arriving; player-visible only; never mention DCs, skills, successes, or solutions."},"puzzle":{"parameters":{"type":"object","properties":{"name":{"type":"string"},"summary":{"type":"string"},"playerDescription":{"type":"string"},"stageFlavor":{"type":"object","additionalProperties":{"type":"string"}}},"required":["name","summary","playerDescription","stageFlavor"]},"description":"Write flavor text for a Pathfinder 2e dungeon puzzle. Never invent mechanics — only name/description/summary/flavor text."},"treasure":{"parameters":{"type":"object","properties":{"name":{"type":"string"},"summary":{"type":"string"}},"required":["name","summary"]},"description":"Write flavor text for a Pathfinder 2e dungeon treasure. Never invent mechanics — only name/description/summary/flavor text."}};

describe("narrative effect schema (#615)", () => {
  it("offers effect with exactly the vocabulary, at the top level and on each option, and never requires it", async () => {
    const { fn } = await requestFor("narrative", { archetype: "ally" });
    const props = fn.parameters.properties;
    expect(props.effect).toEqual({ type: "string", enum: [...NARRATIVE_EFFECT_KEYS] });
    expect(props.options.items.properties.effect).toEqual({ type: "string", enum: [...NARRATIVE_EFFECT_KEYS] });
    expect(fn.parameters.required).toEqual(["name", "summary"]);
    expect(props.options.items.required).toEqual(["label", "consequence"]);
  });
  it("the description names all four keys, the per-archetype rules, and none of the spread-only effects", async () => {
    const { fn } = await requestFor("narrative", { archetype: "choice" });
    for (const k of NARRATIVE_EFFECT_KEYS) expect(fn.description).toContain(k);
    for (const k of ["lost_gear", "reduced_travel_time", "extra_travel_time", "restless_night"]) expect(fn.description).not.toContain(k);
    expect(fn.description).toMatch(/"ally"[^;.]*sets effect to friendly_aid/);
    expect(fn.description).toMatch(/"choice"[^.]*one option[^.]*reward[^.]*other[^.]*exhaustion/i);
    expect(fn.description).toMatch(/"lore"[^.]*"goal"[^.]*no effect/i);
    expect(fn.description).not.toContain("Never invent mechanics");
    expect(fn.description).toContain("playerDescription"); // the flavour guidance is kept
    expect(fn.description).toMatch(/"lore" wants revealText/);
  });
  it("the other four kinds are exactly as before (schema and description)", async () => {
    for (const kind of Object.keys(TODAY)) {
      const { fn } = await requestFor(kind, {});
      expect({ parameters: fn.parameters, description: fn.description }).toEqual(TODAY[kind]);
    }
  });
  it("still posts one forced customize tool", async () => {
    const { body } = await requestFor("narrative", { archetype: "ally" });
    expect(body.tools).toHaveLength(1);
    expect(body.tools[0].function.name).toBe("customize");
    expect(body.tool_choice).toEqual({ type: "function", function: { name: "customize" } });
  });
  it("an effect in the model's result passes through untouched (the module validates it)", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => ({ choices: [{ message: { tool_calls: [{ function: { arguments: JSON.stringify({ name: "N", summary: "S", effect: "lost_gear" }) } }] } }] }) }));
    expect((await generateCustomization("narrative", { archetype: "ally" }, { baseUrl: "http://x", fetchImpl })).effect).toBe("lost_gear");
  });
});
