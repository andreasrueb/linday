import { expect, test } from "./fixtures";

test("a second tab says the data is open in another tab, and opens it once the first tab is closed", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await expect(page.getByRole("main").getByText("No tasks yet.", { exact: false })).toBeVisible();

  // The first tab holds the database's files; the second's worker cannot open them and says so.
  const second = await context.newPage();
  await second.goto("/");
  await expect(second.getByText("Your data could not be loaded.")).toBeVisible();
  await expect(
    second.getByText("Linday may already be open in another tab or window of this browser. Close it, then retry."),
  ).toBeVisible();
  await expect(second.getByText(/^NoModificationAllowedError: /)).toBeVisible();

  await page.close();
  await second.getByRole("button", { name: "Retry" }).click();
  await expect(second.getByRole("main").getByText("No tasks yet.", { exact: false })).toBeVisible();
});
