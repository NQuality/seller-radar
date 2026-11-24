import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const root = path.resolve(import.meta.dirname, "..");
const brand = path.join(root, "site", "brand");
const source = await readFile(path.join(brand, "logo.svg"));

async function png(size: number): Promise<Buffer> {
  return sharp(source).resize(size, size).png({ compressionLevel: 9 }).toBuffer();
}

const [icon512, icon192, apple180, favicon64] = await Promise.all([
  png(512),
  png(192),
  png(180),
  png(64),
]);

await Promise.all([
  writeFile(path.join(brand, "icon.png"), icon512),
  writeFile(path.join(brand, "icon-192.png"), icon192),
  writeFile(path.join(brand, "apple-icon.png"), apple180),
]);

// Modern ICO files may contain a PNG payload. The 22-byte header describes one 64×64 image.
const icoHeader = Buffer.alloc(22);
icoHeader.writeUInt16LE(0, 0);
icoHeader.writeUInt16LE(1, 2);
icoHeader.writeUInt16LE(1, 4);
icoHeader.writeUInt8(64, 6);
icoHeader.writeUInt8(64, 7);
icoHeader.writeUInt8(0, 8);
icoHeader.writeUInt8(0, 9);
icoHeader.writeUInt16LE(1, 10);
icoHeader.writeUInt16LE(32, 12);
icoHeader.writeUInt32LE(favicon64.length, 14);
icoHeader.writeUInt32LE(22, 18);
await writeFile(path.join(brand, "favicon.ico"), Buffer.concat([icoHeader, favicon64]));

console.log("Generated Seller Radar icons from site/brand/logo.svg");
