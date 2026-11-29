import { expect, test } from "./fixtures";

// The rules and the form's logic are tested closer to the cause: the schedule versions in
// `packages/shared/src/schedule.test.ts` and `src/lib/schedule.test.ts`, the form in
// `src/components/WorkScheduleCard.scene.test.ts`, the week's hours in
// `src/pages/PlanningPage.scene.test.ts` and a pause as a break in `src/pages/TodayPage.play.test.ts`.
// This journey proves that what the form saves is kept in the browser's database.
test("the work schedule and a change of hours from a day on are saved, and set today's hours", async ({ page }) => {
  // A Tuesday.
  await page.clock.install({ time: new Date(2026, 10, 24, 9, 0) });
  await page.goto("/settings");
  const main = page.getByRole("main");
  const versions = main.getByRole("list", { name: "Schedule versions" });
  const form = main.getByRole("form", { name: "Work schedule" });
  await expect(versions.getByRole("listitem")).toHaveText([/From the start.*40h a week · Mon to Fri, 8h a day/]);

  // 42 hours with a 45 minute break, from the start.
  await versions.getByRole("button", { name: "Edit" }).click();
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

  // Saved, not only shown: after a reload both versions are there, and today has its 8h24
  // and the break in the forecast.
  await page.reload();
  await expect(versions.getByRole("listitem")).toHaveText([
    /From the start.*42h a week · Mon to Fri, 8h 24m a day · 45m break/,
    /From Mon, Nov 30, 2026.*36h a week · Mon to Thu, 9h a day · 45m break/,
  ]);
  await page.getByRole("link", { name: "Today", exact: true }).click();
  await expect(main.getByText("0m of 8h 24m · done by 18:09")).toBeVisible();
});
