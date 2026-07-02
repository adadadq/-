export interface HealthResponse {
  status: "ok";
  service: "tennis-scoring-api";
  timestamp: string;
}

export interface TeacherAuthStatusResponse {
  authenticated: boolean;
  username: string | null;
  expiresAt: string | null;
  configured: boolean;
}

export interface TeacherLoginRequest {
  username: string;
  password: string;
}

export interface TeacherLoginResponse {
  token: string;
  username: string;
  expiresAt: string;
}

export interface UpdateTeacherPasswordRequest {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

export interface UpdateTeacherPasswordResponse {
  username: string;
  updatedAt: string;
}

export interface NetworkInfoResponse {
  webPort: number;
  lanOrigins: string[];
}

export interface ScoringRule {
  type: "tie_break_7";
  winPoint: 7;
  requireTwoPointLead: false;
}

export type EventStatus = "draft" | "scheduled" | "in_progress" | "completed";
export type EventMatchType = "singles" | "doubles";
export type EventSeasonMode = "single" | "two_term";
export type EventSeasonTerm = "single" | "first_half" | "second_half";
export type DoublesLevel = "A" | "B" | "C";

export interface DoublesCourtAllocation {
  A: number;
  B: number;
  C: number;
}

export interface EventSummary {
  id: string;
  name: string;
  courtCount: number;
  matchType: EventMatchType;
  seasonMode: EventSeasonMode;
  seasonTerm: EventSeasonTerm;
  seriesId?: string;
  doublesCourtAllocation?: DoublesCourtAllocation;
  status: EventStatus;
  createdAt: string;
  updatedAt: string;
}

export interface EventListItem extends EventSummary {
  playerCount: number;
  groupCount: number;
  matchCount: number;
  completedMatchCount: number;
}

export interface EventDetail extends EventSummary {
  scoringRule: ScoringRule;
  viewToken: string;
  leaderScoreEnabled: boolean;
  leaderScorePasswordHash: string;
  leaderScorePasswordSalt: string;
  leaderScoreExpiresAt: string | null;
  leaderScoreUpdatedAt: string | null;
  leaderScoreSessionSecret: string;
}

export interface PublicEventDetail extends EventSummary {
  scoringRule: ScoringRule;
  viewToken: string;
}

export interface Player {
  id: string;
  eventId: string;
  name: string;
  studentNo: string;
  className: string;
  note: string;
  isSeed: boolean;
  doublesLevel?: DoublesLevel;
  finalScore?: number | null;
}

export interface PlayerDraft {
  name: string;
  studentNo: string;
  className?: string;
  note?: string;
  isSeed?: boolean;
  doublesLevel?: DoublesLevel;
}

export interface ImportErrorItem {
  row: number;
  field: "name" | "studentNo" | "className" | "note" | "isSeed" | "doublesLevel" | "row";
  message: string;
}

export interface RosterParseResult {
  players: PlayerDraft[];
  errors: ImportErrorItem[];
}

export interface CreateEventRequest {
  name: string;
  courtCount: number;
  seasonMode?: EventSeasonMode;
  matchType?: EventMatchType;
  doublesCourtAllocation?: DoublesCourtAllocation;
  secondTermMatchType?: EventMatchType;
  secondTermDoublesCourtAllocation?: DoublesCourtAllocation;
}

export interface CreateEventResponse {
  event: EventDetail;
  linkedEvents?: EventDetail[];
}

export interface EventResponse {
  event: EventDetail;
}

export interface UpdateEventRequest {
  name: string;
}

export interface UpdateEventResponse {
  event: EventDetail;
  linkedEvents?: EventDetail[];
}

export interface ListEventsResponse {
  events: EventListItem[];
}

export interface DeleteEventResponse {
  deletedEventId: string;
}

export interface ImportPlayersRequest {
  mode: "replace";
  players: PlayerDraft[];
}

export interface ImportPlayersResponse {
  players: Player[];
  importedCount: number;
}

export interface SecondTermLevelRange {
  level: DoublesLevel;
  fromRank: number;
  toRank: number;
}

export interface GenerateSecondTermRosterRequest {
  levelRanges?: SecondTermLevelRange[];
  forceReplace?: boolean;
}

export interface GenerateSecondTermRosterResponse {
  sourceEvent: EventDetail;
  targetEvent: EventDetail;
  players: Player[];
  importedCount: number;
  levelCounts: {
    A: number;
    B: number;
    C: number;
  };
}

export interface Group {
  id: string;
  eventId: string;
  name: string;
  playerIds: string[];
  seedPlayerIds?: string[];
  leaderPlayerId?: string;
}

export type GroupingMode = "by_group_count" | "by_players_per_group";

export interface RandomizeGroupsRequest {
  mode: GroupingMode;
  groupCount?: number;
  playersPerGroup?: number;
}

export interface SaveGroupDraft {
  id?: string;
  name: string;
  playerIds: string[];
  seedPlayerIds?: string[];
  leaderPlayerId?: string;
}

export interface UpdateGroupsRequest {
  groups: SaveGroupDraft[];
}

export interface UpdateGroupsResponse {
  groups: Group[];
}

export interface UpdateGroupLeaderRequest {
  leaderPlayerId: string;
}

export interface UpdateGroupLeaderResponse {
  group: Group;
}

export type MatchStatus = "not_started" | "completed";

export interface Match {
  id: string;
  eventId: string;
  groupId: string;
  roundNo: number;
  courtNo: number;
  sequenceNo: number;
  playerAId: string;
  playerBId: string;
  playerATeamIds?: string[];
  playerBTeamIds?: string[];
  scoreA: number | null;
  scoreB: number | null;
  winnerId: string | null;
  status: MatchStatus;
}

export interface ScheduleResponse {
  matches: Match[];
}

export interface ScoreRequest {
  scoreA: number;
  scoreB: number;
}

export interface ScoreResponse {
  match: Match;
}

export interface UpdatePlayerFinalScoreRequest {
  finalScore: number | null;
}

export interface UpdatePlayerFinalScoreResponse {
  player: Player;
}

export interface LeaderScoreSettingsResponse {
  enabled: boolean;
  expiresAt: string | null;
  updatedAt: string | null;
  hasPassword: boolean;
  status: "disabled" | "active" | "expired";
}

export interface UpdateLeaderScoreSettingsRequest {
  enabled: boolean;
  password?: string;
  expiresAt: string | null;
}

export interface LeaderScoreLoginRequest {
  studentNo: string;
  password: string;
}

export interface LeaderScorePublicStatusResponse {
  event: PublicEventDetail;
  settings: LeaderScoreSettingsResponse;
}

export interface LeaderScoreSessionResponse {
  token: string;
  event: PublicEventDetail;
  player: Player;
  group: Group;
  players: Player[];
  matches: Match[];
  rankings: RankingItem[];
  settings: LeaderScoreSettingsResponse;
}

export interface RankingItem {
  playerId: string;
  playerIds?: string[];
  groupId: string;
  rank: number;
  played: number;
  wins: number;
  losses: number;
  pointsFor: number;
  pointsAgainst: number;
  pointDiff: number;
  tieNote: string;
}

export interface RankingsResponse {
  rankings: RankingItem[];
}

export interface ViewerEventResponse {
  event: PublicEventDetail;
  players: Player[];
  groups: Group[];
  matches: Match[];
  rankings: RankingItem[];
}

export interface ExportPackage {
  version: 1;
  exportedAt: string;
  event: EventDetail;
  players: Player[];
  groups: Group[];
  matches: Match[];
  rankings: RankingItem[];
}

export interface ImportPackageResponse {
  event: EventDetail;
  players: Player[];
  groups: Group[];
  matches: Match[];
  rankings: RankingItem[];
}

export interface BackupListItem {
  id: string;
  filename: string;
  createdAt: string;
  reason: string;
  eventCount: number;
  sizeBytes: number;
}

export interface BackupListResponse {
  backups: BackupListItem[];
}

export interface CreateBackupResponse {
  backup: BackupListItem;
}

export interface RestoreBackupResponse {
  backup: BackupListItem;
  safetyBackup: BackupListItem;
  eventCount: number;
}

export type OperationActorType = "teacher" | "leader" | "system";

export interface OperationActor {
  type: OperationActorType;
  name: string;
  studentNo?: string;
}

export interface OperationLogEntry {
  id: string;
  createdAt: string;
  action: string;
  actor: OperationActor;
  eventId: string | null;
  eventName: string | null;
  summary: string;
  details?: Record<string, string | number | boolean | null>;
}

export interface OperationLogResponse {
  logs: OperationLogEntry[];
}
