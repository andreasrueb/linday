import { expect, type Locator, type Page, test as base } from "@playwright/test";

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

/** The middle of what `locator` shows, to drag from or drop on. */
export async function centerOf(locator: Locator) {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** A point `by` pixels below the top of what `locator` shows, across its middle: the free space under a heading. */
export async function below(locator: Locator, by: number) {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + by };
}

/** Drag with small mouse steps, as a person does; Chromium turns them into an HTML5 drag and drop. */
export async function dragTo(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y + 10, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 20 });
  await page.mouse.up();
}
