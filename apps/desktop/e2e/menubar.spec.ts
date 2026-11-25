import { expect, test } from "./fixtures";

test("the menu bar shows the running timer, pauses and continues it, also while the window is closed", async ({ launchDesktop }) => {
  const title = "Write the report";
  const desktop = await launchDesktop();
  const page = desktop.window;
  const main = page.getByRole("main");

  // Create a task, plan it for today and start its timer.
  await page.getByRole("button", { name: /^Backlog/ }).click();
  await page.getByRole("link", { name: "Open the backlog list" }).click();
  await page.getByRole("button", { name: "Add task" }).click();
  const dialog = page.getByRole("dialog", { name: "New issue" });
  await dialog.getByPlaceholder("Issue title").fill(title);
  await dialog.getByRole("button", { name: "Create issue" }).click();
  await expect(dialog).toBeHidden();
  const row = main.getByText(title);
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Plan for" }).hover();
  await page.getByRole("menuitem", { name: "Today" }).click();
  await expect(row).toBeHidden();

  expect(await desktop.trayTitle()).toBe("");
  await page.getByRole("link", { name: "Today", exact: true }).click();
  await main.getByText(title).click();
  await main.getByRole("button", { name: "Start" }).click();
  await expect(main.getByText("In Progress", { exact: true })).toBeVisible();
  await expect.poll(desktop.trayTitle).toMatch(/^ 0:00:\d\d {2}Write the report$/);

  // Pausing from the menu bar offers the task again there; continuing starts its timer.
  await desktop.clickTray("pause");
  await expect.poll(desktop.trayTitle).toBe("");
  await expect(page.getByRole("button", { name: "Continue Write the report" })).toBeVisible();
  await desktop.clickTray("continue");
  await expect.poll(desktop.trayTitle).toMatch(/^ 0:00:\d\d {2}Write the report$/);
  await expect(page.getByRole("button", { name: "Continue Write the report" })).toBeHidden();

  // Closing the window hides it; the app keeps running in the menu bar.
  const isVisible = () => desktop.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isVisible());
  await desktop.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
  await expect.poll(isVisible).toBe(false);

  await desktop.clickTray("pause");
  await expect.poll(desktop.trayTitle).toBe("");
  await desktop.clickTray("open");
  await expect.poll(isVisible).toBe(true);
  await expect(main.getByText("Paused", { exact: true })).toBeVisible();

  // Saved, not only shown: after quitting and launching again it is still paused.
  await desktop.app.close();
  const relaunched = await launchDesktop();
  await expect(relaunched.window.getByRole("main").getByLabel("paused")).toBeVisible();
  expect(await relaunched.trayTitle()).toBe("");
});
