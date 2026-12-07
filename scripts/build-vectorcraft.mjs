import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const upstreamRoot = path.join(root, "integrations", "vectorcraft");
const appRoot = path.join(upstreamRoot, "apps", "vectorcraft-web");
const upstreamOutput = path.join(upstreamRoot, "dist", "web");
const publicOutput = path.join(root, "public", "vectorcraft");
const cargoBin = path.join(process.env.CARGO_HOME || path.join(os.homedir(), ".cargo"), "bin");
const executable = process.platform === "win32" ? "trunk.exe" : "trunk";
const trunkPath = path.join(cargoBin, executable);
const command = fs.existsSync(trunkPath) ? trunkPath : "trunk";
const msysUcrtBin = "C:\\msys64\\ucrt64\\bin";
const gnuToolchain = "stable-x86_64-pc-windows-gnu";
const rustupHome = process.env.RUSTUP_HOME || path.join(os.homedir(), ".rustup");
const useInstalledGnuToolchain =
  process.platform === "win32" &&
  !process.env.RUSTUP_TOOLCHAIN &&
  fs.existsSync(msysUcrtBin) &&
  fs.existsSync(path.join(rustupHome, "toolchains", gnuToolchain));
const result = spawnSync(command, ["build", "--release"], {
  cwd: appRoot,
  env: {
    ...process.env,
    ...(useInstalledGnuToolchain ? { RUSTUP_TOOLCHAIN: gnuToolchain } : {}),
    ...(process.platform === "win32" && !process.env.CARGO_BUILD_JOBS ? { CARGO_BUILD_JOBS: "2" } : {}),
    PATH: [
      cargoBin,
      ...(process.platform === "win32" && fs.existsSync(msysUcrtBin) ? [msysUcrtBin] : []),
      process.env.PATH || "",
    ].join(path.delimiter),
  },
  stdio: "inherit",
});

if (result.error) {
  console.error(`Could not start Trunk: ${result.error.message}`);
  process.exit(1);
}
if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

const indexPath = path.join(upstreamOutput, "index.html");
if (!fs.existsSync(indexPath)) {
  console.error(`VectorCraft build did not produce ${indexPath}`);
  process.exit(1);
}

const index = fs.readFileSync(indexPath, "utf8");
if (/(src|href)="\/[^/]/.test(index)) {
  console.error("VectorCraft build contains root-absolute URLs and cannot be hosted under /vectorcraft/.");
  process.exit(1);
}

fs.rmSync(publicOutput, { recursive: true, force: true });
fs.mkdirSync(publicOutput, { recursive: true });
fs.cpSync(upstreamOutput, publicOutput, { recursive: true });

for (const filename of [
  "README.md",
  "LICENSE-MIT",
  "LICENSE-APACHE",
  "NOTICE",
  "ASSETS.md",
  "ATTRIBUTION.md",
]) {
  fs.copyFileSync(path.join(upstreamRoot, filename), path.join(publicOutput, filename));
}
fs.cpSync(path.join(upstreamRoot, "licenses"), path.join(publicOutput, "licenses"), {
  recursive: true,
});
fs.copyFileSync(
  path.join(upstreamRoot, "packaging", "web", "README.md"),
  path.join(publicOutput, "HOSTING.md")
);
fs.copyFileSync(path.join(upstreamRoot, "packaging", "web", "_headers"), path.join(publicOutput, "_headers"));
fs.copyFileSync(path.join(upstreamRoot, "packaging", "web", ".htaccess"), path.join(publicOutput, ".htaccess"));
console.log(`VectorCraft static site copied to ${publicOutput}`);
