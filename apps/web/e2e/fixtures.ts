import { expect, type Page, test as base } from "@playwright/test";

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

/** Drag with small mouse steps, which @hello-pangea/dnd needs to start a drag. */
export async function dragTo(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y + 10, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 20 });
  await page.mouse.up();
}
