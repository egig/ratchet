// Dev-only shim: `main.tsp` imports `./index.js` (TypeSpec only loads .js), which exists only in a built `dist/`.
// Running from source under Bun, this forwards to the TypeScript module. Not part of the build —
// scripts/build.ts compiles index.ts to dist/typespec/index.js and never sees this file.
export * from './index.ts';
