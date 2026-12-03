/**
 * Cover badges (#1441): a purely visual, client-side corner badge on tokens
 * that have cover against an attacker. It writes nothing; every level comes
 * from the shared `coverBetween` calculator (cover-calc.mjs), the same one
 * `withCoverBonus` uses for attack rolls, so the canvas and the AC never
 * disagree. Modeled on flanking-indicator.mjs (the flanked pill is
 * bottom-left; this badge is top-right).
 *
 * In combat the current combatant is the attacker and every visible token
 * hostile to it gets its badge; out of combat only hovered/targeted tokens
 * show one, measured from the user's selected token.
 *
 * Tooltip: the localized text is stored on the badge container as
 * `.pf2edcTooltip`, but no generic token hover-tooltip hook exists in this
 * module (the only one, ai-action-detail's, is specific to AI action text), so
 * it is not displayed -- the number/glyph carries the meaning.
 */
import { isPositionChange } from "./placement.mjs";
import { areHostile } from "./force-hostility.mjs";
import { coverBetween } from "./cover-calc.mjs";
import { coverInputFor } from "./dungeon-combat.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const BADGE_NAME = "pf2edc-cover";

export const COVER_BADGE_CAP = 40;

const SPECS = {
  lesser: { glyph: "shieldHalf", color: 0xf0a000, label: "+1", key: "PF2EDC.Cover.Lesser" },
  standard: { glyph: "shieldHalf", color: 0xf0a000, label: "+2", key: "PF2EDC.Cover.Standard" },
  greater: { glyph: "shieldSolid", color: 0xb3261e, label: "+4", key: "PF2EDC.Cover.Greater" },
  noLineOfEffect: { glyph: "noLine", color: 0x444444, label: "", key: "PF2EDC.Cover.NoLineOfEffect" },
};

/** Drawing spec for a cover level, or null (none / unknown): `{ glyph,
 * color, label, key }`. */
export function badgeSpec(level) {
  return Object.hasOwn(SPECS, level) ? { ...SPECS[level] } : null;
}

const dist = (a, b) => Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy));

/**
 * Which tokens get which badge. Pure.
 * `tokens`/`attackerToken` are entries `{ id, gx, gy, combatant, placeable }`;
 * `compute(attackerEntry, entry) -> { level, bonus }` is the calculator.
 * @returns {Map<string, {level: string, bonus: number}>}
 */
export function selectCoverBadges({
  mode,
  combat,
  attackerToken,
  tokens = [],
  hoveredIds = [],
  targetedIds = [],
  canSee,
  compute,
  cap = COVER_BADGE_CAP,
  onError,
}) {
  const out = new Map();
  if (!attackerToken) return out;
  const wanted = new Set([...hoveredIds, ...targetedIds]);
  let candidates;
  if (mode === "combat") {
    candidates = tokens.filter(
      (t) =>
        t.id !== attackerToken.id &&
        t.combatant &&
        !t.combatant.isDefeated &&
        areHostile(combat, attackerToken.combatant, t.combatant),
    );
  } else if (mode === "explore") {
    candidates = tokens.filter((t) => t.id !== attackerToken.id && wanted.has(t.id));
  } else {
    return out;
  }
  candidates = candidates
    .filter((t) => canSee(t))
    .sort((a, b) => dist(attackerToken, a) - dist(attackerToken, b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  let reported = false;
  for (const t of candidates) {
    if (out.size >= cap) break;
    try {
      const r = compute(attackerToken, t);
      if (badgeSpec(r?.level)) out.set(t.id, { level: r.level, bonus: r.bonus ?? 0 });
    } catch (err) {
      if (!reported) {
        reported = true;
        onError?.(err);
      }
    }
  }
  return out;
}

/** Owns the badges for one client. `deps`: `getMode()` -> "combat" |
 * "explore" | null; `getCombat()`; `getAttacker()` -> entry or null;
 * `getEntries()` -> every token entry; `getHovered()`/`getTargeted()` -> ids;
 * `canSee(entry)`; `compute(attacker, entry)`; `createBadge(placeable,
 * {level, bonus}) -> { destroy(), isAttached(placeable) }`; `defer(fn)`;
 * `onError(err)`. */
export function createCoverIndicator(deps) {
  const badges = new Map(); // tokenId -> { badge, level }

  function clear() {
    for (const { badge } of badges.values()) badge.destroy();
    badges.clear();
  }

  function refresh() {
    const mode = deps.getMode();
    if (!mode) {
      clear();
      return;
    }
    const entries = deps.getEntries();
    const wanted = selectCoverBadges({
      mode,
      combat: deps.getCombat(),
      attackerToken: deps.getAttacker(),
      tokens: entries,
      hoveredIds: deps.getHovered?.() ?? [],
      targetedIds: deps.getTargeted?.() ?? [],
      canSee: deps.canSee,
      compute: deps.compute,
      onError: deps.onError,
    });
    const byId = new Map(entries.map((e) => [e.id, e]));
    for (const [id, rec] of [...badges]) {
      const want = wanted.get(id);
      if (!want || !byId.has(id) || want.level !== rec.level) {
        rec.badge.destroy();
        badges.delete(id);
      }
    }
    for (const [id, info] of wanted) {
      const entry = byId.get(id);
      const existing = badges.get(id);
      if (existing?.badge.isAttached(entry.placeable)) continue;
      existing?.badge.destroy(); // detached (token was redrawn): replace it
      badges.set(id, { badge: deps.createBadge(entry.placeable, info), level: info.level });
    }
  }

  let scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    deps.defer(() => {
      scheduled = false;
      try {
        refresh();
      } catch (err) {
        deps.onError?.(err);
      }
    });
  }

  return { refresh, schedule, clear, badgeCount: () => badges.size };
}

/** Draws the badge as a named child of the token placeable, top-right (so it
 * follows the token's animation, hides with it and is destroyed with it). */
export function createCoverPixiBadge(placeable, { level, bonus }) {
  const spec = badgeSpec(level);
  const container = new PIXI.Container();
  container.name = BADGE_NAME;
  container.eventMode = "none";
  container.pf2edcTooltip = game.i18n.format("PF2EDC.Cover.BadgeTooltip", {
    level: game.i18n.localize(spec.key),
    bonus,
  });

  const fontSize = Math.max(14, Math.round(canvas.grid.size / 6));
  const w = Math.round(fontSize * 1.3);
  const h = Math.round(fontSize * 1.5);
  const g = new PIXI.Graphics();
  g.lineStyle(2, 0xffffff, 0.95);
  if (spec.glyph === "noLine") {
    g.beginFill(spec.color, 0.9);
    g.drawCircle(w / 2, w / 2, w / 2);
    g.endFill();
    g.moveTo(w * 0.2, w * 0.8);
    g.lineTo(w * 0.8, w * 0.2);
  } else {
    const shield = [0, 0, w, 0, w, h * 0.55, w / 2, h, 0, h * 0.55];
    if (spec.glyph === "shieldSolid") {
      g.beginFill(spec.color, 0.95);
      g.drawPolygon(shield);
      g.endFill();
    } else {
      g.beginFill(0x222222, 0.7);
      g.drawPolygon(shield);
      g.endFill();
      g.beginFill(spec.color, 0.95); // left half filled
      g.drawPolygon([0, 0, w / 2, 0, w / 2, h, 0, h * 0.55]);
      g.endFill();
      g.lineStyle(2, 0xffffff, 0.95);
      g.drawPolygon(shield);
    }
  }
  container.addChild(g);

  let width = w;
  if (spec.label) {
    const style = CONFIG.canvasTextStyle.clone();
    style.fontSize = fontSize;
    style.fill = 0xffffff;
    style.stroke = 0x000000;
    const text = new foundry.canvas.containers.PreciseText(spec.label, style);
    text.anchor.set(0, 0.5);
    text.position.set(w + 3, h / 2);
    container.addChild(text);
    width = w + 3 + text.width;
  }

  const tokenWidth = placeable.w ?? (placeable.document?.width ?? 1) * canvas.grid.size;
  container.position.set(tokenWidth - width - 2, 2);
  placeable.addChild(container);

  return {
    destroy() {
      if (!container.destroyed) container.destroy({ children: true });
    },
    isAttached(p) {
      return !container.destroyed && container.parent === p;
    },
  };
}

/** Registers the hooks that keep each client's badges in sync. Writes
 * nothing, so every client runs its own indicator (no GM gating). */
export function registerCoverIndicator() {
  const gridSize = () => canvas.grid?.size ?? canvas.scene?.grid?.size ?? 100;
  const startedCombat = () => {
    const combat = game.combat;
    return combat?.started && combat.scene?.id === canvas?.scene?.id ? combat : null;
  };
  const entryOf = (placeable, combat) => {
    const doc = placeable.document;
    return {
      id: placeable.id,
      gx: Math.round(doc.x / gridSize()),
      gy: Math.round(doc.y / gridSize()),
      combatant: combat?.combatants?.find?.((c) => c.token?.id === placeable.id) ?? null,
      placeable,
    };
  };
  const placeables = () => (canvas.tokens?.placeables ?? []).filter((p) => p.actor && p.document);
  const asCombatLike = () =>
    startedCombat() ?? { scene: canvas.scene, combatants: [], getFlag: () => undefined };

  const indicator = createCoverIndicator({
    getMode: () => (startedCombat() ? "combat" : canvas?.scene ? "explore" : null),
    getCombat: startedCombat,
    getAttacker: () => {
      const combat = startedCombat();
      if (combat) {
        const c = combat.combatant;
        const p = c?.token?.object;
        return p ? entryOf(p, combat) : null;
      }
      const sel = canvas.tokens?.controlled?.[0];
      return sel?.actor ? entryOf(sel, null) : null;
    },
    getEntries: () => {
      const combat = startedCombat();
      return placeables().map((p) => entryOf(p, combat));
    },
    getHovered: () => placeables().filter((p) => p.hover).map((p) => p.id),
    getTargeted: () => [...(game.user?.targets ?? [])].map((t) => t.id),
    canSee: (e) => game.user?.isGM || e.placeable.isVisible !== false,
    compute: (a, t) =>
      coverBetween(
        coverInputFor(
          asCombatLike(),
          { token: a.placeable.document, actor: a.placeable.actor },
          { token: t.placeable.document, actor: t.placeable.actor },
        ),
      ),
    createBadge: createCoverPixiBadge,
    // setTimeout, not requestAnimationFrame: rAF never fires in a hidden tab.
    defer: (fn) => setTimeout(fn, 50),
    onError: (err) => console.error(`${MODULE_ID} | cover indicator refresh failed`, err),
  });

  Hooks.on("updateToken", (doc, changes) => {
    if (doc.parent?.id !== canvas?.scene?.id) return;
    if (
      isPositionChange(changes) ||
      changes.hidden !== undefined ||
      changes.width !== undefined ||
      changes.height !== undefined ||
      changes.elevation !== undefined
    )
      indicator.schedule();
  });
  Hooks.on("refreshToken", (_token, flags) => {
    if (flags?.redraw || flags?.refreshVisibility) indicator.schedule();
  });
  for (const hook of ["updateCombat", "updateCombatant", "createCombatant", "deleteCombatant"])
    Hooks.on(hook, () => indicator.schedule());
  // A cover effect (Take Cover) appearing/changing/going away on an actor.
  for (const hook of ["createItem", "deleteItem", "updateItem"])
    Hooks.on(hook, (item) => {
      if (item?.type === "effect") indicator.schedule();
    });
  // A cover item's HP reaching 0 (see livingCoverTokens) removes its cover.
  Hooks.on("updateActor", (_actor, changes) => {
    if (changes?.system?.attributes?.hp !== undefined) indicator.schedule();
  });
  for (const hook of ["hoverToken", "targetToken", "controlToken", "canvasReady"])
    Hooks.on(hook, () => indicator.schedule());
  Hooks.on("deleteCombat", () => indicator.clear());
  Hooks.on("canvasTearDown", () => indicator.clear());

  return indicator;
}
