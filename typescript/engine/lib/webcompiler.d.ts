// Declarations for the host functions this sandbox provides to TypeScript.
// The QuickJS runtime has no DOM and no Node API, so the type surface here is
// the whole environment a program can see.

/** Reads one line of input. Returns null at end of input. */
declare function readline(prompt?: string): string | null;

declare const console: {
  log(...data: unknown[]): void;
  info(...data: unknown[]): void;
  debug(...data: unknown[]): void;
  warn(...data: unknown[]): void;
  error(...data: unknown[]): void;
};
