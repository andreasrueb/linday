import { fileURLToPath } from "node:url";
import { expect, test } from "./fixtures";
import {
  addVacation,
  at,
  driver,
  fillHistory,
  fillStoryDays,
  HISTORY_TASK,
  MONDAY,
  settle,
  startBalance,
  TUESDAY,
} from "./story";

// The README's pictures, taken by `bun run screenshots` (see `screenshots.config.ts`). All of it is
// invented (`story.ts`). Review shows Tuesday at 16:55, Balance the same day at 14:30.

const picture = (name: string) => fileURLToPath(new URL(`../../../docs/${name}.png`, import.meta.url));

test("Review", async ({ page }) => {
  const main = page.getByRole("main");
  await page.clock.install({ time: at(MONDAY, "08:30") });
  // The balance starts on Monday, so Tuesday has a day behind it.
  await startBalance(page);
  await fillStoryDays(page, { backlog: true });
  await page.clock.pauseAt(at(TUESDAY, "16:55"));

  await page.goto("/cycles");
  await expect(main.getByText("Current", { exact: true })).toBeVisible();
  const chart = main.locator('svg[role="img"]').first();
  await expect(chart).toBeVisible();
  await expect(main.getByRole("list", { name: "Tasks" }).first()).toBeVisible();
  await settle(page);
  // From the top of the page down to the end of the open day's card, its task rows included.
  const card = await chart.locator("xpath=ancestor::div[contains(@class, 'rounded-lg')][1]").boundingBox();
  if (card === null) throw new Error("the open day is not on screen");
  await page.screenshot({
    path: picture("review"),
    clip: { x: 0, y: 0, width: 1280, height: Math.ceil(card.y + card.height + 16) },
  });
});

// The balance needs weeks behind it, which would crowd the other picture: its own database, with
// the time of each working day since Monday, November 2 added at the end of that day.
test("Balance", async ({ page }) => {
  const main = page.getByRole("main");
  await page.clock.install({ time: at("2026-11-02", "08:30") });
  await startBalance(page);
  await fillHistory(page, { before: TUESDAY, estimate: "1d", backlog: true });
  // Today's hours so far, which the balance only names: the day counts once it is over.
  const d = driver(page);
  await d.until(TUESDAY, "14:29");
  await d.addTime(HISTORY_TASK, "5h 10m");
  await page.clock.pauseAt(at(TUESDAY, "14:30"));
  await addVacation(page);

  await page.goto("/cycles");
  await main.getByRole("button", { name: "Balance", exact: true }).click();
  await expect(main.getByRole("region", { name: "Balance over time" })).toBeVisible();
  await settle(page);
  await page.screenshot({ path: picture("balance"), clip: { x: 0, y: 0, width: 1280, height: 680 } });
});
