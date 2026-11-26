import { expect, test } from "./fixtures";

test("the work schedule sets each day's hours, and a change of hours starts on its day", async ({ page }) => {
  // A Tuesday.
  await page.clock.install({ time: new Date(2026, 10, 24, 9, 0) });
  await page.goto("/today");
  const main = page.getByRole("main");
  // Nothing saved yet: 40 hours over five days.
  await expect(main.getByText("0m of 8h · done by 17:00")).toBeVisible();

  await page.getByRole("link", { name: "Settings" }).click();
  const versions = main.getByRole("list", { name: "Schedule versions" });
  const form = main.getByRole("form", { name: "Work schedule" });
  await expect(versions.getByRole("listitem")).toHaveText([/From the start.*40h a week · Mon to Fri, 8h a day/]);

  // Hours that cannot be are refused and nothing is saved.
  await versions.getByRole("button", { name: "Edit" }).click();
  await form.getByLabel("Hours a week").fill("many");
  await form.getByRole("button", { name: "Save schedule" }).click();
  await expect(form.getByRole("alert")).toHaveText("Type the hours a week, e.g. 42 or 42:30.");
  await expect(versions.getByRole("listitem")).toHaveText([/40h a week/]);

  // 42 hours with a 45 minute break, from the start.
  await form.getByLabel("Hours a week").fill("42");
  await form.getByLabel("Usual break a day").fill("45m");
  await form.getByRole("button", { name: "Save schedule" }).click();
  await expect(form).toBeHidden();
  await expect(versions.getByRole("listitem")).toHaveText([/42h a week · Mon to Fri, 8h 24m a day · 45m break/]);

  // From next Monday: 36 hours over four days.
  await main.getByRole("button", { name: "Change from a day on" }).click();
  await expect(form.getByLabel("Starts on")).toHaveValue("2026-11-30");
  await form.getByLabel("Hours a week").fill("36");
  await form.getByRole("button", { name: "Fri", exact: true }).click();
  await form.getByRole("button", { name: "Save schedule" }).click();
  await expect(form).toBeHidden();
  await expect(versions.getByRole("listitem")).toHaveText([
    /From the start.*42h a week/,
    /From Mon, Nov 30, 2026.*36h a week · Mon to Thu, 9h a day · 45m break/,
  ]);

  // Saved, not only shown: after a reload today has its 8h24 and the break in the forecast,
  // and the week view has the old hours until Friday and the new ones from Monday.
  await page.reload();
  await page.getByRole("link", { name: "Today", exact: true }).click();
  await expect(main.getByText("0m of 8h 24m · done by 18:09")).toBeVisible();
  await page.getByRole("link", { name: "Week", exact: true }).click();
  const hours = (day: string) => main.getByRole("heading", { name: day, exact: true }).locator("xpath=../..");
  await expect(hours("Fri, Nov 27")).toContainText("8h 24m");
  await expect(hours("Sat, Nov 28")).toContainText("No hours");
  await expect(hours("Mon, Nov 30")).toContainText("9h");
  await expect(hours("Thu, Dec 3")).toContainText("9h");
});

test("a pause is a break: it shortens what is left of the usual break, and the task is offered again for an hour", async ({
  page,
}) => {
  // Before the day starts.
  await page.clock.install({ time: new Date(2026, 10, 24, 7, 0) });
  await page.goto("/settings");
  const main = page.getByRole("main");
  const versions = main.getByRole("list", { name: "Schedule versions" });
  const form = main.getByRole("form", { name: "Work schedule" });
  const palette = page.getByRole("dialog", { name: "Command palette" });
  const timer = page.getByRole("link", { name: "Running timer: Check the contract" });
  const resume = page.getByRole("button", { name: "Continue Check the contract" });

  // A break cannot start before the day does.
  await versions.getByRole("button", { name: "Edit" }).click();
  await form.getByLabel("Hours a week").fill("42");
  await form.getByLabel("Usual start").fill("08:00");
  await form.getByLabel("Usual break a day").fill("45m");
  await form.getByLabel("Break starts at").fill("07:30");
  await form.getByRole("button", { name: "Save schedule" }).click();
  await expect(form.getByRole("alert")).toHaveText("The break starts before the day does.");
  await form.getByLabel("Break starts at").fill("12:00");
  await form.getByRole("button", { name: "Save schedule" }).click();
  await expect(versions.getByRole("listitem")).toHaveText([
    /42h a week · Mon to Fri, 8h 24m a day · from 08:00 · 45m break at 12:00/,
  ]);

  // At 07:00 with nothing tracked, the hours are counted from 08:00: 8h24 and 45 minutes later.
  await page.getByRole("link", { name: "Today", exact: true }).click();
  await expect(main.getByText("0m of 8h 24m · done by 17:09")).toBeVisible();

  // Work from 08:00 and pause at 08:30: the timer stops and the task is offered again.
  await page.clock.fastForward("01:00:00");
  await page.keyboard.press("c");
  await palette.getByRole("combobox").fill("Check the contract");
  await page.keyboard.press("ControlOrMeta+Shift+Enter");
  await expect(timer).toBeVisible();
  await page.clock.runFor("30:00");
  await page.getByRole("button", { name: "Pause timer" }).click();
  await expect(timer).toBeHidden();
  await expect(resume).toBeVisible();

  // Continued after 15 minutes: they count as a break, so 30 of the usual 45 minutes are left
  // and the day still ends at 17:09.
  await page.clock.runFor("15:00");
  await expect(resume).toContainText("paused 15m");
  await resume.click();
  await expect(timer).toBeVisible();
  await expect(resume).toBeHidden();
  await expect(main.getByText("30m of 8h 24m · 15m break · done by 17:09")).toBeVisible();

  // Saved, not only shown: after a reload the review has the day from 08:00 to 17:09 with its
  // break at 12:00, and the pause that was taken.
  await page.clock.runFor("10:00");
  await page.reload();
  await expect(timer).toBeVisible();
  await expect(main.getByText("40m of 8h 24m · 15m break · done by 17:09")).toBeVisible();
  await page.getByRole("link", { name: "Review", exact: true }).click();
  await page.getByRole("button", { name: "Days", exact: true }).click();
  await expect(
    main.getByRole("img", { name: "Tracked time against 8h 24m, 08:00 to 17:09, break 12:00 to 12:45" }),
  ).toBeVisible();
  await expect(main.getByText("Breaks", { exact: true }).locator("xpath=..")).toContainText("15m");

  // An hour after a pause the task is no longer offered.
  await page.getByRole("button", { name: "Pause timer" }).click();
  await expect(resume).toBeVisible();
  await page.clock.fastForward("59:00");
  await page.clock.runFor(2000);
  await expect(resume).toBeVisible();
  await page.clock.fastForward("01:00");
  await page.clock.runFor(2000);
  await expect(resume).toBeHidden();
});

test("a change of contract starts today and keeps the days before; deleting what they follow asks first", async ({
  page,
}) => {
  // A Tuesday.
  await page.clock.install({ time: new Date(2026, 10, 24, 9, 0) });
  await page.goto("/settings");
  const main = page.getByRole("main");
  const versions = main.getByRole("list", { name: "Schedule versions" });
  const form = main.getByRole("form", { name: "Work schedule" });
  const confirm = versions.getByRole("alertdialog", { name: "Delete this version?" });

  // The first schedule is saved from the start: 42 hours.
  await versions.getByRole("button", { name: "Edit" }).click();
  await form.getByLabel("Hours a week").fill("42");
  await form.getByRole("button", { name: "Save schedule" }).click();
  await expect(versions.getByRole("listitem")).toHaveText([/42h a week · Mon to Fri, 8h 24m a day/]);

  // Down to 80%, typed into the version in force: the hours follow, and the change starts today.
  await versions.getByRole("button", { name: "Edit" }).click();
  await expect(form.getByText("Today", { exact: true })).toBeVisible();
  await form.getByLabel("Workload %").fill("80");
  await expect(form.getByLabel("Hours a week")).toHaveValue("33h 36m");
  await expect(form.getByLabel("Of a full-time week")).toHaveValue("42h");
  await expect(form).toContainText("The change starts today; earlier days keep their target.");
  await form.getByRole("button", { name: "Save schedule" }).click();
  await expect(form).toBeHidden();
  await expect(versions.getByRole("listitem")).toHaveText([
    /From the start.*42h a week · Mon to Fri, 8h 24m a day/,
    /From Tue, Nov 24, 2026.*33h 36m a week \(80% of 42h\) · Mon to Fri, about 6h 43m a day/,
  ]);

  // Deleting the version the past days follow asks first and says what would change; keeping it changes nothing.
  await versions.getByRole("button", { name: "Delete the version from the start" }).click();
  await expect(confirm).toContainText("every day up to Mon, Nov 23, 2026 would follow 33h 36m a week (80% of 42h)");
  await confirm.getByRole("button", { name: "Keep" }).click();
  await expect(confirm).toBeHidden();
  await expect(versions.getByRole("listitem")).toHaveCount(2);

  // Saved, not only shown: loaded again, yesterday still has its 8h24 and today the shorter day.
  await page.goto("/today/2026-11-23");
  await expect(main.getByText("0m of 8h 24m")).toBeVisible();
  await page.goto("/today");
  await expect(main.getByText("0m of 6h 43m · done by 15:43")).toBeVisible();

  // Deleted after all, the 80% covers every day.
  await page.getByRole("link", { name: "Settings" }).click();
  await versions.getByRole("button", { name: "Delete the version from the start" }).click();
  await confirm.getByRole("button", { name: "Delete version" }).click();
  await expect(versions.getByRole("listitem")).toHaveText([/From the start.*33h 36m a week \(80% of 42h\)/]);
  await page.goto("/today/2026-11-23");
  await expect(main.getByText("0m of 6h 44m")).toBeVisible();
});
