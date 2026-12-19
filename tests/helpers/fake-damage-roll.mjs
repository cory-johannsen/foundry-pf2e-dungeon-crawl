// #2163: a faithful fake of the LIVE DamageRoll for tests. Its JSON is the structure a live `DamageRoll#toJSON()` prints (read-only
// live query, 2026-12-19, `new DamageRoll("(2d6)[fire],(1d4)[force],3[persistent,fire]").toJSON()`): an InstancePool of DamageInstance rolls,
// each instance's type derived from `options.flavor` (the first known damage type; `persistent` when the flavor lists it), the pool's own
// `terms` strings, and the roll's `formula` `{a,b,c}`. `fromData` re-derives the types the way the system's constructor does.
const TYPES = new Set(["acid", "bludgeoning", "cold", "electricity", "fire", "force", "poison", "sonic", "slashing", "piercing"]);

export class FakeDamageRoll {
  static failFromData = false;
  constructor(json) { this.json = json; }
  /** parts: [{ formula: "(2d6)[fire]", flavor: "fire", total: 7 }] */
  static of(parts) {
    const rolls = parts.map((p) => ({
      class: "DamageInstance", options: { flavor: p.flavor }, dice: [], formula: p.formula, total: p.total, evaluated: true,
      terms: [{ class: p.formula.startsWith("(") ? "Grouping" : "NumericTerm", options: { flavor: p.flavor }, evaluated: true }],
    }));
    return new FakeDamageRoll({
      class: "DamageRoll", options: { showBreakdown: true }, dice: [], formula: `{${parts.map((p) => p.formula).join(",")}}`, total: parts.reduce((s, p) => s + p.total, 0), evaluated: true,
      terms: [{ class: "InstancePool", options: {}, evaluated: true, terms: parts.map((p) => p.formula), modifiers: [], rolls, results: [] }],
    });
  }
  static fromData(json) {
    if (FakeDamageRoll.failFromData) throw new Error("fromData failed");
    return new this(JSON.parse(JSON.stringify(json)));
  }
  toJSON() { return JSON.parse(JSON.stringify(this.json)); }
  get total() { return this.json.total; }
  get instances() {
    return this.json.terms[0].rolls.map((r) => {
      const tokens = String(r.options.flavor ?? "").split(",");
      return { type: tokens.find((t) => TYPES.has(t)) ?? "untyped", persistent: tokens.includes("persistent"), total: r.total, options: r.options, _formula: r.formula };
    });
  }
  /** Like the system's alter: a new roll, the instances' flavors kept, the totals scaled. */
  async alter(multiplier) {
    const json = this.toJSON();
    for (const r of json.terms[0].rolls) r.total = Math.floor(r.total * multiplier);
    json.total = json.terms[0].rolls.reduce((s, r) => s + r.total, 0);
    return new this.constructor(json);
  }
}
