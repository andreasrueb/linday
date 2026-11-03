import { expect, test } from "./fixtures";

test("a task worked on over two days keeps its paused time and is finished the next day", async ({ page }) => {
  const title = "Write the report";
  await page.clock.install({ time: new Date(2026, 10, 2, 9, 0) });

  // Create it and plan it for today from the backlog's context menu.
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

  // Work on it for 30 minutes, then pause.
  await page.goto("/today");
  const main = page.getByRole("main");
  await main.getByText(title).click();
  await main.getByRole("button", { name: "Start" }).click();
  await expect(main.getByText("In Progress", { exact: true })).toBeVisible();
  await page.clock.runFor("30:00");
  await main.getByRole("button", { name: "Pause" }).click();
  await expect(main.getByText("Paused", { exact: true })).toBeVisible();
  await expect(main.getByText("30m", { exact: true })).toBeVisible();

  // The next morning it is back on today's board, still paused.
  await page.clock.runFor("24:00:00");
  await page.goto("/today");
  await expect(main.getByRole("button", { name: "Today", exact: true })).toBeVisible();
  await expect(main.getByText("Carried over")).toBeVisible();
  await expect(main.getByLabel("paused")).toBeVisible();

  // Resume for 15 minutes and finish.
  await main.getByText(title).click();
  await main.getByRole("button", { name: "Resume" }).click();
  await expect(main.getByText("In Progress", { exact: true })).toBeVisible();
  await page.clock.runFor("15:00");
  await main.getByRole("button", { name: "Finish" }).click();
  await expect(main.getByText("Done", { exact: true })).toBeVisible();

  // Saved, not only rendered: after a reload both days keep their time.
  await page.reload();
  await expect(main.getByText("Done", { exact: true })).toBeVisible();
  await expect(main.getByText("15m", { exact: true })).toBeVisible();
  await expect(main.getByText("30m", { exact: true })).toBeVisible();
});
