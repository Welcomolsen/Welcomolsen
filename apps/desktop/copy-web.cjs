// Copie la build web (apps/client/dist) dans le paquet de bureau.
const fs = require("node:fs");
const path = require("node:path");
const src = path.join(__dirname, "..", "client", "dist");
const dst = path.join(__dirname, "web");
fs.rmSync(dst, { recursive: true, force: true });
fs.cpSync(src, dst, { recursive: true });
console.log("web copiée dans", dst);
