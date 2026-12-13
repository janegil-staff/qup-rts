// core/test/load-tickstep.js
// Loads tickstep-wasm in Node (the package is built for the web, so we
// hand init() the .wasm bytes ourselves).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import init, * as ts from "tickstep-wasm";

const wasmPath = fileURLToPath(import.meta.resolve("tickstep-wasm/tickstep_bg.wasm"));
await init({ module_or_path: readFileSync(wasmPath) });

export default ts;
