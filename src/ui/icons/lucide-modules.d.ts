// `lucide` has no `exports` map and types only its root barrel; these are its
// per-icon ESM modules, imported directly by ./index.ts.
declare module "lucide/dist/esm/icons/*.js" {
  const node: import("./lucide").IconNode;
  export default node;
}
