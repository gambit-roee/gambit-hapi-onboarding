// A jsdom stand-in for the real site, mimicking the interaction contracts recorded in
// plan/notes.md: the trade builder (landing standings buttons → slot dropdown → roster row
// toggles → Keep Trade) plus the view pages (/teams cards that expand in place, /players
// live search + row popup + Free Agents filter, /salary-cap). Lets the driver's sequencing
// and verification logic run offline. Whether the REAL site obeys these contracts is
// verified only by the Playwright e2e specs.

interface FakeTeam {
  abbr: string
  fullName: string
  landingLabel: string
  menuLabel: string
}

export const FAKE_TEAMS: FakeTeam[] = [
  {
    abbr: 'BOS',
    fullName: 'Boston Celtics',
    landingLabel: '2BOSBoston Celtics56-26',
    menuLabel: 'BOSBoston Celtics56-26',
  },
  {
    abbr: 'LAL',
    fullName: 'Los Angeles Lakers',
    landingLabel: '4LALLos Angeles Lakers53-29',
    menuLabel: 'LALLos Angeles Lakers53-29',
  },
]

type Route = '/' | '/teams' | '/players' | '/salary-cap'

export class FakeSite {
  readonly container: HTMLElement
  readonly window: Window
  route: Route = '/'
  selected: string[] = []
  sending = new Map<string, string[]>()
  committed = false
  expandedTeam: string | null = null
  playerSearch = ''
  freeAgentsFilter = false
  openedPlayer: string | null = null

  constructor(private rosters: Record<string, string[]>) {
    this.container = document.createElement('div')
    document.body.appendChild(this.container)
    const self = this
    this.window = {
      document,
      location: {
        get pathname() {
          return self.route
        },
        replace: (path: string) => {
          self.route = (path as Route) ?? '/'
          self.renderLanding()
        },
      },
    } as unknown as Window
    this.renderLanding()
  }

  destroy(): void {
    this.container.remove()
  }

  private navBar(): HTMLElement {
    const nav = document.createElement('nav')
    const links: [string, Route][] = [
      ['Trade Machine', '/'],
      ['Teams', '/teams'],
      ['Players', '/players'],
      ['Salary Cap', '/salary-cap'],
    ]
    for (const [label, path] of links) {
      const a = document.createElement('a')
      a.setAttribute('href', path)
      a.textContent = label
      a.onclick = (e) => {
        e.preventDefault()
        this.route = path
        // page components mount fresh on navigation, like the real SPA
        this.expandedTeam = null
        this.playerSearch = ''
        this.freeAgentsFilter = false
        this.openedPlayer = null
        this.render()
      }
      nav.appendChild(a)
    }
    return nav
  }

  private render(): void {
    if (this.route === '/') {
      if (this.selected.length === 0) this.renderLanding()
      else this.renderBuilder()
      return
    }
    this.container.innerHTML = ''
    this.container.appendChild(this.navBar())
    if (this.route === '/teams') this.renderTeamsPage()
    else if (this.route === '/players') this.renderPlayersPage()
    else this.renderSalaryCapPage()
  }

  private renderTeamsPage(): void {
    for (const team of FAKE_TEAMS) {
      const card = document.createElement('div')
      card.style.cursor = 'pointer'
      const label = document.createElement('span')
      label.textContent = `${team.fullName}${team.abbr}56-26East · Atlantic · 15 players`
      card.appendChild(label)
      if (this.expandedTeam === team.abbr) {
        const roster = document.createElement('div')
        roster.textContent = (this.rosters[team.abbr] ?? []).join(' ')
        card.appendChild(roster)
      }
      card.onclick = () => {
        this.expandedTeam = this.expandedTeam === team.abbr ? null : team.abbr
        this.render()
      }
      this.container.appendChild(card)
    }
  }

  private renderPlayersPage(): void {
    const input = document.createElement('input')
    input.placeholder = 'Search players...'
    input.value = this.playerSearch
    input.addEventListener('input', () => {
      this.playerSearch = input.value
      this.render()
    })
    this.container.appendChild(input)

    const faButton = document.createElement('button')
    faButton.textContent = 'Free Agents'
    faButton.onclick = () => {
      this.freeAgentsFilter = !this.freeAgentsFilter
      this.render()
    }
    this.container.appendChild(faButton)

    const all = Object.values(this.rosters).flat()
    const shown = this.freeAgentsFilter
      ? [] // the fake has no free agents; the count line changing is what matters
      : all.filter((name) => name.toLowerCase().includes(this.playerSearch.toLowerCase()))
    const count = document.createElement('div')
    count.textContent = `${shown.length} players · Total`
    this.container.appendChild(count)

    const table = document.createElement('table')
    const tbody = document.createElement('tbody')
    for (const name of shown) {
      const tr = document.createElement('tr')
      tr.style.cursor = 'pointer'
      const td = document.createElement('td')
      td.textContent = name
      tr.appendChild(td)
      tr.onclick = () => {
        this.openedPlayer = name
        this.render()
      }
      tbody.appendChild(tr)
    }
    table.appendChild(tbody)
    this.container.appendChild(table)

    if (this.openedPlayer) {
      const popup = document.createElement('div')
      popup.textContent = `${this.openedPlayer} · 2026-27 Salary $10.0M`
      this.container.appendChild(popup)
    }
  }

  private renderSalaryCapPage(): void {
    const heading = document.createElement('h1')
    heading.textContent = 'Salary Cap'
    this.container.appendChild(heading)
  }

  renderLanding(): void {
    this.selected = []
    this.sending = new Map()
    this.expandedTeam = null
    this.playerSearch = ''
    this.freeAgentsFilter = false
    this.openedPlayer = null
    if (this.route !== '/') {
      this.render()
      return
    }
    this.container.innerHTML = ''
    this.container.appendChild(this.navBar())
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
    this.container.appendChild(this.navBar())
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
