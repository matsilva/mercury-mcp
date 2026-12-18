import { execFileSync } from "node:child_process";
import { delimiter, resolve } from "node:path";

// Runs in every test worker. Put the stub CLI first on PATH so nothing in the test run can
// reach a real `mercury` binary (and therefore real money), even by accident.
const stubDir = resolve(import.meta.dirname, "bin");
process.env.PATH = `${stubDir}${delimiter}${process.env.PATH ?? ""}`;
const resolved = execFileSync("sh", ["-c", "command -v mercury"], { env: process.env })
  .toString()
  .trim();
if (resolved !== resolve(stubDir, "mercury")) {
  throw new Error(`Refusing to run tests: "mercury" resolves to ${resolved}, not the stub`);
}
