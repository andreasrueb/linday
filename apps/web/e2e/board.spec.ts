import { below, centerOf, dragTo, expect, test } from "./fixtures";

test("dragging a card on today's board starts and finishes the task", async ({ page }) => {
  const title = "Review the plan";
  await page.clock.install({ time: new Date(2026, 10, 2, 9, 0) });

  // Create it in the backlog drawer and plan it for today from its context menu.
  await page.goto("/today");
  const drawer = page.getByRole("complementary", { name: "Backlog" });
  await page.getByRole("button", { name: "Backlog", exact: true }).click();
  await drawer.getByRole("button", { name: "Add task" }).click();
  const dialog = page.getByRole("dialog", { name: "New issue" });
  await dialog.getByPlaceholder("Issue title").fill(title);
  await dialog.getByRole("button", { name: "Create issue" }).click();
  await expect(dialog).toBeHidden();
  const row = drawer.getByText(title);
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Plan for" }).hover();
  await page.getByRole("menuitem", { name: "Today" }).click();
  await expect(row).toBeHidden();

  const main = page.getByRole("main");
  /** The column named `name`, with its cards and their count. */
  const column = (name: string) => main.getByRole("region", { name, exact: true });
  const center = (name: string) => below(main.getByRole("heading", { name, exact: true }), 120);
  const card = () => centerOf(main.getByText(title));

  await expect(column("Todo").getByLabel("1 task", { exact: true })).toBeVisible();
  await dragTo(page, await card(), await center("In Progress"));
  await expect(column("In Progress").getByLabel("1 task", { exact: true })).toBeVisible();
  await expect(column("In Progress").getByLabel("in progress")).toBeVisible();

  // The card counts up while the page stays open.
  await page.clock.runFor("20:00");
  await expect(column("In Progress").getByText("20m", { exact: true })).toBeVisible();
  await dragTo(page, await card(), await center("Done"));
  await expect(column("Done").getByLabel("1 task", { exact: true })).toBeVisible();
  await expect(main.getByText("1/1 done")).toBeVisible();
  // Finished, its timer stopped: the top bar shows no timer once the finish is saved.
  await expect(page.getByRole("link", { name: `Running timer: ${title}` })).toBeHidden();

  // Saved, not only shown: after a reload it is still done, with its 20 minutes.
  await page.reload();
  await expect(column("Done").getByLabel("1 task", { exact: true })).toBeVisible();
  await expect(main.getByText("20m", { exact: true })).toBeVisible();
});
