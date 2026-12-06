#!/usr/bin/env node
/**
 * Cover-crop a restaurant photo to 1032×812 and write six identical files:
 *   client/public/wallet/B-taco-photo/stamps-5-{0..5}.png
 * so the existing /wallet/<style>/stamps-5-N.png path works with no special case.
 *
 * Usage (from the repo root):
 *   node scripts/wallet-photo-hero.mjs path/to/photo.jpg
 *
 * Cropping uses ImageMagick (`magick` or `convert`) if it is on PATH, otherwise
 * Python 3 with Pillow. Neither is a package dependency. If the input is already
 * a 1032×812 PNG, it is copied as-is and no extra tool is needed.
 *
 * Manual crop (when those tools are missing), then re-run this script on the PNG:
 *   magick photo.jpg -resize 1032x812^ -gravity center -extent 1032x812 PNG32:hero.png
 *
 * Do not commit a photo that is not cleared for shipping (DESIGN.md §14).
 * Google caches pass images by URL; replacing files in place may not refresh
 * already-saved cards — back end documents the cache-busting rename.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERO_W = 1032;
const HERO_H = 812;
const COUNTS = [0, 1, 2, 3, 4, 5];

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "client/public/wallet/B-taco-photo");

function usage(message) {
  if (message) console.error(message);
  console.error("Usage: node scripts/wallet-photo-hero.mjs <photo>");
  process.exit(1);
}

function which(cmd) {
  const result = spawnSync(cmd, ["-version"], { encoding: "utf8" });
  // ImageMagick prints a version; a missing binary fails to spawn.
  if (cmd === "magick" || cmd === "convert") {
    return result.error ? null : cmd;
  }
  return result.error ? null : cmd;
}

/** Read width/height from a PNG IHDR. Returns null if the file is not a PNG. */
function pngSize(buf) {
  if (buf.length < 24) return null;
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i += 1) if (buf[i] !== sig[i]) return null;
  if (buf.toString("ascii", 12, 16) !== "IHDR") return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function writeSix(srcPath) {
  mkdirSync(outDir, { recursive: true });
  const first = join(outDir, "stamps-5-0.png");
  copyFileSync(srcPath, first);
  for (const n of COUNTS.slice(1)) copyFileSync(first, join(outDir, `stamps-5-${n}.png`));
  const size = pngSize(readFileSync(first));
  if (!size || size.width !== HERO_W || size.height !== HERO_H) {
    usage(`Wrote files that are not ${HERO_W}×${HERO_H} PNGs (${size ? `${size.width}×${size.height}` : "not PNG"}).`);
  }
  console.log(`Wrote ${COUNTS.length} identical ${HERO_W}×${HERO_H} PNGs in ${outDir}`);
}

function run(cmd, args) {
  const result = spawnSync(cmd, args, { encoding: "utf8" });
  if (result.error || result.status !== 0) {
    const detail = (result.stderr || result.stdout || result.error?.message || "").trim();
    usage(`${cmd} failed${detail ? `: ${detail}` : ""}`);
  }
}

function cropWithImageMagick(input, dest, bin) {
  // cover-crop: resize so the shorter side fills, then centre-extent to 1032×812.
  run(bin, [input, "-resize", `${HERO_W}x${HERO_H}^`, "-gravity", "center", "-extent", `${HERO_W}x${HERO_H}`, `PNG32:${dest}`]);
}

function cropWithPillow(input, dest) {
  const py = `
import sys
from PIL import Image
src, dest, w, h = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
im = Image.open(src).convert("RGBA")
scale = max(w / im.width, h / im.height)
nw, nh = max(1, round(im.width * scale)), max(1, round(im.height * scale))
im = im.resize((nw, nh), Image.Resampling.LANCZOS)
left, top = (nw - w) // 2, (nh - h) // 2
im.crop((left, top, left + w, top + h)).save(dest, "PNG")
`;
  const result = spawnSync("python3", ["-c", py, input, dest, String(HERO_W), String(HERO_H)], { encoding: "utf8" });
  if (result.error || result.status !== 0) {
    const detail = (result.stderr || result.stdout || result.error?.message || "").trim();
    return detail;
  }
  return null;
}

const input = process.argv[2] ? resolve(process.argv[2]) : null;
if (!input) usage();
if (!existsSync(input)) usage(`No such file: ${input}`);

const raw = readFileSync(input);
const size = pngSize(raw);
if (size && size.width === HERO_W && size.height === HERO_H) {
  mkdirSync(outDir, { recursive: true });
  const first = join(outDir, "stamps-5-0.png");
  writeFileSync(first, raw);
  for (const n of COUNTS.slice(1)) copyFileSync(first, join(outDir, `stamps-5-${n}.png`));
  console.log(`Input is already ${HERO_W}×${HERO_H} PNG; copied to ${outDir}`);
  process.exit(0);
}

mkdirSync(outDir, { recursive: true });
const tmp = join(outDir, ".hero-crop-tmp.png");
const magick = which("magick") || which("convert");
if (magick) {
  cropWithImageMagick(input, tmp, magick);
} else {
  const err = cropWithPillow(input, tmp);
  if (err !== null) {
    usage(
      `Could not cover-crop ${input}. Install ImageMagick (magick) or Python 3 with Pillow, or crop manually to ${HERO_W}×${HERO_H} PNG and re-run:\n` +
        `  magick ${input} -resize ${HERO_W}x${HERO_H}^ -gravity center -extent ${HERO_W}x${HERO_H} PNG32:hero.png\n` +
        `  node scripts/wallet-photo-hero.mjs hero.png\n` +
        `(Pillow/ImageMagick error: ${err})`,
    );
  }
}
writeSix(tmp);
try {
  unlinkSync(tmp);
} catch {
  // leave the temp file if unlink fails; the six heroes are already written
}
