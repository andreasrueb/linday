import { expect, test } from "./fixtures";

test("the balance starts on a chosen day, counts a day once it is over, and moves with a correction", async ({ page }) => {
  // A Monday; nothing saved, so 40 hours over five days.
  await page.clock.install({ time: new Date(2026, 10, 2, 9, 0) });
  await page.goto("/cycles");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: "Start your balance" })).toBeVisible();

  // Typing a date leaves the field empty or half done on the way: nothing breaks, and nothing is saved.
  const firstDay = main.getByLabel("First day", { exact: true });
  await firstDay.fill("");
  await main.getByRole("button", { name: "Start balance" }).click();
  await expect(main.getByRole("alert")).toHaveText("Enter the first day as a full date.");
  await firstDay.click();
  await page.keyboard.type("0002");

  // A first day before linday knows any time: those days would count as missed.
  await firstDay.fill("2026-10-26");
  await expect(main.getByRole("alert")).toContainText("The 5 working days before would count as −40h short.");

  await main.getByText("Start fresh today").click();
  await expect(main.getByRole("alert")).toBeHidden();
  await main.getByRole("button", { name: "Start balance" }).click();
  await expect(main.getByLabel("Balance", { exact: true })).toHaveText("0heven");

  // Tuesday: Monday is over without any time, a whole day short, and pointed out.
  await page.clock.runFor("24:00:00");
  await page.reload();
  await expect(main.getByLabel("Balance", { exact: true })).toHaveText("−8hshort");
  const missing = main.getByRole("list", { name: "Days without time" });
  await expect(missing.getByRole("listitem")).toHaveText([/Yesterday counts as −8h/]);
  await missing.getByRole("button", { name: "It's right" }).click();
  await expect(missing).toBeHidden();
  await expect(main.getByLabel("Balance", { exact: true })).toHaveText("−8hshort");

  // Two hours agreed with HR.
  await page.getByRole("link", { name: "Settings" }).click();
  await main.getByRole("button", { name: "Add a correction" }).click();
  await main.getByLabel("Hours", { exact: true }).fill("+2h");
  await main.getByLabel("Reason").fill("Agreed with HR");
  await main.getByRole("button", { name: "Save", exact: true }).click();
  await expect(main.getByRole("list", { name: "Corrections" })).toContainText("Agreed with HR+2h");

  // Saved, not only shown: after a reload Today, Week and Review agree.
  await page.reload();
  await page.getByRole("link", { name: "Today", exact: true }).click();
  await expect(main.getByRole("button", { name: "Balance −6h" })).toBeVisible();
  await page.getByRole("link", { name: "Week", exact: true }).click();
  await expect(main.getByRole("link", { name: "Balance −6h" })).toBeVisible();
  await page.getByRole("link", { name: "Review", exact: true }).click();
  await expect(main.getByLabel("Balance", { exact: true })).toHaveText("−6hshort");
});
