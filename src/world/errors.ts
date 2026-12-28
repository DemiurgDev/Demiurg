// Typed errors of the world container. Every failure to read a world file is a WorldError with a
// stable `code`; callers (CLI, app, plugin) switch on the code and show the message.
// Contract: nothing in src/world throws anything else for bad input bytes.

export type WorldErrorCode =
  | 'not-a-world' // not a ZIP, or a ZIP without the demiurg manifest
  | 'corrupt' // damaged container: truncated, bad checksum, bad compression, missing listed entry
  | 'invalid' // readable but violates the format (bad JSON, bad grid, wrong layer size, bad region)
  | 'too-new' // written by a newer Demiurg; this reader cannot open it
  | 'too-old'; // a format version this reader does not know how to migrate

export class WorldError extends Error {
  readonly code: WorldErrorCode;
  constructor(code: WorldErrorCode, message: string) {
    super(message);
    this.name = 'WorldError';
    this.code = code;
  }
}

/** Runs `fn`; any non-WorldError it throws becomes a WorldError with `code` and a prefixed message. */
export function asWorldError<T>(code: WorldErrorCode, what: string, fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof WorldError) throw e;
    throw new WorldError(code, `${what}: ${e instanceof Error ? e.message : String(e)}`);
  }
}
