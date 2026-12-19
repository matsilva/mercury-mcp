import { createHash } from "node:crypto";
import {
  chmodSync,
  closeSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join } from "node:path";

/**
 * Approval state shared by every server process on this machine.
 *
 * Some chat apps start a new server process for calls made from the approval card. Proposals,
 * card tokens and used authenticator codes must be the same in all of them, or a card can't
 * approve what another process proposed, and a used code could be replayed in a fresh process.
 *
 * Plain files, owner-only (0700 dir, 0600 files). Writes are atomic (temp file + rename), and
 * read-modify-write runs under a lock (an exclusive `mkdir`), so two processes can't both act
 * on the same proposal.
 */
export class StateDir {
  constructor(readonly root: string) {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    chmodSync(root, 0o700);
  }

  /** Default location, one subfolder per Mercury target so pretend proposals never mix with real ones. */
  static defaultRoot(env: NodeJS.ProcessEnv = process.env): string {
    if (env.MERCURY_MCP_STATE_DIR) return env.MERCURY_MCP_STATE_DIR;
    const home = homedir();
    if (platform() === "darwin") return join(home, "Library", "Application Support", "mercury-mcp");
    return join(env.XDG_STATE_HOME || join(home, ".local", "state"), "mercury-mcp");
  }

  readJson<T>(rel: string): T | null {
    try {
      return JSON.parse(readFileSync(this.#path(rel), "utf8")) as T;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
  }

  writeJson(rel: string, value: unknown): void {
    const file = this.#path(rel);
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
    renameSync(tmp, file);
  }

  /** Create a file that must not exist yet. Throws EEXIST otherwise. */
  createJson(rel: string, value: unknown): void {
    const file = this.#path(rel);
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const fd = openSync(file, "wx", 0o600);
    try {
      writeFileSync(fd, JSON.stringify(value));
    } finally {
      closeSync(fd);
    }
  }

  remove(rel: string): void {
    rmSync(this.#path(rel), { force: true });
  }

  list(dir: string): string[] {
    try {
      return readdirSync(this.#path(dir)).filter(
        (f) => !f.endsWith(".tmp") && !f.endsWith(".lock"),
      );
    } catch {
      return [];
    }
  }

  /**
   * Run `fn` while holding a lock that other processes respect. Synchronous on purpose: callers
   * rely on nothing else happening between their check and their write.
   */
  withLock<T>(name: string, fn: () => T, timeoutMs = 5_000): T {
    const lock = this.#path(`locks/${hash(name)}.lock`);
    mkdirSync(dirname(lock), { recursive: true, mode: 0o700 });
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      try {
        mkdirSync(lock, { mode: 0o700 });
        break;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        // A process that died holding the lock: take it over after 30 s.
        try {
          if (Date.now() - statSync(lock).mtimeMs > 30_000) rmdirSync(lock);
        } catch {}
        if (Date.now() > deadline) throw new Error("Approval state is busy. Try again.");
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
      }
    }
    try {
      return fn();
    } finally {
      rmdirSync(lock);
    }
  }

  #path(rel: string): string {
    if (rel.split("/").some((p) => p === "" || p === "." || p === ".."))
      throw new Error("Invalid state path");
    return join(this.root, rel);
  }
}

function hash(s: string): string {
  return createHash("sha256").update(s).digest("hex").slice(0, 32);
}
