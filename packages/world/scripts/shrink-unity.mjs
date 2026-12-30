#!/usr/bin/env node
/**
 * Make light copies of the imported Unity worlds' files, for phones above all: one house's furniture and
 * textures come to about 90 MB as converted.
 *
 *   node packages/world/scripts/shrink-unity.mjs <unity-dir>
 *
 * For every texture and model the worlds use, it writes a copy beside the original:
 *   <name>.webp       the texture, at most 1024 px
 *   <name>.lite.glb   the model: unused parts dropped, shapes simplified within 0.4 %, Draco-compressed
 * City3d asks for these first and falls back to the originals, which are never changed. Copies newer than
 * their original are kept, so it can be run again at any time.
 *
 * Needs two tools, installed anywhere outside this repository:
 *   mkdir ~/shrink && cd ~/shrink && npm i sharp @gltf-transform/cli @gltf-transform/core @gltf-transform/extensions
 *   NODE_PATH=~/shrink GLTF_TRANSFORM=~/shrink/node_modules/.bin/gltf-transform node …/shrink-unity.mjs /srv/unity
 */
import { execFile } from "node:child_process";
import { existsSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { promisify } from "node:util";

const dir = process.argv[2];
if (!dir || !existsSync(dir)) {
  console.error("usage: shrink-unity.mjs <unity-dir>");
  process.exit(1);
}
const run = promisify(execFile), cli = process.env.GLTF_TRANSFORM ?? "gltf-transform";
const need = createRequire(join(process.env.NODE_PATH ?? process.cwd(), "x.js")), sharp = need("sharp");
const { NodeIO } = need("@gltf-transform/core"), { ALL_EXTENSIONS } = need("@gltf-transform/extensions");

/** Drop the parts nobody placed: of the tile file's 20,000, the worlds use 29. */
async function keepOnly(names, from, to) {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS), doc = await io.read(from);
  const used = (n) => names.has(n.getName()) || n.listChildren().some(used);
  for (const n of doc.getRoot().listNodes()) if (!n.isDisposed() && !used(n) && !(n.getParentNode() && names.has(n.getParentNode().getName()))) n.dispose();
  await io.write(to, doc);
}

const textures = new Set(), models = new Map(); // file -> names of the parts placed, or null for all of it
for (const slug of ["davos", "bermuda"]) {
  const world = JSON.parse(readFileSync(new URL(`../data/${slug}.world.json`, import.meta.url), "utf8"));
  for (const m of world.meshes ?? []) {
    const file = m.file.replace(/\.[^.]+$/, ""), had = models.get(file);
    if (!m.mesh || had === null) models.set(file, null);
    else (had ?? models.set(file, new Set()).get(file)).add(m.mesh.replace(/_MeshPart\d+$/, ""));
  }
  for (const m of [...(world.meshes ?? []), ...(world.primitives ?? [])]) if (m.material?.texture) textures.add(m.material.texture.replace(/\.[^.]+$/, ""));
}

let before = 0, after = 0, failed = 0;
const size = (f) => statSync(f).size, fresh = (from, to) => existsSync(to) && statSync(to).mtimeMs >= statSync(from).mtimeMs;
async function shrink(from, to, make) {
  if (!existsSync(from)) return console.log(`missing: ${from}`);
  const part = to.replace(/(\.\w+)$/, ".part$1"); // so a stopped run never leaves half a file in use
  try {
    if (!fresh(from, to)) {
      await make(from, part);
      renameSync(part, to);
    }
    before += size(from);
    after += size(to);
    console.log(`${(size(from) / 1e6).toFixed(1)} MB -> ${(size(to) / 1e6).toFixed(2)} MB  ${to.slice(dir.length)}`);
  } catch (e) {
    failed++;
    rmSync(part, { force: true });
    console.log(`FAILED ${from}: ${String(e.stderr || e).slice(0, 200)}`);
  }
}

const jobs = [
  ...[...textures].map((t) => () => shrink(join(dir, `${t}.png`), join(dir, `${t}.webp`), (a, b) => sharp(a).resize({ width: 1024, height: 1024, fit: "inside", withoutEnlargement: true }).webp({ quality: 80 }).toFile(b))),
  ...[...models].map(([m, names]) => () => shrink(join(dir, `${m}.glb`), join(dir, `${m}.lite.glb`), async (a, b) => {
    if (names) await keepOnly(names, a, b);
    await run(cli, ["optimize", names ? b : a, b, "--compress", "draco", "--prune-attributes", "false", "--simplify", "true", "--simplify-error", "0.004", "--texture-compress", "webp", "--texture-size", "1024", "--instance", "false", "--join", "false", "--palette", "false", "--flatten", "false"]);
  })),
];
await Promise.all([0, 1, 2, 3].map(async () => {
  for (let job; (job = jobs.shift()); ) await job();
}));
console.log(`\n${(before / 1e6).toFixed(1)} MB -> ${(after / 1e6).toFixed(1)} MB${failed ? `, ${failed} failed` : ""}`);
process.exit(failed ? 1 : 0);
