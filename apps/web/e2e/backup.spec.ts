import { expect, test } from "./fixtures";

test("a backup replaces what was added since, after a preview and typing REPLACE", async ({ page }) => {
  const main = page.getByRole("main");
  const addTask = async (title: string) => {
    await page.goto("/backlog");
    await page.getByRole("button", { name: "Add task" }).click();
    const dialog = page.getByRole("dialog", { name: "New issue" });
    await dialog.getByPlaceholder("Issue title").fill(title);
    await dialog.getByRole("button", { name: "Create issue" }).click();
    await expect(main.getByText(title)).toBeVisible();
  };

  await addTask("Kept in the backup");
  await page.goto("/settings");
  await main.getByRole("button", { name: "Admin Explorer" }).click();
  const download = page.waitForEvent("download");
  await main.getByRole("button", { name: "Export JSON" }).click();
  const backup = await (await download).path();
  await expect(main.getByText(/^Exported at/)).toBeVisible();

  await addTask("Added after the backup");
  await page.goto("/settings");
  await main.getByRole("button", { name: "Admin Explorer" }).click();
  const chooseBackup = async () => {
    const chooser = page.waitForEvent("filechooser");
    await main.getByRole("button", { name: "Choose File" }).click();
    await (await chooser).setFiles(backup);
    await main.getByRole("button", { name: "Preview Import" }).click();
    await expect(main.getByRole("row", { name: "tasks -2 +1" })).toBeVisible();
  };
  await chooseBackup();
  // Cancelled, the same file can be chosen again.
  await main.getByRole("button", { name: "Cancel" }).click();
  await chooseBackup();

  await main.getByRole("button", { name: "Apply Import" }).click();
  const confirm = main.getByRole("button", { name: "Confirm" });
  await main.getByPlaceholder("Type REPLACE").fill("replace");
  await expect(confirm).toBeDisabled();
  await main.getByPlaceholder("Type REPLACE").fill("REPLACE");
  await confirm.click();
  await expect(main.getByText("Import completed successfully")).toBeVisible();

  await page.goto("/backlog");
  await expect(main.getByText("Kept in the backup")).toBeVisible();
  await expect(main.getByText("Added after the backup")).toBeHidden();
});
