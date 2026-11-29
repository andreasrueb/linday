import { below, centerOf, dragTo, expect, test } from "./fixtures";

test("a task planned on the week moves to another day and back to the backlog, and starting it on another day's board asks first", async ({
  page,
}) => {
  const title = "Call the supplier";
  // A Monday.
  await page.clock.install({ time: new Date(2026, 10, 2, 9, 0) });

  await page.goto("/planning");
  const main = page.getByRole("main");
  const drawer = page.getByRole("complementary", { name: "Backlog" });
  /** A planning day or a board column, named by its heading, with its cards and their count. */
  const region = (name: string) => main.getByRole("region", { name, exact: true });
  /** A point in the free space below the heading `name`. */
  const underHeading = (name: string, by: number) => below(main.getByRole("heading", { name, exact: true }), by);

  await page.getByRole("button", { name: "Backlog", exact: true }).click();
  await drawer.getByRole("button", { name: "Add task" }).click();
  const dialog = page.getByRole("dialog", { name: "New issue" });
  await dialog.getByPlaceholder("Issue title").fill(title);
  await dialog.getByRole("button", { name: "Create issue" }).click();
  await expect(drawer.getByText(title)).toBeVisible();

  // Drawer to tomorrow: planned for tomorrow.
  await dragTo(page, await centerOf(drawer.getByText(title)), await underHeading("Tomorrow", 80));
  await expect(region("Tomorrow").getByLabel("1 task", { exact: true })).toBeVisible();
  await expect(drawer.getByText(title)).toBeHidden();

  // Tomorrow to Wednesday: rescheduled.
  await dragTo(page, await centerOf(main.getByText(title)), await underHeading("Wed, Nov 4", 80));
  await expect(region("Wed, Nov 4").getByLabel("1 task", { exact: true })).toBeVisible();
  await expect(region("Tomorrow").getByLabel("0 tasks", { exact: true })).toBeVisible();

  // Wednesday back into the drawer: off the plan.
  await dragTo(page, await centerOf(main.getByText(title)), await centerOf(drawer));
  await expect(drawer.getByText(title)).toBeVisible();
  await expect(region("Wed, Nov 4").getByLabel("0 tasks", { exact: true })).toBeVisible();

  // From the drawer onto In Progress on Wednesday's board would start it now: it asks first, and Cancel leaves it.
  await page.getByRole("link", { name: "Today", exact: true }).click();
  await main.getByRole("button", { name: "Next day" }).click();
  await main.getByRole("button", { name: "Next day" }).click();
  await expect(main.getByRole("button", { name: "Wed, Nov 4", exact: true })).toBeVisible();
  const confirm = page.getByRole("dialog", { name: "Start now" });
  const timer = page.getByRole("link", { name: `Running timer: ${title}` });
  await dragTo(page, await centerOf(drawer.getByText(title)), await underHeading("In Progress", 120));
  await expect(confirm).toContainText("This board is for wed, nov 4 (future).");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toBeHidden();
  await expect(drawer.getByText(title)).toBeVisible();
  await expect(timer).toBeHidden();

  // Start now: the timer runs, and the task is in progress on today's board.
  await dragTo(page, await centerOf(drawer.getByText(title)), await underHeading("In Progress", 120));
  await confirm.getByRole("button", { name: "Start now" }).click();
  await expect(timer).toBeVisible();
  await expect(drawer.getByText(title)).toBeHidden();
  await main.getByRole("button", { name: "Wed, Nov 4", exact: true }).click();
  await expect(main.getByRole("button", { name: "Today", exact: true })).toBeVisible();
  await expect(region("In Progress").getByText(title)).toBeVisible();

  // Saved, not only shown: after a reload it still runs on today's board.
  await page.reload();
  await expect(region("In Progress").getByLabel("1 task", { exact: true })).toBeVisible();
  await expect(timer).toBeVisible();
});
