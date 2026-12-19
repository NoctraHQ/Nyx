import { expect, test } from "@playwright/test";

import { COUNTERPARTY, TEST_ISSUER, mockHorizon } from "./fixtures/horizon";
import { createWalletViaUi } from "./helpers/wallet";

/**
 * Dashboard claimable balances panel (components/ClaimableBalances.tsx)
 * against a non-empty mocked Horizon fixture.
 */

test("non-empty claimable balances show amount, readiness, and trustline notice", async ({
  page,
  baseURL,
}) => {
  const horizon = await mockHorizon(page, new URL(baseURL!).origin, {
    account: "funded",
    claimables: "funded",
  });
  await createWalletViaUi(page);

  const panel = page.locator("section", {
    has: page.getByRole("heading", {
      name: "Claimable balances",
      exact: true,
    }),
  });

  await expect(panel.getByText("3.5 XLM", { exact: true })).toBeVisible();
  await expect(panel.getByText("Claimable now", { exact: true })).toBeVisible();
  await expect(panel.getByText("Unconditional — claimable anytime")).toBeVisible();
  await expect(
    panel.getByText(`${COUNTERPARTY.slice(0, 6)}…${COUNTERPARTY.slice(-4)}`)
  ).toBeVisible();

  await expect(panel.getByText("12.25 AIR", { exact: true })).toBeVisible();
  await expect(panel.getByText("Expired", { exact: true })).toBeVisible();
  await expect(panel.getByText("Expires 2020-01-01")).toBeVisible();
  await expect(
    panel.getByText(`${TEST_ISSUER.slice(0, 6)}…${TEST_ISSUER.slice(-4)}`)
  ).toBeVisible();
  await expect(panel.getByText(/No trustline for AIR yet/)).toBeVisible();

  expect(horizon.unexpectedHorizon).toEqual([]);
});
