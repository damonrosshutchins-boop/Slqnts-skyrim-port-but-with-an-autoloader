#!/usr/bin/env node
/*
  Builds the folder that gets published to GitHub Pages.

  Why this exists: the game data in files/skyrim-files is ~15 GB and GitHub
  Pages refuses to publish a site larger than 1 GB. The app shell (index.html,
  the wasm builds, files/data) is only ~265 MB, so that is what gets published.
  The split-file manifest is rewritten so every part is an absolute
  raw.githubusercontent.com URL of this same repository; skyLocal already
  accepts absolute part URLs, so the page runs unchanged and streams whatever
  game file the engine asks for.

  Single-threaded only: GitHub Pages cannot send COOP/COEP headers, so
  SharedArrayBuffer never becomes available and the _mt build cannot start.
  files/launch.js is patched to mt:null so the single-threaded build is used.
*/

import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

const ROOT = process.cwd();
const OUT = path.join(ROOT, "_site");
const LIMIT = 1024 ** 3; // "Published GitHub Pages sites may be no larger than 1 GB."

const repoSlug = process.env.GITHUB_REPOSITORY || "";
const sha = process.env.GITHUB_SHA || "";
const [owner, repo] = repoSlug.split("/");
if (!owner || !repo || !sha) {
  throw new Error("GITHUB_REPOSITORY and GITHUB_SHA must be set (they are inside Actions).");
}
const RAW_BASE = `https://raw.githubusercontent.com/${owner}/${repo}/${sha}/files/skyrim-files/`;

const copy = async (from, to = from) => {
  const source = path.join(ROOT, from);
  const target = path.join(OUT, to);
  await mkdir(path.dirname(target), { recursive: true });
  await cp(source, target, { recursive: true });
};

const sizeOf = async (target) => (await stat(target)).size;

function entryParts(entry) {
  if (Array.isArray(entry.parts) && entry.parts.length) return entry.parts;
  const count = Number(entry.partCount) || 0;
  const digits = Number.isInteger(entry.partDigits) ? entry.partDigits : 2;
  const first = Number.isInteger(entry.partStart) ? entry.partStart : 0;
  if (!count || typeof entry.partPattern !== "string") return [];
  return Array.from({ length: count }, (_, i) =>
    entry.partPattern.replace(/\{index\}/g, String(first + i).padStart(digits, "0")),
  );
}

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

// 1. The shell: every html/js/wasm at the repo root, plus files/ data and workers.
for (const dirent of await readdir(ROOT, { withFileTypes: true })) {
  if (dirent.isFile() && /\.(html|js|wasm)$/i.test(dirent.name)) await copy(dirent.name);
}
for (const name of ["files/launch.js", "files/modules.js", "files/modules_mt.js", "files/gfx_worker_wgpu.js"]) {
  await copy(name);
}
await copy("files/data", "files/data");

// 2. Force the single-threaded build: Pages cannot provide a cross-origin
//    isolated context, so the threaded build has no SharedArrayBuffer.
const launchPath = path.join(OUT, "files", "launch.js");
const launch = await readFile(launchPath, "utf8");
const patched = launch.replace(/\bmt\s*:\s*\d+/g, "mt:null");
if (patched === launch) throw new Error("files/launch.js has no mt:<n> field to patch.");
await writeFile(launchPath, patched);

// 3. Point the split-file manifest at this repository's raw file CDN.
const manifest = JSON.parse(await readFile(path.join(ROOT, "files/skyrim-files/manifest.json"), "utf8"));
if (!manifest || typeof manifest.files !== "object" || !manifest.files) {
  throw new Error("files/skyrim-files/manifest.json has no files object.");
}

let partCount = 0;
let dataBytes = 0;
for (const [gamePath, entry] of Object.entries(manifest.files)) {
  const parts = entryParts(entry);
  if (!parts.length) throw new Error(`No split parts listed for ${gamePath}.`);
  entry.parts = parts.map((part) =>
    /^https?:\/\//i.test(part)
      ? part
      : RAW_BASE + String(part).replace(/^\/+/, "").split("/").map(encodeURIComponent).join("/"),
  );
  delete entry.partCount;
  delete entry.partPattern;
  delete entry.partDigits;
  delete entry.partStart;
  partCount += parts.length;
  dataBytes += Number(entry.size) || 0;
}

if (!Object.keys(manifest.files).some((key) => key.replace(/\//g, "\\").toLowerCase() === "data\\skyrim.esm")) {
  throw new Error("The manifest does not contain data\\skyrim.esm.");
}

await mkdir(path.join(OUT, "files", "skyrim-files"), { recursive: true });
await writeFile(
  path.join(OUT, "files", "skyrim-files", "manifest.json"),
  JSON.stringify(manifest, null, 2) + "\n",
);
await writeFile(path.join(OUT, ".nojekyll"), "");

// 4. Report the published size and enforce the Pages limit.
let shellBytes = 0;
const biggest = [];
const walk = async (dir) => {
  for (const dirent of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, dirent.name);
    if (dirent.isDirectory()) {
      await walk(full);
      continue;
    }
    const size = await sizeOf(full);
    shellBytes += size;
    biggest.push([size, path.relative(OUT, full)]);
  }
};
await walk(OUT);
biggest.sort((a, b) => b[0] - a[0]);

const mb = (bytes) => (bytes / 1024 ** 2).toFixed(1) + " MB";
const gb = (bytes) => (bytes / 1024 ** 3).toFixed(2) + " GiB";
console.log(`shell: ${mb(shellBytes)} in ${biggest.length} files`);
for (const [size, name] of biggest.slice(0, 8)) console.log(`  ${mb(size).padStart(10)}  ${name}`);
console.log(`remote data: ${gb(dataBytes)} in ${partCount} parts -> ${RAW_BASE}`);
console.log(`game files in manifest: ${Object.keys(manifest.files).length}`);

if (shellBytes > LIMIT) {
  throw new Error(`Shell is ${mb(shellBytes)}, over the 1 GB GitHub Pages site limit.`);
}
