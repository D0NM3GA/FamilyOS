import { expect, test } from "@playwright/test";
import { expectAccessible, watchForProblems } from "./support";

/**
 * The setup code's page on a new install. Runs before e2e/smoke.spec.ts (files go in order of
 * name), which sets the app up. The limit on tries is in lib/setup-code.db.test.ts: using it up
 * here would hold up the smoke test, which comes from the same address.
 */
test("a new install asks for the setup code before anything else", async ({ page, context, request }) => {
  const problems = watchForProblems(page);
  await page.goto("/setup");
  await expect(page.getByLabel("Setup code")).toBeVisible();
  await expect(page.getByText("sudo familyos setup-code")).toBeVisible();
  await expect(page.getByLabel("Your household's name")).toHaveCount(0);
  await expectAccessible(page, "/setup, before the code");

  await page.getByLabel("Setup code").fill("ABCD-EFGH-2345");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("That code isn't right.")).toBeVisible();
  // What was typed stays, to be corrected.
  await expect(page.getByLabel("Setup code")).toHaveValue("ABCD-EFGH-2345");
  expect(page.url()).toMatch(/\/setup$/);
  expect(await context.cookies()).not.toContainEqual(expect.objectContaining({ name: "setup_claim" }));

  // The routes behind the page are shut too.
  expect((await request.get("/api/auth/passkey/generate-register-options?context=made-up")).status()).toBe(403);
  expect((await request.post("/api/auth/sign-in/social", { data: { provider: "microsoft", callbackURL: "/setup/finish" } })).status()).toBe(403);

  // Small letters and spaces, as someone might type it.
  const code = process.env.E2E_SETUP_CODE ?? "";
  await page.getByLabel("Setup code").fill(code.toLowerCase().replace(/(.{4})(?=.)/g, "$1 "));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByLabel("Your household's name")).toBeVisible();
  expect(page.url()).toMatch(/\/setup$/);
  const claim = (await context.cookies()).find((c) => c.name === "setup_claim");
  expect(claim).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax" });
  expect(claim?.value).not.toContain(code);
  problems.expectNone();
});
