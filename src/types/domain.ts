// Domain types mirroring the bball-gm.com API schemas verified in the Phase 0 spike
// (see plan/notes.md, "Phase 0 Spike Results").

export interface Team {
  id: number
  name: string
  abbreviation: string
  city: string
  conference: 'East' | 'West'
  division: string
  primaryColor: string
  secondaryColor: string
  wins: number
  losses: number
  totalSalary: number
  rosterCount: number
  capSpace: number
  isOverCap: boolean
  isOverLuxuryTax: boolean
  isOverFirstApron: boolean
  isOverSecondApron: boolean
}

export interface TeamWithRoster extends Team {
  players: Player[]
}

export interface Player {
  id: number
  name: string
  teamId: number
  teamName: string
  teamAbbreviation: string
  position: string
  age: number
  yearsExperience: number
  salary: number
  contractYears: number
  yearsRemaining: number
  contractType: string
  birdRightsType: string | null
  noTradeClause: boolean
  playerOption: boolean
  teamOption: boolean
  signingStatus: 'active' | 'free-agent'
}

export interface SalaryCapInfo {
  season: string
  salaryCap: number
  luxuryTaxLine: number
  firstApron: number
  secondApron: number
  minimumTeamSalary: number
  minimumPlayerSalary: number
  midLevelException: number
  taxpayerMidLevel: number
  biannualException: number
  roomException: number
  veteranMinimum: number
}

export interface TeamCapSheet {
  teamId: number
  teamName: string
  teamAbbreviation: string
  wins: number
  losses: number
  totalSalary: number
  capSpace: number
  taxOverage: number
  firstApronOverage: number
  secondApronOverage: number
  isOverCap: boolean
  isOverLuxuryTax: boolean
  isOverFirstApron: boolean
  isOverSecondApron: boolean
  availableMLE: boolean
  availableBiannual: boolean
  tradeExceptions: unknown[]
}

export interface DraftPick {
  id: number
  originalTeamId: number
  originalTeamName: string
  currentTeamId: number
  currentTeamName: string
  year: number
  round: number
  isProtected: boolean
  protectionDetails: string | null
  isSwap: boolean
  isTradable: boolean
}

export interface ContractTier {
  id: 'minimum' | 'biannual' | 'room-mle' | 'mle' | 'max'
  label: string
  firstYearSalary: number
  maxYears: number
  eligible: boolean
}

export interface ContractOptions {
  playerId: number
  playerName: string
  yearsExperience: number
  birdRightsType: string | null
  maxYears: number
  maxSalary: number
  maxOfferable: number
  capRoom: number
  raisePct: number
  tiers: ContractTier[]
}

export interface SignRequest {
  years: number
  firstYearSalary: number
}

export interface TradeValidationTeamInput {
  teamId: number
  sendingPlayerIds: number[]
  receivingPlayerIds: number[]
  sendingPickIds: number[]
  receivingPickIds: number[]
}

export interface TradeValidationRequest {
  teams: TradeValidationTeamInput[]
}

export interface TradeValidationTeamResult {
  teamId: number
  teamName: string
  salaryOut: number
  salaryIn: number
  netSalaryChange: number
  isValid: boolean
  violations: string[]
  allowances: string[]
  newTotalSalary: number
  newCapStatus: string
}

export interface TradeValidationResult {
  isValid: boolean
  teams: TradeValidationTeamResult[]
  summary: string
  appliedRules: string[]
}

// A trade being built in-app. Exactly two sides for now (multi-team trades are a
// known future extension — plan/notes.md, Known Challenges #5).
export interface TradeSide {
  teamId: number
  playersOut: number[]
  picksOut: number[]
}

export interface TradeDraft {
  sides: [TradeSide, TradeSide]
  lastValidation: TradeValidationResult | null
}
