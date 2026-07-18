// View-sync in a real browser: chat read-queries navigate the REAL site to the matching
// page/interaction, and a mid-draft view leaves the builder (with a chat note) while
// "show the trade" projects it back. Runs against live bball-gm.com through the dev proxy.

import { expect, test } from '@playwright/test'

interface ApiTeam {
  id: number
  name: string
}
interface ApiPlayer {
  id: number
  name: string
  teamId: number
  salary: number
  noTradeClause: boolean
}

test('read queries drive the site; the builder survives a mid-draft view', async ({ page }) => {
  await page.goto('/app/')
  const chatInput = page.getByLabel('Chat message')
  await expect(chatInput).toBeVisible()
  const send = async (msg: string) => {
    await chatInput.fill(msg)
    await page.getByRole('button', { name: 'Send' }).click()
  }
  const site = page.frameLocator('iframe.site-frame')

  const { bosPlayer, lalPlayer } = await page.evaluate(async () => {
    const teams: ApiTeam[] = await fetch('/api/teams').then((r) => r.json())
    const players: ApiPlayer[] = await fetch('/api/players').then((r) => r.json())
    const bos = teams.find((t) => /celtics/i.test(t.name))!
    const lal = teams.find((t) => /lakers/i.test(t.name))!
    const pick = (teamId: number) =>
      players.filter((p) => p.teamId === teamId && !p.noTradeClause).sort((a, b) => b.salary - a.salary)[3]
    return { bosPlayer: pick(bos.id), lalPlayer: pick(lal.id) }
  })

  // Roster query → /teams with the Celtics card expanded (its players become visible).
  await send('Boston roster')
  await expect(site.locator('body')).toContainText(bosPlayer.name, { timeout: 30_000 })
  await expect(site.locator('body')).toContainText('Cap thresholds')

  // Player query → /players filtered with the player-card popup open.
  await send(`who is ${lalPlayer.name}`)
  await expect(site.locator('body')).toContainText('2026-27 Salary', { timeout: 30_000 })
  await expect(site.locator('body')).toContainText(lalPlayer.name)

  // Free agents → the Free Agents filter on /players.
  await send('show free agents')
  await expect(site.locator('body')).toContainText(/players · Total/, { timeout: 30_000 })

  // Salary cap → its own page.
  await send('salary cap')
  await expect
    .poll(async () => page.evaluate(() => document.querySelector('iframe')?.contentWindow?.location.pathname), {
      timeout: 30_000,
    })
    .toBe('/salary-cap')

  // Mid-draft view: the builder leaves (with a note) and "show the trade" projects it back.
  await send(`trade ${bosPlayer.name} for ${lalPlayer.name}`)
  await expect(page.locator('.chat-feed')).toContainText('Trade proposed')
  await expect(site.locator('body')).toContainText('Trading Out', { timeout: 30_000 })

  await send('salary cap')
  await expect(page.locator('.chat-feed')).toContainText('rebuilds on your next trade action', {
    timeout: 30_000,
  })

  await send('show the trade')
  await expect(site.locator('body')).toContainText('Trading Out', { timeout: 30_000 })
  await expect(site.locator('body')).toContainText(bosPlayer.name)

  // Conversational trade context: "trade" opens the machine; bare names become the trade.
  await send('clear the trade')
  await send('trade')
  await expect(page.locator('.chat-feed')).toContainText('Opened the trade machine')
  await expect(page.locator('.chat-feed')).toContainText('trade machine is open', { timeout: 30_000 })
  await send(`${bosPlayer.name} and ${lalPlayer.name}`)
  await expect(page.locator('.chat-feed')).toContainText('Trade proposed', { timeout: 20_000 })
  await expect(site.locator('body')).toContainText('Trading Out', { timeout: 30_000 })

  // Clearing the trade exits the context: a bare name shows player info again.
  await send('clear the trade')
  await send(lalPlayer.name)
  await expect(site.locator('body')).toContainText('2026-27 Salary', { timeout: 30_000 })

  await page.evaluate(() => localStorage.clear())
})
