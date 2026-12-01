import { expect, test } from "./fixtures";

test("an empty app says how to start, and the first task made with its button is on today's board after a reload", async ({
  page,
}) => {
  await page.goto("/");
  const main = page.getByRole("main");
  const intro = main.getByText("No tasks yet.", { exact: false });
  await expect(intro).toBeVisible();

  // Reached by keyboard as well as by pointer.
  const newTask = main.getByRole("button", { name: "New task" });
  await newTask.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "New task" });
  await dialog.getByPlaceholder("Task title").fill("Write report");
  await dialog.getByRole("button", { name: "Create task" }).click();
  await expect(dialog).toBeHidden();

  const todo = page.getByRole("region", { name: "Todo" });
  await expect(todo.getByText("Write report")).toBeVisible();
  await expect(intro).toBeHidden();

  // Saved in the browser's database, not only drawn: still on today's board after a reload.
  await page.reload();
  await expect(page.getByRole("region", { name: "Todo" }).getByText("Write report")).toBeVisible();
  await expect(intro).toBeHidden();
});
