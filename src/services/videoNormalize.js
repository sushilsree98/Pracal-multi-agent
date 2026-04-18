import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createLogger } from "../utils/logger.js";

const log = createLogger("videoNormalize");
const execFileAsync = promisify(execFile);

/**
 * Read rotation metadata (degrees) from container / stream tags.
 * @param {string} inputPath
 * @returns {Promise<number>} 0, 90, 180, or 270
 */
async function probeRotationDegrees(inputPath) {
  try {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream_tags=rotate",
      "-of",
      "default=nw=1:nk=1",
      inputPath,
    ]);
    const t = stdout.trim();
    if (t) {
      const n = parseInt(t, 10);
      if (!Number.isNaN(n)) return ((n % 360) + 360) % 360;
    }
  } catch {
    // ignore
  }
  try {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v",
      "error",
      "-print_format",
      "json",
      "-show_streams",
      "-select_streams",
      "v:0",
      inputPath,
    ]);
    const j = JSON.parse(stdout);
    const side = j?.streams?.[0]?.side_data_list;
    if (Array.isArray(side)) {
      for (const s of side) {
        if (typeof s.rotation === "number") {
          return ((s.rotation % 360) + 360) % 360;
        }
      }
    }
  } catch {
    // ignore
  }
  return 0;
}

/**
 * FFmpeg transpose filter chain to bake rotation into pixels.
 * Matches common mobile `rotate=90` (portrait held upright stored as landscape + tag).
 * @param {number} deg
 * @returns {string | null}
 */
function transposeFilterForRotation(deg) {
  if (deg === 90) return "transpose=2";
  if (deg === 270) return "transpose=1";
  if (deg === 180) return "transpose=1,transpose=1";
  return null;
}

/**
 * Re-encode video so display orientation matches pixels (vision APIs often ignore rotation metadata).
 * Requires `ffmpeg` and `ffprobe` on PATH. Returns original buffer if tools are missing or on failure.
 *
 * @param {Buffer} buf
 * @returns {Promise<Buffer>}
 */
export async function normalizeVideoBytesForVision(buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) return buf;

  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "simvid-"));
  const inPath = path.join(tmp, "in.mp4");
  const outPath = path.join(tmp, "out.mp4");

  try {
    await fs.writeFile(inPath, buf);

    const rotation = await probeRotationDegrees(inPath);
    const vf = transposeFilterForRotation(rotation);
    if (!vf) {
      return buf;
    }

    const args = [
      "-y",
      "-hide_banner",
      "-loglevel",
      "error",
      "-i",
      inPath,
      "-vf",
      vf,
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "26",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      "-an",
      outPath,
    ];

    await execFileAsync("ffmpeg", args, { maxBuffer: 128 * 1024 * 1024 });
    const outBuf = await fs.readFile(outPath);
    if (outBuf.length === 0) {
      log.warn("ffmpeg produced empty output; using original bytes");
      return buf;
    }
    log.info(`video normalized: baked rotation ${rotation}° into pixels`);
    return outBuf;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    log.warn(`video normalization skipped (${msg}); using original bytes`);
    return buf;
  } finally {
    await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}
