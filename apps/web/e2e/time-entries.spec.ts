import { expect, test } from "./fixtures";

test("time on a task's page is added from the palette, corrected and added by hand, and it stays after a reload", async ({ page }) => {
  await page.clock.install({ time: new Date(2026, 10, 2, 12, 0) });
  await page.goto("/backlog");
  const main = page.getByRole("main");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  const input = palette.getByRole("combobox");
  const selected = palette.getByRole("option", { selected: true });

  await page.getByRole("button", { name: "Add task" }).click();
  const dialog = page.getByRole("dialog", { name: "New issue" });
  await dialog.getByPlaceholder("Issue title").fill("Review the offer");
  await dialog.getByRole("button", { name: "Create issue" }).click();
  await main.getByText("Review the offer").click();
  await expect(page).toHaveURL(/\/todo\/[0-9a-f-]+$/);
  await expect(main.getByText("No time entries yet")).toBeVisible();

  // The task's page lists time only once there is some: 45 minutes ending now, from the palette.
  await page.keyboard.press("ControlOrMeta+k");
  await expect(selected).toContainText("Review the offer");
  await page.keyboard.press("Tab");
  await input.fill("add time");
  await page.keyboard.press("Enter");
  await input.fill("45m");
  await expect(selected).toContainText("Add 45m, ending now");
  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();

  // The entry starts a quarter of an hour earlier.
  await main.getByRole("button", { name: "45m (1 entry)" }).click();
  await main.getByRole("button", { name: "Edit entry" }).click();
  await main.getByRole("textbox", { name: "Start" }).fill("11:00");
  await main.getByRole("button", { name: "Save" }).click();
  await expect(main.getByRole("button", { name: "1h (1 entry)" })).toBeVisible();

  // A second entry by hand, before the first.
  await main.getByRole("button", { name: "Add entry" }).click();
  await main.getByRole("textbox", { name: "Start" }).fill("9:00");
  await main.getByRole("textbox", { name: "End" }).fill("9:30");
  await main.getByRole("button", { name: "Add", exact: true }).click();
  await expect(main.getByRole("button", { name: "1h 30m (2 entries)" })).toBeVisible();

  await page.reload();
  await expect(main.getByRole("button", { name: "1h 30m (2 entries)" })).toBeVisible();
});
