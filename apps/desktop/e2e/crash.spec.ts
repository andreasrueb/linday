import { expect, test } from "./fixtures";

test("after the window's page crashes it comes back with the timer, and the menu bar forgets a page that keeps crashing", async ({
  launchDesktop,
}) => {
  const desktop = await launchDesktop();
  const page = desktop.window;
  const palette = page.getByRole("dialog", { name: "Command palette" });
  const input = palette.getByRole("combobox");
  const runningLink = page.getByRole("link", { name: "Running timer: Write the report" });
  const crash = () =>
    desktop.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.forcefullyCrashRenderer());
  const isCrashed = () => desktop.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.isCrashed());
  const rendererPid = () =>
    desktop.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.getOSProcessId());
  /** Whether the page runs again, in a renderer other than `before`. */
  const loadedAgain = (before: number) => async () => !(await isCrashed()) && (await rendererPid()) !== before;

  // Plan a task for today and start its timer from the palette.
  // An empty database: the board shows how to make the first task.
  await expect(page.getByRole("main").getByText("No tasks yet.", { exact: false })).toBeVisible();
  await page.keyboard.press("c");
  await input.fill("Write the report");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(palette.getByRole("status")).toHaveText("Planned for today: Write the report");
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+k");
  await input.fill("report");
  // Enter starts the timer of the row found; before the search answers there is none.
  await expect(palette.getByRole("option", { selected: true })).toContainText("Write the report");
  await page.keyboard.press("Enter");
  await expect(runningLink).toBeVisible();
  await expect.poll(desktop.trayTitle).toMatch(/^ 0:00:\d\d {2}Write the report$/);

  // Playwright's page stays crashed even once the window loads again, so from
  // here on the main process is asked. Three crashes in a row: each time the
  // page loads again, opens the saved data and reports the timer anew, which
  // is the menu bar's only source.
  for (let i = 0; i < 3; i++) {
    const before = await rendererPid();
    await crash();
    await expect.poll(loadedAgain(before)).toBe(true);
    await expect.poll(desktop.trayTitle).toMatch(/^ 0:0\d:\d\d {2}Write the report$/);
  }

  // A fourth within the minute: the page stays down, and the menu bar no
  // longer counts a timer it cannot pause.
  const before = await rendererPid();
  await crash();
  await expect.poll(desktop.trayTitle).toBe("");
  // Read once the menu bar was cleared: a reload would have begun by then.
  expect(await isCrashed()).toBe(true);

  // Opening the window from the menu bar loads it again; the timer still runs.
  await desktop.clickTray("open");
  await expect.poll(loadedAgain(before)).toBe(true);
  await expect.poll(desktop.trayTitle).toMatch(/^ 0:0\d:\d\d {2}Write the report$/);
});
