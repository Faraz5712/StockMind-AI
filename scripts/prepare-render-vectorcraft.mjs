import { createWriteStream } from "node:fs";
import { mkdir, open, rename, rm } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const assets = [
  "public/vectorcraft/vectorcraft-web-d259024435cbf9cb_bg.wasm",
  "public/vectorcraft/vectorcraft-plugin-worker_bg.wasm",
];
const wasmHeader = Buffer.from([0x00, 0x61, 0x73, 0x6d]);

async function isWasmFile(filePath) {
  let handle;
  try {
    handle = await open(filePath, "r");
    const header = Buffer.alloc(wasmHeader.length);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    return bytesRead === wasmHeader.length && header.equals(wasmHeader);
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  } finally {
    await handle?.close();
  }
}

for (const asset of assets) {
  const destination = path.join(root, asset);
  if (await isWasmFile(destination)) {
    console.log(`VectorCraft asset ready: ${asset}`);
    continue;
  }

  const url = `https://media.githubusercontent.com/media/Faraz5712/StockMind-AI/main/${asset}`;
  const response = await fetch(url);
  if (!response.ok || !response.body) {
    throw new Error(`Could not download VectorCraft asset ${asset}: HTTP ${response.status}`);
  }

  const temporaryPath = `${destination}.download`;
  await mkdir(path.dirname(destination), { recursive: true });
  await rm(temporaryPath, { force: true });
  try {
    await pipeline(Readable.fromWeb(response.body), createWriteStream(temporaryPath, { flags: "wx" }));
    if (!(await isWasmFile(temporaryPath))) {
      throw new Error(`Downloaded VectorCraft asset is invalid: ${asset}`);
    }
    await rename(temporaryPath, destination);
    console.log(`Downloaded VectorCraft asset: ${asset}`);
  } catch (error) {
    await rm(temporaryPath, { force: true });
    throw error;
  }
}
