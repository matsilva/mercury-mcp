import { inspect } from "node:util";

const REDACTED = "[REDACTED]";

/**
 * Wraps a credential so it cannot be accidentally serialized, logged or interpolated.
 * The only way to get the value is `reveal()`, which is called in exactly one place:
 * when building the child-process environment for the Mercury CLI.
 */
export class Secret {
  readonly #value: string;

  constructor(value: string) {
    if (!value) throw new Error("Secret value must be non-empty");
    this.#value = value;
  }

  reveal(): string {
    return this.#value;
  }

  toString(): string {
    return REDACTED;
  }

  toJSON(): string {
    return REDACTED;
  }

  [inspect.custom](): string {
    return `Secret(${REDACTED})`;
  }
}
