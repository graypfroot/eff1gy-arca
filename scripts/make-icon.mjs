import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// same rounded corners as eff1gy's icon. sharp comes from the eff1gy checkout so arca doesn't need its own copy
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const sharp = createRequire(join(root, "eff1gy", "package.json"))("sharp");

const size = 1024;
const radius = Math.round(size * 0.22);
const mask = Buffer.from(`<svg width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${radius}" ry="${radius}"/></svg>`);
await sharp(join(root, "build", "logo.png"))
  .resize(size, size, { fit: "cover", kernel: "lanczos3" })
  .composite([{ input: mask, blend: "dest-in" }])
  .png()
  .toFile(join(root, "build", "icon.png"));
console.log("build/icon.png");
