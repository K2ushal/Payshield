import { test, expect } from '@playwright/test';
import { fixtureStore, password } from './fixtures';
import { totp } from '../lib/crypto.mjs';

test('synthetic preview supports filters, pagination, detail and CSV on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Payment overview' })).toBeVisible();
  await expect(page.getByText('1–6 of 70 transactions')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByText('7–12 of 70 transactions')).toBeVisible();
  await page.getByLabel('Filter status').selectOption('declined');
  await expect(page.locator('tbody tr').first().getByText(/^declined$/i)).toBeVisible();
  await page.getByRole('button', { name: 'View Studio subscription' }).first().click();
  await expect(page.getByRole('dialog')).toContainText('High amount');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  expect((await download).suggestedFilename()).toBe('payshield-transactions.csv');
  await page.getByRole('button', { name: 'Risk monitoring' }).click();
  await expect(page.getByRole('heading', { name: 'Flagged transactions' })).toBeVisible();
  await page.getByLabel('Search transactions').fill('no matching reference');
  await expect(page.getByText('No transactions match your selection.')).toBeVisible();
});

test('customer creates a simulated payment and owning merchant refunds it through the dashboard', async ({ page }) => {
  const fixtures = fixtureStore();
  try {
    const customer = await fixtures.account('customer');
    const merchant = await fixtures.account('merchant');
    const signIn = async (account: typeof customer) => {
      await page.getByRole('button', { name: 'Sign in' }).first().click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel('Email').fill(account.email);
      await dialog.getByLabel('Password').fill(password);
      await dialog.getByLabel('Authenticator code').fill(totp(account.secret));
      await dialog.getByRole('button', { name: 'Sign in' }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByRole('complementary').getByText('Test ' + (account === customer ? 'customer' : 'merchant'), { exact: true })).toBeVisible();
    };
    await page.goto('/');
    await signIn(customer);
    await page.getByRole('button', { name: 'New payment' }).click();
    await page.getByRole('combobox', { name: 'Merchant', exact: true }).selectOption(merchant.id);
    await page.getByLabel('Reference').fill('Browser smoke payment');
    await page.getByLabel('Amount (USD)').fill('12.34');
    await page.getByRole('button', { name: 'Simulate payment' }).click();
    await expect(page.getByRole('status')).toHaveText('Simulated payment approved.');
    await expect(page.locator('tbody')).toContainText('$12.34');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await signIn(merchant);
    await page.getByRole('button', { name: 'View Browser smoke payment' }).click();
    await page.getByRole('button', { name: 'Confirm full refund' }).click();
    await expect(page.getByRole('status')).toHaveText('Full simulated refund recorded.');
    await expect(page.locator('tbody').getByText(/^refunded$/i)).toBeVisible();
  } finally { await fixtures.dispose(); }
});
