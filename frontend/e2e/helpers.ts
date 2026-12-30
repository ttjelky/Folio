import { test, type Page } from '@playwright/test'

let counter = 0

/** A new account with the sample notebook: 20 days and 3 projects. */
export async function start(page: Page): Promise<string> {
  counter += 1
  const email = `${test.info().project.name}-${test.info().workerIndex}-${counter}-${Date.now()}@example.com`
  await page.goto('/register')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill('QuietNotebook!2026')
  await page.getByRole('button', { name: 'Create account' }).click()
  await page.waitForURL('**/onboarding')
  await page.evaluate(async () => {
    const token = document.cookie.match(/csrftoken=([^;]+)/)![1]
    await fetch('/api/settings/load-demo/', { method: 'POST', headers: { 'X-CSRFToken': token } })
  })
  return email
}

/** The sample notebook already has an entry for today; tests that write a new day use this one. */
export async function emptyDay(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const { today } = await (await fetch('/api/calendar/')).json()
    const date = new Date(`${today}T12:00:00Z`)
    date.setUTCDate(date.getUTCDate() - 60)
    return date.toISOString().slice(0, 10)
  })
}

/** What the page takes for the time now; the server keeps its own. */
export async function atHour(page: Page, hour: number) {
  const now = new Date()
  now.setHours(hour, 0, 0, 0)
  await page.clock.setFixedTime(now)
}
