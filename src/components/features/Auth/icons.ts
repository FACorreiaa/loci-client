import EyeClosedNode from "lucide/dist/esm/icons/eye-closed.js";
import { createLucideIcon } from "~/ui/icons/lucide";

/**
 * The "hide password" glyph. `~/ui/icons` does not export it yet; this lives
 * here so the auth forms no longer depend on `solid-icons`, whose types still
 * target Solid 1's JSX namespace. Fold it into `~/ui/icons` when convenient.
 */
export const EyeClosed = createLucideIcon(EyeClosedNode, "eye-closed");
