import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";

// v0.2.0 freezes the UI bundle accepted in the Komari 1.4 integration
// environment. The corresponding React source history was incomplete, so a
// release build must never overwrite these audited bytes with a different UI.
const expected = {
  "pages/react/index.html": "dd0df4d4c55186eaa1d8b471845634ae4fccf30d779833eb03a2aac419caaa9f",
  "pages/react/assets/index-C2gShT9C.js": "5609768dec449a1fe434362d3c3a0e106e798d06de3d04b45c1b289b8cc83e17",
  "pages/react/assets/index-wFzwgus2.css": "183073c2b0d1437cf05393310d65e65066e3ae894543e88d8ddc298cd888fd5f",
};

for (const [file, digest] of Object.entries(expected)) {
  const actual = createHash("sha256").update(await fs.readFile(file)).digest("hex");
  if (actual !== digest) {
    throw new Error(`frozen v0.2 UI mismatch for ${file}: ${actual} != ${digest}`);
  }
}

process.stdout.write(`Verified ${Object.keys(expected).length} frozen v0.2 UI assets\n`);
