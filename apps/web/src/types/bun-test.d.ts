declare module "bun:test" {
  export function describe(name: string, fn: () => void): void;
  export function test(name: string, fn: () => void | Promise<void>): void;
  export function beforeEach(fn: () => void | Promise<void>): void;
  export function expect(value: unknown): {
    toBe(expected: unknown): void;
    toEqual(expected: unknown): void;
    toBeCloseTo(expected: number, precision?: number): void;
    toBeDefined(): void;
    toHaveLength(expected: number): void;
    toContain(expected: unknown): void;
    toBeGreaterThanOrEqual(expected: number): void;
    rejects: { toThrow(message?: string): Promise<void> };
    not: { toEqual(expected: unknown): void; toContain(expected: unknown): void };
  };
}
