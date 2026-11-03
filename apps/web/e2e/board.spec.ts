import { dragTo, expect, test } from "./fixtures";

test("dragging a card on today's board starts and finishes the task", async ({ page }) => {
  const title = "Review the plan";
  await page.clock.install({ time: new Date(2026, 10, 2, 9, 0) });

  await page.goto("/backlog");
  await page.getByRole("button", { name: "Add task" }).click();
  const dialog = page.getByRole("dialog", { name: "New issue" });
  await dialog.getByPlaceholder("Issue title").fill(title);
  await dialog.getByRole("button", { name: "Create issue" }).click();
  await expect(dialog).toBeHidden();
  const row = page.getByRole("main").getByText(title);
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Plan for" }).hover();
  await page.getByRole("menuitem", { name: "Today" }).click();
  await expect(row).toBeHidden();

  await page.goto("/today");
  const main = page.getByRole("main");
  /** The column whose header is `name`, with its card count. */
  const column = (name: string) => main.getByRole("heading", { name, exact: true }).locator("xpath=..");
  const center = async (name: string) => {
    const box = (await main.getByRole("heading", { name, exact: true }).boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + 120 };
  };
  const card = async () => {
    const box = (await main.getByText(title).boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };

  await expect(column("Todo")).toContainText("1");
  await dragTo(page, await card(), await center("In Progress"));
  await expect(column("In Progress")).toContainText("1");
  await expect(main.getByLabel("in progress").last()).toBeVisible();

  await page.clock.runFor("20:00");
  await dragTo(page, await card(), await center("Done"));
  await expect(column("Done")).toContainText("1");
  await expect(main.getByText("1/1 done")).toBeVisible();

  // Saved, not only shown: after a reload it is still done, with its 20 minutes.
  await page.reload();
  await expect(column("Done")).toContainText("1");
  await expect(main.getByText("20m", { exact: true })).toBeVisible();
});
