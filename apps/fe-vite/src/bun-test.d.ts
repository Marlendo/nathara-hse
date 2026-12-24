/**
 * Tipe minimal `bun:test` untuk `tsc --noEmit` BE (repo tidak memasang
 * `bun-types`/`@types/bun` — NOL dep baru, SA-HSE-0024 §12). Hanya surface
 * yang dipakai test di package ini; runtime asli disediakan Bun.
 */
declare module "bun:test" {
  export function describe(name: string, fn: () => void): void;
  export function test(name: string, fn: () => void | Promise<void>): void;
  export const it: typeof test;
  export function beforeEach(fn: () => void | Promise<void>): void;
  export function afterEach(fn: () => void | Promise<void>): void;

  export interface Matchers {
    toBe(expected: unknown): void;
    toEqual(expected: unknown): void;
    toContain(expected: unknown): void;
    toMatch(expected: string | RegExp): void;
    toHaveLength(expected: number): void;
    toBeTruthy(): void;
    toBeFalsy(): void;
    toBeUndefined(): void;
    toBeNull(): void;
    toBeGreaterThan(expected: number): void;
    resolves: Matchers;
    rejects: Matchers;
    not: Matchers;
  }

  export function expect(actual: unknown): Matchers;
  export const mock: {
    (fn?: (...args: never[]) => unknown): (...args: never[]) => unknown;
    module(path: string, factory: () => unknown): void;
  };
}
