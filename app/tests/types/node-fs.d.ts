// Scoped to Vitest Node environment tests (excluded from browser tsconfig.json).
declare module "node:fs" {
  export function readFileSync(path: string | URL): Uint8Array<ArrayBuffer>;
}
