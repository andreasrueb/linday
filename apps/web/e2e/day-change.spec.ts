import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

/** Drag with small mouse steps, which @hello-pangea/dnd needs to start a drag. */
async function dragTo(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y + 10, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 20 });
  await page.mouse.up();
}

test("a task planned for today moves on to the new day when the app stays open past midnight", async ({
  page,
}) => {
  const title = "Finish the report";
  await page.clock.install({ time: new Date(2026, 10, 2, 23, 55) });

  await page.goto("/backlog");
  await page.getByRole("button", { name: "Add task" }).click();
  const dialog = page.getByRole("dialog", { name: "New issue" });
  await dialog.getByPlaceholder("Issue title").fill(title);
  await dialog.getByRole("button", { name: "Create issue" }).click();
  await expect(dialog).toBeHidden();
  // The list refreshes once the write has finished.
  await expect(page.getByRole("main").getByText(title)).toBeVisible();

  // Plan it for today by dragging it from the backlog into today's column.
  await page.goto("/planning");
  const card = page.getByRole("main").getByText(title);
  const todayHeading = page.getByRole("heading", { name: "Today", exact: true });
  const cardBox = (await card.boundingBox())!;
  const todayBox = (await todayHeading.boundingBox())!;
  await dragTo(
    page,
    { x: cardBox.x + cardBox.width / 2, y: cardBox.y + cardBox.height / 2 },
    { x: todayBox.x + todayBox.width / 2, y: todayBox.y + 80 },
  );
  await expect(page.getByRole("heading", { name: "Today", exact: true }).locator("xpath=..")).toContainText("1");

  await page.goto("/today");
  const main = page.getByRole("main");
  await expect(main.getByRole("button", { name: "Today", exact: true })).toBeVisible();
  await expect(main.getByText(title)).toBeVisible();

  // Past midnight, without a reload, the board is on the new day: one day
  // back is the day the task was planned for. A board left on the old day
  // would step back to Sunday instead.
  await page.clock.runFor("10:00");
  await main.getByRole("button", { name: "Previous day" }).click();
  await expect(main.getByRole("button", { name: "Yesterday", exact: true })).toBeVisible();
  await expect(main.getByText(title)).toBeVisible();

  // The unfinished task was carried over to the new day.
  await main.getByRole("button", { name: "Next day" }).click();
  await expect(main.getByRole("button", { name: "Today", exact: true })).toBeVisible();
  await expect(main.getByText(title)).toBeVisible();

  // The carried-over copy was saved, not only rendered.
  await page.reload();
  await expect(main.getByRole("button", { name: "Today", exact: true })).toBeVisible();
  await expect(main.getByText(title)).toBeVisible();
  await expect(main.getByText("0/1 done")).toBeVisible();
});
