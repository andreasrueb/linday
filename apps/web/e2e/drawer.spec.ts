import { dragTo, expect, test } from "./fixtures";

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

  const centerOf = async (locator: ReturnType<typeof main.getByText>) => {
    const box = (await locator.boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const column = (name: string) => main.getByRole("heading", { name, exact: true });
  const inColumn = async (name: string) => {
    const box = (await column(name).boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + 120 };
  };

  // Drawer to Todo: planned for the day, not started.
  await dragTo(page, await centerOf(drawer.getByText(title)), await inColumn("Todo"));
  await expect(main.getByText(title)).toBeVisible();
  await expect(drawer.getByText(title)).toBeHidden();
  await expect(main.getByText("0/1 done")).toBeVisible();

  // Saved, not only shown.
  await page.reload();
  await expect(main.getByText(title)).toBeVisible();
  await expect(column("Todo").locator("xpath=..")).toContainText("1");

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
  await expect(column("In Progress").locator("xpath=..")).toContainText("1");
  await expect(page.getByRole("link", { name: `Running timer: ${title}` })).toBeVisible();
});
