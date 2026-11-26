import type { BrowserContext } from "@playwright/test";
import { EVERHOUR_KEY, type FakeTimeOff, fakeEverhour } from "./fakeEverhour";
import { expect, test } from "./fixtures";

test("time off from Everhour takes its hours off the day and shows there; cancelled in Everhour, it is gone after a sync", async ({
  launchDesktop,
}) => {
  const everhour = fakeEverhour([]);
  const halfDayToday: FakeTimeOff = {
    id: 1,
    startDate: "2026-11-24",
    endDate: "2026-11-24",
    kind: "Vacation",
    note: "Vacation",
    period: "half-of-day",
  };
  const tomorrow: FakeTimeOff = {
    id: 2,
    startDate: "2026-11-25",
    endDate: "2026-11-25",
    kind: "Paid leave",
    note: "Moving day",
  };
  // A colleague's sick days are in the same answer and must not show anywhere.
  const colleague: FakeTimeOff = { id: 3, user: 99, startDate: "2026-11-24", endDate: "2026-11-26", kind: "Sick" };
  everhour.setTimeOff([halfDayToday, tomorrow, colleague]);
  const install = async (context: BrowserContext) => {
    // A Tuesday morning, so today and the next days have hours by the default schedule (8h, Mon to Fri).
    await context.clock.install({ time: new Date(2026, 10, 24, 9, 0) });
    await everhour.install(context);
  };

  const desktop = await launchDesktop({ beforeWindow: install });
  const page = desktop.window;
  const main = page.getByRole("main");
  await expect(main.getByText("0m of 8h · done by 17:00")).toBeVisible();
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByLabel("Everhour API key").fill(EVERHOUR_KEY);
  await page.getByRole("button", { name: "Connect Everhour" }).click();
  await expect(page.getByRole("button", { name: "Everhour: 0m today" })).toBeVisible();

  // Today is half a day: four hours, done by one, and the day says why.
  await page.getByRole("link", { name: "Today", exact: true }).click();
  const chip = main.getByRole("button", { name: "Time off: Vacation · half day" });
  await expect(chip).toBeVisible();
  await expect(main.getByText("0m of 4h · done by 13:00")).toBeVisible();
  await chip.click();
  await expect(page.getByRole("dialog")).toContainText("Half day (4h)");
  await expect(page.getByRole("dialog")).toContainText("4h of 8h");
  await expect(page.getByRole("dialog")).toContainText("Everhour");
  await page.keyboard.press("Escape");

  // The week: tomorrow is a day off, and Thursday, when only the colleague is away, is a full day.
  await page.getByRole("link", { name: "Week", exact: true }).click();
  const column = (day: string) => main.getByRole("heading", { name: day, exact: true }).locator("xpath=../../..");
  await expect(column("Today")).toContainText("Vacation · half day");
  await expect(column("Today")).toContainText("4h");
  await expect(column("Tomorrow")).toContainText("Moving day · Paid leave");
  await expect(column("Tomorrow")).toContainText("Day off");
  await expect(column("Thu, Nov 26")).toContainText("8h");
  await expect(main.getByText("Sick")).toHaveCount(0);

  // The half day is cancelled in Everhour: after a sync today has its eight hours again.
  everhour.setTimeOff([tomorrow, colleague]);
  await page.getByRole("button", { name: "Everhour: 0m today" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Sync with Everhour now" }).click();
  await page.keyboard.press("Escape");
  await expect(column("Today")).not.toContainText("Vacation");
  await page.getByRole("link", { name: "Today", exact: true }).click();
  await expect(main.getByText("0m of 8h · done by 17:00")).toBeVisible();
  await expect(main.getByRole("button", { name: /^Time off/ })).toHaveCount(0);

  // Saved, not only shown: after a restart tomorrow is still off and today is not.
  await desktop.app.close();
  const relaunched = await launchDesktop({ beforeWindow: install });
  const window = relaunched.window;
  const again = window.getByRole("main");
  await expect(again.getByText("0m of 8h · done by 17:00")).toBeVisible();
  await window.getByRole("link", { name: "Week", exact: true }).click();
  await expect(
    again.getByRole("heading", { name: "Tomorrow", exact: true }).locator("xpath=../../.."),
  ).toContainText("Moving day · Paid leave");
});
