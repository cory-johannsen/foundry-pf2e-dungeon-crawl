// #3696: after Ride the Moonbeams' flight ends, a creature with its OWN fly Speed (innate, or granted by another effect's BaseSpeed rule) stays aloft.
// The prepared actor carries every Speed at system.movement.speeds.<type>.value; system.attributes.speed is undefined on a live NPC.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { hasFlySpeed, flySpeedOf } from "../scripts/fly-speed.mjs";
import { landAfterTimedFlight } from "../scripts/combat-leaves.mjs";

const MID = "pf2e-dungeon-crawl";
/** The live prepared shape: movement.speeds with land and (maybe) fly; no attributes.speed. */
const live = (fly) => ({ system: { movement: { speeds: { land: { value: 25 }, ...(fly === undefined ? {} : { fly: { value: fly } }) } } } });
/** The compendium/source shape. */
const pack = (types) => ({ _source: { system: { attributes: { speed: { value: 25, otherSpeeds: types.map((type) => ({ type, value: 30 })) } } } } });

describe("hasFlySpeed", () => {
  it("is true for a prepared fly Speed above 0, whatever its source (innate or a granted BaseSpeed)", () => {
    expect(hasFlySpeed(live(30))).toBe(true);
  });
  it("is false with no fly entry or a zero fly Speed (the live land-only shape)", () => {
    expect(hasFlySpeed(live(undefined))).toBe(false);
    expect(hasFlySpeed(live(0))).toBe(false);
  });
  it("falls back to the source otherSpeeds only when the actor has no prepared movement.speeds", () => {
    expect(hasFlySpeed(pack(["fly"]))).toBe(true);
    expect(hasFlySpeed(pack(["swim"]))).toBe(false);
    // prepared data is authoritative: a source fly that no longer applies does not count
    expect({ ...live(undefined), ...pack(["fly"]) }).toBeTruthy();
    expect(hasFlySpeed({ ...live(undefined), ...pack(["fly"]) })).toBe(false);
  });
  it("never throws: a missing actor, a missing movement, a non-numeric value are all false", () => {
    for (const a of [null, undefined, {}, { system: {} }, { system: { movement: {} } }, live("fast"), live(null), live(NaN)]) expect(hasFlySpeed(a)).toBe(false);
    const throwing = { get system() { throw new Error("x"); } };
    expect(hasFlySpeed(throwing)).toBe(false);
  });
});

describe("flySpeedOf (#3775)", () => {
  it("is the prepared fly Speed's value (a rule-granted Speed counts), else the source otherSpeeds fly value, else 0", () => {
    expect(flySpeedOf(live(30))).toBe(30);
    expect(flySpeedOf({ system: { movement: { speeds: { fly: { value: 25 } } } } })).toBe(25); // a BaseSpeed-granted Speed: no base needed
    expect(flySpeedOf(pack(["fly"]))).toBe(30);
    expect(flySpeedOf(pack(["swim"]))).toBe(0);
    expect(flySpeedOf({ system: { attributes: { speed: { value: 25, otherSpeeds: [{ type: "fly", value: 60 }] } } } })).toBe(60); // a plain pack-shaped actor (system.attributes.speed, no _source)
    expect(flySpeedOf(live(undefined))).toBe(0);
    expect(flySpeedOf({ ...live(undefined), ...pack(["fly"]) })).toBe(0); // prepared data wins over a stale source
  });
  it("never throws: broken actors and unreadable values are 0", () => {
    for (const a of [null, undefined, {}, { system: {} }, live("fast"), live(NaN), live(-5), { _source: { system: { attributes: { speed: { otherSpeeds: [{ type: "fly" }] } } } } }, { _source: { system: { attributes: { speed: { otherSpeeds: "x" } } } } }]) expect(flySpeedOf(a)).toBe(0);
    expect(flySpeedOf({ get system() { throw new Error("x"); } })).toBe(0);
  });
  it("hasFlySpeed is flySpeedOf > 0: a source fly entry with no readable value no longer counts (the named edge)", () => {
    expect(hasFlySpeed({ _source: { system: { attributes: { speed: { otherSpeeds: [{ type: "fly" }] } } } } })).toBe(false);
    expect(hasFlySpeed(pack(["fly"]))).toBe(true);
    expect(hasFlySpeed(live(1))).toBe(true);
  });
});

describe("landAfterTimedFlight", () => {
  let token;
  // #3696 live shape: getActiveTokens() returns the canvas TokenObjects (a PlaceableObject: its `document` is the TokenDocument that has `elevation` and `update`);
  // getActiveTokens(false, true) returns the TokenDocuments themselves. The live check showed a landing that never moved the token.
  const placeable = () => ({ id: "t1", document: token });
  const actorWith = (a) => ({ name: "Hag", ...a, getActiveTokens: (_linked, asDocuments) => (asDocuments ? [token] : [placeable()]) });
  beforeEach(() => {
    token = { elevation: 25, update: vi.fn(async (d) => { token.elevation = d.elevation; }) };
  });
  it("innate fly stays at its elevation", async () => {
    await landAfterTimedFlight(actorWith(live(30)), 0);
    expect(token.update).not.toHaveBeenCalled();
    expect(token.elevation).toBe(25);
  });
  it("fly granted by another effect (live prepared shape, nothing in the source) is no longer dropped (the bug)", async () => {
    await landAfterTimedFlight(actorWith({ ...live(30), _source: { system: { attributes: { speed: { value: 25, otherSpeeds: [] } } } } }), 0);
    expect(token.update).not.toHaveBeenCalled();
  });
  it("no other fly: landed at its start elevation once the Moonbeams effect is gone", async () => {
    await landAfterTimedFlight(actorWith(live(undefined)), 0);
    expect(token.update).toHaveBeenCalledWith({ elevation: 0 });
  });
  it("a compendium-shaped actor with a source fly still counts as flying", async () => {
    await landAfterTimedFlight(actorWith(pack(["fly"])), 0);
    expect(token.update).not.toHaveBeenCalled();
  });
  it("a token already at the start elevation is left alone; no recorded elevation changes nothing", async () => {
    token.elevation = 10;
    await landAfterTimedFlight(actorWith(live(undefined)), 10);
    await landAfterTimedFlight(actorWith(live(undefined)), undefined);
    expect(token.update).not.toHaveBeenCalled();
  });
  it("an actor with no canvas token object but a token document (actor.token) is landed too", async () => {
    await landAfterTimedFlight({ name: "Hag", ...live(undefined), getActiveTokens: () => [], token }, 0);
    expect(token.update).toHaveBeenCalledWith({ elevation: 0 });
  });
  it("a throwing token.update is logged and never throws", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    token.update = vi.fn(async () => { throw new Error("denied"); });
    await expect(landAfterTimedFlight(actorWith(live(undefined)), 0)).resolves.toBeUndefined();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe("the order in settleTimedSelfState", () => {
  it("deletes the effect before the landing check reads the prepared fly Speed", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../scripts/combat-leaves-2.mjs", import.meta.url), "utf8");
    const i = src.indexOf("landAfterTimedFlight(actor, rec.startElevation)");
    expect(i).toBeGreaterThan(0);
    const before = src.slice(Math.max(0, i - 2500), i);
    expect(before).toMatch(/\.delete\(/);
  });
});
