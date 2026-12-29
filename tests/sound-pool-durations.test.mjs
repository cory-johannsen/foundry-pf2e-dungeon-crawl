// #4195 Task 1: the pool sound length limit, the Ogg/WAV header reader (over generated synthetic headers, no real audio) and the check of the bundled default pools.
import { readFileSync, existsSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { MAX_POOL_SOUND_SECONDS } from "../scripts/sound-duration.mjs";
import { SLOT_DEFAULTS } from "../scripts/sound-slots.mjs";
import { oggDurationSeconds, wavDurationSeconds, audioDurationSeconds } from "../tools/lib/audio-duration.mjs";

/** One Ogg page: header (27 bytes) + a one-entry segment table + `body` bytes. */
function oggPage({ granule, flags = 0, body }) {
  const head = Buffer.alloc(27);
  head.write("OggS", 0, "latin1");
  head[5] = flags;
  head.writeBigInt64LE(BigInt(granule), 6);
  head[26] = 1;
  return Buffer.concat([head, Buffer.from([body.length]), body]);
}
/** A minimal Ogg Vorbis stream: identification header page (sample rate `rate`), then a last page with `granule`. */
function oggFile({ rate = 44100, granule, withLast = true }) {
  const id = Buffer.alloc(30);
  id[0] = 1;
  id.write("vorbis", 1, "latin1");
  id.writeUInt32LE(0, 7); // version
  id[11] = 2; // channels
  id.writeUInt32LE(rate, 12);
  const pages = [oggPage({ granule: 0, flags: 2, body: id })];
  if (withLast) pages.push(oggPage({ granule, flags: 4, body: Buffer.from([1, 2, 3]) }));
  return Buffer.concat(pages);
}
/** A minimal PCM WAV: `dataBytes` of data at `byteRate`. */
function wavFile({ byteRate = 88200, dataBytes }) {
  const b = Buffer.alloc(44 + dataBytes);
  b.write("RIFF", 0, "latin1");
  b.writeUInt32LE(36 + dataBytes, 4);
  b.write("WAVE", 8, "latin1");
  b.write("fmt ", 12, "latin1");
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(44100, 24);
  b.writeUInt32LE(byteRate, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36, "latin1");
  b.writeUInt32LE(dataBytes, 40);
  return b;
}
const over = (s) => s > MAX_POOL_SOUND_SECONDS;

describe("the limit", () => {
  it("is 3 seconds, and 3.000 s is not over while 3.001 s is", () => {
    expect(MAX_POOL_SOUND_SECONDS).toBe(3);
    expect(over(oggDurationSeconds(oggFile({ granule: 132300 })))).toBe(false);
    expect(over(oggDurationSeconds(oggFile({ granule: 132301 })))).toBe(true);
  });
});

describe("oggDurationSeconds", () => {
  it("reads the last page granule over the identification header's sample rate", () => {
    expect(oggDurationSeconds(oggFile({ granule: 132300 }))).toBeCloseTo(3, 6);
    expect(oggDurationSeconds(oggFile({ rate: 48000, granule: 96000 }))).toBeCloseTo(2, 6);
  });
  it("is null (never throws) for an empty, truncated, non-audio, no-last-page or zero-rate buffer", () => {
    expect(oggDurationSeconds(new Uint8Array())).toBeNull();
    expect(oggDurationSeconds(oggFile({ granule: 1000 }).subarray(0, 20))).toBeNull();
    expect(oggDurationSeconds(Buffer.from("not audio at all, just text"))).toBeNull();
    expect(oggDurationSeconds(oggFile({ granule: 1000, withLast: false }))).toBeNull();
    expect(oggDurationSeconds(oggFile({ rate: 0, granule: 1000 }))).toBeNull();
    expect(oggDurationSeconds(null)).toBeNull();
    expect(oggDurationSeconds(oggFile({ granule: 0 }))).toBeNull(); // a last page with no granule
    expect(oggDurationSeconds(oggFile({ granule: -1 }))).toBeNull(); // "unset" granule (-1)
  });
});

describe("wavDurationSeconds", () => {
  it("is the data bytes over the byte rate", () => {
    expect(wavDurationSeconds(wavFile({ dataBytes: 88200 * 3 }))).toBeCloseTo(3, 6);
    expect(wavDurationSeconds(wavFile({ dataBytes: 44100 }))).toBeCloseTo(0.5, 6);
  });
  it("clips a data chunk that claims more bytes than the file holds, and skips an odd-sized chunk's pad byte", () => {
    const full = wavFile({ dataBytes: 88200 * 10 });
    expect(wavDurationSeconds(full.subarray(0, 44 + 88200))).toBeCloseTo(1, 6);
    const base = wavFile({ dataBytes: 88200 });
    const odd = Buffer.alloc(8 + 3 + 1);
    odd.write("LIST", 0, "latin1");
    odd.writeUInt32LE(3, 4); // odd size: one pad byte follows
    const withOdd = Buffer.concat([base.subarray(0, 36), odd, base.subarray(36)]);
    expect(wavDurationSeconds(withOdd)).toBeCloseTo(1, 6);
  });
  it("is null for an empty, truncated, non-WAV or zero-byte-rate buffer", () => {
    expect(wavDurationSeconds(new Uint8Array())).toBeNull();
    expect(wavDurationSeconds(wavFile({ dataBytes: 10 }).subarray(0, 30))).toBeNull();
    expect(wavDurationSeconds(Buffer.from("RIFFxxxxnotwave"))).toBeNull();
    expect(wavDurationSeconds(wavFile({ byteRate: 0, dataBytes: 10 }))).toBeNull();
  });
});

describe("audioDurationSeconds picks the reader by extension", () => {
  it("reads .ogg and .wav (any case) and returns null for anything else", () => {
    expect(audioDurationSeconds("a.ogg", oggFile({ granule: 44100 }))).toBeCloseTo(1, 6);
    expect(audioDurationSeconds("A.WAV", wavFile({ dataBytes: 88200 }))).toBeCloseTo(1, 6);
    expect(audioDurationSeconds("a.mp3", oggFile({ granule: 44100 }))).toBeNull();
    expect(audioDurationSeconds("a.ogg", Buffer.from("junk"))).toBeNull();
  });
});

describe("the bundled default pools", () => {
  const PREFIX = "modules/pf2e-dungeon-crawl/assets/sounds/";
  const files = [];
  for (const [slot, pool] of Object.entries(SLOT_DEFAULTS)) {
    for (const p of [pool].flat()) if (typeof p === "string" && p.startsWith(PREFIX)) files.push({ slot, p, local: new URL(`../assets/sounds/${p.slice(PREFIX.length)}`, import.meta.url) });
  }
  it("names at least one bundled file", () => {
    expect(files.length).toBeGreaterThan(0);
  });
  it("every bundled file a default pool names exists, has a readable length and is at most 3 seconds", () => {
    const bad = [];
    for (const { slot, p, local } of files) {
      if (!existsSync(local)) { bad.push(`${slot}: ${p} is missing`); continue; }
      const s = audioDurationSeconds(p, readFileSync(local));
      if (typeof s !== "number") bad.push(`${slot}: ${p} has an unreadable length`);
      else if (over(s)) bad.push(`${slot}: ${p} is ${s.toFixed(3)} s`);
    }
    expect(bad).toEqual([]);
  });
});
