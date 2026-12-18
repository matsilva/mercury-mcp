import { rmSync } from "node:fs";
import { resolve } from "node:path";

export default function setup(): void {
  rmSync(resolve(import.meta.dirname, ".tmp"), { recursive: true, force: true });
}
