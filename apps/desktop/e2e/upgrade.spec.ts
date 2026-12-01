import { chmodSync, existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, TESTING_PACKAGED_APP, test, UPGRADE_RENDERER } from "./fixtures";

const BEFORE_UPGRADE = /^linday-before-upgrade-\d{4}-\d{2}-\d{2}-from-(\d{4})\.sqlite$/;

/** The header of an SQLite file: its page size and page count, valid only with the change counter. */
const headerOf = (bytes: Buffer) => ({
  magic: bytes.subarray(0, 16).toString("latin1"),
  pages: bytes.readUInt32BE(28),
  pageSize: bytes.readUInt16BE(16) === 1 ? 65_536 : bytes.readUInt16BE(16),
  validPageCount: bytes.readUInt32BE(92) === bytes.readUInt32BE(24),
});

test("an update saves the whole OPFS database first, and that copy restores into a release with more migrations", async ({
  launchDesktop,
}, testInfo) => {
  test.skip(TESTING_PACKAGED_APP, "a packaged app serves only its own web build");

  // This release: data in the OPFS database.
  const before = await launchDesktop();
  await expect(before.window.getByRole("main").getByText("No tasks yet.", { exact: false })).toBeVisible();
  await before.window.keyboard.press("c");
  const palette = before.window.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill("Kept across the update");
  await before.window.keyboard.press("ControlOrMeta+Enter");
  await expect(palette.getByRole("status")).toHaveText("Planned for today: Kept across the update");
  await before.app.close();

  // The next release opens it: the copy is saved before its migration runs.
  const upgraded = await launchDesktop({ renderer: UPGRADE_RENDERER });
  await expect(upgraded.window.getByRole("main").getByText("Kept across the update")).toBeVisible();
  const backups = path.join(upgraded.userData, "backups");
  const copies = () => (existsSync(backups) ? readdirSync(backups).filter((name) => BEFORE_UPGRADE.test(name)) : []);
  await expect.poll(copies).toHaveLength(1);
  const [copy] = copies();
  expect(BEFORE_UPGRADE.exec(copy!)?.[1]).not.toBe("9999");
  // The worker's export is the whole file: as many bytes as the header's pages.
  const bytes = readFileSync(path.join(backups, copy!));
  const header = headerOf(bytes);
  expect({ ...header, length: bytes.length }).toEqual({
    magic: "SQLite format 3\u0000",
    pages: header.pages,
    pageSize: header.pageSize,
    validPageCount: true,
    length: header.pages * header.pageSize,
  });
  await upgraded.app.close();

  // A fresh app of the next release restores the copy: read in memory, brought
  // to its schema (its migration grows the data), then imported as usual.
  const fresh = await launchDesktop({ renderer: UPGRADE_RENDERER, userData: testInfo.outputPath("fresh-user-data") });
  const main = fresh.window.getByRole("main");
  await expect(main.getByText("No tasks yet.", { exact: false })).toBeVisible();
  await fresh.window.getByRole("link", { name: "Settings" }).click();
  await main.getByRole("button", { name: "Admin Explorer" }).click();
  const chooser = fresh.window.waitForEvent("filechooser");
  await main.getByRole("button", { name: "Choose File" }).click();
  await (await chooser).setFiles(path.join(backups, copy!));
  await main.getByRole("button", { name: "Preview Import" }).click();
  await expect(main.getByRole("row", { name: "tasks -0 +1" })).toBeVisible();
  await main.getByRole("button", { name: "Apply Import" }).click();
  await main.getByPlaceholder("Type REPLACE").fill("REPLACE");
  await main.getByRole("button", { name: "Confirm" }).click();
  await expect(main.getByText("Import completed successfully")).toBeVisible();
  await main.getByRole("button", { name: "Reload" }).click();
  await fresh.window.getByRole("link", { name: "Today" }).click();
  await expect(main.getByText("Kept across the update")).toBeVisible();
});

test("when the copy before an update cannot be saved, the user may update once without it, and the data opens", async ({
  launchDesktop,
}) => {
  test.skip(TESTING_PACKAGED_APP, "a packaged app serves only its own web build");

  // This release: data, and the day's automatic backup.
  const before = await launchDesktop();
  await expect(before.window.getByRole("main").getByText("No tasks yet.", { exact: false })).toBeVisible();
  await before.window.keyboard.press("c");
  const palette = before.window.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill("Kept without a copy");
  await before.window.keyboard.press("ControlOrMeta+Enter");
  await expect(palette.getByRole("status")).toHaveText("Planned for today: Kept without a copy");
  const backups = path.join(before.userData, "backups");
  const daily = () => (existsSync(backups) ? readdirSync(backups).filter((name) => name.endsWith(".json")) : []);
  await expect.poll(daily).toHaveLength(1);
  await before.app.close();

  // The backups folder refuses new files: the copy before the next release's update cannot be saved.
  chmodSync(backups, 0o555);
  try {
    const upgraded = await launchDesktop({ renderer: UPGRADE_RENDERER });
    const screen = upgraded.window.getByRole("alert");
    await expect(screen.getByText("That failed, so nothing was updated.", { exact: false })).toBeVisible();
    await screen.getByRole("button", { name: "Update without a copy" }).click();
    await expect(screen.getByText("your newest daily backup, from", { exact: false })).toBeVisible();
    const confirm = screen.getByRole("button", { name: "Update without a copy" });
    await screen.getByLabel("Type update to confirm").fill("Update");
    await expect(confirm).toBeDisabled();
    await screen.getByLabel("Type update to confirm").fill("update");
    await confirm.click();
    await expect(upgraded.window.getByRole("main").getByText("Kept without a copy")).toBeVisible();
    await upgraded.app.close();

    // Updated: it opens again, and no copy was saved.
    const again = await launchDesktop({ renderer: UPGRADE_RENDERER });
    await expect(again.window.getByRole("main").getByText("Kept without a copy")).toBeVisible();
    expect(readdirSync(backups).filter((name) => BEFORE_UPGRADE.test(name))).toEqual([]);
    await again.app.close();
  } finally {
    chmodSync(backups, 0o755);
  }
});
