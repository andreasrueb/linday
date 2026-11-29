import { dragTo, expect, test } from "./fixtures";

test("the backlog drawer is searched and sorted, and a task moved while searching lands after the task shown above it", async ({
  page,
}) => {
  await page.goto("/today");
  const drawer = page.getByRole("complementary", { name: "Backlog" });
  await page.getByRole("button", { name: "Backlog", exact: true }).click();

  // Four tasks, in this backlog order; "Beta" sits between the ones the search will show.
  for (const title of ["Alpha one", "Beta", "Alpha two", "Alpha three"]) {
    await drawer.getByRole("button", { name: "Add task" }).click();
    const dialog = page.getByRole("dialog", { name: "New issue" });
    await dialog.getByPlaceholder("Issue title").fill(title);
    await dialog.getByRole("button", { name: "Create issue" }).click();
    await expect(drawer.getByText(title)).toBeVisible();
  }
  const titles = drawer.getByText(/^(Alpha (one|two|three)|Beta)$/);
  await expect(titles).toHaveText(["Alpha one", "Beta", "Alpha two", "Alpha three"]);

  // "/" focuses the search; the count says how much of the backlog is left.
  await page.keyboard.press("/");
  await page.keyboard.type("alpha");
  await expect(titles).toHaveText(["Alpha one", "Alpha two", "Alpha three"]);
  await expect(drawer.getByText("3 of 4")).toBeVisible();

  // Drag "Alpha one" below "Alpha two": one place down among the three shown.
  const box = async (title: string) => (await drawer.getByText(title, { exact: true }).boundingBox())!;
  const one = await box("Alpha one");
  const two = await box("Alpha two");
  await dragTo(
    page,
    { x: one.x + one.width / 2, y: one.y + one.height / 2 },
    { x: two.x + two.width / 2, y: two.y + two.height / 2 + 6 },
  );
  await expect(titles).toHaveText(["Alpha two", "Alpha one", "Alpha three"]);

  // Escape clears the search. In the whole backlog the task is below "Alpha two", not below "Beta".
  await drawer.getByRole("textbox", { name: "Search backlog" }).press("Escape");
  await expect(titles).toHaveText(["Beta", "Alpha two", "Alpha one", "Alpha three"]);

  // Sorted by newest, the order of creation decides, whatever the manual order is.
  const view = drawer.getByRole("button", { name: "View options" });
  await view.click();
  await page.getByRole("button", { name: "Newest" }).click();
  await expect(titles).toHaveText(["Alpha three", "Alpha two", "Beta", "Alpha one"]);

  // A filter nothing passes: the way out stands in place of the tasks.
  await page.getByRole("button", { name: "Up to 1h" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Up to 1h" })).toBeHidden();
  await expect(titles).toHaveCount(0);
  await expect(drawer.getByText("0 of 4")).toBeVisible();
  await drawer.getByRole("button", { name: "Clear filters" }).click();
  await expect(titles).toHaveText(["Alpha three", "Alpha two", "Beta", "Alpha one"]);

  // The move was saved: after a reload the drawer is back in manual order, with the task where it was dropped.
  await page.reload();
  await page.getByRole("button", { name: "Backlog 4", exact: true }).click();
  await expect(titles).toHaveText(["Beta", "Alpha two", "Alpha one", "Alpha three"]);
});
