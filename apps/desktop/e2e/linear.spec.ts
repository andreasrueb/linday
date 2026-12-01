import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fakeLinear, type FakeIssue, KEY, ME, states } from "../../web/e2e/fakeLinear";
import { expect, test } from "./fixtures";

/** Whether any file under `dir` contains `text` as is. */
async function onDisk(dir: string, text: string): Promise<boolean> {
  const needle = Buffer.from(text);
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (entry.isFile() && (await readFile(path.join(entry.parentPath, entry.name))).includes(needle)) return true;
  }
  return false;
}

test("the Linear key is stored encrypted, works after a restart, and the menu bar shows the issue key", async ({
  launchDesktop,
}) => {
  const issues: FakeIssue[] = [
    { id: "i-58", identifier: "ENG-58", title: "Export invoices as CSV", state: states("eng").ready, team: "eng", assignee: ME },
  ];
  const linear = fakeLinear(issues);
  const desktop = await launchDesktop({ beforeWindow: linear.install });
  const page = desktop.window;
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByLabel("Personal API key").fill(KEY);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByText("Connected to Acme as Test User.")).toBeVisible();

  // Quit: the database files hold the connection (the account name), but not
  // the key, neither as typed nor merely encoded.
  await desktop.app.close();
  expect({
    accountName: await onDisk(desktop.userData, "Test User"),
    key: await onDisk(desktop.userData, KEY),
    keyAsBase64: await onDisk(desktop.userData, Buffer.from(KEY).toString("base64")),
  }).toEqual({ accountName: true, key: false, keyAsBase64: false });

  // The stored key still works after a restart: the sync at startup imports the issue.
  const relaunched = await launchDesktop({ beforeWindow: linear.install });
  const window = relaunched.window;
  const main = window.getByRole("main");
  await window.getByRole("button", { name: /^Backlog/ }).click();
  await window.getByRole("link", { name: "Open the backlog list" }).click();
  const row = main.getByText(issues[0]!.title);
  await expect(row).toBeVisible();

  // Working on it: the menu bar shows the issue key, not the long title.
  await row.click({ button: "right" });
  await window.getByRole("menuitem", { name: "Plan for" }).hover();
  await window.getByRole("menuitem", { name: "Today" }).click();
  await window.getByRole("link", { name: "Today", exact: true }).click();
  await main.getByText(issues[0]!.title).click();
  await main.getByRole("button", { name: "Start" }).click();
  await expect.poll(relaunched.trayTitle).toMatch(/^ 0:00:\d\d {2}ENG-58$/);
  expect(linear.mutations).toEqual([]);
});
