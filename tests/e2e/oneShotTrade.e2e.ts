// The pivot's target UX, end-to-end in a real browser: one natural-language sentence →
// the REAL site's trade builder fills itself in → (when the CBA engine approves) the
// confirmation card commits via the site's own "Keep Trade" with no reload.
// Runs against the live bball-gm.com through the dev proxy — data can change between runs,
// so players are picked from the live API and the commit leg only runs on a legal verdict.

import { expect, test } from '@playwright/test'

interface ApiTeam {
  id: number
  name: string
  abbreviation: string
}
interface ApiPlayer {
  id: number
  name: string
  teamId: number
  salary: number
  noTradeClause: boolean
}

test('one sentence fills the real trade builder; confirm commits natively', async ({ page }) => {
  await page.goto('/app/')
  const chatInput = page.getByLabel('Chat message')
  await expect(chatInput).toBeVisible()

  // Pick a mid-salary, tradable player from each side off the live API (same origin).
  const { bos, lal, bosPlayer, lalPlayer } = await page.evaluate(async () => {
    const teams: ApiTeam[] = await fetch('/api/teams').then((r) => r.json())
    const players: ApiPlayer[] = await fetch('/api/players').then((r) => r.json())
    const bos = teams.find((t) => /celtics/i.test(t.name))!
    const lal = teams.find((t) => /lakers/i.test(t.name))!
    const pick = (teamId: number) =>
      players
        .filter((p) => p.teamId === teamId && !p.noTradeClause)
        .sort((a, b) => b.salary - a.salary)[3]
    return { bos, lal, bosPlayer: pick(bos.id), lalPlayer: pick(lal.id) }
  })

  // One natural-language sentence for the whole trade.
  await chatInput.fill(`trade ${bosPlayer.name} to the Lakers for ${lalPlayer.name}`)
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.locator('.chat-feed')).toContainText('Trade proposed')

  // The REAL site's trade builder fills itself in (siteDriver replay into the iframe).
  const site = page.frameLocator('iframe.site-frame')
  await expect(site.locator('body')).toContainText(bos.name, { timeout: 30_000 })
  await expect(site.locator('body')).toContainText(lal.name)
  await expect(site.locator('body')).toContainText('Trading Out', { timeout: 30_000 })
  await expect(site.locator('body')).toContainText(bosPlayer.name)
  await expect(site.locator('body')).toContainText(lalPlayer.name)
  // The site runs its own CBA validation on what we clicked in.
  await expect(site.locator('body')).toContainText(/Trade (Valid|Invalid)/i, { timeout: 30_000 })

  // The chat auto-validated too. Commit only a legal trade (live data varies).
  const tray = page.locator('.trade-tray')
  await expect(tray).toContainText(/legal|not legal|not validated/, { timeout: 20_000 })
  const isLegal = (await tray.textContent())?.includes('legal — say')
  test.skip(!isLegal, 'live CBA engine rejected this pairing today — commit leg skipped')

  await chatInput.fill('commit the trade')
  await page.getByRole('button', { name: 'Send' }).click()
  await page.getByRole('button', { name: 'Confirm' }).click()

  await expect(page.locator('.chat-feed')).toContainText('Trade committed on the site', {
    timeout: 30_000,
  })
  // Native commit proof: the site's own storage holds the trade…
  const committed = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('nba-trade-machine:committed-trades:v1') ?? 'null'),
  )
  expect(committed?.playerTeam?.[String(bosPlayer.id)]).toBe(lal.id)
  expect(committed?.playerTeam?.[String(lalPlayer.id)]).toBe(bos.id)
  // …and no fallback notice was needed (the builder was driven directly).
  await expect(page.locator('.chat-feed')).not.toContainText("couldn't be driven")

  // Leave the shared origin clean for the next run.
  await page.evaluate(() => localStorage.clear())
})
