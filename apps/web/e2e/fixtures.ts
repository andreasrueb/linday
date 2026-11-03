import { expect, test as base } from "@playwright/test";

/**
 * Playwright's `test`, failing any test whose page throws an uncaught
 * exception or logs a console error, such as the database failing to open. Specs
 * import `test` and `expect` from here instead of @playwright/test.
 */
export const test = base.extend<{ pageErrorGuard: void }>({
  pageErrorGuard: [
    async ({ context }, use) => {
      const errors: string[] = [];
      context.on("weberror", (error) => {
        errors.push(error.error().stack ?? error.error().message);
      });
      context.on("console", (message) => {
        if (message.type() === "error") {
          errors.push(`${message.location().url}: ${message.text()}`);
        }
      });

      await use();

      expect(errors, "uncaught exceptions and console errors").toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
