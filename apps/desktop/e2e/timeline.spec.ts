import { expect, test } from "./fixtures";

test("Timeline Details dialog navigates days and closes in the desktop app", async ({ launchDesktop }) => {
  const desktop = await launchDesktop();
  const page = desktop.window;

  await page.getByRole("button", { name: "Timeline" }).click();
  await page.getByRole("button", { name: "Details" }).click();

  const todayDialog = page.getByRole("dialog", { name: "Today" });
  await expect(todayDialog).toBeVisible();

  await todayDialog.getByRole("button", { name: "Previous day" }).click();
  const yesterdayDialog = page.getByRole("dialog", { name: "Yesterday" });
  await expect(yesterdayDialog.getByRole("button", { name: "Yesterday" })).toBeVisible();

  await yesterdayDialog.getByRole("button", { name: "Next day" }).click();
  await expect(todayDialog.getByRole("button", { name: "Today" })).toBeVisible();

  await todayDialog.getByRole("button", { name: "Done" }).click();
  await expect(todayDialog).toBeHidden();
});
