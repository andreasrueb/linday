import { expect, test } from "./fixtures";

test("tasks are created, started, paused and planned from the command palette", async ({ page }) => {
  await page.clock.install({ time: new Date(2026, 10, 2, 9, 0) });
  await page.goto("/today");
  const main = page.getByRole("main");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  const input = palette.getByRole("combobox");
  const selected = palette.getByRole("option", { selected: true });

  // C opens it on a new task. ⌘↵ plans it for today, ↵ leaves the next one in the backlog.
  await expect(main.getByRole("heading", { name: "Todo", exact: true })).toBeVisible();
  await page.keyboard.press("c");
  await input.fill("Check the contract");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(palette.getByRole("status")).toHaveText("Planned for today: Check the contract");
  await input.fill("Call the accountant");
  await page.keyboard.press("Enter");
  await expect(palette.getByRole("status")).toHaveText("Added to the backlog: Call the accountant");
  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();
  await expect(main.getByText("Check the contract")).toBeVisible();
  await expect(main.getByText("Call the accountant")).toBeHidden();

  // ⌘K, a few letters, ↵: the timer runs.
  await page.keyboard.press("ControlOrMeta+k");
  await input.fill("contr");
  await expect(selected).toContainText("Check the contract");
  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();
  await expect(page.getByRole("link", { name: "Running timer: Check the contract" })).toBeVisible();

  // Opened again, the running timer is first: ↵ pauses it.
  await page.clock.runFor("30:00");
  await page.keyboard.press("ControlOrMeta+k");
  await expect(selected).toContainText("Pause timer");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("link", { name: /Running timer/ })).toBeHidden();
  await expect(main.getByLabel("paused")).toBeVisible();

  // Tab opens a task's actions; a typed day plans it.
  await page.keyboard.press("ControlOrMeta+k");
  await input.fill("accountant");
  await expect(selected).toContainText("Call the accountant");
  await page.keyboard.press("Tab");
  await input.fill("plan");
  await expect(selected).toContainText("Plan for");
  await page.keyboard.press("Enter");
  await input.fill("tom");
  await expect(selected).toContainText("Tomorrow");
  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();

  // Saved, not only shown: after a reload the time is on the board and the plan in the search.
  await page.reload();
  await expect(main.getByText("Check the contract")).toBeVisible();
  await expect(main.getByText("30m", { exact: true })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  await input.fill("accountant");
  await expect(selected).toContainText("Tomorrow");
});

test("deleting from the palette takes a second Enter, and C typed into a field opens nothing", async ({ page }) => {
  await page.clock.install({ time: new Date(2026, 10, 2, 9, 0) });
  await page.goto("/backlog");
  const main = page.getByRole("main");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  const input = palette.getByRole("combobox");
  const selected = palette.getByRole("option", { selected: true });

  // The title has a "c": typed into the dialog's field, it must not open the palette.
  await page.getByRole("button", { name: "Add task" }).click();
  const dialog = page.getByRole("dialog", { name: "New issue" });
  await dialog.getByPlaceholder("Issue title").pressSequentially("Cancel the contract");
  await expect(palette).toBeHidden();
  await dialog.getByRole("button", { name: "Create issue" }).click();
  await expect(main.getByText("Cancel the contract")).toBeVisible();

  await page.keyboard.press("ControlOrMeta+k");
  await input.fill("cancel");
  await expect(selected).toContainText("Cancel the contract");
  await page.keyboard.press("Tab");
  await input.fill("delete");
  await expect(selected).toContainText("Delete task");
  await page.keyboard.press("Enter");
  // Once is not enough. (The open palette hides the page from role queries.)
  await expect(palette.getByText("Press again to delete for good")).toBeVisible();
  await expect(page.locator("main").getByText("Cancel the contract")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();
  await expect(main.getByText("Cancel the contract")).toBeHidden();

  await page.reload();
  await expect(main.getByRole("button", { name: "Add task" })).toBeVisible();
  await expect(main.getByText("Cancel the contract")).toBeHidden();
});
