import { existsSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { expect, test } from "./fixtures";

const DAILY = /^linday-\d{4}-\d{2}-\d{2}\.json$/;

test("the app writes today's backup into its data folder, and that file restores the data into a fresh app", async ({
  launchDesktop,
}, testInfo) => {
  const desktop = await launchDesktop();
  const main = desktop.window.getByRole("main");
  const backups = path.join(desktop.userData, "backups");
  const files = () => (existsSync(backups) ? readdirSync(backups) : []);
  await expect(main.getByText("No tasks yet.", { exact: false })).toBeVisible();
  // Written at the start, as there was none for today.
  await expect.poll(files).toEqual([expect.stringMatching(DAILY)]);
  const [today] = files();

  await desktop.window.keyboard.press("c");
  const palette = desktop.window.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill("Kept in the automatic backup");
  await desktop.window.keyboard.press("ControlOrMeta+Enter");
  await expect(palette.getByRole("status")).toHaveText("Planned for today: Kept in the automatic backup");
  await desktop.app.close();

  // A day's backup is written once; without today's file, the next start writes it, now with the task.
  rmSync(path.join(backups, today!));
  const again = await launchDesktop();
  await expect(again.window.getByRole("main").getByText("Kept in the automatic backup")).toBeVisible();
  await expect.poll(files).toEqual([today]);
  await again.window.getByRole("link", { name: "Settings" }).click();
  await again.window.getByRole("main").getByRole("button", { name: "Admin Explorer" }).click();
  await expect(again.window.getByRole("main").getByText(/^Last automatic backup: /)).toBeVisible();
  await again.app.close();

  // A fresh app, with a data directory of its own, restores the file with the usual import.
  const fresh = await launchDesktop({ userData: testInfo.outputPath("fresh-user-data") });
  const freshMain = fresh.window.getByRole("main");
  await expect(freshMain.getByText("No tasks yet.", { exact: false })).toBeVisible();
  await fresh.window.getByRole("link", { name: "Settings" }).click();
  await freshMain.getByRole("button", { name: "Admin Explorer" }).click();
  const chooser = fresh.window.waitForEvent("filechooser");
  await freshMain.getByRole("button", { name: "Choose File" }).click();
  await (await chooser).setFiles(path.join(backups, today!));
  await freshMain.getByRole("button", { name: "Preview Import" }).click();
  await expect(freshMain.getByRole("row", { name: "tasks -0 +1" })).toBeVisible();
  await freshMain.getByRole("button", { name: "Apply Import" }).click();
  await freshMain.getByPlaceholder("Type REPLACE").fill("REPLACE");
  await freshMain.getByRole("button", { name: "Confirm" }).click();
  await expect(freshMain.getByText("Import completed successfully")).toBeVisible();
  await freshMain.getByRole("button", { name: "Reload" }).click();
  await fresh.window.getByRole("link", { name: "Today" }).click();
  await expect(freshMain.getByText("Kept in the automatic backup")).toBeVisible();
});
