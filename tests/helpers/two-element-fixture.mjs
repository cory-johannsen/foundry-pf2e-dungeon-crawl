// #2169: shared fixtures for the Two-Element Infusion tests (the elemental-blast fixture's shapes plus the feat item).
// Shapes: the configs are in the LIVE shape (range `{ increment, max, label }`, damageTypes `[{ value, label, icon, selected }]`) or the
// plain schema shape (number, strings); the feat item reads `system.description.value` as the pf2e item does. UNVERIFIED LIVE: no
// two-element blast has ever run in the live world.
import { readFileSync } from "node:fs";
import { kineticist, liveConfig, schemaConfig, dts, slugItem } from "./elemental-blast-fixture.mjs";

const audit = JSON.parse(readFileSync(new URL("../fixtures/kineticist-feat-audit.json", import.meta.url), "utf8"));
export const DESCRIPTION = audit.entries.find((e) => e.slug === "two-element-infusion").description;

/** A kineticist carrying the Two-Element Infusion item (`feat: false` omits it). */
export function twoElementActor({ elements = ["fire", "water"], description = DESCRIPTION, feat = true, ...rest } = {}) {
  const a = kineticist({ elements, ...rest });
  if (feat) {
    const item = slugItem("two-element-infusion", "feat", { id: "tei1", name: "Two-Element Infusion", system: { slug: "two-element-infusion", description: { value: description }, traits: { value: ["infusion", "kineticist"] } } });
    a.itemTypes.feat.push(item);
    if (Array.isArray(a.items)) a.items.push(item); else a.items.contents.push(item);
  }
  return a;
}
export const fireLive = (o = {}) => liveConfig({ element: "fire", dieFaces: 6, range: { increment: null, max: 60, label: "" }, damageTypes: dts("fire"), ...o });
export const waterLive = (o = {}) => liveConfig({ element: "water", dieFaces: 8, range: { increment: null, max: 30, label: "" }, damageTypes: dts("cold"), ...o });
export const firePlain = (o = {}) => schemaConfig({ element: "fire", dieFaces: 6, range: 60, damageTypes: ["fire"], ...o });
export const waterPlain = (o = {}) => schemaConfig({ element: "water", dieFaces: 8, range: 30, damageTypes: ["cold"], ...o });

/** A stand-in for an evaluated multi-instance DamageRoll: one instance per `(n)[type]` part, `total` their sum. */
export function fakeRoll(formula) {
  const instances = [...String(formula).matchAll(/\((\d+)\)\[(\w+)\]/g)].map((m) => ({ type: m[2], total: Number(m[1]) }));
  return { formula, instances, total: instances.reduce((s, i) => s + i.total, 0) };
}
