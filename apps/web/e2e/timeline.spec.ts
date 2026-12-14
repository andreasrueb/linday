import { expect, test } from "./fixtures";

test("Timeline popover opens Details dialog and navigates days", async ({ page }) => {
  await page.clock.install({ time: new Date(2026, 10, 2, 11, 0) });
  await page.goto("/today");

  await page.getByRole("button", { name: "Timeline" }).click();
  await page.getByRole("button", { name: "Details" }).click();

  const dialog = page.getByRole("dialog", { name: "Today" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Today" })).toBeVisible();

  await dialog.getByRole("button", { name: "Previous day" }).click();
  const yesterdayDialog = page.getByRole("dialog", { name: "Yesterday" });
  await expect(yesterdayDialog.getByRole("button", { name: "Yesterday" })).toBeVisible();

  await yesterdayDialog.getByRole("button", { name: "Next day" }).click();
  await expect(dialog.getByRole("button", { name: "Today" })).toBeVisible();

  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
});
