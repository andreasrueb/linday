import { expect, test } from "./fixtures";

test("tasks are created, started, paused and planned from the command palette", async ({ page }) => {
  await page.clock.install({ time: new Date(2026, 10, 2, 9, 0) });
  await page.goto("/today");
  const main = page.getByRole("main");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  const input = palette.getByRole("combobox");
  const selected = palette.getByRole("option", { selected: true });

  // C opens it on a new task. ⌘↵ plans it for today, ↵ leaves the next one in the backlog.
  // An empty database: the board shows how to make the first task.
  await expect(main.getByText("No tasks yet.", { exact: false })).toBeVisible();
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

  // "Go to" rows close the palette and open their page.
  await page.keyboard.press("ControlOrMeta+k");
  await input.fill("week");
  await expect(selected).toContainText("Go to Week");
  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();
  await expect(page).toHaveURL(/\/planning$/);
  await expect(page).toHaveTitle("Week · Linday");

  // Saved, not only shown: loaded again, today's board has the time and the search the plan.
  await page.goto("/today");
  await expect(main.getByText("Check the contract")).toBeVisible();
  await expect(main.getByText("30m", { exact: true })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  await input.fill("accountant");
  await expect(selected).toContainText("Tomorrow");
});
