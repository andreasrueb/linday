import { fakeLinear, type FakeIssue, KEY, ME, states } from "./fakeLinear";
import { expect, test } from "./fixtures";

const ENG = states("eng");
const WEB = states("web");
const OPS = states("ops");

test("Linear issues become tasks and finish when they reach Testing", async ({ page }) => {
  const issues: FakeIssue[] = [
    { id: "i-58", identifier: "ENG-58", title: "Export invoices as CSV", state: ENG.ready, team: "eng", assignee: ME },
    { id: "i-247", identifier: "WEB-247", title: "Redesign the button", state: WEB.dev, team: "web", assignee: null },
    { id: "i-248", identifier: "WEB-248", title: "Waiting in testing", state: WEB.testing, team: "web", assignee: null },
    { id: "i-61", identifier: "ENG-61", title: "Unassigned in a team not picked", state: ENG.dev, team: "eng", assignee: null },
    { id: "i-62", identifier: "ENG-62", title: "Someone else's", state: ENG.dev, team: "eng", assignee: "user-other" },
    // OPS has only one started state, so In Progress is not a hand-off there.
    { id: "i-7", identifier: "OPS-7", title: "Rotate the backup keys", state: OPS.dev, team: "ops", assignee: ME },
  ];
  const linear = fakeLinear(issues);
  await linear.install(page);
  await page.goto("/settings");
  // Without Linear, the top bar offers a new task.
  await expect(page.getByRole("button", { name: "New task" })).toBeVisible();
  const keyInput = page.getByLabel("Personal API key");

  // A wrong key is refused and nothing is stored.
  await keyInput.fill("lin_api_wrong");
  await page.getByRole("button", { name: "Connect" }).click();
  await expect(page.getByRole("alert")).toHaveText(/^Linear did not accept the API key\./);

  await keyInput.fill(KEY);
  await page.getByRole("button", { name: "Connect" }).click();
  await expect(page.getByText("Connected to Acme as Test User.")).toBeVisible();
  await page.getByRole("checkbox", { name: /WEB/ }).check();
  await expect(page.getByRole("checkbox", { name: /WEB/ })).toBeChecked();
  await page.getByRole("button", { name: "Sync now" }).click();
  await expect(page.getByText(/^Last synced/)).toBeVisible();

  await page.goto("/backlog");
  const main = page.getByRole("main");
  await expect(main.getByText(issues[0]!.title)).toBeVisible();
  await expect(main.getByText("ENG-58")).toBeVisible();
  await expect(main.getByText(issues[1]!.title)).toBeVisible();
  await expect(main.getByText(issues[5]!.title)).toBeVisible();
  for (const skipped of issues.slice(2, 5)) await expect(main.getByText(skipped.title)).toBeHidden();

  // With Linear connected, tasks come from Linear: no New task anywhere, and C opens nothing. Had C opened the
  // palette's create page, ⌘K would close it; instead ⌘K opens the search.
  await expect(page.getByRole("button", { name: "New task" })).toHaveCount(0);
  await page.keyboard.press("c");
  await page.keyboard.press("Meta+k");
  await expect(page.getByRole("combobox", { name: "Search tasks or run a command…" })).toBeFocused();
  await expect(page.getByRole("option", { name: /New task/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // The title belongs to Linear.
  await main.getByText(issues[0]!.title).click();
  await expect(page.getByPlaceholder("Task title...")).not.toBeEditable();
  await expect(page.getByRole("link", { name: "ENG-58" })).toHaveAttribute(
    "href",
    "https://linear.app/acme/issue/ENG-58",
  );

  // Moved to Testing in Linear: the next sync finishes the task.
  issues[0]!.state = ENG.testing;
  await page.goto("/settings");
  await page.getByRole("button", { name: "Sync now" }).click();
  await page.goto("/today");
  // Finishing puts it on today's board, as the only task and done; its card names the ticket.
  await expect(main.getByText("1/1 done")).toBeVisible();
  await expect(main.getByText(issues[0]!.title)).toBeVisible();
  await expect(main.getByText("ENG-58")).toBeVisible();

  // Saved, not only shown: after a reload it is still done, and nothing was ever written to Linear.
  await page.reload();
  await expect(main.getByText("1/1 done")).toBeVisible();
  await expect(main.getByText(issues[0]!.title)).toBeVisible();
  // The OPS issue still in progress stayed through the syncs.
  await page.goto("/backlog");
  await expect(main.getByText(issues[5]!.title)).toBeVisible();
  expect(linear.mutations).toEqual([]);
});
