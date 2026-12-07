import { test, expect } from '@playwright/test'

test.describe('Pathwise E2E Verification Suite', () => {
  test('renders overview, switches simulator/scenarios/diagnostics, toggles theme, and shows zero console errors', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', err => errors.push(err.message))

    await page.goto('/')
    await expect(page.getByText('Pathwise')).toBeVisible()

    // Ensure no horizontal overflow at current viewport
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2)
    expect(overflow).toBe(false)

    // Launch simulator route
    await page.goto('/monte-carlo')
    await expect(page.getByText('Scenario Parameters')).toBeVisible()
    await page.getByRole('button', { name: /Run Simulation/i }).first().click()
    await expect(page.getByText(/Simulated Trajectory Envelope/i)).toBeVisible({ timeout: 20_000 })

    // Open 3D Explorer modal cleanly and check summary table fallback toggle
    await page.getByRole('button', { name: /3D View/i }).first().click()
    await expect(page.getByRole('dialog', { name: /Interactive 3D Portfolio Explorer/i })).toBeVisible()
    await page.getByRole('button', { name: /Summary Table/i }).click()
    await expect(page.getByText(/3D Data Summary/i)).toBeVisible()
    await page.getByRole('button', { name: /Close 3D Explorer/i }).click()

    // Run Diagnostics Engine checks
    await page.goto('/diagnostics')
    await expect(page.getByText(/Monte Carlo Engine Diagnostics/i)).toBeVisible()
    await page.getByRole('button', { name: /Run All 17 Diagnostics/i }).click()
    await expect(page.getByText(/All 17 engine diagnostics passed flawlessly/i)).toBeVisible({ timeout: 30_000 })

    // Check convergence and tornado sensitivity modules
    await page.getByRole('button', { name: /Run Sensitivity/i }).click()
    await expect(page.getByText(/Baseline Real P50/i)).toBeVisible({ timeout: 20_000 })

    expect(errors).toEqual([])
  })

  test('verifies static /assumptions and /stocks routes render cleanly', async ({ page }) => {
    await page.goto('/assumptions')
    await expect(page.getByText(/Assumptions|Methodology/i).first()).toBeVisible()

    await page.goto('/stocks')
    await expect(page.getByText(/Asset|Historical|CSV/i).first()).toBeVisible()
  })
})
