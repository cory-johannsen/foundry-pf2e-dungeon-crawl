/**
 * #1083: pure helpers for dividing one overall PF2e XP budget (xpBudget in
 * encounter-roster.mjs) across an encounter's opposing forces.
 */
import { xpBudget } from "./encounter-roster.mjs";

const finite = (n) => (Number.isFinite(n) ? n : 0);

export function splitBudget(totalXp, shares) {
  const total = Math.max(0, finite(totalXp));
  return shares.map((s) => Math.max(0, Math.floor((total * Math.max(0, finite(s))) / 100)));
}

export function validateShares(shares) {
  const total = shares.reduce((sum, s) => sum + finite(s), 0);
  const ok =
    shares.length > 0 &&
    shares.every((s) => Number.isFinite(s) && s > 0) &&
    total === 100;
  return { ok, total };
}

/** #1226: the five PF2e difficulty tiers, lowest to highest (xpBudget's keys). */
export const TIERS = ["trivial", "low", "moderate", "severe", "extreme"];

const tierOrModerate = (t) => (TIERS.includes(t) ? t : "moderate");

const safeBudget = (tier, partySize) => {
  const v = xpBudget(tierOrModerate(tier), partySize);
  return Number.isFinite(v) ? Math.max(0, v) : 0;
};

/** #1226: each force's own tier budget (PF2e xpBudget table); unknown tier -> moderate. */
export function perForceCaps(tiers, partySize) {
  return (tiers ?? []).map((t) => safeBudget(t, partySize));
}

/** #1226: total XP of all forces (sum of finite non-negative caps). */
export function combinedBudget(caps) {
  return (caps ?? []).reduce((sum, c) => sum + (Number.isFinite(c) && c > 0 ? c : 0), 0);
}

/**
 * #1226: the highest tier whose budget is at or below `total`; "under" below
 * Trivial (or non-finite), "beyond" above Extreme.
 */
export function tierForTotal(total, partySize) {
  if (!Number.isFinite(total)) return "under";
  if (total > safeBudget("extreme", partySize)) return "beyond";
  let found = "under";
  for (const t of TIERS) if (safeBudget(t, partySize) <= total) found = t;
  return found;
}

/** #1226: a missing/unknown mode reads as the shipped "split". */
export function normalizeBudgetMode(raw) {
  return raw === "perForce" ? "perForce" : "split";
}

/**
 * #1226: the dialog's budget table as data. `perForce` rows use each force's
 * own tier; `split` rows divide the overall `difficulty` budget by share. The
 * combined row is advisory ("beyond"/"under" warning), never blocking.
 */
export function budgetTableModel({ forces = [], partySize = 4, mode = "split", difficulty = "moderate" } = {}) {
  const perForce = normalizeBudgetMode(mode) === "perForce";
  const tier = tierOrModerate(difficulty);
  const caps = perForce
    ? perForceCaps(forces.map((f) => f.tier), partySize)
    : splitBudget(safeBudget(tier, partySize), forces.map((f) => f.share));
  const rows = forces.map((f, i) => ({
    id: f.id,
    name: f.name ?? "",
    tier: perForce ? tierOrModerate(f.tier) : tier,
    xp: caps[i],
  }));
  const xp = combinedBudget(caps);
  const ct = tierForTotal(xp, partySize);
  return { rows, combined: { xp, tier: ct, warning: ct === "beyond" || ct === "under" ? ct : null } };
}
