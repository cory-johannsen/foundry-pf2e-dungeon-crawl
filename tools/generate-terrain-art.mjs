#!/usr/bin/env node
// #4373: makes the terrain tiles through OpenRouter, shows the owner the prompts and the cost first, and turns the picked
// candidates into the shipped tiles. CI never runs this. The API key (OPEN_ROUTER_API_KEY or OPENROUTER_API_KEY, the names
// tools/generate-token-art.mjs reads) is never in the repo. A paid call needs an explicit --go and stays under --max-calls.
//
//   node tools/generate-terrain-art.mjs                       dry run: prints every prompt, the call count and the cost, calls nothing
//   node tools/generate-terrain-art.mjs --go --per-kind=4     the paid run (owner's go only): candidates to out/terrain-art/<key>/<n>.png + contact-sheet.html
//   node tools/generate-terrain-art.mjs --pick=rubble:2       shrink candidate 2 of rubble to both tile sizes, edge it, update the manifest
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openrouterModels, runFallbackChain } from './image-fallback.mjs';
import { ART_KEYS, ART_EDGE_COLORS, TILE_SIZES } from '../scripts/terrain-art.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
/** Dollars per image, the top of the measured per-image costs in tools/image-fallback.mjs ($0.01 to $0.015). */
export const COST_PER_CALL = 0.015;
/** One line matching the room art (tools/room-feature-art-prompts.mjs). */
export const STYLE_LINE = 'Hand-painted dark fantasy illustration with intricate linework and rich saturated colors. Not a photograph, not a 3D render.';

const SUBJECT = {
  rubble: 'broken stone rubble, rock fragments and dust on a dungeon floor',
  'water-shallow': 'shallow clear water over a pale stone bed with small ripples',
  'water-deep': 'deep dark water with slow swirling currents and faint ripples',
  chasm: 'a black bottomless chasm with jagged crumbling rock edges falling into darkness',
  stone: 'solid rough-hewn grey stone block, seen from above as an impassable slab',
  climbable: 'a rough rock wall face with handholds and ledges, seen from above as a ledge pattern',
  'low-ceiling': 'rough stone with hanging stalactites and low-hanging beams casting shadow',
  difficult: 'uneven rocky ground with scattered stones, roots and debris that slow movement',
  'greater-difficult': 'dense jagged rock, thick roots and heavy debris covering the ground',
  uneven: 'sloping cracked ground with broken flagstones at different heights',
};

/** One reviewed prompt per art key. */
export function terrainPrompt(key) {
  if (!SUBJECT[key]) throw new Error(`no terrain prompt for "${key}"`);
  return `A seamless top-down tile of ${SUBJECT[key]}. The pattern repeats evenly with no border and no focal point, flat even lighting, no creatures, no text, no grid lines. ${STYLE_LINE}`;
}

/** The calls a run makes; throws when it would exceed the cap. */
export function planRun({ kinds = ART_KEYS, perKind = 4, maxCalls = 40 } = {}) {
  const calls = kinds.length * perKind;
  if (calls > maxCalls) throw new Error(`this run is ${calls} calls, over the cap of ${maxCalls} (--max-calls)`);
  return { calls };
}

const keyOf = () => process.env.OPEN_ROUTER_API_KEY || process.env.OPENROUTER_API_KEY || null;

/** POST /api/v1/images exactly as openrouterGenerateOne in tools/generate-token-art.mjs does; resolves a PNG/JPEG Buffer. */
export async function openrouterFetchImage(model, prompt, apiKey = keyOf()) {
  if (!apiKey) throw Object.assign(new Error('OPEN_ROUTER_API_KEY not set: add it to .env to use OpenRouter'), { fatal: true });
  const res = await fetch('https://openrouter.ai/api/v1/images', {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model, prompt }),
  });
  if (!res.ok) throw new Error(`openrouter request failed: ${res.status} ${await res.text()}`);
  const body = await res.json();
  const b64 = body.data?.[0]?.b64_json;
  if (!b64) throw new Error(`openrouter response had no image: ${JSON.stringify(body).slice(0, 500)}`);
  return Buffer.from(b64, 'base64');
}

/**
 * Without `go`: prints every prompt, the call count and the estimated cost, and calls nothing. With `go`: makes `perKind` candidates
 * per kind through the model fallback chain, writes `<outDir>/<key>/<n>.png` and `<outDir>/contact-sheet.html`.
 * `deps`: `fetchImage(model, prompt)`, `log(line)`, `models`, `apiKey()`.
 */
export async function generate({ kinds = ART_KEYS, perKind = 4, maxCalls = 40, go = false, outDir = join(root, 'out/terrain-art') } = {}, deps = {}) {
  const log = deps.log ?? ((l) => console.log(l));
  const { calls } = planRun({ kinds, perKind, maxCalls });
  for (const key of kinds) log(`${key}: ${terrainPrompt(key)}`);
  log(`${calls} calls, estimated cost $${(calls * COST_PER_CALL).toFixed(2)} (at $${COST_PER_CALL} a call)`);
  if (!go) {
    log('dry run: nothing was called. Add --go for the paid run.');
    return { calls, made: 0 };
  }
  const apiKey = deps.apiKey ? deps.apiKey() : keyOf();
  if (!apiKey) throw Object.assign(new Error('OPEN_ROUTER_API_KEY not set: add it to .env to use OpenRouter'), { fatal: true });
  const fetchImage = deps.fetchImage ?? ((m, p) => openrouterFetchImage(m, p, apiKey));
  const models = deps.models ?? openrouterModels();
  const made = [];
  for (const key of kinds) {
    mkdirSync(join(outDir, key), { recursive: true });
    for (let n = 1; n <= perKind; n++) {
      const { result } = await runFallbackChain(models, (m) => fetchImage(m, terrainPrompt(key)), (m, err) => log(`${key} ${n}: ${m} failed: ${String(err.message).slice(0, 140)}`));
      writeFileSync(join(outDir, key, `${n}.png`), result);
      made.push({ key, n });
    }
  }
  const rows = kinds.map((key) => `<h3>${key}</h3>` + made.filter((m) => m.key === key).map(({ n }) => `<figure style="display:inline-block;margin:4px"><img src="${key}/${n}.png" width="256"><figcaption>${key}:${n}</figcaption></figure>`).join('')).join('\n');
  writeFileSync(join(outDir, 'contact-sheet.html'), `<!doctype html><meta charset="utf-8"><title>Terrain art candidates</title>${rows}`);
  return { calls, made: made.length };
}

/** Shrinks the chosen candidate to every tile size, draws a 3 px inset edge in the kind's colour, writes the webp tiles and the manifest. */
export async function pick(key, n, { outDir = join(root, 'out/terrain-art'), assetsDir = join(root, 'assets/terrain'), sharp } = {}) {
  if (!ART_KEYS.includes(key)) throw new Error(`unknown terrain kind "${key}"`);
  const sharpLib = sharp ?? (await import('sharp')).default;
  const source = join(outDir, key, `${n}.png`);
  if (!existsSync(source)) throw new Error(`no candidate ${source}`);
  const manifestPath = join(assetsDir, 'manifest.json');
  const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : { version: 1, tiles: {} };
  manifest.tiles[key] = {};
  for (const px of TILE_SIZES) {
    const edge = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}"><rect x="1.5" y="1.5" width="${px - 3}" height="${px - 3}" fill="none" stroke="${ART_EDGE_COLORS[key]}" stroke-width="3"/></svg>`);
    const file = `${key}-${px}.webp`;
    await sharpLib(source).resize(px, px, { fit: 'cover' }).composite([{ input: edge }]).webp({ quality: 85 }).toFile(join(assetsDir, file));
    manifest.tiles[key][px] = `assets/terrain/${file}`;
  }
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  return manifest.tiles[key];
}

async function main() {
  const args = process.argv.slice(2);
  const flag = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
  const pickArg = flag('pick');
  if (pickArg) {
    const [key, n] = pickArg.split(':');
    console.log(await pick(key, n));
    return;
  }
  const kinds = flag('kinds') ? flag('kinds').split(',') : ART_KEYS;
  await generate({ kinds, perKind: Number(flag('per-kind') ?? 4), maxCalls: Number(flag('max-calls') ?? 40), go: args.includes('--go') });
}

if (import.meta.url === `file://${process.argv[1]}`) await main().catch((err) => { console.error(err.message); process.exit(1); });
