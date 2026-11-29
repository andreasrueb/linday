import { below, centerOf, dragTo, expect, test } from "./fixtures";

test("a task is planned by dragging it from the backlog drawer onto today's board, and unplanned by dragging it back", async ({
  page,
}) => {
  const title = "Call the supplier";
  await page.clock.install({ time: new Date(2026, 10, 2, 9, 0) });

  await page.goto("/today");
  const main = page.getByRole("main");
  const drawer = page.getByRole("complementary", { name: "Backlog" });
  await page.getByRole("button", { name: "Backlog", exact: true }).click();
  await drawer.getByRole("button", { name: "Add task" }).click();
  const dialog = page.getByRole("dialog", { name: "New issue" });
  await dialog.getByPlaceholder("Issue title").fill(title);
  await dialog.getByRole("button", { name: "Create issue" }).click();
  await expect(drawer.getByText(title)).toBeVisible();

  const inColumn = (name: string) => below(main.getByRole("heading", { name, exact: true }), 120);

  // Drawer to Todo: planned for the day, not started.
  await dragTo(page, await centerOf(drawer.getByText(title)), await inColumn("Todo"));
  await expect(main.getByText(title)).toBeVisible();
  await expect(drawer.getByText(title)).toBeHidden();
  await expect(main.getByText("0/1 done")).toBeVisible();

  // Saved, not only shown.
  await page.reload();
  await expect(main.getByText(title)).toBeVisible();
  await expect(main.getByRole("region", { name: "Todo" }).getByLabel("1 task", { exact: true })).toBeVisible();

  // Back into the drawer: off the day's plan and in the backlog again, also after a reload.
  await page.getByRole("button", { name: "Backlog", exact: true }).click();
  await dragTo(page, await centerOf(main.getByText(title)), await centerOf(drawer));
  await expect(drawer.getByText(title)).toBeVisible();
  await expect(main.getByText(title)).toBeHidden();
  await page.reload();
  await expect(main.getByText("0/0 done")).toBeVisible();
  await expect(page.getByRole("button", { name: "Backlog 1", exact: true })).toBeVisible();

  // Drawer to In Progress: planned and started in one drop, the timer shows in the top bar.
  await page.getByRole("button", { name: "Backlog 1", exact: true }).click();
  await dragTo(page, await centerOf(drawer.getByText(title)), await inColumn("In Progress"));
  await expect(main.getByRole("region", { name: "In Progress" }).getByLabel("1 task", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: `Running timer: ${title}` })).toBeVisible();
});

test("a card dragged over a task in the drawer keeps the drawer lit, and dropped there leaves the board", async ({
  page,
}) => {
  await page.clock.install({ time: new Date(2026, 10, 2, 9, 0) });
  await page.goto("/today");
  const main = page.getByRole("main");
  const drawer = page.getByRole("complementary", { name: "Backlog" });
  await page.getByRole("button", { name: "Backlog", exact: true }).click();
  const addTask = async (title: string) => {
    await drawer.getByRole("button", { name: "Add task" }).click();
    const dialog = page.getByRole("dialog", { name: "New issue" });
    await dialog.getByPlaceholder("Issue title").fill(title);
    await dialog.getByRole("button", { name: "Create issue" }).click();
    await expect(drawer.getByText(title)).toBeVisible();
  };
  await addTask("Call the supplier");
  await addTask("Stays in the backlog");
  const todo = await below(main.getByRole("heading", { name: "Todo", exact: true }), 120);
  await dragTo(page, await centerOf(drawer.getByText("Call the supplier")), todo);
  await expect(main.getByText("Call the supplier")).toBeVisible();

  // Over a task in the drawer, not only over its free space, the drawer shows it takes the drop.
  const row = drawer.getByText("Stays in the backlog");
  const list = row.locator("xpath=ancestor::div[contains(@class, 'overflow-y-auto')]");
  const from = await centerOf(main.getByText("Call the supplier"));
  const onRow = await centerOf(row);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y + 10, { steps: 5 });
  await page.mouse.move(onRow.x, onRow.y, { steps: 20 });
  await expect(list).toHaveClass(/bg-accent\/30/);
  await page.mouse.up();
  await expect(list).not.toHaveClass(/bg-accent\/30/);
  await expect(drawer.getByText("Call the supplier")).toBeVisible();
  await expect(main.getByText("Call the supplier")).toBeHidden();

  // Saved, not only shown.
  await page.reload();
  await expect(main.getByText("0/0 done")).toBeVisible();
  await expect(page.getByRole("button", { name: "Backlog 2", exact: true })).toBeVisible();
});
