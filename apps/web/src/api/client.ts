import type {
  CreateEventRequest,
  CreateEventResponse,
  CreateBackupResponse,
  DeleteEventResponse,
  DoublesLevel,
  HealthResponse,
  EventDetail,
  EventResponse,
  ExportPackage,
  GenerateSecondTermRosterRequest,
  GenerateSecondTermRosterResponse,
  Group,
  ImportPackageResponse,
  ImportPlayersRequest,
  ImportPlayersResponse,
  LeaderScoreLoginRequest,
  LeaderScorePublicStatusResponse,
  LeaderScoreSessionResponse,
  LeaderScoreSettingsResponse,
  ListEventsResponse,
  Match,
  NetworkInfoResponse,
  BackupListResponse,
  OperationLogResponse,
  Player,
  PlayerDraft,
  RandomizeGroupsRequest,
  RankingsResponse,
  ScheduleResponse,
  ScoreRequest,
  ScoreResponse,
  RestoreBackupResponse,
  TeacherAuthStatusResponse,
  TeacherLoginRequest,
  TeacherLoginResponse,
  UpdateTeacherPasswordRequest,
  UpdateTeacherPasswordResponse,
  UpdateGroupLeaderRequest,
  UpdateGroupLeaderResponse,
  UpdateEventRequest,
  UpdateEventResponse,
  UpdatePlayerFinalScoreRequest,
  UpdatePlayerFinalScoreResponse,
  UpdateGroupsRequest,
  UpdateGroupsResponse,
  UpdateLeaderScoreSettingsRequest,
  ViewerEventResponse
} from "@tennis-score/shared";

const teacherAuthTokenKey = "tennis-score-teacher-auth-token";
const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/u, "");

export function getTeacherAuthToken(): string {
  return localStorage.getItem(teacherAuthTokenKey) ?? "";
}

export function setTeacherAuthToken(token: string): void {
  if (token) {
    localStorage.setItem(teacherAuthTokenKey, token);
  } else {
    localStorage.removeItem(teacherAuthTokenKey);
  }
}

export function clearTeacherAuthToken(): void {
  localStorage.removeItem(teacherAuthTokenKey);
}

export async function getHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return request<HealthResponse>("/api/health", {
    signal,
    skipAuth: true
  });
}

export async function getTeacherAuthStatus(): Promise<TeacherAuthStatusResponse> {
  return request<TeacherAuthStatusResponse>("/api/auth/status");
}

export async function loginTeacher(payload: TeacherLoginRequest): Promise<TeacherLoginResponse> {
  const response = await request<TeacherLoginResponse>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify(payload),
    skipAuth: true
  });
  setTeacherAuthToken(response.token);
  return response;
}

export async function updateTeacherPassword(
  payload: UpdateTeacherPasswordRequest
): Promise<UpdateTeacherPasswordResponse> {
  return request<UpdateTeacherPasswordResponse>("/api/auth/password", {
    method: "PUT",
    body: JSON.stringify(payload)
  });
}

export async function listEvents(query = ""): Promise<ListEventsResponse> {
  const params = new URLSearchParams();

  if (query.trim()) {
    params.set("query", query.trim());
  }

  const suffix = params.toString() ? `?${params.toString()}` : "";
  return request<ListEventsResponse>(`/api/events${suffix}`);
}

export async function createEvent(payload: CreateEventRequest): Promise<CreateEventResponse> {
  return request<CreateEventResponse>("/api/events", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function getEvent(eventId: string): Promise<{ event: EventDetail }> {
  return request<{ event: EventDetail }>(`/api/events/${eventId}`);
}

export async function updateEvent(
  eventId: string,
  payload: UpdateEventRequest
): Promise<UpdateEventResponse> {
  return request<UpdateEventResponse>(`/api/events/${eventId}`, {
    method: "PUT",
    body: JSON.stringify(payload)
  });
}

export async function deleteEvent(eventId: string): Promise<DeleteEventResponse> {
  return request<DeleteEventResponse>(`/api/events/${eventId}`, {
    method: "DELETE"
  });
}

export async function getPlayers(eventId: string): Promise<{ players: Player[] }> {
  return request<{ players: Player[] }>(`/api/events/${eventId}/players`);
}

export async function getGroups(eventId: string): Promise<{ groups: Group[] }> {
  return request<{ groups: Group[] }>(`/api/events/${eventId}/groups`);
}

export async function getSchedule(eventId: string): Promise<{ matches: Match[] }> {
  return request<{ matches: Match[] }>(`/api/events/${eventId}/schedule`);
}

export async function getRankings(
  eventId: string,
  filters?: { groupId?: string; className?: string }
): Promise<RankingsResponse> {
  const params = new URLSearchParams();

  if (filters?.groupId) {
    params.set("groupId", filters.groupId);
  }

  if (filters?.className) {
    params.set("className", filters.className);
  }

  const query = params.toString();
  return request<RankingsResponse>(`/api/events/${eventId}/rankings${query ? `?${query}` : ""}`);
}

export async function generateSecondTermRoster(
  eventId: string,
  payload: GenerateSecondTermRosterRequest = {}
): Promise<GenerateSecondTermRosterResponse> {
  return request<GenerateSecondTermRosterResponse>(
    `/api/events/${eventId}/season/generate-second-term-roster`,
    {
      method: "POST",
      body: JSON.stringify(payload)
    }
  );
}

export async function importPlayers(
  eventId: string,
  payload: ImportPlayersRequest
): Promise<ImportPlayersResponse> {
  return request<ImportPlayersResponse>(`/api/events/${eventId}/players/import`, {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function updatePlayer(
  eventId: string,
  playerId: string,
  payload: Omit<Partial<PlayerDraft>, "doublesLevel"> & { doublesLevel?: DoublesLevel | "" }
): Promise<{ player: Player }> {
  return request<{ player: Player }>(`/api/events/${eventId}/players/${playerId}`, {
    method: "PUT",
    body: JSON.stringify(payload)
  });
}

export async function updatePlayerFinalScore(
  eventId: string,
  playerId: string,
  payload: UpdatePlayerFinalScoreRequest
): Promise<UpdatePlayerFinalScoreResponse> {
  return request<UpdatePlayerFinalScoreResponse>(`/api/events/${eventId}/players/${playerId}/final-score`, {
    method: "PUT",
    body: JSON.stringify(payload)
  });
}

export async function randomizeGroups(
  eventId: string,
  payload: RandomizeGroupsRequest
): Promise<UpdateGroupsResponse> {
  return request<UpdateGroupsResponse>(`/api/events/${eventId}/groups/randomize`, {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function updateGroups(
  eventId: string,
  payload: UpdateGroupsRequest
): Promise<UpdateGroupsResponse> {
  return request<UpdateGroupsResponse>(`/api/events/${eventId}/groups`, {
    method: "PUT",
    body: JSON.stringify(payload)
  });
}

export async function updateGroupLeader(
  eventId: string,
  groupId: string,
  payload: UpdateGroupLeaderRequest
): Promise<UpdateGroupLeaderResponse> {
  return request<UpdateGroupLeaderResponse>(`/api/events/${eventId}/groups/${groupId}/leader`, {
    method: "PUT",
    body: JSON.stringify(payload)
  });
}

export async function generateSchedule(eventId: string): Promise<ScheduleResponse> {
  return request<ScheduleResponse>(`/api/events/${eventId}/schedule/generate`, {
    method: "POST"
  });
}

export async function saveScore(
  eventId: string,
  matchId: string,
  payload: ScoreRequest
): Promise<ScoreResponse> {
  return request<ScoreResponse>(`/api/events/${eventId}/matches/${matchId}/score`, {
    method: "PUT",
    body: JSON.stringify(payload)
  });
}

export async function clearScore(eventId: string, matchId: string): Promise<ScoreResponse> {
  return request<ScoreResponse>(`/api/events/${eventId}/matches/${matchId}/score`, {
    method: "DELETE"
  });
}

export async function getLeaderScoreSettings(
  eventId: string
): Promise<LeaderScoreSettingsResponse> {
  return request<LeaderScoreSettingsResponse>(`/api/events/${eventId}/leader-score-settings`);
}

export async function updateLeaderScoreSettings(
  eventId: string,
  payload: UpdateLeaderScoreSettingsRequest
): Promise<LeaderScoreSettingsResponse> {
  return request<LeaderScoreSettingsResponse>(`/api/events/${eventId}/leader-score-settings`, {
    method: "PUT",
    body: JSON.stringify(payload)
  });
}

export async function disableLeaderScoreSettings(
  eventId: string
): Promise<LeaderScoreSettingsResponse> {
  return request<LeaderScoreSettingsResponse>(`/api/events/${eventId}/leader-score-settings`, {
    method: "DELETE"
  });
}

export async function getLeaderScorePublicStatus(
  eventId: string
): Promise<LeaderScorePublicStatusResponse> {
  return request<LeaderScorePublicStatusResponse>(`/api/leader-score/${eventId}/status`, {
    skipAuth: true
  });
}

export async function loginLeaderScore(
  eventId: string,
  payload: LeaderScoreLoginRequest
): Promise<LeaderScoreSessionResponse> {
  return request<LeaderScoreSessionResponse>(`/api/leader-score/${eventId}/login`, {
    method: "POST",
    body: JSON.stringify(payload),
    skipAuth: true
  });
}

export async function getLeaderScoreSession(token: string): Promise<LeaderScoreSessionResponse> {
  return request<LeaderScoreSessionResponse>("/api/leader-score/session", {
    headers: {
      Authorization: `Bearer ${token}`
    }
  });
}

export async function saveLeaderScore(
  token: string,
  matchId: string,
  payload: ScoreRequest
): Promise<ScoreResponse> {
  return request<ScoreResponse>(`/api/leader-score/matches/${matchId}/score`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify(payload)
  });
}

export async function clearLeaderScore(token: string, matchId: string): Promise<ScoreResponse> {
  return request<ScoreResponse>(`/api/leader-score/matches/${matchId}/score`, {
    method: "DELETE",
    headers: {
      Authorization: `Bearer ${token}`
    }
  });
}

export async function getViewerEvent(viewToken: string): Promise<ViewerEventResponse> {
  return request<ViewerEventResponse>(`/api/view/${viewToken}`, {
    skipAuth: true
  });
}

export async function exportEventPackage(eventId: string): Promise<ExportPackage> {
  return request<ExportPackage>(`/api/events/${eventId}/export`);
}

export async function importEventPackage(payload: ExportPackage): Promise<ImportPackageResponse> {
  return request<ImportPackageResponse>("/api/events/import-package", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function completeEvent(eventId: string): Promise<EventResponse> {
  return request<EventResponse>(`/api/events/${eventId}/complete`, {
    method: "PUT"
  });
}

export async function getNetworkInfo(): Promise<NetworkInfoResponse> {
  return request<NetworkInfoResponse>("/api/network-info");
}

export async function listBackups(): Promise<BackupListResponse> {
  return request<BackupListResponse>("/api/backups");
}

export async function createBackup(): Promise<CreateBackupResponse> {
  return request<CreateBackupResponse>("/api/backups", {
    method: "POST"
  });
}

export async function restoreBackup(backupId: string): Promise<RestoreBackupResponse> {
  return request<RestoreBackupResponse>(`/api/backups/${backupId}/restore`, {
    method: "POST"
  });
}

export async function listOperationLogs(filters?: {
  eventId?: string;
  limit?: number;
}): Promise<OperationLogResponse> {
  const params = new URLSearchParams();

  if (filters?.eventId) {
    params.set("eventId", filters.eventId);
  }

  if (filters?.limit) {
    params.set("limit", String(filters.limit));
  }

  const query = params.toString();
  return request<OperationLogResponse>(`/api/operation-logs${query ? `?${query}` : ""}`);
}

type ApiRequestInit = RequestInit & { skipAuth?: boolean };

function request<T>(url: string, init?: ApiRequestInit): Promise<T> {
  const token = init?.skipAuth ? "" : getTeacherAuthToken();

  return fetch(buildApiUrl(url), {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {})
    }
  }).then(async (response) => {
    const contentType = response.headers.get("content-type") ?? "";
    const data = contentType.includes("application/json")
      ? await response.json()
      : await response.text();

    if (!response.ok) {
      const message =
        data && typeof data === "object" && "message" in data
          ? String((data as { message?: unknown }).message ?? "请求失败")
          : typeof data === "string"
            ? data
            : "请求失败";

      throw new Error(message);
    }

    return data as T;
  });
}

function buildApiUrl(url: string): string {
  if (/^https?:\/\//iu.test(url)) {
    return url;
  }

  if (!apiBaseUrl) {
    return url;
  }

  if (apiBaseUrl.endsWith("/api") && url.startsWith("/api/")) {
    return `${apiBaseUrl}${url.slice("/api".length)}`;
  }

  return `${apiBaseUrl}${url.startsWith("/") ? url : `/${url}`}`;
}
