import {
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import JSZip from "jszip";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const addonSrcDir = path.join(rootDir, "addon");
const distAddonDir = path.join(rootDir, "dist", "addon");
const buildDir = path.join(rootDir, "build");

const pkg = JSON.parse(readFileSync(path.join(rootDir, "package.json"), "utf8"));
const version = pkg.version;

function addDirToZip(zip, dirPath, prefix = "") {
  const entries = readdirSync(dirPath).sort();
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry);
    const relPath = prefix ? `${prefix}/${entry}` : entry;
    const stats = statSync(fullPath);
    if (stats.isDirectory()) {
      addDirToZip(zip, fullPath, relPath);
    } else {
      zip.file(relPath, readFileSync(fullPath));
    }
  }
}

async function build() {
  // 1. Clean output directories (including stale .xpi builds)
  rmSync(distAddonDir, { recursive: true, force: true });
  mkdirSync(distAddonDir, { recursive: true });
  mkdirSync(buildDir, { recursive: true });
  for (const entry of readdirSync(buildDir)) {
    if (/^zotero-pdf-importer-.*\.xpi$/i.test(entry)) {
      rmSync(path.join(buildDir, entry), { force: true });
    }
  }

  // 2. Copy static addon assets
  cpSync(addonSrcDir, distAddonDir, { recursive: true });

  // Ensure manifest.json version stays synchronized with package.json
  const manifestPath = path.join(distAddonDir, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  manifest.version = version;
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");

  // 3. Bundle TypeScript entry points via esbuild
  const commonEsbuildOptions = {
    bundle: true,
    target: "firefox115",
    format: "iife",
    sourcemap: false,
    minify: false,
    logLevel: "info",
  };

  await Promise.all([
    esbuild.build({
      ...commonEsbuildOptions,
      entryPoints: [path.join(rootDir, "src", "index.ts")],
      outfile: path.join(distAddonDir, "content", "scripts", "index.js"),
    }),
    esbuild.build({
      ...commonEsbuildOptions,
      entryPoints: [path.join(rootDir, "src", "ui", "dialog-controller.ts")],
      outfile: path.join(distAddonDir, "content", "scripts", "dialog.js"),
    }),
    esbuild.build({
      ...commonEsbuildOptions,
      entryPoints: [path.join(rootDir, "src", "ui", "preferences-controller.ts")],
      outfile: path.join(distAddonDir, "content", "scripts", "preferences.js"),
    }),
  ]);

  // 4. Package .xpi archive
  const zip = new JSZip();
  addDirToZip(zip, distAddonDir);

  const xpiBuffer = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 9 },
  });

  const xpiName = `zotero-pdf-importer-${version}.xpi`;
  const xpiPath = path.join(buildDir, xpiName);
  writeFileSync(xpiPath, xpiBuffer);

  console.log(`\nBuilt Zotero plugin successfully:`);
  console.log(`  Unpacked addon: ${path.relative(rootDir, distAddonDir)}`);
  console.log(
    `  XPI package:    ${path.relative(rootDir, xpiPath)} (${(xpiBuffer.byteLength / 1024).toFixed(1)} KB)`,
  );
}

build().catch((err) => {
  console.error("Build failed:", err);
  process.exit(1);
});
