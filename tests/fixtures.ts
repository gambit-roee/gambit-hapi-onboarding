// Shared test fixtures. Shapes mirror the live API schemas documented in
// plan/notes.md "Phase 0 Spike Results".

import type {
  DraftPick,
  Player,
  SalaryCapInfo,
  Team,
  TradeValidationResult,
} from '../src/types/domain'
import { buildGazetteer } from '../src/chat/gazetteer'

export function makeTeam(overrides: Partial<Team> = {}): Team {
  return {
    id: 2,
    name: 'Celtics',
    abbreviation: 'BOS',
    city: 'Boston',
    conference: 'East',
    division: 'Atlantic',
    primaryColor: '#007A33',
    secondaryColor: '#BA9653',
    wins: 40,
    losses: 20,
    totalSalary: 190_000_000,
    rosterCount: 15,
    capSpace: -25_000_000,
    isOverCap: true,
    isOverLuxuryTax: false,
    isOverFirstApron: false,
    isOverSecondApron: false,
    ...overrides,
  }
}

export function makePlayer(overrides: Partial<Player> = {}): Player {
  return {
    id: 16991,
    name: 'Jaylen Brown',
    teamId: 2,
    teamName: 'Celtics',
    teamAbbreviation: 'BOS',
    position: 'SG',
    age: 29,
    yearsExperience: 9,
    salary: 53_000_000,
    contractYears: 5,
    yearsRemaining: 3,
    contractType: 'standard',
    birdRightsType: null,
    noTradeClause: false,
    playerOption: false,
    teamOption: false,
    signingStatus: 'active',
    ...overrides,
  }
}

export function makePick(overrides: Partial<DraftPick> = {}): DraftPick {
  return {
    id: 301,
    originalTeamId: 2,
    originalTeamName: 'Celtics',
    currentTeamId: 2,
    currentTeamName: 'Celtics',
    year: 2027,
    round: 1,
    isProtected: false,
    protectionDetails: null,
    isSwap: false,
    isTradable: true,
    ...overrides,
  }
}

export const salaryCapFixture: SalaryCapInfo = {
  season: '2026-27',
  salaryCap: 165_000_000,
  luxuryTaxLine: 201_000_000,
  firstApron: 209_000_000,
  secondApron: 220_000_000,
  minimumTeamSalary: 148_500_000,
  minimumPlayerSalary: 1_200_000,
  midLevelException: 14_000_000,
  taxpayerMidLevel: 5_600_000,
  biannualException: 4_700_000,
  roomException: 8_800_000,
  veteranMinimum: 3_300_000,
}

export const teams = {
  celtics: makeTeam(),
  lakers: makeTeam({
    id: 14,
    name: 'Lakers',
    abbreviation: 'LAL',
    city: 'Los Angeles',
    conference: 'West',
    division: 'Pacific',
    wins: 35,
    losses: 25,
  }),
}

export const players = {
  jaylenBrown: makePlayer(),
  chrisPaul: makePlayer({
    id: 17001,
    name: 'Chris Paul',
    teamId: 14,
    teamName: 'Lakers',
    teamAbbreviation: 'LAL',
    position: 'PG',
    age: 41,
    salary: 3_300_000,
  }),
  jordanPoole: makePlayer({
    id: 17329,
    name: 'Jordan Poole',
    teamId: 14,
    teamName: 'Lakers',
    teamAbbreviation: 'LAL',
    position: 'SG',
    age: 27,
    salary: 32_000_000,
  }),
  freeAgent: makePlayer({
    id: 17500,
    name: 'Malik Beasley',
    teamId: 5,
    teamName: 'Pistons',
    teamAbbreviation: 'DET',
    salary: 0,
    contractYears: 0,
    yearsRemaining: 0,
    signingStatus: 'free-agent',
  }),
}

export const allTeams = Object.values(teams)
export const allPlayers = Object.values(players)

export const gazetteerFixture = buildGazetteer(allPlayers, allTeams)

export const validationResultFixture: TradeValidationResult = {
  isValid: false,
  teams: [
    {
      teamId: 2,
      teamName: 'Boston Celtics',
      salaryOut: 0,
      salaryIn: 57_078_728,
      netSalaryChange: 57_078_728,
      isValid: false,
      violations: [
        'Boston Celtics are over the cap and cannot receive salary without sending salary out',
      ],
      allowances: [],
      newTotalSalary: 258_748_015,
      newCapStatus: 'Over Second Apron',
    },
  ],
  summary: 'Trade is invalid. Boston Celtics do not satisfy salary matching requirements.',
  appliedRules: ['NBA CBA 2023 (2026-27 season) — Art. VII §6(j) Traded Player Exception'],
}
