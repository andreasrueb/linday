import { expect, test } from "./fixtures";

test("a task created in the backlog is saved and opens its detail page", async ({ page }) => {
  const title = "Write the first e2e test";

  await page.goto("/backlog");
  await page.getByRole("button", { name: "Add task" }).click();

  const dialog = page.getByRole("dialog", { name: "New issue" });
  const titleInput = dialog.getByPlaceholder("Issue title");
  const create = dialog.getByRole("button", { name: "Create issue" });

  // A title of only spaces creates nothing, neither by button nor by ⌘↵,
  // which would close the dialog and clear the input.
  await titleInput.fill("   ");
  await expect(create).toBeDisabled();
  await titleInput.press("Meta+Enter");
  await expect(titleInput).toHaveValue("   ");

  await titleInput.fill(title);
  await create.click();
  await expect(dialog).toBeHidden();

  // The list refreshes once the write has finished.
  const row = page.getByRole("main").getByText(title);
  await expect(row).toBeVisible();

  // The database lives in the browser (sql.js persisted to IndexedDB), so the
  // task surviving a reload shows it was saved, not just rendered. The sidebar
  // count shows it is the only one.
  await page.reload();
  await expect(row).toBeVisible();
  await expect(page.getByRole("link", { name: "Backlog 1", exact: true })).toBeVisible();

  await row.click();
  await expect(page).toHaveURL(/\/todo\/[0-9a-f-]+$/);
  await expect(page.getByPlaceholder("Task title...")).toHaveValue(title);
});
