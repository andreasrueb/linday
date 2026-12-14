import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { BrowserContext } from "@playwright/test";
import { fakeLinear, type FakeIssue, KEY, ME, states } from "../../web/e2e/fakeLinear";
import { EVERHOUR_KEY, fakeEverhour } from "./fakeEverhour";
import { expect, test } from "./fixtures";

/** Whether any file under `dir` contains `text` as is. */
async function onDisk(dir: string, text: string): Promise<boolean> {
  const needle = Buffer.from(text);
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (entry.isFile() && (await readFile(path.join(entry.parentPath, entry.name))).includes(needle)) return true;
  }
  return false;
}

test("Everhour's timer follows linday's and books the run once; the key stays encrypted across a restart", async ({
  launchDesktop,
}) => {
  const issues: FakeIssue[] = [
    {
      id: "i-241",
      identifier: "WEB-241",
      title: "Add a dark mode toggle",
      state: states("web").ready,
      team: "web",
      assignee: ME,
    },
  ];
  const linear = fakeLinear(issues);
  const everhour = fakeEverhour([
    { id: "ev:241", name: "Add a dark mode toggle [WEB-241]" },
    { id: "ev:2410", name: "Something else [WEB-2410]" },
  ]);
  const install = async (context: BrowserContext) => {
    await linear.install(context);
    await everhour.install(context);
  };

  const desktop = await launchDesktop({ beforeWindow: install });
  const page = desktop.window;
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByLabel("Personal API key").fill(KEY);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByText("Connected to Acme as Test User.")).toBeVisible();
  await page.getByLabel("Everhour API key").fill(EVERHOUR_KEY);
  await page.getByRole("button", { name: "Connect Everhour" }).click();
  await expect(page.getByRole("button", { name: "Everhour: 0m today" })).toBeVisible();

  // Quit: the Everhour key is in no database file, neither as typed nor encoded.
  await desktop.app.close();
  expect({
    key: await onDisk(desktop.userData, EVERHOUR_KEY),
    keyAsBase64: await onDisk(desktop.userData, Buffer.from(EVERHOUR_KEY).toString("base64")),
  }).toEqual({ key: false, keyAsBase64: false });

  // After a restart the stored key still works: starting the imported issue
  // starts Everhour's timer on the task with its key, and pausing stops it.
  const relaunched = await launchDesktop({
    beforeWindow: install,
    // The key is revoked at the end; Chromium logs each refused request.
    expectedConsoleErrors: /api\.everhour\.com.*status of 403/,
  });
  const window = relaunched.window;
  const main = window.getByRole("main");
  await window.getByRole("button", { name: /^Backlog/ }).click();
  await window.getByRole("link", { name: "Open the backlog list" }).click();
  const row = main.getByText(issues[0]!.title);
  await row.click({ button: "right" });
  await window.getByRole("menuitem", { name: "Plan for" }).hover();
  await window.getByRole("menuitem", { name: "Today" }).click();
  await window.getByRole("link", { name: "Today", exact: true }).click();
  await main.getByText(issues[0]!.title).click();
  await main.getByRole("button", { name: "Start" }).click();
  await expect.poll(everhour.runningTask).toBe("ev:241");
  await expect(main.getByText("Add a dark mode toggle [WEB-241] (by issue key)")).toBeVisible();
  await main.getByRole("button", { name: "Pause" }).click();
  await expect.poll(everhour.runningTask).toBe(null);

  // Everhour booked the run itself, which the status in the top bar shows; linday sends nothing on top.
  await window.getByRole("link", { name: "Settings" }).click();
  await window.getByRole("region", { name: "Everhour" }).getByRole("button", { name: "Sync now" }).click();
  await expect(window.getByRole("button", { name: "Everhour: 1m today" })).toBeVisible();
  const today = everhour.writes[0]?.call === "start" ? everhour.writes[0].day : "";
  expect({ writes: everhour.writes, timesheet: everhour.timesheet() }).toEqual({
    writes: [{ call: "start", task: "ev:241", day: today }, { call: "stop" }],
    timesheet: [{ task: "ev:241", date: today, seconds: 60 }],
  });
  expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);

  // A revoked key (Everhour answers 403) shows next to the navigation, on every page, saying what to do.
  everhour.revoke();
  await window.getByRole("region", { name: "Everhour" }).getByRole("button", { name: "Sync now" }).click();
  await window.getByRole("link", { name: "Today", exact: true }).click();
  await expect(
    window.getByRole("button", {
      name: "Everhour: Everhour denied access (403). If your API key was changed or revoked, disconnect and connect with the new one; otherwise your Everhour role does not allow this.",
    }),
  ).toBeVisible();
});

test("time on a task without an Everhour task waits in the status area until one is chosen there, and is booked once", async ({
  launchDesktop,
}) => {
  const everhour = fakeEverhour([{ id: "ev:ops7", name: "Standup [OPS-7]" }]);
  const install = (context: BrowserContext) => everhour.install(context);
  const title = "Prepare the standup";

  const desktop = await launchDesktop({ beforeWindow: install });
  const page = desktop.window;
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByLabel("Everhour API key").fill(EVERHOUR_KEY);
  await page.getByRole("button", { name: "Connect Everhour" }).click();
  await expect(page.getByRole("button", { name: "Everhour: 0m today" })).toBeVisible();

  // A task of linday's own, which no Everhour task matches, worked on for a moment.
  const main = page.getByRole("main");
  await page.getByRole("button", { name: /^Backlog/ }).click();
  await page.getByRole("link", { name: "Open the backlog list" }).click();
  await page.getByRole("button", { name: "Add task" }).click();
  const dialog = page.getByRole("dialog", { name: "New task" });
  await dialog.getByPlaceholder("Task title").fill(title);
  await dialog.getByRole("button", { name: "Create task" }).click();
  await expect(dialog).toBeHidden();
  await main.getByText(title).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Plan for" }).hover();
  await page.getByRole("menuitem", { name: "Today" }).click();
  await page.getByRole("link", { name: "Today", exact: true }).click();
  await main.getByText(title).click();
  await main.getByRole("button", { name: "Start" }).click();

  // Already while it runs, the status says that this time goes nowhere.
  const needsYou = page.getByRole("button", { name: "Everhour: 1 to check" });
  await expect(needsYou).toBeVisible();
  await main.getByRole("button", { name: "Pause" }).click();
  await expect(main.getByText("Paused", { exact: true })).toBeVisible();
  await expect(needsYou).toBeVisible();
  expect(everhour.writes).toEqual([]);

  // Chosen in the status area, the time is sent, and the status counts it.
  await needsYou.click();
  const panel = page.getByRole("dialog");
  await expect(panel.getByText("on 1 day, no Everhour task yet.")).toBeVisible();
  await panel.getByRole("button", { name: "Choose task" }).click();
  await panel.getByLabel("Search Everhour tasks").fill("Standup");
  await panel.getByRole("button", { name: "Search" }).click();
  await panel.getByRole("button", { name: "Standup [OPS-7]" }).click();
  await expect(page.getByRole("button", { name: "Everhour: 1m today" })).toBeVisible();
  await expect(panel.getByText("Needs you")).toBeHidden();
  const booked = [{ call: "add", task: "ev:ops7", seconds: 60 }];
  expect(everhour.writes).toEqual(booked);

  // After a restart the status still counts it, and nothing is sent again.
  await desktop.app.close();
  const relaunched = await launchDesktop({ beforeWindow: install });
  await expect(relaunched.window.getByRole("button", { name: "Everhour: 1m today" })).toBeVisible();
  await relaunched.window.getByRole("button", { name: "Everhour: 1m today" }).click();
  await relaunched.window.getByRole("dialog").getByRole("button", { name: "Sync with Everhour now" }).click();
  await expect(relaunched.window.getByRole("dialog").getByText(/^Synced \d\d:\d\d$/)).toBeVisible();
  expect({ writes: everhour.writes, timesheet: everhour.timesheet() }).toEqual({
    writes: booked,
    timesheet: [{ task: "ev:ops7", date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), seconds: 60 }],
  });
});

test("time tracked while Everhour was disconnected is sent once the same account connects again, and stays sent after a restart", async ({
  launchDesktop,
}) => {
  const everhour = fakeEverhour([{ id: "ev:ops7", name: "Standup [OPS-7]" }]);
  const install = (context: BrowserContext) => everhour.install(context);
  const title = "Prepare the standup";

  const desktop = await launchDesktop({ beforeWindow: install });
  const page = desktop.window;
  const settings = page.getByRole("region", { name: "Everhour" });
  const connect = async () => {
    await page.getByRole("link", { name: "Settings" }).click();
    await page.getByLabel("Everhour API key").fill(EVERHOUR_KEY);
    await page.getByRole("button", { name: "Connect Everhour" }).click();
  };
  await connect();
  await expect(page.getByRole("button", { name: "Everhour: 0m today" })).toBeVisible();
  await settings.getByRole("button", { name: "Disconnect" }).click();
  await page
    .getByRole("alertdialog", { name: "Disconnect Everhour?" })
    .getByRole("button", { name: "Disconnect" })
    .click();
  await expect(page.getByLabel("Everhour API key")).toBeVisible();

  // Worked on today while disconnected: a day that had nothing in Everhour yet.
  const main = page.getByRole("main");
  await page.getByRole("button", { name: /^Backlog/ }).click();
  await page.getByRole("link", { name: "Open the backlog list" }).click();
  await page.getByRole("button", { name: "Add task" }).click();
  const dialog = page.getByRole("dialog", { name: "New task" });
  await dialog.getByPlaceholder("Task title").fill(title);
  await dialog.getByRole("button", { name: "Create task" }).click();
  await expect(dialog).toBeHidden();
  await main.getByText(title).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Plan for" }).hover();
  await page.getByRole("menuitem", { name: "Today" }).click();
  await page.getByRole("link", { name: "Today", exact: true }).click();
  await main.getByText(title).click();
  await main.getByRole("button", { name: "Start" }).click();
  await main.getByRole("button", { name: "Pause" }).click();
  await expect(main.getByText("Paused", { exact: true })).toBeVisible();

  // Connected again, that time waits to be sent, not counted as in Everhour already.
  await connect();
  const needsYou = page.getByRole("button", { name: "Everhour: 1 to check" });
  await expect(needsYou).toBeVisible();
  await needsYou.click();
  const panel = page.getByRole("dialog");
  await panel.getByRole("button", { name: "Choose task" }).click();
  await panel.getByLabel("Search Everhour tasks").fill("Standup");
  await panel.getByRole("button", { name: "Search" }).click();
  await panel.getByRole("button", { name: "Standup [OPS-7]" }).click();
  await expect(page.getByRole("button", { name: "Everhour: 1m today" })).toBeVisible();
  const booked = [{ call: "add", task: "ev:ops7", seconds: 60 }];
  expect(everhour.writes).toEqual(booked);

  // After a restart nothing is sent again.
  await desktop.app.close();
  const relaunched = await launchDesktop({ beforeWindow: install });
  const status = relaunched.window.getByRole("button", { name: "Everhour: 1m today" });
  await expect(status).toBeVisible();
  await status.click();
  await relaunched.window.getByRole("dialog").getByRole("button", { name: "Sync with Everhour now" }).click();
  await expect(relaunched.window.getByRole("dialog").getByText(/^Synced \d\d:\d\d$/)).toBeVisible();
  expect(everhour.writes).toEqual(booked);
});
