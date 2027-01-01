import { expect, test } from '@playwright/test'

import { emptyDay, start } from './helpers.ts'

test('the setup asks for an AI key, and without one Dump says why the text is as it was', async ({ page }) => {
  await page.goto('/register')
  await page.getByLabel('Email').fill(`${test.info().project.name}-setup-${Date.now()}@example.com`)
  await page.getByLabel('Password', { exact: true }).fill('QuietNotebook!2026')
  await page.getByRole('button', { name: 'Create account' }).click()
  await page.getByRole('button', { name: 'Coding' }).click()
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByRole('heading', { name: 'Who should write your articles?' })).toBeVisible()
  await page.getByRole('radio', { name: 'Claude' }).click()
  await expect(page.getByRole('link', { name: 'Get a key from Claude' })).toHaveAttribute('href', /platform\.claude\.com/)
  await expect(page.getByRole('button', { name: 'Continue' })).toBeDisabled()
  await page.getByRole('button', { name: 'Not now' }).click()
  // A server with Google asks about the calendar too.
  const google = page.getByRole('heading', { name: 'See your days in Google Calendar?' })
  if (await page.evaluate(async () => (await (await fetch('/api/auth/me/')).json()).user.google_available)) {
    await expect(google).toBeVisible()
    await page.getByRole('button', { name: 'Not now' }).click()
  }
  await page.waitForURL('**/app')

  await page.goto(`/app?date=${await emptyDay(page)}`)
  await page.getByLabel('Evening brain-dump').fill('Fixed the login bug. Ran 5km.')
  await page.getByRole('button', { name: 'Turn into an article' }).click()
  await page.getByRole('link', { name: 'Add a key' }).click()
  await expect(page).toHaveURL(/section=articles/)
})

test('the password changes in Settings and the address needs it', async ({ page }) => {
  const email = await start(page)
  await page.goto('/app/settings?section=account')
  await page.getByRole('button', { name: /^Password/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Password' })
  await dialog.getByLabel('Your password').fill('QuietNotebook!2026')
  await dialog.getByLabel('New password').fill('BrandNewNotebook!9')
  await dialog.getByRole('button', { name: 'Save' }).click()
  // Hashing three passwords takes a busy machine a while.
  await expect(dialog).toBeHidden({ timeout: 20_000 })

  await page.getByRole('button', { name: /^Email/ }).click()
  const address = page.getByRole('dialog', { name: 'Email' })
  await address.getByLabel('Email').fill(`new-${email}`)
  await address.getByLabel('Your password').fill('QuietNotebook!2026')
  await address.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('This is not your password.')).toBeVisible()
  await address.getByLabel('Your password').fill('BrandNewNotebook!9')
  await address.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText(`Open the link we sent to new-${email}`)).toBeVisible()
  await expect(page.getByRole('button', { name: /^Email/ })).toContainText(email)
})

test('a wrong address and an old letter say so', async ({ page }) => {
  await page.goto('/no/such/page')
  await expect(page.getByRole('heading', { name: 'There is no such page' })).toBeVisible()
  await page.getByRole('link', { name: 'Open Folio' }).click()
  await expect(page).toHaveURL(/\/$/)
  await page.goto('/confirm?token=old')
  await expect(page.getByRole('heading', { name: 'The email is not confirmed' })).toBeVisible()
})

test.describe('without the saved app', () => {
  test.use({ serviceWorkers: 'block' })

  test('a page that breaks leaves a message, and the others still open', async ({ page }) => {
    await start(page)
    await page.route('**/assets/LogPage-*.js', (route) =>
      route.fulfill({
        contentType: 'text/javascript',
        body: 'export default () => { throw new TypeError("words of the user") }',
      }),
    )
    const report = page.waitForRequest('**/api/crash/')
    await page.goto('/app/log')
    await expect(page.getByRole('heading', { name: 'Something broke on this page' })).toBeVisible()
    const sent = (await report).postData()!
    expect(sent).toContain('TypeError')
    expect(sent).not.toContain('words')
    await page.goto('/app/settings')
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
  })
})
