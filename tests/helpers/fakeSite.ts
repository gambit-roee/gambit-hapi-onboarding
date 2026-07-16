// A jsdom stand-in for the real trade builder, mimicking the interaction contract recorded
// in plan/notes.md "Phase 0 spike": landing standings buttons → slot dropdown → roster row
// toggles → Keep Trade. Lets the driver's sequencing/verification logic run offline.
// Whether the REAL site obeys this contract is verified only by the Playwright e2e.

interface FakeTeam {
  abbr: string
  landingLabel: string
  menuLabel: string
}

export const FAKE_TEAMS: FakeTeam[] = [
  { abbr: 'BOS', landingLabel: '2BOSBoston Celtics56-26', menuLabel: 'BOSBoston Celtics56-26' },
  { abbr: 'LAL', landingLabel: '4LALLos Angeles Lakers53-29', menuLabel: 'LALLos Angeles Lakers53-29' },
]

export class FakeSite {
  readonly container: HTMLElement
  readonly window: Window
  selected: string[] = []
  sending = new Map<string, string[]>()
  committed = false

  constructor(private rosters: Record<string, string[]>) {
    this.container = document.createElement('div')
    document.body.appendChild(this.container)
    const self = this
    this.window = {
      document,
      location: { replace: () => self.renderLanding() },
    } as unknown as Window
    this.renderLanding()
  }

  destroy(): void {
    this.container.remove()
  }

  renderLanding(): void {
    this.selected = []
    this.sending = new Map()
    this.container.innerHTML = ''
    for (const team of FAKE_TEAMS) {
      const b = document.createElement('button')
      b.textContent = team.landingLabel
      b.onclick = () => {
        this.selected = [team.abbr]
        this.renderBuilder()
      }
      this.container.appendChild(b)
    }
  }

  private renderBuilder(): void {
    this.container.innerHTML = ''
    if (this.selected.length === 1) {
      const wrap = document.createElement('div')
      wrap.className = 'relative'
      const trigger = document.createElement('button')
      trigger.textContent = 'Select team…'
      trigger.onclick = () => {
        const menu = document.createElement('div')
        menu.className = 'absolute'
        for (const team of FAKE_TEAMS.filter((t) => !this.selected.includes(t.abbr))) {
          const b = document.createElement('button')
          b.textContent = team.menuLabel
          b.onclick = () => {
            this.selected = [...this.selected, team.abbr]
            this.renderBuilder()
          }
          menu.appendChild(b)
        }
        wrap.appendChild(menu)
      }
      wrap.appendChild(trigger)
      this.container.appendChild(wrap)
      return
    }
    // two teams selected: roster panels + (when anything is sending) the Keep Trade button
    for (const abbr of this.selected) {
      const panel = document.createElement('section')
      const header = document.createElement('div')
      const abbrEl = document.createElement('span')
      abbrEl.textContent = abbr
      const totalEl = document.createElement('span')
      totalEl.textContent = 'Total: $190.0M' // its own leaf, like the real panel header
      header.append(abbrEl, totalEl)
      panel.appendChild(header)
      for (const rowText of this.rosters[abbr] ?? []) {
        const row = document.createElement('button')
        const label = document.createElement('span')
        label.textContent = rowText
        row.appendChild(label)
        row.onclick = () => {
          const current = this.sending.get(abbr) ?? []
          this.sending.set(
            abbr,
            current.includes(rowText) ? current.filter((r) => r !== rowText) : [...current, rowText],
          )
          this.renderBuilder()
        }
        panel.appendChild(row)
      }
      const strip = document.createElement('div')
      for (const sent of this.sending.get(abbr) ?? []) {
        const chip = document.createElement('span')
        chip.textContent = `${sent} ×`
        strip.appendChild(chip)
      }
      panel.appendChild(strip)
      const hint = document.createElement('div')
      hint.textContent = 'Click players to add to trade'
      panel.appendChild(hint)
      this.container.appendChild(panel)
    }
    if ([...this.sending.values()].some((list) => list.length > 0)) {
      const keep = document.createElement('button')
      keep.textContent = 'Keep Trade'
      keep.onclick = () => {
        this.committed = true
        this.sending = new Map()
        this.renderBuilder()
      }
      this.container.appendChild(keep)
    }
  }
}
