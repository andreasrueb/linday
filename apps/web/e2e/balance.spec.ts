import { expect, test } from "./fixtures";

// The form's rules (a half typed date, the warning, the start saved), the day counted once it is over and the
// screens showing the balance are tested as components: BalanceStartForm.scene, BalanceView.play,
// BalanceChip.scene and WeekBalance.scene. This test proves the browser's database keeps what the UI saved.
test("a balance started and corrected in the UI is still there after a reload", async ({ page }) => {
  // A Monday; nothing saved, so 40 hours over five days.
  await page.clock.install({ time: new Date(2026, 10, 2, 9, 0) });
  await page.goto("/cycles");
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "Balance", exact: true }).click();
  await main.getByText("Start fresh today").click();
  await main.getByRole("button", { name: "Start balance" }).click();
  await expect(main.getByLabel("Balance", { exact: true })).toHaveText("0heven");

  // Two hours agreed with HR.
  await page.getByRole("link", { name: "Settings" }).click();
  await main.getByRole("button", { name: "Add a correction" }).click();
  await main.getByLabel("Hours", { exact: true }).fill("+2h");
  await main.getByLabel("Reason").fill("Agreed with HR");
  await main.getByRole("button", { name: "Save", exact: true }).click();
  const corrections = main.getByRole("list", { name: "Corrections" });
  await expect(corrections).toContainText("Agreed with HR+2h");

  // Saved, not only shown: after a reload the correction is listed and the balance counts it.
  await page.reload();
  await expect(corrections).toContainText("Agreed with HR+2h");
  // The balance above the week leads to it in Review, which opens on the days otherwise.
  await page.getByRole("link", { name: "Week", exact: true }).click();
  await main.getByRole("link", { name: /^Balance/ }).click();
  await expect(main.getByLabel("Balance", { exact: true })).toHaveText("+2hover");
  await expect(page).toHaveURL(/\/cycles$/);
});
