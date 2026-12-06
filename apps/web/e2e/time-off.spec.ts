import { expect, test } from "./fixtures";

// The form's rules, the card with and without Everhour, and "Day off" from the balance warning are tested as
// components: TimeOffForm.scene, TimeOffCard.scene, BalanceView.scene and BalanceView.play. This test proves
// the browser's database keeps time off entered in Settings, and that the balance counts it.
test("a public holiday entered for a past weekday raises the balance by that day's hours, also after a reload", async ({
  page,
}) => {
  // A Wednesday; nothing saved, so 8 hours on each weekday.
  await page.clock.install({ time: new Date(2026, 10, 4, 9, 0) });
  await page.goto("/cycles");
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "Balance", exact: true }).click();
  // Counted from Monday: Monday and Tuesday have no time, so 16 hours short.
  await main.getByRole("textbox", { name: "First day" }).fill("2026-11-02");
  await main.getByRole("button", { name: "Start balance" }).click();
  const balance = main.getByLabel("Balance", { exact: true });
  await expect(balance).toHaveText("−16hshort");

  await page.getByRole("link", { name: "Settings" }).click();
  const card = main.getByRole("region", { name: "Time off" });
  await card.getByRole("button", { name: "Add time off" }).click();
  await card.getByLabel("First day").fill("2026-11-02");
  await card.getByLabel("Name").fill("Public holiday");
  await card.getByRole("button", { name: "Save", exact: true }).click();
  const entries = card.getByRole("list", { name: "Entered time off" });
  await expect(entries).toContainText("Mon, Nov 2, 2026Public holidayFull day");

  // Saved, not only shown: after a reload it is listed, and Monday no longer counts as short.
  await page.reload();
  await expect(entries).toContainText("Mon, Nov 2, 2026Public holidayFull day");
  await page.getByRole("link", { name: "Review", exact: true }).click();
  await main.getByRole("button", { name: "Balance", exact: true }).click();
  await expect(balance).toHaveText("−8hshort");
});
