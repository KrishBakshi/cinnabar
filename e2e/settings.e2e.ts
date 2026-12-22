/** The settings page loads every section, and a finished read shows up in the Library. */
import { CONNECTED, expect, test, ARTICLE_TITLE } from "./fixtures";

test("every settings section renders", async ({ context, extensionId }) => {
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  for (const section of ["general", "connection", "privacy", "billing", "library", "about"]) {
    await page.goto(`chrome-extension://${extensionId}/options.html#${section}`);
    await expect(page.locator(`nav a[href="#${section}"]`)).toHaveAttribute("aria-current", "page");
    await expect(page.locator("main h1")).not.toBeEmpty();
  }
  expect(errors).toEqual([]);
});

test("a finished read is listed in the Library", async ({ context, seed, startRead, noteText, extensionId }) => {
  await seed(CONNECTED);
  const page = await context.newPage();
  await startRead(page);
  await expect.poll(() => noteText(page)).toMatch(/\d+ highlights/);

  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/options.html#library`);
  await expect(settings.locator("main")).toContainText(ARTICLE_TITLE);
});
