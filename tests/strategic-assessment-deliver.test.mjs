import { describe, it, expect, vi } from "vitest";
import {
  buildGmCard,
  deliverAssessment,
  onSwapClick,
  handleStrikeMessage,
  listAssessments,
  recordReveal,
  replaceReveal,
  revealedKeys,
} from "../scripts/strategic-assessment.mjs";

const foe = {
  uuid: "Actor.foe",
  name: "Real Foe",
  system: {
    attributes: {
      weaknesses: [{ type: "fire", value: 5 }],
      resistances: [{ type: "cold", value: 10 }],
      immunities: [{ type: "poison" }],
    },
    saves: { fortitude: { mod: 9 }, reflex: { mod: 4 }, will: { mod: 6 } },
  },
};
const inv = { uuid: "Actor.inv", name: "Inv" };
const items = listAssessments({ target: foe });
const weakness = items.find((i) => i.kind === "weakness");

describe("buildGmCard (#1109)", () => {
  it("states the pick and offers one button per other item", () => {
    const html = buildGmCard({
      investigatorName: "Inv",
      targetName: "Real Foe",
      assessment: weakness,
      alternatives: items.filter((i) => i !== weakness),
    });
    expect(html).toContain("Inv learns about Real Foe (Strategic Assessment)");
    expect(html).toContain(weakness.text);
    expect(html.match(/<button/g)).toHaveLength(3);
    expect(html).toContain('data-pf2edc-assess="resistance:cold"');
    expect(html).not.toContain('data-pf2edc-assess="weakness:fire"');
  });
  it("escapes names", () => {
    const html = buildGmCard({ investigatorName: "<b>x", targetName: "a&b", assessment: weakness, alternatives: [] });
    expect(html).not.toContain("<b>x");
    expect(html).toContain("a&amp;b");
  });
});

function makeDeps(over = {}) {
  return {
    postGmCard: vi.fn(async () => ({ id: "card1" })),
    whisperUsers: vi.fn(async () => {}),
    ...over,
  };
}

describe("deliverAssessment (#1109)", () => {
  const base = { investigator: inv, target: foe, targetName: "Real Foe", displayName: "Shadowy Figure", assessment: weakness, alternatives: items.filter((i) => i !== weakness), sceneId: "S" };

  it("whispers the GM a card with swap buttons and flags", async () => {
    const deps = makeDeps();
    await deliverAssessment({ ...base, humanOwnerIds: [], isAi: true }, deps);
    expect(deps.postGmCard).toHaveBeenCalledTimes(1);
    const { content, flags } = deps.postGmCard.mock.calls[0][0];
    expect(content).toContain("Real Foe");
    expect(flags).toMatchObject({ investigatorUuid: "Actor.inv", targetUuid: "Actor.foe", current: "weakness:fire", sceneId: "S" });
    expect(deps.whisperUsers).not.toHaveBeenCalled();
  });

  it("whispers a human investigator's owners at once, using the displayed name", async () => {
    const deps = makeDeps();
    await deliverAssessment({ ...base, humanOwnerIds: ["u1", "u2"], isAi: false }, deps);
    expect(deps.whisperUsers).toHaveBeenCalledTimes(1);
    const [content, ids] = deps.whisperUsers.mock.calls[0];
    expect(ids).toEqual(["u1", "u2"]);
    expect(content).toContain("Shadowy Figure");
    expect(content).not.toContain("Real Foe");
    expect(content).toContain(weakness.text);
  });

  it("an AI investigator gets no player whisper", async () => {
    const deps = makeDeps();
    await deliverAssessment({ ...base, humanOwnerIds: ["u1"], isAi: true }, deps);
    expect(deps.whisperUsers).not.toHaveBeenCalled();
  });

  it("says there is nothing to learn for an empty target, to the GM only", async () => {
    const deps = makeDeps();
    await deliverAssessment({ ...base, assessment: null, alternatives: [], humanOwnerIds: ["u1"], isAi: false }, deps);
    expect(deps.postGmCard.mock.calls[0][0].content).toMatch(/nothing to learn/i);
    expect(deps.postGmCard.mock.calls[0][0].content).not.toContain("<button");
    expect(deps.whisperUsers).not.toHaveBeenCalled();
  });
});

describe("onSwapClick (#1109)", () => {
  function setup({ persistFails = false } = {}) {
    let reveals = recordReveal({}, "Actor.inv", "Actor.foe", weakness, 1).assessmentReveals;
    const message = {
      id: "card1",
      flags: {
        "pf2e-dungeon-crawl": {
          assessment: {
            sceneId: "S",
            investigatorUuid: "Actor.inv",
            investigatorName: "Inv",
            targetUuid: "Actor.foe",
            targetName: "Real Foe",
            displayName: "Real Foe",
            current: "weakness:fire",
            humanOwnerIds: ["u1"],
          },
        },
      },
      update: vi.fn(async () => {}),
    };
    const deps = {
      actorFromUuid: (u) => (u === "Actor.foe" ? foe : null),
      getReveals: () => reveals,
      persistReveal: vi.fn(async (req) => {
        if (persistFails) throw new Error("no write");
        reveals = replaceReveal({ assessmentReveals: reveals }, req.investigatorUuid, req.targetUuid, req.replaceKey, req.assessment, 2).assessmentReveals;
      }),
      whisperUsers: vi.fn(async () => {}),
      whisperGm: vi.fn(async () => {}),
    };
    return { message, deps, reveals: () => reveals };
  }

  it("replaces the recorded reveal, updates the card and notes the correction to a human owner", async () => {
    const { message, deps, reveals } = setup();
    const r = await onSwapClick({ message, kind: "resistance", key: "cold" }, deps);
    expect(r).toBe("swapped");
    expect(revealedKeys({ assessmentReveals: reveals() }, "Actor.inv", "Actor.foe")).toEqual(["resistance:cold"]);
    expect(message.update).toHaveBeenCalled();
    expect(deps.whisperUsers.mock.calls[0][0]).toMatch(/correction/i);
    expect(deps.whisperUsers.mock.calls[0][0]).toContain("highest resistance: cold 10");
  });

  it("a failed swap keeps the original pick and says so", async () => {
    const { message, deps, reveals } = setup({ persistFails: true });
    expect(await onSwapClick({ message, kind: "resistance", key: "cold" }, deps)).toBe("failed");
    expect(revealedKeys({ assessmentReveals: reveals() }, "Actor.inv", "Actor.foe")).toEqual(["weakness:fire"]);
    expect(deps.whisperGm.mock.calls[0][0]).toMatch(/kept/i);
    expect(deps.whisperUsers).not.toHaveBeenCalled();
  });

  it("a stale click does nothing", async () => {
    const { message, deps } = setup();
    expect(await onSwapClick({ message, kind: "weakness", key: "fire" }, deps)).toBe("stale");
    expect(await onSwapClick({ message, kind: "save", key: "nope" }, deps)).toBe("stale");
    expect(deps.persistReveal).not.toHaveBeenCalled();
  });
});

describe("handleStrikeMessage (#1109)", () => {
  const hit = {
    id: "m1",
    speaker: { scene: "S", token: "invTok" },
    flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome: "success", origin: { actor: "Actor.inv" }, target: { actor: "Actor.foe", token: "Scene.S.Token.foeTok" }, substitutions: [{ slug: "devise-a-stratagem", selected: true }] } } },
  };
  function make(over = {}) {
    let reveals = over.reveals ?? {};
    const deps = {
      isActiveGM: true,
      actorFromUuid: (u) => ({ "Actor.inv": inv, "Actor.foe": foe })[u] ?? null,
      hasFeat: () => true,
      hasRun: () => true,
      getReveals: () => reveals,
      persistReveal: vi.fn(async (req) => {
        reveals = recordReveal({ assessmentReveals: reveals }, req.investigatorUuid, req.targetUuid, req.assessment, 5).assessmentReveals;
      }),
      deliver: vi.fn(async () => {}),
      investigatorInfo: () => ({ humanOwnerIds: [], isAi: true }),
      targetDisplayName: () => "Foe token",
      debug: vi.fn(),
      ...over,
    };
    return deps;
  }

  it("reveals the top item, persists it and delivers", async () => {
    const deps = make();
    const r = await handleStrikeMessage(hit, deps);
    expect(r.assessment.key).toBe("fire");
    expect(deps.persistReveal).toHaveBeenCalledWith(expect.objectContaining({ sceneId: "S", investigatorUuid: "Actor.inv", targetUuid: "Actor.foe" }));
    expect(deps.deliver).toHaveBeenCalledTimes(1);
    expect(deps.deliver.mock.calls[0][0].alternatives).toHaveLength(3);
  });

  it("applies only the first time that investigator hits that creature (feat text)", async () => {
    const deps = make({ reveals: recordReveal({}, "Actor.inv", "Actor.foe", weakness, 1).assessmentReveals });
    const r = await handleStrikeMessage(hit, deps);
    expect(r.skip).toMatch(/first/i);
    expect(deps.persistReveal).not.toHaveBeenCalled();
    expect(deps.deliver).not.toHaveBeenCalled();
  });

  it("a different investigator still gets their own first reveal", async () => {
    const deps = make({ reveals: recordReveal({}, "Actor.other", "Actor.foe", weakness, 1).assessmentReveals });
    expect((await handleStrikeMessage(hit, deps)).assessment).toBeTruthy();
  });

  it("logs why and reveals nothing for a non-qualifying message", async () => {
    const deps = make();
    const miss = { ...hit, flags: { pf2e: { context: { ...hit.flags.pf2e.context, outcome: "failure" } } } };
    const r = await handleStrikeMessage(miss, deps);
    expect(r.skip).toBeTruthy();
    expect(deps.debug).toHaveBeenCalled();
    expect(deps.deliver).not.toHaveBeenCalled();
  });

  it("delivers nothing-to-learn without recording for an empty target", async () => {
    const deps = make({ actorFromUuid: (u) => (u === "Actor.foe" ? { uuid: "Actor.foe", name: "Blank", system: {} } : inv) });
    const r = await handleStrikeMessage(hit, deps);
    expect(r.assessment).toBeNull();
    expect(deps.persistReveal).not.toHaveBeenCalled();
    expect(deps.deliver).toHaveBeenCalledWith(expect.objectContaining({ assessment: null }));
  });

  it("skips when there is no dungeon run to track reveals in", async () => {
    const deps = make({ hasRun: () => false });
    expect((await handleStrikeMessage(hit, deps)).skip).toMatch(/run/);
  });

  it("never throws: a delivery failure is logged", async () => {
    const deps = make({ deliver: vi.fn(async () => { throw new Error("boom"); }), error: vi.fn() });
    await expect(handleStrikeMessage(hit, deps)).resolves.toBeTruthy();
    expect(deps.error).toHaveBeenCalled();
  });
});

describe("knownInfoField (#1109)", () => {
  it("adds a knownInfo list only when the investigator learned something about that target", async () => {
    const { knownInfoField } = await import("../scripts/strategic-assessment.mjs");
    const s = recordReveal({}, "Actor.inv", "Actor.foe", weakness, 1);
    expect(knownInfoField(s, "Actor.inv", "Actor.foe")).toEqual({ knownInfo: [weakness.text] });
    expect(knownInfoField(s, "Actor.inv", "Actor.other")).toEqual({});
    expect(knownInfoField(null, "Actor.inv", "Actor.foe")).toEqual({});
  });
});

describe("assessment tracker for the AI history (#1109)", () => {
  it("hands the reveal of a Strike to the action record that follows it, once", async () => {
    const { trackAssessment, takeAssessment } = await import("../scripts/strategic-assessment.mjs");
    let resolve;
    trackAssessment("Actor.inv", new Promise((r) => (resolve = r)));
    const taken = takeAssessment("Actor.inv");
    resolve({ kind: "weakness", key: "fire", text: "highest weakness: fire 5", label: "x" });
    expect(await taken).toEqual({ kind: "weakness", text: "highest weakness: fire 5" });
    expect(await takeAssessment("Actor.inv")).toBeNull();
  });
  it("is null with nothing tracked, a nothing-to-learn result or a failed handler", async () => {
    const { trackAssessment, takeAssessment } = await import("../scripts/strategic-assessment.mjs");
    expect(await takeAssessment("Actor.none")).toBeNull();
    trackAssessment("Actor.b", Promise.resolve(null));
    expect(await takeAssessment("Actor.b")).toBeNull();
    trackAssessment("Actor.c", Promise.reject(new Error("x")));
    expect(await takeAssessment("Actor.c")).toBeNull();
  });
  it("does not hand one investigator's reveal to another", async () => {
    const { trackAssessment, takeAssessment } = await import("../scripts/strategic-assessment.mjs");
    trackAssessment("Actor.a", Promise.resolve({ kind: "save", key: "will", text: "t" }));
    expect(await takeAssessment("Actor.z")).toBeNull();
    expect((await takeAssessment("Actor.a")).kind).toBe("save");
  });
});
