import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import crypto from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  isPositiveInteger,
  normalizeRequiredText,
  type CreateEventRequest,
  type CreateEventResponse,
  type DeleteEventResponse,
  type DoublesCourtAllocation,
  type DoublesLevel,
  type EventDetail,
  type EventListItem,
  type EventStatus,
  type EventMatchType,
  type EventSeasonMode,
  type EventSeasonTerm,
  type EventResponse,
  type ExportPackage,
  type GenerateSecondTermRosterRequest,
  type GenerateSecondTermRosterResponse,
  type Group,
  type HealthResponse,
  type ImportErrorItem,
  type ImportPackageResponse,
  type ImportPlayersRequest,
  type ImportPlayersResponse,
  type LeaderScoreLoginRequest,
  type LeaderScorePublicStatusResponse,
  type LeaderScoreSessionResponse,
  type LeaderScoreSettingsResponse,
  type ListEventsResponse,
  type Match,
  type NetworkInfoResponse,
  type OperationActor,
  type OperationLogResponse,
  type Player,
  type PlayerDraft,
  type PublicEventDetail,
  type RankingItem,
  type RankingsResponse,
  type BackupListResponse,
  type CreateBackupResponse,
  type RestoreBackupResponse,
  type ScheduleResponse,
  type ScoreRequest,
  type ScoreResponse,
  type SecondTermLevelRange,
  type SaveGroupDraft,
  type TeacherAuthStatusResponse,
  type TeacherLoginRequest,
  type TeacherLoginResponse,
  type UpdateTeacherPasswordRequest,
  type UpdateTeacherPasswordResponse,
  type UpdateGroupLeaderRequest,
  type UpdateGroupLeaderResponse,
  type UpdateGroupsRequest,
  type UpdateGroupsResponse,
  type UpdateEventRequest,
  type UpdateEventResponse,
  type UpdatePlayerFinalScoreRequest,
  type UpdatePlayerFinalScoreResponse,
  type UpdateLeaderScoreSettingsRequest,
  type ViewerEventResponse
} from "@tennis-score/shared";
import { readDatabase, updateDatabase } from "./storage/jsonStore.js";
import {
  hashAdminPassword,
  readStoredAdminCredential,
  writeStoredAdminCredential,
  type StoredAdminCredential
} from "./storage/adminAuthStore.js";
import { createBackup, listBackups, restoreBackup } from "./storage/backupStore.js";
import { listOperationLogs, recordOperationLog } from "./storage/operationLogStore.js";
import { getApiRootDir, getDataDir } from "./storage/dataPaths.js";

const isWorkerRuntime = process.env.TENNIS_API_RUNTIME === "worker";

if (!isWorkerRuntime) {
  loadLocalEnv();
}

export const app = express();
const port = Number(process.env.API_PORT ?? 4380);
const apiHost = process.env.API_HOST ?? "127.0.0.1";
const webPort = Number(process.env.WEB_PORT ?? 5280);
const jsonBodyLimit = process.env.API_JSON_LIMIT ?? "10mb";
const teacherSessionDurationMs = 7 * 24 * 60 * 60 * 1000;
const leaderSessionDurationMs = 12 * 60 * 60 * 1000;
const loginRateLimitWindowMs = 60 * 1000;
const teacherLoginRateLimitMax = 20;
const leaderLoginRateLimitMax = 30;
const loginRateLimitBuckets = new Map<string, { count: number; resetAt: number }>();

validateStartupConfiguration();

app.use(cors({ origin: resolveCorsOrigin }));
app.use(express.json({ limit: jsonBodyLimit }));

app.get("/api/health", (_req, res) => {
  const payload: HealthResponse = {
    status: "ok",
    service: "tennis-scoring-api",
    timestamp: new Date().toISOString()
  };

  res.json(payload);
});

app.get("/api/network-info", (req, res) => {
  const resolvedWebPort = getRequestWebPort(req.get("origin") ?? req.get("referer")) ?? webPort;
  const payload: NetworkInfoResponse = {
    webPort: resolvedWebPort,
    lanOrigins: getLanAddresses().map((address) => `http://${address}:${resolvedWebPort}`)
  };

  res.json(payload);
});

app.get("/api/auth/status", async (req, res) => {
  try {
    const response = await buildTeacherAuthStatusResponse(req.headers.authorization);
    res.json(response);
  } catch (error) {
    sendRouteError(res, error);
  }
});

app.post("/api/auth/login", async (req, res) => {
  try {
    assertLoginRateAllowed(`teacher:${getRequestClientIp(req)}`, teacherLoginRateLimitMax);
  } catch (error) {
    sendRouteError(res, error);
    return;
  }

  const body = (req.body ?? {}) as Partial<TeacherLoginRequest>;
  const username = normalizeRequiredText(body.username);
  const password = normalizeRequiredText(body.password);
  const config = await getTeacherAuthConfig();

  if (!config.configured) {
    res.status(503).json({ message: "服务器未配置管理员账号，请先设置 ADMIN_USERNAME、ADMIN_PASSWORD 和 ADMIN_SESSION_SECRET" });
    return;
  }

  if (!username || !password) {
    res.status(400).json({ message: "请输入账号和密码" });
    return;
  }

  if (username !== config.username || !verifyTeacherPassword(password, config)) {
    res.status(401).json({ message: "账号或密码不正确" });
    return;
  }

  const issuedAtMs = Date.now();
  const expiresAtMs = issuedAtMs + teacherSessionDurationMs;
  const expiresAt = new Date(expiresAtMs).toISOString();
  const token = signTeacherSession({
    username,
    issuedAt: new Date(issuedAtMs).toISOString(),
    expiresAt
  }, config);
  const response: TeacherLoginResponse = {
    token,
    username,
    expiresAt
  };

  res.json(response);
});

app.use("/api", requireTeacherAuthForManagement);

app.put("/api/auth/password", async (req, res) => {
  try {
    const session = await requireTeacherSessionFromRequest(req.headers.authorization);
    const body = (req.body ?? {}) as Partial<UpdateTeacherPasswordRequest>;
    const currentPassword = normalizeRequiredText(body.currentPassword);
    const newPassword = normalizeRequiredText(body.newPassword);
    const confirmPassword = normalizeRequiredText(body.confirmPassword);
    const config = await getTeacherAuthConfig();

    if (!config.configured) {
      throw new RouteError(503, "服务器未配置管理员账号");
    }

    if (!currentPassword || !newPassword || !confirmPassword) {
      throw new RouteError(400, "请完整填写原密码、新密码和确认密码");
    }

    if (!verifyTeacherPassword(currentPassword, config)) {
      throw new RouteError(401, "原密码不正确");
    }

    if (newPassword.length < 8) {
      throw new RouteError(400, "新密码至少需要 8 位");
    }

    if (newPassword !== confirmPassword) {
      throw new RouteError(400, "两次输入的新密码不一致");
    }

    if (verifyTeacherPassword(newPassword, config)) {
      throw new RouteError(400, "新密码不能和原密码相同");
    }

    const updatedAt = new Date().toISOString();
    const { passwordHash, passwordSalt } = hashAdminPassword(newPassword);
    await writeStoredAdminCredential({
      username: session.username,
      passwordHash,
      passwordSalt,
      updatedAt
    });

    const response: UpdateTeacherPasswordResponse = {
      username: session.username,
      updatedAt
    };
    res.json(response);
  } catch (error) {
    sendRouteError(res, error);
  }
});

app.get("/api/backups", async (_req, res) => {
  const response: BackupListResponse = { backups: await listBackups() };
  res.json(response);
});

app.post("/api/backups", async (_req, res) => {
  const backup = await createBackup("老师手动创建备份");
  await safeRecordOperation({
    action: "backup.create",
    actor: teacherActor(),
    summary: `老师手动创建数据备份：${formatBackupTime(backup.createdAt)}`,
    details: {
      backupId: backup.id,
      eventCount: backup.eventCount,
      sizeBytes: backup.sizeBytes
    }
  });
  const response: CreateBackupResponse = { backup };
  res.status(201).json(response);
});

app.post("/api/backups/:backupId/restore", async (req, res) => {
  const result = await restoreBackup(req.params.backupId);
  await safeRecordOperation({
    action: "backup.restore",
    actor: teacherActor(),
    summary: `老师恢复数据备份：${formatBackupTime(result.backup.createdAt)}`,
    details: {
      backupId: result.backup.id,
      safetyBackupId: result.safetyBackup.id,
      eventCount: result.eventCount
    }
  });
  const response: RestoreBackupResponse = result;
  res.json(response);
});

app.get("/api/operation-logs", async (req, res) => {
  const eventId = typeof req.query.eventId === "string" ? req.query.eventId : "";
  const limit = typeof req.query.limit === "string" ? Number(req.query.limit) : undefined;
  const response: OperationLogResponse = {
    logs: await listOperationLogs({
      eventId: eventId || undefined,
      limit: Number.isFinite(limit) ? limit : undefined
    })
  };
  res.json(response);
});

app.get("/api/events", async (req, res) => {
  const database = await readDatabase();
  const query = normalizeRequiredText(
    typeof req.query.query === "string" ? req.query.query : ""
  ).toLowerCase();

  const events = database.events
    .map<EventListItem>((event) => {
      const eventMatches = database.matches.filter((match) => match.eventId === event.id);

      return {
        id: event.id,
        name: event.name,
        courtCount: event.courtCount,
        matchType: event.matchType,
        seasonMode: event.seasonMode,
        seasonTerm: event.seasonTerm,
        seriesId: event.seriesId,
        doublesCourtAllocation: event.doublesCourtAllocation,
        status: event.status,
        createdAt: event.createdAt,
        updatedAt: event.updatedAt,
        playerCount: database.players.filter((player) => player.eventId === event.id).length,
        groupCount: database.groups.filter((group) => group.eventId === event.id).length,
        matchCount: eventMatches.length,
        completedMatchCount: eventMatches.filter((match) => match.status === "completed").length
      };
    })
    .filter((event) => {
      if (!query) {
        return true;
      }

      return (
        event.name.toLowerCase().includes(query) ||
        event.id.toLowerCase().includes(query) ||
        event.status.toLowerCase().includes(query)
      );
    })
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));

  const response: ListEventsResponse = { events };
  res.json(response);
});

app.post("/api/events", async (req, res) => {
  const body = req.body as Partial<CreateEventRequest>;
  const name = normalizeRequiredText(body.name);
  const courtCount = Number(body.courtCount);
  const matchType = normalizeEventMatchType(body.matchType);
  const seasonMode = normalizeEventSeasonMode(body.seasonMode);

  if (!name) {
    res.status(400).json({ message: "赛事名称不能为空" });
    return;
  }

  if (!isPositiveInteger(courtCount)) {
    res.status(400).json({ message: "场地数量必须为正整数" });
    return;
  }

  const firstAllocationResult = getCreateEventDoublesAllocation(
    matchType,
    body.doublesCourtAllocation,
    courtCount
  );
  if (!firstAllocationResult.ok) {
    res.status(400).json({ message: firstAllocationResult.message });
    return;
  }

  const secondTermMatchType = normalizeEventMatchType(body.secondTermMatchType);
  const secondAllocationResult = getCreateEventDoublesAllocation(
    secondTermMatchType,
    body.secondTermDoublesCourtAllocation,
    courtCount
  );
  if (seasonMode === "two_term" && !secondAllocationResult.ok) {
    res.status(400).json({ message: secondAllocationResult.message });
    return;
  }

  const firstDoublesCourtAllocation = firstAllocationResult.ok
    ? firstAllocationResult.value
    : undefined;
  const secondTermDoublesCourtAllocation = secondAllocationResult.ok
    ? secondAllocationResult.value
    : undefined;
  const now = new Date().toISOString();
  const seriesId = seasonMode === "two_term" ? crypto.randomUUID() : undefined;
  const event = buildEventDetail({
    name: seasonMode === "two_term" ? `${name}（上半学期）` : name,
    courtCount,
    matchType,
    doublesCourtAllocation: firstDoublesCourtAllocation,
    seasonMode,
    seasonTerm: seasonMode === "two_term" ? "first_half" : "single",
    seriesId,
    now
  });
  const linkedEvents =
    seasonMode === "two_term"
      ? [
          event,
          buildEventDetail({
            name: `${name}（下半学期）`,
            courtCount,
            matchType: secondTermMatchType,
            doublesCourtAllocation: secondTermDoublesCourtAllocation,
            seasonMode,
            seasonTerm: "second_half",
            seriesId,
            now
          })
        ]
      : [event];

  await updateDatabase((database) => ({
    ...database,
    events: [...database.events, ...linkedEvents]
  }));
  await safeRecordOperation({
    action: "event.create",
    actor: teacherActor(),
    eventId: event.id,
    eventName: event.name,
    summary: `老师创建赛事：${event.name}`,
    details: {
      courtCount: event.courtCount,
      matchType: event.matchType,
      seasonMode: event.seasonMode,
      seasonTerm: event.seasonTerm,
      linkedEventCount: linkedEvents.length,
      doublesCourtAllocation: event.doublesCourtAllocation
        ? `甲${event.doublesCourtAllocation.A}/乙${event.doublesCourtAllocation.B}/丙${event.doublesCourtAllocation.C}`
        : null
    }
  });

  const response: CreateEventResponse = { event, linkedEvents };
  res.status(201).json(response);
});

app.get("/api/events/:eventId", async (req, res) => {
  const database = await readDatabase();
  const event = database.events.find((item) => item.id === req.params.eventId);

  if (!event) {
    res.status(404).json({ message: "赛事不存在" });
    return;
  }

  res.json({ event });
});

app.put("/api/events/:eventId", async (req, res) => {
  const eventId = req.params.eventId;
  const body = req.body as Partial<UpdateEventRequest>;
  const requestedName = normalizeRequiredText(body.name);
  const database = await readDatabase();
  const event = database.events.find((item) => item.id === eventId);

  if (!event) {
    res.status(404).json({ message: "赛事不存在" });
    return;
  }

  if (!requestedName) {
    res.status(400).json({ message: "赛事名称不能为空" });
    return;
  }

  const now = new Date().toISOString();
  const baseName =
    event.seasonMode === "two_term" ? normalizeSeasonBaseName(requestedName) : requestedName;
  if (!baseName) {
    res.status(400).json({ message: "赛事名称不能为空" });
    return;
  }

  const seriesId = event.seriesId || event.id;
  let updatedEvent: EventDetail = event;
  let linkedEvents: EventDetail[] = [];

  await updateDatabase((current) => ({
    events: current.events.map((item) => {
      const shouldRename =
        event.seasonMode === "two_term"
          ? item.seasonMode === "two_term" && (item.seriesId || item.id) === seriesId
          : item.id === eventId;

      if (!shouldRename) {
        return item;
      }

      const nextEvent: EventDetail = {
        ...item,
        name:
          event.seasonMode === "two_term"
            ? formatSeasonEventName(baseName, item.seasonTerm)
            : requestedName,
        updatedAt: now
      };

      linkedEvents = [...linkedEvents, nextEvent];

      if (item.id === eventId) {
        updatedEvent = nextEvent;
      }

      return nextEvent;
    }),
    players: current.players,
    groups: current.groups,
    matches: current.matches
  }));
  await safeRecordOperation({
    action: "event.rename",
    actor: teacherActor(),
    eventId,
    eventName: updatedEvent.name,
    summary:
      event.seasonMode === "two_term"
        ? `老师重命名上下学期赛事：${baseName}`
        : `老师重命名赛事：${updatedEvent.name}`,
    details: {
      previousName: event.name,
      nextName: updatedEvent.name,
      linkedEventCount: linkedEvents.length
    }
  });

  const response: UpdateEventResponse = {
    event: updatedEvent,
    ...(event.seasonMode === "two_term" ? { linkedEvents: linkedEvents.sort(sortSeasonEventsByTerm) } : {})
  };
  res.json(response);
});

app.delete("/api/events/:eventId", async (req, res) => {
  const eventId = req.params.eventId;
  const database = await readDatabase();
  const event = database.events.find((event) => event.id === eventId);

  if (!event) {
    res.status(404).json({ message: "赛事不存在" });
    return;
  }

  await createBackup(`删除赛事前自动备份：${event.name}`);
  await updateDatabase((current) => ({
    events: current.events.filter((event) => event.id !== eventId),
    players: current.players.filter((player) => player.eventId !== eventId),
    groups: current.groups.filter((group) => group.eventId !== eventId),
    matches: current.matches.filter((match) => match.eventId !== eventId)
  }));
  await safeRecordOperation({
    action: "event.delete",
    actor: teacherActor(),
    eventId,
    eventName: event.name,
    summary: `老师删除赛事：${event.name}`,
    details: {
      playerCount: database.players.filter((player) => player.eventId === eventId).length,
      matchCount: database.matches.filter((match) => match.eventId === eventId).length
    }
  });

  const response: DeleteEventResponse = { deletedEventId: eventId };
  res.json(response);
});

app.get("/api/events/:eventId/players", async (req, res) => {
  const database = await readDatabase();

  if (!database.events.some((event) => event.id === req.params.eventId)) {
    res.status(404).json({ message: "赛事不存在" });
    return;
  }

  res.json({
    players: database.players.filter((player) => player.eventId === req.params.eventId)
  });
});

app.get("/api/events/:eventId/groups", async (req, res) => {
  const database = await readDatabase();

  if (!database.events.some((event) => event.id === req.params.eventId)) {
    res.status(404).json({ message: "赛事不存在" });
    return;
  }

  const players = database.players.filter((player) => player.eventId === req.params.eventId);
  const groups = normalizeGroupsSeedState(
    database.groups.filter((group) => group.eventId === req.params.eventId),
    players
  );

  res.json({
    groups
  });
});

app.post("/api/events/:eventId/players/import", async (req, res) => {
  const body = req.body as Partial<ImportPlayersRequest>;
  const eventId = req.params.eventId;

  if (body.mode !== "replace") {
    res.status(400).json({ message: "第一版仅支持 replace 导入模式" });
    return;
  }

  const drafts = Array.isArray(body.players) ? body.players : [];
  const errors = validatePlayerDrafts(drafts);

  if (errors.length > 0) {
    res.status(400).json({ message: "名单校验失败", errors });
    return;
  }

  const existingDatabase = await readDatabase();
  const event = existingDatabase.events.find((event) => event.id === eventId);
  if (!event) {
    res.status(404).json({ message: "赛事不存在" });
    return;
  }

  let importedPlayers: Player[] = [];
  await updateDatabase((database) => {
    const now = new Date().toISOString();
    importedPlayers = drafts.map((draft) => ({
      id: crypto.randomUUID(),
      eventId,
      name: normalizeRequiredText(draft.name),
      studentNo: normalizeRequiredText(draft.studentNo),
      className: normalizeRequiredText(draft.className),
      note: normalizeRequiredText(draft.note),
      isSeed: draft.isSeed === true,
      doublesLevel: normalizeDoublesLevel(draft.doublesLevel)
    }));

    return {
      events: database.events.map((item) =>
        item.id === eventId ? { ...item, status: "draft", updatedAt: now } : item
      ),
      groups: database.groups.filter((group) => group.eventId !== eventId),
      matches: database.matches.filter((match) => match.eventId !== eventId),
      players: [
        ...database.players.filter((player) => player.eventId !== eventId),
        ...importedPlayers
      ]
    };
  });
  await safeRecordOperation({
    action: "players.import",
    actor: teacherActor(),
    eventId,
    eventName: event.name,
    summary: `老师导入名单：${importedPlayers.length} 人`,
    details: {
      importedCount: importedPlayers.length,
      seedCount: importedPlayers.filter((player) => player.isSeed).length
    }
  });

  const response: ImportPlayersResponse = {
    players: importedPlayers,
    importedCount: importedPlayers.length
  };
  res.json(response);
});

app.post("/api/events/:eventId/groups/randomize", async (req, res) => {
  const eventId = req.params.eventId;
  const database = await readDatabase();
  const event = database.events.find((item) => item.id === eventId);

  if (!event) {
    res.status(404).json({ message: "赛事不存在" });
    return;
  }

  const eventPlayers = database.players.filter((player) => player.eventId === eventId);
  const groupCount = getFixedCourtGroupCount(event.courtCount, eventPlayers.length);

  if (!groupCount.ok) {
    res.status(400).json({ message: groupCount.message });
    return;
  }

  const groups =
    event.matchType === "doubles"
      ? buildDoublesLevelGroups(eventId, eventPlayers)
      : buildRandomGroups(eventId, eventPlayers, groupCount.value);

  if (event.matchType === "doubles" && groups.length === 0) {
    res.status(400).json({ message: "双打赛事需要先给学生设置甲乙丙组别" });
    return;
  }
  const now = new Date().toISOString();

  await updateDatabase((current) => ({
    events: current.events.map((item) =>
      item.id === eventId ? { ...item, status: "draft", updatedAt: now } : item
    ),
    matches: current.matches.filter((match) => match.eventId !== eventId),
    players: current.players,
    groups: [
      ...current.groups.filter((group) => group.eventId !== eventId),
      ...groups
    ]
  }));
  await safeRecordOperation({
    action: "groups.randomize",
    actor: teacherActor(),
    eventId,
    eventName: event.name,
    summary: `老师随机分组：${groups.length} 组`,
    details: {
      groupCount: groups.length,
      playerCount: eventPlayers.length,
      seedCount: eventPlayers.filter((player) => player.isSeed).length
    }
  });

  const response: UpdateGroupsResponse = { groups };
  res.json(response);
});

app.put("/api/events/:eventId/groups", async (req, res) => {
  const eventId = req.params.eventId;
  const body = req.body as Partial<UpdateGroupsRequest>;
  const database = await readDatabase();
  const event = database.events.find((item) => item.id === eventId);

  if (!event) {
    res.status(404).json({ message: "赛事不存在" });
    return;
  }

  const eventPlayers = database.players.filter((player) => player.eventId === eventId);
  const seedPlayerIds = new Set(
    eventPlayers.filter((player) => player.isSeed).map((player) => player.id)
  );
  const drafts = Array.isArray(body.groups) ? body.groups : [];
  const errors = validateGroups(drafts, eventPlayers);

  if (errors.length > 0) {
    res.status(400).json({ message: errors[0] });
    return;
  }

  const expectedGroupCount =
    event.matchType === "doubles" ? countDoublesLevelGroups(eventPlayers) : event.courtCount;

  if (drafts.length !== expectedGroupCount) {
    res.status(400).json({
      message:
        event.matchType === "doubles"
          ? `双打赛事应按甲乙丙生成小组：当前 ${drafts.length} 组，应为 ${expectedGroupCount} 组。`
          : `组数必须等于场地数：当前 ${drafts.length} 组，赛事设置为 ${event.courtCount} 片场地。`
    });
    return;
  }

  const groups = drafts
    .filter((group) => group.playerIds.length > 0)
    .map<Group>((group, index) => ({
      id: group.id || crypto.randomUUID(),
      eventId,
      name: normalizeRequiredText(group.name) || formatGroupName(index),
      playerIds: group.playerIds,
      seedPlayerIds: getSeedPlayerIdsForGroup(group.playerIds, seedPlayerIds),
      leaderPlayerId: getValidLeaderPlayerId(group.leaderPlayerId, group.playerIds)
    }));
  const now = new Date().toISOString();

  await updateDatabase((current) => ({
    events: current.events.map((event) =>
      event.id === eventId ? { ...event, status: "draft", updatedAt: now } : event
    ),
    matches: current.matches.filter((match) => match.eventId !== eventId),
    players: current.players,
    groups: [
      ...current.groups.filter((group) => group.eventId !== eventId),
      ...groups
    ]
  }));
  await safeRecordOperation({
    action: "groups.save",
    actor: teacherActor(),
    eventId,
    eventName: event.name,
    summary: `老师保存分组：${groups.length} 组`,
    details: {
      groupCount: groups.length,
      playerCount: groups.reduce((sum, group) => sum + group.playerIds.length, 0)
    }
  });

  const response: UpdateGroupsResponse = { groups };
  res.json(response);
});

app.put("/api/events/:eventId/groups/:groupId/leader", async (req, res) => {
  const eventId = req.params.eventId;
  const groupId = req.params.groupId;
  const body = req.body as Partial<UpdateGroupLeaderRequest>;
  const leaderPlayerId = typeof body.leaderPlayerId === "string" ? body.leaderPlayerId : "";
  const database = await readDatabase();
  const event = database.events.find((item) => item.id === eventId);

  if (!event) {
    res.status(404).json({ message: "赛事不存在" });
    return;
  }

  const group = database.groups.find((item) => item.eventId === eventId && item.id === groupId);
  if (!group) {
    res.status(404).json({ message: "小组不存在" });
    return;
  }

  if (leaderPlayerId && !group.playerIds.includes(leaderPlayerId)) {
    res.status(400).json({ message: "组长必须属于当前小组" });
    return;
  }

  const now = new Date().toISOString();
  const nextGroup: Group = {
    ...group,
    leaderPlayerId
  };

  await updateDatabase((current) => ({
    events: current.events.map((item) =>
      item.id === eventId ? { ...item, updatedAt: now } : item
    ),
    players: current.players,
    groups: current.groups.map((item) =>
      item.eventId === eventId && item.id === groupId ? nextGroup : item
    ),
    matches: current.matches
  }));
  const leaderPlayer = database.players.find((player) => player.id === leaderPlayerId);
  await safeRecordOperation({
    action: "groups.leader",
    actor: teacherActor(),
    eventId,
    eventName: event.name,
    summary: leaderPlayer
      ? `老师设置${group.name}组长：${leaderPlayer.name}`
      : `老师清空${group.name}组长`,
    details: {
      groupName: group.name,
      leaderPlayerId: leaderPlayerId || null,
      leaderName: leaderPlayer?.name ?? null
    }
  });

  const response: UpdateGroupLeaderResponse = { group: nextGroup };
  res.json(response);
});

app.get("/api/events/:eventId/schedule", async (req, res) => {
  const database = await readDatabase();

  if (!database.events.some((event) => event.id === req.params.eventId)) {
    res.status(404).json({ message: "赛事不存在" });
    return;
  }

  const response: ScheduleResponse = {
    matches: database.matches
      .filter((match) => match.eventId === req.params.eventId)
      .sort(sortMatches)
  };
  res.json(response);
});

app.post("/api/events/:eventId/schedule/generate", async (req, res) => {
  const eventId = req.params.eventId;
  const database = await readDatabase();
  const event = database.events.find((item) => item.id === eventId);

  if (!event) {
    res.status(404).json({ message: "赛事不存在" });
    return;
  }

  const players = database.players.filter((player) => player.eventId === eventId);
  const groups = normalizeGroupsSeedState(
    database.groups.filter((group) => group.eventId === eventId),
    players
  );

  if (groups.length === 0) {
    res.status(400).json({ message: "请先完成分组" });
    return;
  }

  const playerIds = new Set(players.map((player) => player.id));
  const invalidGroup = groups.find((group) =>
    group.playerIds.some((playerId) => !playerIds.has(playerId))
  );

  if (invalidGroup) {
    res.status(400).json({ message: `${invalidGroup.name} 包含无效学生，请重新分组` });
    return;
  }

  const minimumPlayerCount = event.matchType === "doubles" ? 4 : 2;
  if (groups.some((group) => group.playerIds.length < minimumPlayerCount)) {
    res.status(400).json({
      message:
        event.matchType === "doubles"
          ? "每个双打小组至少需要 4 名学生才能生成赛程"
          : "每个小组至少需要 2 名学生才能生成赛程"
    });
    return;
  }

  const expectedGroupCount =
    event.matchType === "doubles" ? countDoublesLevelGroups(players) : event.courtCount;
  if (groups.length !== expectedGroupCount) {
    res.status(400).json({
      message:
        event.matchType === "doubles"
          ? `双打赛事应按甲乙丙生成小组：当前 ${groups.length} 组，应为 ${expectedGroupCount} 组。`
          : `组数必须等于场地数：当前 ${groups.length} 组，赛事设置为 ${event.courtCount} 片场地。`
    });
    return;
  }

  const matches =
    event.matchType === "doubles"
      ? assignDoublesGroupsToFixedCourts(eventId, groups)
      : assignGroupsToFixedCourts(eventId, groups);
  const now = new Date().toISOString();

  await updateDatabase((current) => ({
    events: current.events.map((item) =>
      item.id === eventId ? { ...item, status: "scheduled", updatedAt: now } : item
    ),
    players: current.players,
    groups: [
      ...current.groups.filter((group) => group.eventId !== eventId),
      ...groups
    ],
    matches: [
      ...current.matches.filter((match) => match.eventId !== eventId),
      ...matches
    ]
  }));
  await safeRecordOperation({
    action: "schedule.generate",
    actor: teacherActor(),
    eventId,
    eventName: event.name,
    summary: `老师生成赛程：${matches.length} 场比赛`,
    details: {
      groupCount: groups.length,
      matchCount: matches.length
    }
  });

  const response: ScheduleResponse = { matches };
  res.json(response);
});

app.put("/api/events/:eventId/matches/:matchId/score", async (req, res) => {
  const eventId = req.params.eventId;
  const matchId = req.params.matchId;
  const body = (req.body ?? {}) as Partial<ScoreRequest>;

  if (!isIntegerNumber(body.scoreA) || !isIntegerNumber(body.scoreB)) {
    res.status(400).json({ message: "比分必须为 0-7 的整数" });
    return;
  }

  const scoreA = body.scoreA;
  const scoreB = body.scoreB;
  const scoreError = validateMatchScore(scoreA, scoreB);

  if (scoreError) {
    res.status(400).json({ message: scoreError });
    return;
  }

  try {
    const response: ScoreResponse = await saveMatchScore(eventId, matchId, scoreA, scoreB);
    await logMatchScoreOperation(eventId, response.match, teacherActor(), "score.save");
    res.json(response);
  } catch (error) {
    sendRouteError(res, error);
  }
});

app.delete("/api/events/:eventId/matches/:matchId/score", async (req, res) => {
  const eventId = req.params.eventId;
  const matchId = req.params.matchId;

  try {
    const response: ScoreResponse = await clearMatchScore(eventId, matchId);
    await logMatchScoreOperation(eventId, response.match, teacherActor(), "score.clear");
    res.json(response);
  } catch (error) {
    sendRouteError(res, error);
  }
});

app.get("/api/events/:eventId/rankings", async (req, res) => {
  const eventId = req.params.eventId;
  const groupId = typeof req.query.groupId === "string" ? req.query.groupId : "";
  const className = typeof req.query.className === "string" ? req.query.className : "";
  const database = await readDatabase();

  if (!database.events.some((event) => event.id === eventId)) {
    res.status(404).json({ message: "赛事不存在" });
    return;
  }

  const rankings = calculateRankings({
    matchType: database.events.find((event) => event.id === eventId)?.matchType ?? "singles",
    groups: database.groups.filter((group) => group.eventId === eventId),
    matches: database.matches.filter((match) => match.eventId === eventId),
    players: database.players.filter((player) => player.eventId === eventId),
    groupId,
    className
  });
  const response: RankingsResponse = { rankings };
  res.json(response);
});

app.post("/api/events/:eventId/season/generate-second-term-roster", async (req, res) => {
  const sourceEventId = req.params.eventId;
  const body = (req.body ?? {}) as Partial<GenerateSecondTermRosterRequest>;
  const database = await readDatabase();
  const sourceEvent = database.events.find((event) => event.id === sourceEventId);

  if (!sourceEvent) {
    res.status(404).json({ message: "上半学期赛事不存在" });
    return;
  }

  if (sourceEvent.seasonMode !== "two_term" || sourceEvent.seasonTerm !== "first_half") {
    res.status(400).json({ message: "请在上半学期赛事中生成下半学期名单" });
    return;
  }

  if (sourceEvent.matchType !== "singles") {
    res.status(400).json({ message: "当前仅支持由上半学期单打排名生成下半学期名单" });
    return;
  }

  if (sourceEvent.status !== "completed") {
    res.status(400).json({ message: "请先完成上半学期赛事，再生成下半学期名单" });
    return;
  }

  const seriesId = sourceEvent.seriesId || sourceEvent.id;
  const targetEvent = database.events.find(
    (event) =>
      event.seasonMode === "two_term" &&
      event.seasonTerm === "second_half" &&
      (event.seriesId || event.id) === seriesId
  );

  if (!targetEvent) {
    res.status(404).json({ message: "未找到关联的下半学期赛事" });
    return;
  }

  const sourcePlayers = database.players.filter((player) => player.eventId === sourceEvent.id);
  const sourceGroups = normalizeGroupsSeedState(
    database.groups.filter((group) => group.eventId === sourceEvent.id),
    sourcePlayers
  );
  const sourceMatches = database.matches.filter((match) => match.eventId === sourceEvent.id);
  const incompleteMatchCount = sourceMatches.filter((match) => match.status !== "completed").length;

  if (sourceMatches.length === 0 || incompleteMatchCount > 0) {
    res.status(400).json({
      message:
        incompleteMatchCount > 0
          ? `上半学期还有 ${incompleteMatchCount} 场比赛未录入比分，不能生成下半学期名单`
          : "上半学期还没有赛程，不能生成下半学期名单"
    });
    return;
  }

  const targetPlayers = database.players.filter((player) => player.eventId === targetEvent.id);
  const targetGroups = database.groups.filter((group) => group.eventId === targetEvent.id);
  const targetMatches = database.matches.filter((match) => match.eventId === targetEvent.id);
  const targetHasData =
    targetPlayers.length > 0 ||
    targetGroups.length > 0 ||
    targetMatches.length > 0 ||
    targetEvent.status !== "draft";

  if (targetHasData && !body.forceReplace) {
    res.status(409).json({
      message: `下半学期已有数据：名单 ${targetPlayers.length} 人，小组 ${targetGroups.length} 个，比赛 ${targetMatches.length} 场。确认替换后再生成。`
    });
    return;
  }

  const rankings = calculateRankings({
    matchType: sourceEvent.matchType,
    groups: sourceGroups,
    matches: sourceMatches,
    players: sourcePlayers,
    groupId: "",
    className: ""
  });

  if (sourceGroups.length === 0 || rankings.length === 0) {
    res.status(400).json({ message: "上半学期还没有可用排名，无法生成下半学期名单" });
    return;
  }

  const levelRangesResult =
    targetEvent.matchType === "doubles" ? normalizeSecondTermLevelRanges(body.levelRanges, rankings.length) : null;

  if (levelRangesResult && !levelRangesResult.ok) {
    res.status(400).json({ message: levelRangesResult.message });
    return;
  }

  const levelRanges = levelRangesResult?.value ?? defaultSecondTermLevelRanges();
  const sourcePlayerMap = new Map(sourcePlayers.map((player) => [player.id, player]));
  const sourceGroupOrder = new Map(sourceGroups.map((group, index) => [group.id, index]));
  const now = new Date().toISOString();
  const nextPlayers = rankings
    .slice()
    .sort((left, right) => {
      const groupCompare =
        (sourceGroupOrder.get(left.groupId) ?? Number.MAX_SAFE_INTEGER) -
        (sourceGroupOrder.get(right.groupId) ?? Number.MAX_SAFE_INTEGER);
      return groupCompare || left.rank - right.rank;
    })
    .map<Player>((ranking) => {
      const sourcePlayer = sourcePlayerMap.get(ranking.playerId);

      if (!sourcePlayer) {
        throw new Error(`Missing source player ${ranking.playerId}`);
      }

      const doublesLevel =
        targetEvent.matchType === "doubles"
          ? getDoublesLevelFromFirstTermRank(ranking.rank, levelRanges)
          : undefined;

      return {
        id: crypto.randomUUID(),
        eventId: targetEvent.id,
        name: sourcePlayer.name,
        studentNo: sourcePlayer.studentNo,
        className: sourcePlayer.className,
        note: sourcePlayer.note,
        isSeed: ranking.rank <= 3,
        ...(doublesLevel ? { doublesLevel } : {})
      };
    });
  const levelCounts = countGeneratedDoublesLevels(nextPlayers);
  let updatedTargetEvent: EventDetail = targetEvent;

  await updateDatabase((current) => ({
    events: current.events.map((event) => {
      if (event.id !== targetEvent.id) {
        return event;
      }

      updatedTargetEvent = { ...event, status: "draft", updatedAt: now };
      return updatedTargetEvent;
    }),
    players: [
      ...current.players.filter((player) => player.eventId !== targetEvent.id),
      ...nextPlayers
    ],
    groups: current.groups.filter((group) => group.eventId !== targetEvent.id),
    matches: current.matches.filter((match) => match.eventId !== targetEvent.id)
  }));
  await safeRecordOperation({
    action: "season.generate-second-term-roster",
    actor: teacherActor(),
    eventId: targetEvent.id,
    eventName: targetEvent.name,
    summary: `老师由上半学期排名生成下半学期名单：${nextPlayers.length} 人`,
    details: {
      sourceEventId: sourceEvent.id,
      targetEventId: targetEvent.id,
      importedCount: nextPlayers.length,
      levelA: levelCounts.A,
      levelB: levelCounts.B,
      levelC: levelCounts.C,
      levelRanges: formatSecondTermLevelRanges(levelRanges)
    }
  });

  const response: GenerateSecondTermRosterResponse = {
    sourceEvent,
    targetEvent: updatedTargetEvent,
    players: nextPlayers,
    importedCount: nextPlayers.length,
    levelCounts
  };
  res.json(response);
});

app.put("/api/events/:eventId/complete", async (req, res) => {
  const eventId = req.params.eventId;
  const database = await readDatabase();
  const event = database.events.find((item) => item.id === eventId);

  if (!event) {
    res.status(404).json({ message: "赛事不存在" });
    return;
  }

  const eventMatches = database.matches.filter((match) => match.eventId === eventId);
  if (eventMatches.length === 0) {
    res.status(400).json({ message: "还没有赛程，不能完成赛事" });
    return;
  }

  let completedEvent: EventDetail = event;
  const now = new Date().toISOString();

  await updateDatabase((current) => ({
    events: current.events.map((item) => {
      if (item.id !== eventId) {
        return item;
      }

      completedEvent = { ...item, status: "completed", updatedAt: now };
      return completedEvent;
    }),
    players: current.players,
    groups: current.groups,
    matches: current.matches
  }));
  await safeRecordOperation({
    action: "event.complete",
    actor: teacherActor(),
    eventId,
    eventName: event.name,
    summary: `老师完成赛事：${event.name}`,
    details: {
      matchCount: eventMatches.length,
      completedMatchCount: eventMatches.filter((match) => match.status === "completed").length
    }
  });

  const response: EventResponse = { event: completedEvent };
  res.json(response);
});

app.get("/api/events/:eventId/leader-score-settings", async (req, res) => {
  const database = await readDatabase();
  const event = database.events.find((item) => item.id === req.params.eventId);

  if (!event) {
    res.status(404).json({ message: "赛事不存在" });
    return;
  }

  res.json(buildLeaderScoreSettingsResponse(event));
});

app.put("/api/events/:eventId/leader-score-settings", async (req, res) => {
  const eventId = req.params.eventId;
  const body = req.body as Partial<UpdateLeaderScoreSettingsRequest>;
  const database = await readDatabase();
  const event = database.events.find((item) => item.id === eventId);

  if (!event) {
    res.status(404).json({ message: "赛事不存在" });
    return;
  }

  const enabled = body.enabled === true;
  const password = normalizeRequiredText(body.password);
  const expiresAtError = validateLeaderScoreExpiresAt(body.expiresAt);

  if (expiresAtError) {
    res.status(400).json({ message: expiresAtError });
    return;
  }

  if (enabled && !password && !event.leaderScorePasswordHash) {
    res.status(400).json({ message: "开启组长录分前请先设置课堂口令" });
    return;
  }

  const missingLeaderGroup = enabled
    ? database.groups.find((group) => group.eventId === eventId && group.playerIds.length > 0 && !group.leaderPlayerId)
    : undefined;
  if (missingLeaderGroup) {
    res.status(400).json({ message: `请先为${missingLeaderGroup.name || "未命名小组"}选择组长，再开启组长录分` });
    return;
  }

  const now = new Date().toISOString();
  const passwordFields = password ? hashLeaderScorePassword(password) : null;
  let updatedEvent: EventDetail = event;

  await updateDatabase((current) => ({
    events: current.events.map((item) => {
      if (item.id !== eventId) {
        return item;
      }

      updatedEvent = {
        ...item,
        leaderScoreEnabled: enabled,
        leaderScorePasswordHash: passwordFields?.hash ?? item.leaderScorePasswordHash,
        leaderScorePasswordSalt: passwordFields?.salt ?? item.leaderScorePasswordSalt,
        leaderScoreExpiresAt: body.expiresAt ?? null,
        leaderScoreUpdatedAt: now,
        leaderScoreSessionSecret:
          passwordFields || item.leaderScoreEnabled !== enabled
            ? crypto.randomUUID()
            : item.leaderScoreSessionSecret,
        updatedAt: now
      };
      return updatedEvent;
    }),
    players: current.players,
    groups: current.groups,
    matches: current.matches
  }));
  await safeRecordOperation({
    action: "leader-score.update-settings",
    actor: teacherActor(),
    eventId,
    eventName: event.name,
    summary: enabled
      ? `老师开启组长录分${updatedEvent.leaderScoreExpiresAt ? `，有效至 ${formatDateTime(updatedEvent.leaderScoreExpiresAt)}` : ""}`
      : "老师保存组长录分设置为关闭",
    details: {
      enabled,
      expiresAt: updatedEvent.leaderScoreExpiresAt,
      passwordChanged: Boolean(passwordFields)
    }
  });

  const response: LeaderScoreSettingsResponse = buildLeaderScoreSettingsResponse(updatedEvent);
  res.json(response);
});

app.delete("/api/events/:eventId/leader-score-settings", async (req, res) => {
  const eventId = req.params.eventId;
  const database = await readDatabase();
  const event = database.events.find((item) => item.id === eventId);

  if (!event) {
    res.status(404).json({ message: "赛事不存在" });
    return;
  }

  const now = new Date().toISOString();
  let updatedEvent: EventDetail = event;

  await updateDatabase((current) => ({
    events: current.events.map((item) => {
      if (item.id !== eventId) {
        return item;
      }

      updatedEvent = {
        ...item,
        leaderScoreEnabled: false,
        leaderScoreExpiresAt: null,
        leaderScoreUpdatedAt: now,
        leaderScoreSessionSecret: crypto.randomUUID(),
        updatedAt: now
      };
      return updatedEvent;
    }),
    players: current.players,
    groups: current.groups,
    matches: current.matches
  }));
  await safeRecordOperation({
    action: "leader-score.disable",
    actor: teacherActor(),
    eventId,
    eventName: event.name,
    summary: "老师关闭组长录分",
    details: {
      enabled: false
    }
  });

  const response: LeaderScoreSettingsResponse = buildLeaderScoreSettingsResponse(updatedEvent);
  res.json(response);
});

app.post("/api/leader-score/:eventId/login", async (req, res) => {
  const eventId = req.params.eventId;
  const body = req.body as Partial<LeaderScoreLoginRequest>;
  const studentNo = normalizeRequiredText(body.studentNo);
  const password = normalizeRequiredText(body.password);

  if (!studentNo || !password) {
    res.status(400).json({ message: "请输入学号和课堂口令" });
    return;
  }

  try {
    assertLoginRateAllowed(`leader:${eventId}:${getRequestClientIp(req)}`, leaderLoginRateLimitMax);
    const response = await buildLeaderLoginResponse(eventId, studentNo, password);
    res.json(response);
  } catch (error) {
    sendRouteError(res, error);
  }
});

app.get("/api/leader-score/:eventId/status", async (req, res) => {
  const database = await readDatabase();
  const event = database.events.find((item) => item.id === req.params.eventId);

  if (!event) {
    res.status(404).json({ message: "赛事不存在" });
    return;
  }

  const response: LeaderScorePublicStatusResponse = {
    event: buildPublicEventDetail(event),
    settings: buildLeaderScoreSettingsResponse(event)
  };
  res.json(response);
});

app.get("/api/leader-score/session", async (req, res) => {
  try {
    const session = await requireLeaderSessionFromRequest(req.headers.authorization, false);
    const response = await buildLeaderSessionResponse(
      session.eventId,
      session.playerId,
      session.groupId,
      undefined,
      false
    );
    res.json(response);
  } catch (error) {
    sendRouteError(res, error);
  }
});

app.put("/api/leader-score/matches/:matchId/score", async (req, res) => {
  const body = (req.body ?? {}) as Partial<ScoreRequest>;

  if (!isIntegerNumber(body.scoreA) || !isIntegerNumber(body.scoreB)) {
    res.status(400).json({ message: "比分必须为 0-7 的整数" });
    return;
  }

  const scoreA = body.scoreA;
  const scoreB = body.scoreB;
  const scoreError = validateMatchScore(scoreA, scoreB);

  if (scoreError) {
    res.status(400).json({ message: scoreError });
    return;
  }

  try {
    const session = await requireLeaderSessionFromRequest(req.headers.authorization);
    await assertLeaderCanEditMatch(session.eventId, session.groupId, req.params.matchId);
    const response = await saveMatchScore(session.eventId, req.params.matchId, scoreA, scoreB);
    await logMatchScoreOperation(
      session.eventId,
      response.match,
      await leaderActor(session.playerId),
      "leader-score.save"
    );
    res.json(response);
  } catch (error) {
    sendRouteError(res, error);
  }
});

app.delete("/api/leader-score/matches/:matchId/score", async (req, res) => {
  try {
    const session = await requireLeaderSessionFromRequest(req.headers.authorization);
    await assertLeaderCanEditMatch(session.eventId, session.groupId, req.params.matchId);
    const response = await clearMatchScore(session.eventId, req.params.matchId);
    await logMatchScoreOperation(
      session.eventId,
      response.match,
      await leaderActor(session.playerId),
      "leader-score.clear"
    );
    res.json(response);
  } catch (error) {
    sendRouteError(res, error);
  }
});

app.get("/api/events/:eventId/export", async (req, res) => {
  const database = await readDatabase();
  const event = database.events.find((item) => item.id === req.params.eventId);

  if (!event) {
    res.status(404).json({ message: "赛事不存在" });
    return;
  }

  const players = database.players.filter((player) => player.eventId === event.id);
  const groups = normalizeGroupsSeedState(
    database.groups.filter((group) => group.eventId === event.id),
    players
  );
  const matches = database.matches.filter((match) => match.eventId === event.id).sort(sortMatches);
  const rankings = calculateRankings({
    matchType: event.matchType,
    groups,
    matches,
    players,
    groupId: "",
    className: ""
  });
  const exportedPackage: ExportPackage = {
    version: 1,
    exportedAt: new Date().toISOString(),
    event: buildSanitizedExportEvent(event),
    players,
    groups,
    matches,
    rankings
  };

  const encodedFileName = encodeURIComponent(`${event.name}-tennis-event.json`);
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="tennis-event.json"; filename*=UTF-8''${encodedFileName}`
  );
  res.json(exportedPackage);
});

app.post("/api/events/import-package", async (req, res) => {
  const packageBody = req.body as Partial<ExportPackage>;
  const validationError = validateExportPackage(packageBody);

  if (validationError) {
    res.status(400).json({ message: validationError });
    return;
  }

  const eventPackage = packageBody as ExportPackage;
  await createBackup(`导入赛事包前自动备份：${eventPackage.event.name}`);
  const packageEvent = resetImportedLeaderScoreSettings(normalizeLeaderScoreEvent(eventPackage.event));
  const eventId = packageEvent.id;
  const packagePlayers = eventPackage.players.map((player) => ({
    ...player,
    isSeed: player.isSeed === true
  }));
  const packageGroups = normalizeGroupsSeedState(eventPackage.groups, packagePlayers);
  const rankings = calculateRankings({
    matchType: packageEvent.matchType,
    groups: packageGroups,
    matches: eventPackage.matches,
    players: packagePlayers,
    groupId: "",
    className: ""
  });

  await updateDatabase((database) => ({
    events: [
      ...database.events.filter((event) => event.id !== eventId),
      packageEvent
    ],
    players: [
      ...database.players.filter((player) => player.eventId !== eventId),
      ...packagePlayers
    ],
    groups: [
      ...database.groups.filter((group) => group.eventId !== eventId),
      ...packageGroups
    ],
    matches: [
      ...database.matches.filter((match) => match.eventId !== eventId),
      ...eventPackage.matches
    ]
  }));
  await safeRecordOperation({
    action: "event.import-package",
    actor: teacherActor(),
    eventId,
    eventName: packageEvent.name,
    summary: `老师导入赛事包：${packageEvent.name}`,
    details: {
      playerCount: packagePlayers.length,
      groupCount: packageGroups.length,
      matchCount: eventPackage.matches.length
    }
  });

  const response: ImportPackageResponse = {
    event: packageEvent,
    players: packagePlayers,
    groups: packageGroups,
    matches: eventPackage.matches,
    rankings
  };
  res.json(response);
});

app.get("/api/view/:viewToken", async (req, res) => {
  const database = await readDatabase();
  const event = database.events.find((item) => item.viewToken === req.params.viewToken);

  if (!event) {
    res.status(404).json({ message: "查看链接无效或赛事不存在" });
    return;
  }

  const players = database.players.filter((player) => player.eventId === event.id);
  const groups = normalizeGroupsSeedState(
    database.groups.filter((group) => group.eventId === event.id),
    players
  );
  const matches = database.matches.filter((match) => match.eventId === event.id).sort(sortMatches);
  const rankings = calculateRankings({
    matchType: event.matchType,
    groups,
    matches,
    players,
    groupId: "",
    className: ""
  });
  const response: ViewerEventResponse = {
    event: buildPublicEventDetail(event),
    players: players.map(toPublicViewerPlayer),
    groups,
    matches,
    rankings
  };

  res.json(response);
});

app.put("/api/events/:eventId/players/:playerId", async (req, res) => {
  const eventId = req.params.eventId;
  const playerId = req.params.playerId;
  const body = req.body as Partial<PlayerDraft>;
  const name = normalizeRequiredText(body.name);
  const studentNo = normalizeRequiredText(body.studentNo);
  const requestedDoublesLevel = normalizeOptionalDoublesLevel(body.doublesLevel);

  if (!name || !studentNo) {
    res.status(400).json({ message: "姓名和学号/编号不能为空" });
    return;
  }

  if (!requestedDoublesLevel.isValid) {
    res.status(400).json({ message: "双打组别只能填写甲、乙、丙或 A、B、C" });
    return;
  }

  const existingDatabase = await readDatabase();
  const existingEvent = existingDatabase.events.find((event) => event.id === eventId);
  if (!existingEvent) {
    res.status(404).json({ message: "赛事不存在" });
    return;
  }

  let updatedPlayer: Player | undefined;
  let seedStateChanged = false;
  await updateDatabase((current) => {
    const eventPlayers = current.players.filter((player) => player.eventId === eventId);
    const duplicate = eventPlayers.some(
      (player) => player.id !== playerId && player.studentNo === studentNo
    );

    if (duplicate) {
      return current;
    }

    const now = new Date().toISOString();
    const nextIsSeed = body.isSeed === undefined ? undefined : body.isSeed === true;
    const players = current.players.map((player) => {
      if (player.eventId !== eventId || player.id !== playerId) {
        return player;
      }

      updatedPlayer = {
        ...player,
        name,
        studentNo,
        className: normalizeRequiredText(body.className),
        note: normalizeRequiredText(body.note),
        isSeed: nextIsSeed === undefined ? player.isSeed : nextIsSeed,
        doublesLevel:
          requestedDoublesLevel.wasProvided ? requestedDoublesLevel.value : player.doublesLevel
      };
      seedStateChanged = nextIsSeed !== undefined && player.isSeed !== updatedPlayer.isSeed;
      return updatedPlayer;
    });

    return {
      events: current.events.map((event) =>
        event.id === eventId
          ? { ...event, status: seedStateChanged ? "draft" : event.status, updatedAt: now }
          : event
      ),
      groups: seedStateChanged
        ? current.groups.filter((group) => group.eventId !== eventId)
        : current.groups,
      matches: seedStateChanged
        ? current.matches.filter((match) => match.eventId !== eventId)
        : current.matches,
      players
    };
  });

  if (!updatedPlayer) {
    res.status(404).json({ message: "学生不存在或学号重复" });
    return;
  }

  await safeRecordOperation({
    action: "player.update",
    actor: teacherActor(),
    eventId,
    eventName: existingEvent.name,
    summary: seedStateChanged
      ? `老师更新种子选手：${updatedPlayer.name}${updatedPlayer.isSeed ? "设为种子" : "取消种子"}`
      : `老师更新学生信息：${updatedPlayer.name}`,
    details: {
      playerName: updatedPlayer.name,
      studentNo: updatedPlayer.studentNo,
      isSeed: updatedPlayer.isSeed,
      doublesLevel: updatedPlayer.doublesLevel ?? null,
      seedStateChanged
    }
  });

  res.json({ player: updatedPlayer });
});

app.put("/api/events/:eventId/players/:playerId/final-score", async (req, res) => {
  const eventId = req.params.eventId;
  const playerId = req.params.playerId;
  const body = (req.body ?? {}) as Partial<UpdatePlayerFinalScoreRequest>;
  const finalScore = body.finalScore ?? null;

  if (finalScore !== null && (!Number.isInteger(finalScore) || finalScore < 0 || finalScore > 100)) {
    res.status(400).json({ message: "课程分数必须是 0-100 的整数，或留空" });
    return;
  }

  const existingDatabase = await readDatabase();
  const existingEvent = existingDatabase.events.find((event) => event.id === eventId);

  if (!existingEvent) {
    res.status(404).json({ message: "赛事不存在" });
    return;
  }

  let updatedPlayer: Player | undefined;
  const now = new Date().toISOString();

  await updateDatabase((current) => {
    const players = current.players.map((player) => {
      if (player.eventId !== eventId || player.id !== playerId) {
        return player;
      }

      const nextPlayer: Player = {
        ...player,
        finalScore
      };
      updatedPlayer = nextPlayer;
      return nextPlayer;
    });

    return {
      events: current.events.map((event) =>
        event.id === eventId ? { ...event, updatedAt: now } : event
      ),
      players,
      groups: current.groups,
      matches: current.matches
    };
  });

  if (!updatedPlayer) {
    res.status(404).json({ message: "学生不存在" });
    return;
  }

  await safeRecordOperation({
    action: "player.update-final-score",
    actor: teacherActor(),
    eventId,
    eventName: existingEvent.name,
    summary: `老师设置课程分数：${updatedPlayer.name} ${finalScore ?? "留空"}`,
    details: {
      playerName: updatedPlayer.name,
      studentNo: updatedPlayer.studentNo,
      finalScore
    }
  });

  const response: UpdatePlayerFinalScoreResponse = { player: updatedPlayer };
  res.json(response);
});

if (!isWorkerRuntime) {
  app.listen(port, apiHost, () => {
    console.log(`Tennis scoring API listening on http://${apiHost}:${port}`);
    console.log(`Tennis scoring data directory: ${getDataDir()}`);
  });
}

function teacherActor(): OperationActor {
  return {
    type: "teacher",
    name: "老师"
  };
}

async function leaderActor(playerId: string): Promise<OperationActor> {
  const database = await readDatabase();
  const player = database.players.find((item) => item.id === playerId);

  return {
    type: "leader",
    name: player ? `组长 ${player.name}` : "组长",
    studentNo: player?.studentNo
  };
}

async function safeRecordOperation(input: Parameters<typeof recordOperationLog>[0]): Promise<void> {
  try {
    await recordOperationLog(input);
  } catch (error) {
    console.warn("记录操作日志失败", error);
  }
}

async function logMatchScoreOperation(
  eventId: string,
  match: Match,
  actor: OperationActor,
  action: string
): Promise<void> {
  const database = await readDatabase();
  const event = database.events.find((item) => item.id === eventId);
  const group = database.groups.find((item) => item.id === match.groupId);
  const playerA = database.players.find((player) => player.id === match.playerAId);
  const playerB = database.players.find((player) => player.id === match.playerBId);
  const matchLabel = `${group?.name ?? "小组"} 第${match.sequenceNo}场`;
  const playerLabel = `${playerA?.name ?? "选手A"} vs ${playerB?.name ?? "选手B"}`;
  const scoreLabel =
    match.scoreA === null || match.scoreB === null ? "清空比分" : `${match.scoreA}:${match.scoreB}`;
  const actorName = actor.type === "leader" ? actor.name : "老师";
  const isClear = action.endsWith(".clear");

  await safeRecordOperation({
    action,
    actor,
    eventId,
    eventName: event?.name ?? null,
    summary: `${actorName}${isClear ? "清空" : "录入"} ${matchLabel}：${playerLabel}${isClear ? "" : ` ${scoreLabel}`}`,
    details: {
      groupName: group?.name ?? null,
      sequenceNo: match.sequenceNo,
      playerA: playerA?.name ?? null,
      playerB: playerB?.name ?? null,
      scoreA: match.scoreA,
      scoreB: match.scoreB
    }
  });
}

function formatBackupTime(value: string): string {
  return formatDateTime(value);
}

function formatDateTime(value: string): string {
  return new Date(value).toLocaleString("zh-CN", { hour12: false });
}

class RouteError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
  }
}

interface TeacherAuthConfig {
  username: string;
  password: string;
  credential: StoredAdminCredential | null;
  secret: string;
  configured: boolean;
}

interface TeacherSessionPayload {
  username: string;
  issuedAt: string;
  expiresAt: string;
}

interface LeaderSessionPayload {
  eventId: string;
  playerId: string;
  groupId: string;
  issuedAt: string;
  expiresAt: string;
}

async function requireTeacherAuthForManagement(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (req.method === "OPTIONS" || isPublicApiPath(req.path)) {
    next();
    return;
  }

  try {
    await requireTeacherSessionFromRequest(req.headers.authorization);
    next();
  } catch (error) {
    sendRouteError(res, error);
  }
}

function isPublicApiPath(pathname: string): boolean {
  return (
    pathname === "/health" ||
    pathname === "/network-info" ||
    pathname === "/auth/status" ||
    pathname === "/auth/login" ||
    pathname.startsWith("/view/") ||
    pathname.startsWith("/leader-score/")
  );
}

async function buildTeacherAuthStatusResponse(
  authorizationHeader: string | undefined
): Promise<TeacherAuthStatusResponse> {
  const config = await getTeacherAuthConfig();

  if (!config.configured) {
    return {
      authenticated: false,
      username: null,
      expiresAt: null,
      configured: false
    };
  }

  try {
    const session = await requireTeacherSessionFromRequest(authorizationHeader);
    return {
      authenticated: true,
      username: session.username,
      expiresAt: session.expiresAt,
      configured: true
    };
  } catch (_error) {
    return {
      authenticated: false,
      username: null,
      expiresAt: null,
      configured: true
    };
  }
}

async function getTeacherAuthConfig(): Promise<TeacherAuthConfig> {
  const username = normalizeRequiredText(process.env.ADMIN_USERNAME);
  const password = normalizeRequiredText(process.env.ADMIN_PASSWORD);
  const secret = normalizeRequiredText(process.env.ADMIN_SESSION_SECRET);
  const credential = await readStoredAdminCredential();
  const effectiveUsername = credential?.username ?? username;
  const configured = Boolean(effectiveUsername && secret && (credential || password));

  return {
    username: effectiveUsername,
    password,
    credential,
    secret,
    configured
  };
}

function signTeacherSession(payload: TeacherSessionPayload, config: TeacherAuthConfig): string {
  if (!config.configured) {
    throw new RouteError(503, "服务器未配置管理员账号");
  }

  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = crypto
    .createHmac("sha256", config.secret)
    .update(body)
    .digest("base64url");

  return `${body}.${signature}`;
}

async function requireTeacherSessionFromRequest(
  authorizationHeader: string | undefined
): Promise<TeacherSessionPayload> {
  const config = await getTeacherAuthConfig();

  if (!config.configured) {
    throw new RouteError(503, "服务器未配置管理员账号，请联系管理员");
  }

  const token = authorizationHeader?.replace(/^Bearer\s+/i, "").trim();

  if (!token) {
    throw new RouteError(401, "请先登录老师管理端");
  }

  const [body, signature] = token.split(".");

  if (!body || !signature) {
    throw new RouteError(401, "登录状态已失效，请重新登录");
  }

  const expectedSignature = crypto
    .createHmac("sha256", config.secret)
    .update(body)
    .digest("base64url");

  if (!timingSafeTextEqual(signature, expectedSignature)) {
    throw new RouteError(401, "登录状态已失效，请重新登录");
  }

  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Partial<TeacherSessionPayload>;

    if (!parsed.username || !parsed.issuedAt || !parsed.expiresAt) {
      throw new Error("invalid payload");
    }

    if (parsed.username !== config.username) {
      throw new Error("invalid user");
    }

    const issuedAtMs = new Date(parsed.issuedAt).getTime();
    const expiresAtMs = new Date(parsed.expiresAt).getTime();

    if (Number.isNaN(expiresAtMs) || expiresAtMs <= Date.now()) {
      throw new RouteError(401, "登录已过期，请重新登录");
    }

    if (Number.isNaN(issuedAtMs)) {
      throw new Error("invalid issuedAt");
    }

    if (config.credential) {
      const updatedAtMs = new Date(config.credential.updatedAt).getTime();

      if (!Number.isNaN(updatedAtMs) && issuedAtMs < updatedAtMs) {
        throw new RouteError(401, "密码已更新，请重新登录");
      }
    }

    return {
      username: parsed.username,
      issuedAt: parsed.issuedAt,
      expiresAt: parsed.expiresAt
    };
  } catch (error) {
    if (error instanceof RouteError) {
      throw error;
    }

    throw new RouteError(401, "登录状态已失效，请重新登录");
  }
}

function verifyTeacherPassword(input: string, config: TeacherAuthConfig): boolean {
  if (config.credential) {
    const { passwordHash, passwordSalt } = hashAdminPassword(input, config.credential.passwordSalt);
    return timingSafeTextEqual(passwordHash, config.credential.passwordHash);
  }

  return timingSafeTextEqual(input, config.password);
}

function timingSafeTextEqual(input: string, expected: string): boolean {
  const inputBuffer = Buffer.from(input);
  const expectedBuffer = Buffer.from(expected);

  return (
    inputBuffer.length === expectedBuffer.length &&
    crypto.timingSafeEqual(inputBuffer, expectedBuffer)
  );
}

function assertLoginRateAllowed(key: string, maxAttempts: number): void {
  const now = Date.now();
  const existing = loginRateLimitBuckets.get(key);

  if (!existing || existing.resetAt <= now) {
    loginRateLimitBuckets.set(key, { count: 1, resetAt: now + loginRateLimitWindowMs });
    return;
  }

  if (existing.count >= maxAttempts) {
    throw new RouteError(429, "尝试次数过多，请稍后再试");
  }

  existing.count += 1;
}

function getRequestClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || "unknown";
}

function loadLocalEnv(): void {
  const apiRoot = getApiRootDir();
  const envPath = [
    path.join(apiRoot, ".env"),
    path.join(apiRoot, "..", "..", ".env")
  ].find((candidate) => existsSync(candidate));

  if (!envPath) {
    return;
  }

  const lines = readFileSync(envPath, "utf8").split(/\r?\n/u);
  lines.forEach((line) => {
    const trimmed = line.trim();

    if (!trimmed || trimmed.startsWith("#")) {
      return;
    }

    const separatorIndex = trimmed.indexOf("=");
    if (separatorIndex <= 0) {
      return;
    }

    const key = trimmed.slice(0, separatorIndex).trim();
    const rawValue = trimmed.slice(separatorIndex + 1).trim();

    if (!key || process.env[key] !== undefined) {
      return;
    }

    process.env[key] = rawValue.replace(/^["']|["']$/g, "");
  });
}

function validateStartupConfiguration(): void {
  const username = normalizeRequiredText(process.env.ADMIN_USERNAME);
  const password = normalizeRequiredText(process.env.ADMIN_PASSWORD);
  const secret = normalizeRequiredText(process.env.ADMIN_SESSION_SECRET);

  if (username === "teacher" && password === "change-this-password") {
    throw new Error("请先修改 .env 中的默认 ADMIN_USERNAME / ADMIN_PASSWORD，不能使用示例账号密码上线");
  }

  if (password.startsWith("change-this-") || secret.startsWith("change-this-")) {
    throw new Error("请先修改 .env 中的 ADMIN_PASSWORD 和 ADMIN_SESSION_SECRET，不能使用示例占位值");
  }

  if (secret && Buffer.byteLength(secret, "utf8") < 32) {
    throw new Error("ADMIN_SESSION_SECRET 至少需要 32 字节随机字符串");
  }
}

function resolveCorsOrigin(origin: string | undefined, callback: (error: Error | null, origin?: boolean | string) => void) {
  if (!origin) {
    callback(null, true);
    return;
  }

  const allowedOrigins = getAllowedCorsOrigins();
  if (allowedOrigins.includes("*") || allowedOrigins.includes(origin)) {
    callback(null, origin);
    return;
  }

  callback(null, false);
}

function getAllowedCorsOrigins(): string[] {
  const configured = (process.env.CORS_ORIGINS ?? process.env.CORS_ORIGIN ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (configured.length > 0) {
    return configured;
  }

  return [
    `http://localhost:${webPort}`,
    `http://127.0.0.1:${webPort}`,
    `http://0.0.0.0:${webPort}`
  ];
}

function createDefaultLeaderScoreFields(): Pick<
  EventDetail,
  | "leaderScoreEnabled"
  | "leaderScorePasswordHash"
  | "leaderScorePasswordSalt"
  | "leaderScoreExpiresAt"
  | "leaderScoreUpdatedAt"
  | "leaderScoreSessionSecret"
> {
  return {
    leaderScoreEnabled: false,
    leaderScorePasswordHash: "",
    leaderScorePasswordSalt: "",
    leaderScoreExpiresAt: null,
    leaderScoreUpdatedAt: null,
    leaderScoreSessionSecret: crypto.randomUUID()
  };
}

function buildEventDetail({
  courtCount,
  doublesCourtAllocation,
  matchType,
  name,
  now,
  seasonMode,
  seasonTerm,
  seriesId
}: {
  courtCount: number;
  doublesCourtAllocation?: DoublesCourtAllocation;
  matchType: EventMatchType;
  name: string;
  now: string;
  seasonMode: EventSeasonMode;
  seasonTerm: EventSeasonTerm;
  seriesId?: string;
}): EventDetail {
  return {
    id: crypto.randomUUID(),
    name,
    courtCount,
    matchType,
    seasonMode,
    seasonTerm,
    ...(seriesId ? { seriesId } : {}),
    ...(doublesCourtAllocation ? { doublesCourtAllocation } : {}),
    status: "draft",
    scoringRule: {
      type: "tie_break_7",
      winPoint: 7,
      requireTwoPointLead: false
    },
    viewToken: crypto.randomUUID(),
    ...createDefaultLeaderScoreFields(),
    createdAt: now,
    updatedAt: now
  };
}

function normalizeLeaderScoreEvent(event: EventDetail): EventDetail {
  const seasonMode = event.seasonMode === "two_term" ? "two_term" : "single";
  const seasonTerm =
    event.seasonTerm === "first_half" || event.seasonTerm === "second_half"
      ? event.seasonTerm
      : "single";

  return {
    ...event,
    seasonMode,
    seasonTerm: seasonMode === "two_term" ? seasonTerm : "single",
    seriesId: seasonMode === "two_term" ? event.seriesId || event.id : undefined,
    leaderScoreEnabled: event.leaderScoreEnabled === true,
    leaderScorePasswordHash: event.leaderScorePasswordHash ?? "",
    leaderScorePasswordSalt: event.leaderScorePasswordSalt ?? "",
    leaderScoreExpiresAt: event.leaderScoreExpiresAt ?? null,
    leaderScoreUpdatedAt: event.leaderScoreUpdatedAt ?? null,
    leaderScoreSessionSecret: event.leaderScoreSessionSecret || crypto.randomUUID()
  };
}

function resetImportedLeaderScoreSettings(event: EventDetail): EventDetail {
  return {
    ...event,
    leaderScoreEnabled: false,
    leaderScorePasswordHash: "",
    leaderScorePasswordSalt: "",
    leaderScoreExpiresAt: null,
    leaderScoreUpdatedAt: null,
    leaderScoreSessionSecret: crypto.randomUUID()
  };
}

function buildSanitizedExportEvent(event: EventDetail): EventDetail {
  return {
    ...event,
    leaderScoreEnabled: false,
    leaderScorePasswordHash: "",
    leaderScorePasswordSalt: "",
    leaderScoreExpiresAt: null,
    leaderScoreUpdatedAt: null,
    leaderScoreSessionSecret: ""
  };
}

function normalizeSeasonBaseName(name: string): string {
  return normalizeRequiredText(name)
    .replace(/[（(]\s*上半学期\s*[）)]$/u, "")
    .replace(/[（(]\s*下半学期\s*[）)]$/u, "")
    .trim();
}

function formatSeasonEventName(baseName: string, term: EventSeasonTerm): string {
  if (term === "first_half") {
    return `${baseName}（上半学期）`;
  }

  if (term === "second_half") {
    return `${baseName}（下半学期）`;
  }

  return baseName;
}

function sortSeasonEventsByTerm(left: EventDetail, right: EventDetail): number {
  return getSeasonTermOrder(left.seasonTerm) - getSeasonTermOrder(right.seasonTerm);
}

function getSeasonTermOrder(term: EventSeasonTerm): number {
  if (term === "first_half") {
    return 1;
  }

  if (term === "second_half") {
    return 2;
  }

  return 0;
}

function buildLeaderScoreSettingsResponse(event: EventDetail): LeaderScoreSettingsResponse {
  const expired = Boolean(
    event.leaderScoreExpiresAt && new Date(event.leaderScoreExpiresAt).getTime() <= Date.now()
  );

  return {
    enabled: event.leaderScoreEnabled === true,
    expiresAt: event.leaderScoreExpiresAt ?? null,
    updatedAt: event.leaderScoreUpdatedAt ?? null,
    hasPassword: Boolean(event.leaderScorePasswordHash),
    status: event.leaderScoreEnabled ? (expired ? "expired" : "active") : "disabled"
  };
}

function buildPublicEventDetail(event: EventDetail): PublicEventDetail {
  return {
    id: event.id,
    name: event.name,
    courtCount: event.courtCount,
    matchType: event.matchType,
    seasonMode: event.seasonMode,
    seasonTerm: event.seasonTerm,
    ...(event.seriesId ? { seriesId: event.seriesId } : {}),
    ...(event.doublesCourtAllocation ? { doublesCourtAllocation: event.doublesCourtAllocation } : {}),
    status: event.status,
    createdAt: event.createdAt,
    updatedAt: event.updatedAt,
    scoringRule: event.scoringRule,
    viewToken: event.viewToken
  };
}

function toPublicViewerPlayer(player: Player): Player {
  return {
    ...player,
    studentNo: "",
    note: ""
  };
}

function validateLeaderScoreExpiresAt(value: unknown): string {
  if (value === null || value === undefined || value === "") {
    return "";
  }

  if (typeof value !== "string" || Number.isNaN(new Date(value).getTime())) {
    return "有效期格式不正确";
  }

  return "";
}

function hashLeaderScorePassword(password: string): { hash: string; salt: string } {
  const salt = crypto.randomBytes(16).toString("base64url");
  const hash = crypto.pbkdf2Sync(password, salt, 120000, 32, "sha256").toString("base64url");
  return { hash, salt };
}

function verifyLeaderScorePassword(password: string, event: EventDetail): boolean {
  if (!event.leaderScorePasswordHash || !event.leaderScorePasswordSalt) {
    return false;
  }

  const candidate = crypto
    .pbkdf2Sync(password, event.leaderScorePasswordSalt, 120000, 32, "sha256")
    .toString("base64url");
  const candidateBuffer = Buffer.from(candidate);
  const storedBuffer = Buffer.from(event.leaderScorePasswordHash);

  return (
    candidateBuffer.length === storedBuffer.length &&
    crypto.timingSafeEqual(candidateBuffer, storedBuffer)
  );
}

function ensureLeaderScoreActive(event: EventDetail): void {
  if (!event.leaderScoreEnabled) {
    throw new RouteError(403, "组长录分未开启，请联系老师");
  }

  if (!event.leaderScorePasswordHash) {
    throw new RouteError(403, "组长录分口令还未设置，请联系老师");
  }

  if (event.leaderScoreExpiresAt && new Date(event.leaderScoreExpiresAt).getTime() <= Date.now()) {
    throw new RouteError(403, "组长录分口令已过期，请联系老师");
  }
}

function signLeaderSession(payload: LeaderSessionPayload, event: EventDetail): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = crypto
    .createHmac("sha256", event.leaderScoreSessionSecret)
    .update(body)
    .digest("base64url");

  return `${body}.${signature}`;
}

function buildLeaderSessionTimes(event: EventDetail): Pick<LeaderSessionPayload, "issuedAt" | "expiresAt"> {
  const issuedAtMs = Date.now();
  const defaultExpiresAtMs = issuedAtMs + leaderSessionDurationMs;
  const eventExpiresAtMs = event.leaderScoreExpiresAt
    ? new Date(event.leaderScoreExpiresAt).getTime()
    : Number.POSITIVE_INFINITY;
  const expiresAtMs =
    Number.isFinite(eventExpiresAtMs) && eventExpiresAtMs > issuedAtMs
      ? Math.min(defaultExpiresAtMs, eventExpiresAtMs)
      : defaultExpiresAtMs;

  return {
    issuedAt: new Date(issuedAtMs).toISOString(),
    expiresAt: new Date(expiresAtMs).toISOString()
  };
}

function parseLeaderSessionToken(token: string, event: EventDetail): LeaderSessionPayload {
  const [body, signature] = token.split(".");

  if (!body || !signature) {
    throw new RouteError(401, "组长登录已失效，请重新登录");
  }

  const expectedSignature = crypto
    .createHmac("sha256", event.leaderScoreSessionSecret)
    .update(body)
    .digest("base64url");
  const signatureBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expectedSignature);

  if (
    signatureBuffer.length !== expectedBuffer.length ||
    !crypto.timingSafeEqual(signatureBuffer, expectedBuffer)
  ) {
    throw new RouteError(401, "组长登录已失效，请重新登录");
  }

  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Partial<LeaderSessionPayload>;

    if (!parsed.eventId || !parsed.playerId || !parsed.groupId || !parsed.issuedAt || !parsed.expiresAt) {
      throw new Error("invalid payload");
    }

    const issuedAtMs = new Date(parsed.issuedAt).getTime();
    const expiresAtMs = new Date(parsed.expiresAt).getTime();

    if (Number.isNaN(issuedAtMs) || Number.isNaN(expiresAtMs) || expiresAtMs <= Date.now()) {
      throw new RouteError(401, "组长登录已过期，请重新登录");
    }

    return {
      eventId: parsed.eventId,
      playerId: parsed.playerId,
      groupId: parsed.groupId,
      issuedAt: parsed.issuedAt,
      expiresAt: parsed.expiresAt
    };
  } catch (error) {
    if (error instanceof RouteError) {
      throw error;
    }

    throw new RouteError(401, "组长登录已失效，请重新登录");
  }
}

async function buildLeaderLoginResponse(
  eventId: string,
  studentNo: string,
  password: string
): Promise<LeaderScoreSessionResponse> {
  const database = await readDatabase();
  const event = database.events.find((item) => item.id === eventId);

  if (!event) {
    throw new RouteError(404, "赛事不存在");
  }

  ensureLeaderScoreActive(event);

  if (!verifyLeaderScorePassword(password, event)) {
    throw new RouteError(401, "口令错误，请重新输入");
  }

  const player = database.players.find(
    (item) => item.eventId === eventId && item.studentNo === studentNo
  );

  if (!player) {
    throw new RouteError(403, "该学号不是当前赛事的小组长");
  }

  const group = database.groups.find(
    (item) => item.eventId === eventId && item.leaderPlayerId === player.id
  );

  if (!group) {
    throw new RouteError(403, "该学号不是当前赛事的小组长");
  }

  return buildLeaderSessionResponse(eventId, player.id, group.id, database);
}

async function requireLeaderSessionFromRequest(
  authorizationHeader: string | undefined,
  requireActive = true
): Promise<LeaderSessionPayload> {
  const token = authorizationHeader?.replace(/^Bearer\s+/i, "").trim();

  if (!token) {
    throw new RouteError(401, "请先登录组长录分入口");
  }

  const database = await readDatabase();
  const body = token.split(".")[0];
  let eventId = "";

  try {
    const parsed = JSON.parse(Buffer.from(body ?? "", "base64url").toString("utf8")) as Partial<LeaderSessionPayload>;
    eventId = parsed.eventId ?? "";
  } catch (_error) {
    throw new RouteError(401, "组长登录已失效，请重新登录");
  }

  const event = database.events.find((item) => item.id === eventId);
  if (!event) {
    throw new RouteError(404, "赛事不存在");
  }

  if (requireActive) {
    ensureLeaderScoreActive(event);
  }

  const session = parseLeaderSessionToken(token, event);
  const player = database.players.find(
    (item) => item.eventId === session.eventId && item.id === session.playerId
  );
  const group = database.groups.find(
    (item) =>
      item.eventId === session.eventId &&
      item.id === session.groupId &&
      item.leaderPlayerId === session.playerId
  );

  if (!player || !group) {
    throw new RouteError(401, "组长身份已变更，请重新登录");
  }

  return session;
}

async function buildLeaderSessionResponse(
  eventId: string,
  playerId: string,
  groupId: string,
  databaseInput?: Awaited<ReturnType<typeof readDatabase>>,
  requireActive = true
): Promise<LeaderScoreSessionResponse> {
  const database = databaseInput ?? (await readDatabase());
  const event = database.events.find((item) => item.id === eventId);
  const player = database.players.find((item) => item.eventId === eventId && item.id === playerId);
  const group = database.groups.find((item) => item.eventId === eventId && item.id === groupId);

  if (!event || !player || !group || group.leaderPlayerId !== player.id) {
    throw new RouteError(401, "组长身份已变更，请重新登录");
  }

  if (requireActive) {
    ensureLeaderScoreActive(event);
  }

  const eventPlayers = database.players.filter((item) => item.eventId === eventId);
  const groupPlayerIdSet = new Set(group.playerIds);
  const players = eventPlayers.filter((item) => groupPlayerIdSet.has(item.id));
  const normalizedGroup = normalizeGroupSeedState(
    group,
    new Set(eventPlayers.filter((item) => item.isSeed).map((item) => item.id))
  );
  const matches = database.matches
    .filter((match) => match.eventId === eventId && match.groupId === groupId)
    .sort(sortMatches);
  const rankings = calculateRankings({
    matchType: event.matchType,
    groups: [normalizedGroup],
    matches,
    players,
    groupId,
    className: ""
  });
  const token = signLeaderSession(
    {
      eventId,
      playerId,
      groupId,
      ...buildLeaderSessionTimes(event)
    },
    event
  );

  return {
    token,
    event: buildPublicEventDetail(event),
    player,
    group: normalizedGroup,
    players,
    matches,
    rankings,
    settings: buildLeaderScoreSettingsResponse(event)
  };
}

async function assertLeaderCanEditMatch(
  eventId: string,
  groupId: string,
  matchId: string
): Promise<void> {
  const database = await readDatabase();
  const match = database.matches.find((item) => item.eventId === eventId && item.id === matchId);

  if (!match) {
    throw new RouteError(404, "比赛不存在");
  }

  if (match.groupId !== groupId) {
    throw new RouteError(403, "该比赛不属于你的小组");
  }
}

async function saveMatchScore(
  eventId: string,
  matchId: string,
  scoreA: number,
  scoreB: number
): Promise<ScoreResponse> {
  const database = await readDatabase();
  const event = database.events.find((item) => item.id === eventId);
  const existingMatch = database.matches.find(
    (match) => match.eventId === eventId && match.id === matchId
  );

  if (!event) {
    throw new RouteError(404, "赛事不存在");
  }

  if (!existingMatch) {
    throw new RouteError(404, "比赛不存在");
  }

  const winnerId =
    (scoreA > scoreB ? getMatchSideIds(existingMatch, "A")[0] : getMatchSideIds(existingMatch, "B")[0]) ??
    null;
  let updatedMatch: Match | undefined;
  const now = new Date().toISOString();

  await updateDatabase((current) => {
    const matches = current.matches.map((match) => {
      if (match.eventId !== eventId || match.id !== matchId) {
        return match;
      }

      const nextMatch: Match = {
        ...match,
        scoreA,
        scoreB,
        winnerId,
        status: "completed"
      };
      updatedMatch = nextMatch;
      return nextMatch;
    });
    const eventMatches = matches.filter((match) => match.eventId === eventId);
    const allCompleted =
      eventMatches.length > 0 && eventMatches.every((match) => match.status === "completed");

    return {
      events: current.events.map((item) =>
        item.id === eventId
          ? { ...item, status: allCompleted ? "completed" : "in_progress", updatedAt: now }
          : item
      ),
      players: current.players,
      groups: current.groups,
      matches
    };
  });

  return { match: updatedMatch ?? existingMatch };
}

async function clearMatchScore(eventId: string, matchId: string): Promise<ScoreResponse> {
  const database = await readDatabase();
  const event = database.events.find((item) => item.id === eventId);
  const existingMatch = database.matches.find(
    (match) => match.eventId === eventId && match.id === matchId
  );

  if (!event) {
    throw new RouteError(404, "赛事不存在");
  }

  if (!existingMatch) {
    throw new RouteError(404, "比赛不存在");
  }

  let updatedMatch: Match | undefined;
  const now = new Date().toISOString();

  await updateDatabase((current) => {
    const matches = current.matches.map((match) => {
      if (match.eventId !== eventId || match.id !== matchId) {
        return match;
      }

      updatedMatch = {
        ...match,
        scoreA: null,
        scoreB: null,
        winnerId: null,
        status: "not_started"
      };
      return updatedMatch;
    });
    const eventMatches = matches.filter((match) => match.eventId === eventId);
    const completedCount = eventMatches.filter((match) => match.status === "completed").length;
    const nextStatus = completedCount > 0 ? "in_progress" : "scheduled";

    return {
      events: current.events.map((item) =>
        item.id === eventId ? { ...item, status: nextStatus, updatedAt: now } : item
      ),
      players: current.players,
      groups: current.groups,
      matches
    };
  });

  return { match: updatedMatch ?? existingMatch };
}

function sendRouteError(res: Response, error: unknown): void {
  if (error instanceof RouteError) {
    res.status(error.status).json({ message: error.message });
    return;
  }

  throw error;
}

function validatePlayerDrafts(players: PlayerDraft[]): ImportErrorItem[] {
  const errors: ImportErrorItem[] = [];
  const seen = new Map<string, number>();

  if (players.length === 0) {
    return [{ row: 1, field: "row", message: "名单不能为空" }];
  }

  players.forEach((player, index) => {
    const row = index + 1;
    const name = normalizeRequiredText(player.name);
    const studentNo = normalizeRequiredText(player.studentNo);

    if (!name) {
      errors.push({ row, field: "name", message: "缺少姓名" });
    }

    if (!studentNo) {
      errors.push({ row, field: "studentNo", message: "缺少学号/编号" });
      return;
    }

    if (!normalizeOptionalDoublesLevel(player.doublesLevel).isValid) {
      errors.push({
        row,
        field: "doublesLevel",
        message: "双打组别只能填写甲、乙、丙或 A、B、C"
      });
    }

    const previousRow = seen.get(studentNo);
    if (previousRow) {
      errors.push({
        row,
        field: "studentNo",
        message: `学号/编号与第 ${previousRow} 行重复`
      });
      return;
    }

    seen.set(studentNo, row);
  });

  return errors;
}

function normalizeOptionalDoublesLevel(value: unknown): {
  isValid: boolean;
  value?: DoublesLevel;
  wasProvided: boolean;
} {
  if (value === undefined) {
    return { isValid: true, wasProvided: false };
  }

  if (value === null || (typeof value === "string" && value.trim() === "")) {
    return { isValid: true, value: undefined, wasProvided: true };
  }

  const doublesLevel = normalizeDoublesLevel(value);
  return { isValid: doublesLevel !== undefined, value: doublesLevel, wasProvided: true };
}

function normalizeDoublesLevel(value: unknown): DoublesLevel | undefined {
  if (value === "A" || value === "B" || value === "C") {
    return value;
  }

  if (typeof value !== "string") {
    return undefined;
  }

  const normalized = value.trim().toLowerCase();

  if (normalized === "甲" || normalized === "甲组" || normalized === "a") {
    return "A";
  }

  if (normalized === "乙" || normalized === "乙组" || normalized === "b") {
    return "B";
  }

  if (normalized === "丙" || normalized === "丙组" || normalized === "c") {
    return "C";
  }

  return undefined;
}

function getLanAddresses(): string[] {
  return Object.values(os.networkInterfaces())
    .flatMap((items) => items ?? [])
    .filter((item) => item.family === "IPv4" && !item.internal)
    .map((item) => item.address)
    .filter(isPrivateLanAddress)
    .filter((address, index, addresses) => addresses.indexOf(address) === index);
}

function getRequestWebPort(originOrReferer?: string): number | undefined {
  if (!originOrReferer) {
    return undefined;
  }

  try {
    const url = new URL(originOrReferer);
    const parsedPort = Number(url.port || (url.protocol === "https:" ? 443 : 80));
    return Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : undefined;
  } catch {
    return undefined;
  }
}

function isPrivateLanAddress(address: string): boolean {
  const parts = address.split(".").map(Number);
  const [first, second] = parts;

  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part))) {
    return false;
  }

  return (
    first === 10 ||
    (first === 172 && second !== undefined && second >= 16 && second <= 31) ||
    (first === 192 && second === 168)
  );
}

function normalizeEventMatchType(value: unknown): EventMatchType {
  return value === "doubles" ? "doubles" : "singles";
}

function normalizeEventSeasonMode(value: unknown): EventSeasonMode {
  return value === "two_term" ? "two_term" : "single";
}

function getCreateEventDoublesAllocation(
  matchType: EventMatchType,
  value: unknown,
  courtCount: number
): { ok: true; value?: DoublesCourtAllocation } | { ok: false; message: string } {
  if (matchType !== "doubles") {
    return { ok: true };
  }

  return normalizeCreateDoublesCourtAllocation(value, courtCount);
}

function normalizeCreateDoublesCourtAllocation(
  value: unknown,
  courtCount: number
):
  | { ok: true; value: DoublesCourtAllocation }
  | { ok: false; message: string } {
  const input =
    value && typeof value === "object"
      ? (value as { A?: unknown; B?: unknown; C?: unknown })
      : {};
  const allocation: DoublesCourtAllocation = {
    A: Number(input.A ?? 0),
    B: Number(input.B ?? 0),
    C: Number(input.C ?? 0)
  };

  if (![allocation.A, allocation.B, allocation.C].every((item) => Number.isInteger(item) && item >= 0)) {
    return { ok: false, message: "甲乙丙场地数量必须为 0 或正整数" };
  }

  const total = allocation.A + allocation.B + allocation.C;
  if (total <= 0) {
    return { ok: false, message: "双打赛事至少要给甲乙丙分配 1 片场地" };
  }

  if (total > courtCount) {
    return { ok: false, message: `甲乙丙场地总数不能超过赛事场地数 ${courtCount}` };
  }

  return { ok: true, value: allocation };
}

function getFixedCourtGroupCount(
  courtCount: number,
  playerCount: number
): { ok: true; value: number } | { ok: false; message: string } {
  if (playerCount < 2) {
    return { ok: false, message: "至少需要 2 名学生才能分组" };
  }

  if (!isPositiveInteger(courtCount)) {
    return { ok: false, message: "场地数量必须为正整数" };
  }

  if (courtCount > playerCount) {
    return { ok: false, message: "场地数不能超过学生人数，否则会出现空小组" };
  }

  return { ok: true, value: courtCount };
}

function normalizeGroupsSeedState(groups: Group[], players: Player[]): Group[] {
  const seedPlayerIds = new Set(
    players.filter((player) => player.isSeed).map((player) => player.id)
  );

  return groups.map((group) => normalizeGroupSeedState(group, seedPlayerIds));
}

function normalizeGroupSeedState(group: Group, seedPlayerIds: Set<string>): Group {
  return {
    ...group,
    seedPlayerIds: getSeedPlayerIdsForGroup(group.playerIds, seedPlayerIds)
  };
}

function getSeedPlayerIdsForGroup(playerIds: string[], seedPlayerIds: Set<string>): string[] {
  return playerIds.filter((playerId) => seedPlayerIds.has(playerId));
}

function buildRandomGroups(eventId: string, players: Player[], groupCount: number): Group[] {
  const seedPlayers = orderPlayersByCollegeDensity(players.filter((player) => player.isSeed));
  const regularPlayers = orderPlayersByCollegeDensity(players.filter((player) => !player.isSeed));
  const playerById = new Map(players.map((player) => [player.id, player]));
  const maxGroupSize = Math.ceil(players.length / groupCount);
  const groups = Array.from({ length: groupCount }, (_item, index) => ({
    id: crypto.randomUUID(),
    eventId,
    name: formatGroupName(index),
    playerIds: [] as string[],
    seedPlayerIds: [] as string[],
    leaderPlayerId: ""
  }));
  const seedQuotaByGroupId = buildSeedQuotas(groups, seedPlayers.length);

  seedPlayers.forEach((player) => {
    const group = selectBestSeedGroup(
      groups,
      player,
      playerById,
      seedQuotaByGroupId,
      maxGroupSize
    );
    if (group) {
      group.playerIds.push(player.id);
      group.seedPlayerIds = [...(group.seedPlayerIds ?? []), player.id];
    }
  });

  regularPlayers.forEach((player) => {
    const targetGroup = selectBestRegularGroup(groups, player, playerById, maxGroupSize);

    targetGroup?.playerIds.push(player.id);
  });

  return groups;
}

function buildDoublesLevelGroups(eventId: string, players: Player[]): Group[] {
  const levelNames: Record<DoublesLevel, string> = {
    A: "甲组",
    B: "乙组",
    C: "丙组"
  };

  return (["A", "B", "C"] as DoublesLevel[])
    .flatMap((level) => {
      const levelPlayers = players.filter((player) => player.doublesLevel === level);

      if (levelPlayers.length === 0) {
        return [];
      }

      const group: Group = {
        id: crypto.randomUUID(),
        eventId,
        name: levelNames[level],
        playerIds: levelPlayers.map((player) => player.id),
        seedPlayerIds: levelPlayers.filter((player) => player.isSeed).map((player) => player.id),
        leaderPlayerId: ""
      };

      return [group];
    });
}

function countDoublesLevelGroups(players: Player[]): number {
  return new Set(players.map((player) => player.doublesLevel).filter(Boolean)).size;
}

function buildSeedQuotas(groups: Group[], seedCount: number): Map<string, number> {
  const baseQuota = Math.floor(seedCount / groups.length);
  const remainder = seedCount % groups.length;
  const shuffledGroups = shuffle(groups);
  const quotas = new Map<string, number>();

  shuffledGroups.forEach((group, orderIndex) => {
    quotas.set(group.id, baseQuota + (orderIndex < remainder ? 1 : 0));
  });

  return quotas;
}

function orderPlayersByCollegeDensity(players: Player[]): Player[] {
  const buckets = new Map<string, Player[]>();

  shuffle(players).forEach((player) => {
    const college = normalizePlayerCollege(player);
    const bucket = buckets.get(college) ?? [];
    bucket.push(player);
    buckets.set(college, bucket);
  });

  return shuffle(Array.from(buckets.values()))
    .map((bucket) => shuffle(bucket))
    .sort((left, right) => right.length - left.length)
    .flat();
}

function selectBestSeedGroup(
  groups: Group[],
  player: Player,
  playerById: Map<string, Player>,
  seedQuotaByGroupId: Map<string, number>,
  maxGroupSize: number
): Group | undefined {
  const availableGroups = groups.filter(
    (group) => (group.seedPlayerIds?.length ?? 0) < (seedQuotaByGroupId.get(group.id) ?? 0)
  );
  const candidates = availableGroups.length > 0 ? availableGroups : groups;
  return selectBestGroup(candidates, maxGroupSize, (group) => {
    const targetSeedCount = seedQuotaByGroupId.get(group.id) ?? 0;
    const currentSeedCount = group.seedPlayerIds?.length ?? 0;
    const fillRatio = targetSeedCount === 0 ? Number.POSITIVE_INFINITY : currentSeedCount / targetSeedCount;

    return [
      fillRatio,
      currentSeedCount,
      countGroupCollegeMembers(group, player, playerById),
      group.playerIds.length
    ];
  });
}

function selectBestRegularGroup(
  groups: Group[],
  player: Player,
  playerById: Map<string, Player>,
  maxGroupSize: number
): Group | undefined {
  return selectBestGroup(groups, maxGroupSize, (group) => [
    countGroupCollegeMembers(group, player, playerById),
    group.playerIds.length,
    group.seedPlayerIds?.length ?? 0
  ]);
}

function selectBestGroup(
  groups: Group[],
  maxGroupSize: number,
  getScore: (group: Group) => number[]
): Group | undefined {
  const availableGroups = groups.filter((group) => group.playerIds.length < maxGroupSize);
  const candidates = availableGroups.length > 0 ? availableGroups : groups;

  return shuffle(candidates).reduce<Group | undefined>((selected, group) => {
    if (!selected || compareScores(getScore(group), getScore(selected)) < 0) {
      return group;
    }

    return selected;
  }, undefined);
}

function compareScores(left: number[], right: number[]): number {
  for (let index = 0; index < left.length; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);

    if (difference !== 0) {
      return difference;
    }
  }

  return 0;
}

function countGroupCollegeMembers(
  group: Group,
  player: Player,
  playerById: Map<string, Player>
): number {
  const college = normalizePlayerCollege(player);

  if (!college) {
    return 0;
  }

  return group.playerIds.reduce((count, playerId) => {
    const groupPlayer = playerById.get(playerId);

    return groupPlayer && normalizePlayerCollege(groupPlayer) === college ? count + 1 : count;
  }, 0);
}

function normalizePlayerCollege(player: Player): string {
  return normalizeRequiredText(player.className).toLowerCase();
}

function validateGroups(groups: SaveGroupDraft[], players: Player[]): string[] {
  if (groups.length === 0) {
    return ["至少需要一个小组"];
  }

  const playerIds = new Set(players.map((player) => player.id));
  const assigned = new Map<string, number>();
  const errors: string[] = [];

  groups.forEach((group, groupIndex) => {
    if (!normalizeRequiredText(group.name)) {
      errors.push(`第 ${groupIndex + 1} 个小组缺少名称`);
    }

    const groupPlayerIds = new Set(group.playerIds);
    const groupSeedIds = new Set<string>();

    group.playerIds.forEach((playerId) => {
      if (!playerIds.has(playerId)) {
        errors.push("分组中包含不属于当前赛事的学生");
        return;
      }

      const previous = assigned.get(playerId);
      if (previous !== undefined) {
        errors.push(`有学生同时出现在第 ${previous + 1} 组和第 ${groupIndex + 1} 组`);
        return;
      }

      assigned.set(playerId, groupIndex);
    });

    const seedPlayerIds = Array.isArray(group.seedPlayerIds) ? group.seedPlayerIds : [];

    seedPlayerIds.forEach((seedPlayerId) => {
      if (!playerIds.has(seedPlayerId)) {
        errors.push(`第 ${groupIndex + 1} 个小组的种子选手不属于当前赛事`);
        return;
      }

      if (!groupPlayerIds.has(seedPlayerId)) {
        errors.push(`第 ${groupIndex + 1} 个小组的种子选手不在本组内`);
        return;
      }

      if (groupSeedIds.has(seedPlayerId)) {
        errors.push(`第 ${groupIndex + 1} 个小组包含重复的种子选手`);
        return;
      }

      groupSeedIds.add(seedPlayerId);
    });

    if (group.leaderPlayerId) {
      if (!playerIds.has(group.leaderPlayerId)) {
        errors.push(`第 ${groupIndex + 1} 个小组的组长不属于当前赛事`);
      } else if (!groupPlayerIds.has(group.leaderPlayerId)) {
        errors.push(`第 ${groupIndex + 1} 个小组的组长不在本组内`);
      }
    }
  });

  players.forEach((player) => {
    if (!assigned.has(player.id)) {
      errors.push(`学生 ${player.name} 尚未分组`);
    }
  });

  return errors;
}

function shuffle<T>(items: T[]): T[] {
  const result = [...items];

  for (let index = result.length - 1; index > 0; index -= 1) {
    const target = Math.floor(Math.random() * (index + 1));
    const currentItem = result[index];
    const targetItem = result[target];

    if (currentItem !== undefined && targetItem !== undefined) {
      result[index] = targetItem;
      result[target] = currentItem;
    }
  }

  return result;
}

function formatGroupName(index: number): string {
  return `第${index + 1}组`;
}

interface PendingMatch {
  groupId: string;
  playerAId: string;
  playerBId: string;
  playerATeamIds?: string[];
  playerBTeamIds?: string[];
}

function assignGroupsToFixedCourts(eventId: string, groups: Group[]): Match[] {
  return groups.flatMap((group, groupIndex) => {
    const courtNo = groupIndex + 1;
    let previousPlayers = new Set<string>();
    let sequenceNo = 1;

    return generateGroupRoundRobinRounds(group).flatMap((roundMatches, roundIndex) => {
      const orderedMatches = orderMatchesAvoidingBackToBack(roundMatches, previousPlayers);

      return orderedMatches.map((match) => {
        const scheduledMatch: Match = {
          id: crypto.randomUUID(),
          eventId,
          groupId: match.groupId,
          roundNo: roundIndex + 1,
          courtNo,
          sequenceNo,
          playerAId: match.playerAId,
          playerBId: match.playerBId,
          ...(match.playerATeamIds ? { playerATeamIds: match.playerATeamIds } : {}),
          ...(match.playerBTeamIds ? { playerBTeamIds: match.playerBTeamIds } : {}),
          scoreA: null,
          scoreB: null,
          winnerId: null,
          status: "not_started"
        };

        previousPlayers = new Set(getPendingMatchPlayerIds(match));
        sequenceNo += 1;
        return scheduledMatch;
      });
    });
  });
}

function assignDoublesGroupsToFixedCourts(eventId: string, groups: Group[]): Match[] {
  return groups.flatMap((group, groupIndex) => {
    const courtNo = groupIndex + 1;
    let previousPlayers = new Set<string>();
    let sequenceNo = 1;

    return generateDoublesGroupRounds(group).flatMap((roundMatches, roundIndex) => {
      const orderedMatches = orderMatchesAvoidingBackToBack(roundMatches, previousPlayers);

      return orderedMatches.map((match) => {
        const scheduledMatch: Match = {
          id: crypto.randomUUID(),
          eventId,
          groupId: match.groupId,
          roundNo: roundIndex + 1,
          courtNo,
          sequenceNo,
          playerAId: match.playerAId,
          playerBId: match.playerBId,
          playerATeamIds: match.playerATeamIds,
          playerBTeamIds: match.playerBTeamIds,
          scoreA: null,
          scoreB: null,
          winnerId: null,
          status: "not_started"
        };

        previousPlayers = new Set(getPendingMatchPlayerIds(match));
        sequenceNo += 1;
        return scheduledMatch;
      });
    });
  });
}

function orderMatchesAvoidingBackToBack(
  roundMatches: PendingMatch[],
  previousPlayers: Set<string>
): PendingMatch[] {
  const pending = [...roundMatches];
  const ordered: PendingMatch[] = [];
  let lastPlayers = previousPlayers;

  while (pending.length > 0) {
    const preferredIndex = pending.findIndex(
      (match) => getPendingMatchPlayerIds(match).every((playerId) => !lastPlayers.has(playerId))
    );
    const nextIndex = preferredIndex >= 0 ? preferredIndex : 0;
    const [nextMatch] = pending.splice(nextIndex, 1);

    if (!nextMatch) {
      break;
    }

    ordered.push(nextMatch);
    lastPlayers = new Set(getPendingMatchPlayerIds(nextMatch));
  }

  return ordered;
}

function getPendingMatchPlayerIds(match: PendingMatch): string[] {
  return [
    ...(match.playerATeamIds ?? [match.playerAId]),
    ...(match.playerBTeamIds ?? [match.playerBId])
  ];
}

function generateGroupRoundRobinRounds(group: Group): PendingMatch[][] {
  const byePlayerId = "__bye__";
  const orderedPlayers = orderPlayersForRoundRobin(group.playerIds, group.seedPlayerIds ?? []);
  const participants =
    orderedPlayers.length % 2 === 0 ? orderedPlayers : [byePlayerId, ...orderedPlayers];
  const rounds: PendingMatch[][] = [];

  if (participants.length < 2) {
    return rounds;
  }

  let rotating = participants;
  const matchCountPerRound = participants.length / 2;

  for (let roundIndex = 0; roundIndex < participants.length - 1; roundIndex += 1) {
    const roundMatches: PendingMatch[] = [];

    for (let index = 0; index < matchCountPerRound; index += 1) {
      const playerAId = rotating[index];
      const playerBId = rotating[rotating.length - 1 - index];

      if (playerAId && playerBId && playerAId !== byePlayerId && playerBId !== byePlayerId) {
        roundMatches.push({
          groupId: group.id,
          playerAId,
          playerBId
        });
      }
    }

    rounds.push(roundMatches);
    rotating = [
      rotating[0] ?? byePlayerId,
      rotating[rotating.length - 1] ?? byePlayerId,
      ...rotating.slice(1, -1)
    ];
  }

  return rounds;
}

function generateDoublesGroupRounds(group: Group): PendingMatch[][] {
  const orderedPlayers = orderPlayersForRoundRobin(group.playerIds, group.seedPlayerIds ?? []);
  const teams = buildFixedDoublesTeams(orderedPlayers);
  const rounds: PendingMatch[][] = [];

  if (teams.length < 2) {
    return rounds;
  }

  const byeTeamId = "__bye_team__";
  const participants =
    teams.length % 2 === 0 ? teams : [{ id: byeTeamId, playerIds: [] }, ...teams];
  let rotating = participants;
  const matchCountPerRound = participants.length / 2;

  for (let roundIndex = 0; roundIndex < participants.length - 1; roundIndex += 1) {
    const roundMatches: PendingMatch[] = [];

    for (let index = 0; index < matchCountPerRound; index += 1) {
      const teamA = rotating[index];
      const teamB = rotating[rotating.length - 1 - index];

      if (!teamA || !teamB || teamA.id === byeTeamId || teamB.id === byeTeamId) {
        continue;
      }

      const [playerAId, playerATeammateId] = teamA.playerIds;
      const [playerBId, playerBTeammateId] = teamB.playerIds;

      if (!playerAId || !playerATeammateId || !playerBId || !playerBTeammateId) {
        continue;
      }

      roundMatches.push({
        groupId: group.id,
        playerAId,
        playerBId,
        playerATeamIds: [playerAId, playerATeammateId],
        playerBTeamIds: [playerBId, playerBTeammateId]
      });
    }

    rounds.push(roundMatches);
    rotating = [
      rotating[0] ?? { id: byeTeamId, playerIds: [] },
      rotating[rotating.length - 1] ?? { id: byeTeamId, playerIds: [] },
      ...rotating.slice(1, -1)
    ];
  }

  return rounds;
}

function buildFixedDoublesTeams(playerIds: string[]): Array<{ id: string; playerIds: string[] }> {
  const teams: Array<{ id: string; playerIds: string[] }> = [];

  for (let index = 0; index + 1 < playerIds.length; index += 2) {
    const firstPlayerId = playerIds[index];
    const secondPlayerId = playerIds[index + 1];

    if (firstPlayerId && secondPlayerId) {
      teams.push({
        id: buildTeamId([firstPlayerId, secondPlayerId]),
        playerIds: [firstPlayerId, secondPlayerId]
      });
    }
  }

  return teams;
}

function orderPlayersForRoundRobin(playerIds: string[], seedPlayerIds: string[]): string[] {
  const seedIds = playerIds.filter((playerId) => seedPlayerIds.includes(playerId));
  if (seedIds.length === 0) {
    return [...playerIds];
  }

  const nonSeedIds = playerIds.filter((playerId) => !seedIds.includes(playerId));
  const bestOrder = findBestSeedAwareOrder(seedIds, nonSeedIds);
  return bestOrder ?? [...playerIds];
}

function findBestSeedAwareOrder(seedIds: string[], nonSeedIds: string[]): string[] | null {
  const playerCount = seedIds.length + nonSeedIds.length;
  const slotCombos = generateSlotCombinations(playerCount, seedIds.length);
  let bestOrder: string[] | null = null;
  let bestScore: number[] | null = null;

  for (const slots of slotCombos) {
    const candidate = buildOrderFromSeedSlots(playerCount, seedIds, nonSeedIds, slots);
    const score = scoreSeedSpacing(candidate, seedIds);

    if (!bestScore || compareScore(score, bestScore) > 0) {
      bestScore = score;
      bestOrder = candidate;
    }
  }

  return bestOrder;
}

function buildOrderFromSeedSlots(
  playerCount: number,
  seedIds: string[],
  nonSeedIds: string[],
  seedSlots: number[]
): string[] {
  const result = Array<string>(playerCount);
  let seedIndex = 0;
  let nonSeedIndex = 0;

  for (let index = 0; index < playerCount; index += 1) {
    if (seedSlots.includes(index)) {
      result[index] = seedIds[seedIndex] ?? nonSeedIds[nonSeedIndex] ?? "";
      seedIndex += 1;
    } else {
      result[index] = nonSeedIds[nonSeedIndex] ?? seedIds[seedIndex] ?? "";
      nonSeedIndex += 1;
    }
  }

  return result.filter((item) => item.length > 0);
}

function scoreSeedSpacing(order: string[], seedIds: string[]): number[] {
  const seedSet = new Set(seedIds);
  const rounds = simulateRoundRobinRounds(order);
  const pairRounds: number[] = [];

  rounds.forEach((roundMatches, roundIndex) => {
    roundMatches.forEach((match) => {
      if (seedSet.has(match.playerAId) && seedSet.has(match.playerBId)) {
        pairRounds.push(roundIndex + 1);
      }
    });
  });

  return pairRounds.sort((left, right) => left - right);
}

function compareScore(left: number[], right: number[]): number {
  const length = Math.max(left.length, right.length);

  for (let index = 0; index < length; index += 1) {
    const leftValue = left[index] ?? 0;
    const rightValue = right[index] ?? 0;

    if (leftValue !== rightValue) {
      return leftValue - rightValue;
    }
  }

  return 0;
}

function generateSlotCombinations(total: number, count: number): number[][] {
  const results: number[][] = [];

  function backtrack(start: number, current: number[]): void {
    if (current.length === count) {
      results.push([...current]);
      return;
    }

    for (let index = start; index < total; index += 1) {
      current.push(index);
      backtrack(index + 1, current);
      current.pop();
    }
  }

  if (count === 0) {
    return [[]];
  }

  backtrack(0, []);
  return results;
}

function simulateRoundRobinRounds(playerIds: string[]): PendingMatch[][] {
  const byePlayerId = "__bye__";
  const participants = playerIds.length % 2 === 0 ? [...playerIds] : [byePlayerId, ...playerIds];
  const rounds: PendingMatch[][] = [];
  let rotating = participants;

  if (participants.length < 2) {
    return rounds;
  }

  for (let roundIndex = 0; roundIndex < participants.length - 1; roundIndex += 1) {
    const roundMatches: PendingMatch[] = [];

    for (let index = 0; index < participants.length / 2; index += 1) {
      const playerAId = rotating[index];
      const playerBId = rotating[rotating.length - 1 - index];

      if (playerAId && playerBId && playerAId !== byePlayerId && playerBId !== byePlayerId) {
        roundMatches.push({
          groupId: "",
          playerAId,
          playerBId
        });
      }
    }

    rounds.push(roundMatches);
    rotating = [
      rotating[0] ?? byePlayerId,
      rotating[rotating.length - 1] ?? byePlayerId,
      ...rotating.slice(1, -1)
    ];
  }

  return rounds;
}

function getValidLeaderPlayerId(
  leaderPlayerId: string | undefined,
  playerIds: string[]
): string {
  if (!leaderPlayerId) {
    return "";
  }

  return playerIds.includes(leaderPlayerId) ? leaderPlayerId : "";
}

function sortMatches(left: Match, right: Match): number {
  return (
    left.roundNo - right.roundNo ||
    left.courtNo - right.courtNo ||
    (left.sequenceNo ?? 0) - (right.sequenceNo ?? 0)
  );
}

function validateMatchScore(scoreA: number, scoreB: number): string {
  if (!Number.isInteger(scoreA) || !Number.isInteger(scoreB)) {
    return "比分必须为整数";
  }

  const scoreInRange = scoreA >= 0 && scoreA <= 7 && scoreB >= 0 && scoreB <= 7;

  if (!scoreInRange) {
    return "比分必须在 0-7 之间";
  }

  if (scoreA === scoreB) {
    return "比分不能相同，需要能判断胜负";
  }

  return "";
}

function isIntegerNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

interface RankingInput {
  matchType: EventMatchType;
  groups: Group[];
  matches: Match[];
  players: Player[];
  groupId: string;
  className: string;
}

function calculateRankings(input: RankingInput): RankingItem[] {
  const playerMap = new Map(input.players.map((player) => [player.id, player]));
  const selectedGroups = input.groupId
    ? input.groups.filter((group) => group.id === input.groupId)
    : input.groups;
  const completedMatches = input.matches.filter((match) => match.status === "completed");

  if (input.matchType === "doubles") {
    return selectedGroups.flatMap((group) => {
      const groupMatches = input.matches.filter((match) => match.groupId === group.id);
      const teams = buildDoublesRankingTeams(groupMatches, input.players, input.className);
      const stats = teams.map((team) =>
        buildDoublesRankingItem(team.teamId, team.playerIds, group.id, completedMatches)
      );
      return rankRankingItems(stats, completedMatches);
    });
  }

  return selectedGroups.flatMap((group) => {
    const groupPlayers = group.playerIds
      .map((playerId) => playerMap.get(playerId))
      .filter((player): player is Player => Boolean(player))
      .filter(
        (player) =>
          !input.className ||
          (input.className === "__empty__"
            ? !player.className
            : player.className === input.className)
      );
    const stats = groupPlayers.map((player) =>
      buildRankingItem(player.id, group.id, completedMatches)
    );
    return rankRankingItems(stats, completedMatches);
  });
}

function getDoublesLevelFromFirstTermRank(rank: number, ranges: SecondTermLevelRange[]): DoublesLevel {
  return ranges.find((range) => rank >= range.fromRank && rank <= range.toRank)?.level ?? "C";
}

function defaultSecondTermLevelRanges(): SecondTermLevelRange[] {
  return [
    { level: "A", fromRank: 1, toRank: 8 },
    { level: "B", fromRank: 9, toRank: 16 },
    { level: "C", fromRank: 17, toRank: 999 }
  ];
}

function formatSecondTermLevelRanges(ranges: SecondTermLevelRange[]): string {
  return ranges
    .map((range) => `${formatApiDoublesLevelLabel(range.level)}第${range.fromRank}-${range.toRank}名`)
    .join("；");
}

function formatApiDoublesLevelLabel(level: DoublesLevel): string {
  return { A: "甲组", B: "乙组", C: "丙组" }[level];
}

function normalizeSecondTermLevelRanges(
  value: unknown,
  rankingCount: number
): { ok: true; value: SecondTermLevelRange[] } | { ok: false; message: string } {
  if (value === undefined) {
    return { ok: true, value: defaultSecondTermLevelRanges() };
  }

  if (!Array.isArray(value)) {
    return { ok: false, message: "甲乙丙名次区间格式不正确" };
  }

  const normalized: SecondTermLevelRange[] = [];
  const seenLevels = new Set<DoublesLevel>();

  for (const item of value) {
    if (!item || typeof item !== "object") {
      return { ok: false, message: "甲乙丙名次区间格式不正确" };
    }

    const source = item as Partial<SecondTermLevelRange>;
    const level = normalizeDoublesLevel(source.level);

    if (!level) {
      return { ok: false, message: "组别只能是甲、乙、丙" };
    }

    if (seenLevels.has(level)) {
      return { ok: false, message: "同一个组别不能设置多个名次区间" };
    }

    const fromRank = Number(source.fromRank);
    const toRank = Number(source.toRank);

    if (!Number.isInteger(fromRank) || !Number.isInteger(toRank) || fromRank < 1 || toRank < 1) {
      return { ok: false, message: "名次区间必须是从 1 开始的正整数" };
    }

    if (fromRank > toRank) {
      return { ok: false, message: "名次区间的起始名次不能大于结束名次" };
    }

    normalized.push({ level, fromRank, toRank });
    seenLevels.add(level);
  }

  const requiredLevels: DoublesLevel[] = ["A", "B", "C"];
  const missingLevel = requiredLevels.find((level) => !seenLevels.has(level));

  if (missingLevel) {
    return { ok: false, message: "请完整设置甲、乙、丙三个名次区间" };
  }

  const sorted = normalized.slice().sort((left, right) => left.fromRank - right.fromRank);
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1]!;
    const current = sorted[index]!;

    if (current.fromRank <= previous.toRank) {
      return { ok: false, message: "甲乙丙名次区间不能重叠" };
    }
  }

  if (rankingCount > 0 && sorted[0]?.fromRank !== 1) {
    return { ok: false, message: "名次区间需要从第 1 名开始" };
  }

  return { ok: true, value: sorted };
}

function countGeneratedDoublesLevels(players: Player[]): { A: number; B: number; C: number } {
  return players.reduce(
    (counts, player) => {
      if (player.doublesLevel) {
        counts[player.doublesLevel] += 1;
      }

      return counts;
    },
    { A: 0, B: 0, C: 0 }
  );
}

function buildRankingItem(
  playerId: string,
  groupId: string,
  completedMatches: Match[]
): RankingItem {
  const playerMatches = completedMatches.filter(
    (match) =>
      match.groupId === groupId &&
      matchHasPlayer(match, playerId)
  );

  return playerMatches.reduce<RankingItem>(
    (item, match) => {
      const isPlayerA = getMatchPlayerSide(match, playerId) === "A";
      const pointsFor = isPlayerA ? match.scoreA ?? 0 : match.scoreB ?? 0;
      const pointsAgainst = isPlayerA ? match.scoreB ?? 0 : match.scoreA ?? 0;
      const won = isPlayerA ? (match.scoreA ?? 0) > (match.scoreB ?? 0) : (match.scoreB ?? 0) > (match.scoreA ?? 0);

      return {
        ...item,
        played: item.played + 1,
        wins: item.wins + (won ? 1 : 0),
        losses: item.losses + (won ? 0 : 1),
        pointsFor: item.pointsFor + pointsFor,
        pointsAgainst: item.pointsAgainst + pointsAgainst,
        pointDiff: item.pointDiff + pointsFor - pointsAgainst
      };
    },
    {
      playerId,
      playerIds: [playerId],
      groupId,
      rank: 0,
      played: 0,
      wins: 0,
      losses: 0,
      pointsFor: 0,
      pointsAgainst: 0,
      pointDiff: 0,
      tieNote: ""
    }
  );
}

function buildDoublesRankingTeams(
  matches: Match[],
  players: Player[],
  className: string
): Array<{ teamId: string; playerIds: string[] }> {
  const playerMap = new Map(players.map((player) => [player.id, player]));
  const teams = new Map<string, string[]>();

  matches.forEach((match) => {
    (["A", "B"] as const).forEach((side) => {
      const playerIds = getMatchSideIds(match, side);

      if (playerIds.length < 2) {
        return;
      }

      if (
        className &&
        !playerIds.some((playerId) => {
          const player = playerMap.get(playerId);
          return className === "__empty__" ? !player?.className : player?.className === className;
        })
      ) {
        return;
      }

      const teamId = buildTeamId(playerIds);
      teams.set(teamId, playerIds);
    });
  });

  return [...teams.entries()]
    .map(([teamId, playerIds]) => ({ teamId, playerIds }))
    .sort((left, right) => left.teamId.localeCompare(right.teamId));
}

function buildDoublesRankingItem(
  teamId: string,
  playerIds: string[],
  groupId: string,
  completedMatches: Match[]
): RankingItem {
  const teamMatches = completedMatches.filter(
    (match) => match.groupId === groupId && getMatchRankingItemSide(match, { playerId: teamId, playerIds } as RankingItem)
  );

  return teamMatches.reduce<RankingItem>(
    (item, match) => {
      const side = getMatchRankingItemSide(match, item);
      const pointsFor = side === "A" ? match.scoreA ?? 0 : match.scoreB ?? 0;
      const pointsAgainst = side === "A" ? match.scoreB ?? 0 : match.scoreA ?? 0;
      const won = side === "A" ? (match.scoreA ?? 0) > (match.scoreB ?? 0) : (match.scoreB ?? 0) > (match.scoreA ?? 0);

      return {
        ...item,
        played: item.played + 1,
        wins: item.wins + (won ? 1 : 0),
        losses: item.losses + (won ? 0 : 1),
        pointsFor: item.pointsFor + pointsFor,
        pointsAgainst: item.pointsAgainst + pointsAgainst,
        pointDiff: item.pointDiff + pointsFor - pointsAgainst
      };
    },
    {
      playerId: teamId,
      playerIds,
      groupId,
      rank: 0,
      played: 0,
      wins: 0,
      losses: 0,
      pointsFor: 0,
      pointsAgainst: 0,
      pointDiff: 0,
      tieNote: ""
    }
  );
}

function getMatchSideIds(match: Match, side: "A" | "B"): string[] {
  return side === "A"
    ? match.playerATeamIds?.length
      ? match.playerATeamIds
      : [match.playerAId]
    : match.playerBTeamIds?.length
      ? match.playerBTeamIds
      : [match.playerBId];
}

function matchHasPlayer(match: Match, playerId: string): boolean {
  return getMatchSideIds(match, "A").includes(playerId) || getMatchSideIds(match, "B").includes(playerId);
}

function getMatchPlayerSide(match: Match, playerId: string): "A" | "B" {
  return getMatchSideIds(match, "A").includes(playerId) ? "A" : "B";
}

function buildTeamId(playerIds: string[]): string {
  return [...playerIds].sort((left, right) => left.localeCompare(right)).join("+");
}

function getRankingItemPlayerIds(item: RankingItem): string[] {
  return item.playerIds?.length ? item.playerIds : [item.playerId];
}

function matchSideEqualsRankingItem(match: Match, side: "A" | "B", item: RankingItem): boolean {
  const itemPlayerIds = getRankingItemPlayerIds(item);
  const sidePlayerIds = getMatchSideIds(match, side);

  return itemPlayerIds.length > 1
    ? buildTeamId(sidePlayerIds) === buildTeamId(itemPlayerIds)
    : Boolean(itemPlayerIds[0] && sidePlayerIds.includes(itemPlayerIds[0]));
}

function getMatchRankingItemSide(match: Match, item: RankingItem): "A" | "B" | null {
  if (matchSideEqualsRankingItem(match, "A", item)) {
    return "A";
  }

  if (matchSideEqualsRankingItem(match, "B", item)) {
    return "B";
  }

  return null;
}

function rankRankingItems(items: RankingItem[], completedMatches: Match[]): RankingItem[] {
  const byWins = new Map<number, RankingItem[]>();

  items.forEach((item) => {
    const bucket = byWins.get(item.wins) ?? [];
    bucket.push(item);
    byWins.set(item.wins, bucket);
  });

  const sorted = [...byWins.entries()]
    .sort(([leftWins], [rightWins]) => rightWins - leftWins)
    .flatMap(([_wins, bucket]) => sortSameWinBucket(bucket, completedMatches));
  const ranked: RankingItem[] = [];

  sorted.forEach((item, index) => {
    const previous = index > 0 ? sorted[index - 1] : undefined;
    const previousRanked = ranked[ranked.length - 1];
    const tiedWithPrevious =
      previous !== undefined &&
      item.wins === previous.wins &&
      item.pointDiff === previous.pointDiff;

    ranked.push({
      ...item,
      rank: tiedWithPrevious && previousRanked ? previousRanked.rank : index + 1,
      tieNote: item.played === 0 ? "未完赛" : ""
    });
  });

  return ranked.map((item) => {
    const hasSameRank = ranked.some(
      (other) =>
        other.playerId !== item.playerId &&
        other.groupId === item.groupId &&
        other.rank === item.rank
    );

    return hasSameRank && item.tieNote !== "未完赛" ? { ...item, tieNote: "并列" } : item;
  });
}

function sortSameWinBucket(bucket: RankingItem[], completedMatches: Match[]): RankingItem[] {
  if (bucket.length === 2) {
    return [...bucket].sort((left, right) => compareDirectMatchThenPointDiff(left, right, completedMatches));
  }

  return [...bucket].sort(
    (left, right) => right.pointDiff - left.pointDiff || left.playerId.localeCompare(right.playerId)
  );
}

function compareDirectMatchThenPointDiff(
  left: RankingItem,
  right: RankingItem,
  completedMatches: Match[]
): number {
  const directMatch = findDirectMatch(left, right, completedMatches);

  if (directMatch) {
    const leftSide = getMatchRankingItemSide(directMatch, left);
    const rightSide = getMatchRankingItemSide(directMatch, right);

    if (leftSide && rightSide && leftSide !== rightSide) {
      const leftWon =
        leftSide === "A"
          ? (directMatch.scoreA ?? 0) > (directMatch.scoreB ?? 0)
          : (directMatch.scoreB ?? 0) > (directMatch.scoreA ?? 0);

      return leftWon ? -1 : 1;
    }
  }

  return right.pointDiff - left.pointDiff || left.playerId.localeCompare(right.playerId);
}

function resolveSameWinBucket(
  bucket: RankingItem[],
  completedMatches: Match[]
): RankingItem[] {
  if (bucket.length <= 1) {
    return bucket;
  }

  if (bucket.length === 2) {
    return [...bucket].sort((left, right) =>
      compareTwoPlayerTie(left, right, completedMatches, true)
    );
  }

  const byPointDiff = new Map<number, RankingItem[]>();

  bucket.forEach((item) => {
    const pointDiffBucket = byPointDiff.get(item.pointDiff) ?? [];
    pointDiffBucket.push(item);
    byPointDiff.set(item.pointDiff, pointDiffBucket);
  });

  return [...byPointDiff.entries()]
    .sort(([leftPointDiff], [rightPointDiff]) => rightPointDiff - leftPointDiff)
    .flatMap(([_pointDiff, pointDiffBucket]) =>
      resolveSamePointDiffBucket(pointDiffBucket, completedMatches)
    );
}

function resolveSamePointDiffBucket(
  bucket: RankingItem[],
  completedMatches: Match[]
): RankingItem[] {
  if (bucket.length <= 1) {
    return bucket;
  }

  if (bucket.length === 2) {
    return [...bucket].sort((left, right) =>
      compareTwoPlayerTie(left, right, completedMatches, false)
    );
  }

  const miniMetrics = buildMiniLeagueMetrics(bucket, completedMatches);

  return [...bucket].sort((left, right) => {
    const leftMetric = miniMetrics.get(left.playerId);
    const rightMetric = miniMetrics.get(right.playerId);

    return (
      (rightMetric?.wins ?? 0) - (leftMetric?.wins ?? 0) ||
      (rightMetric?.pointDiff ?? 0) - (leftMetric?.pointDiff ?? 0) ||
      (rightMetric?.pointsFor ?? 0) - (leftMetric?.pointsFor ?? 0) ||
      right.pointsFor - left.pointsFor ||
      left.playerId.localeCompare(right.playerId)
    );
  });
}

function compareTwoPlayerTie(
  left: RankingItem,
  right: RankingItem,
  completedMatches: Match[],
  useTotalPointDiffBeforePointsFor: boolean
): number {
  const directMatch = findDirectMatch(left, right, completedMatches);

  if (directMatch) {
    const leftSide = getMatchRankingItemSide(directMatch, left);
    const rightSide = getMatchRankingItemSide(directMatch, right);

    if (leftSide && rightSide && leftSide !== rightSide) {
      const leftWon =
        leftSide === "A"
          ? (directMatch.scoreA ?? 0) > (directMatch.scoreB ?? 0)
          : (directMatch.scoreB ?? 0) > (directMatch.scoreA ?? 0);
      return leftWon ? -1 : 1;
    }
  }

  return useTotalPointDiffBeforePointsFor
    ? compareTotalPointDiffAndPoints(left, right)
    : compareTotalPoints(left, right);
}

function compareTotalPointDiffAndPoints(left: RankingItem, right: RankingItem): number {
  return (
    right.pointDiff - left.pointDiff ||
    compareTotalPoints(left, right)
  );
}

function compareTotalPoints(left: RankingItem, right: RankingItem): number {
  return right.pointsFor - left.pointsFor || left.playerId.localeCompare(right.playerId);
}

function hasSameUnresolvedRank(
  left: RankingItem,
  right: RankingItem,
  bucket: RankingItem[],
  completedMatches: Match[]
): boolean {
  if (left.wins !== right.wins) {
    return false;
  }

  if (bucket.length === 2) {
    return (
      !findDirectMatch(left, right, completedMatches)?.winnerId &&
      left.pointDiff === right.pointDiff &&
      left.pointsFor === right.pointsFor
    );
  }

  if (left.pointDiff !== right.pointDiff) {
    return false;
  }

  const samePointDiffBucket = bucket.filter((item) => item.pointDiff === left.pointDiff);

  if (samePointDiffBucket.length === 2) {
    return (
      !findDirectMatch(left, right, completedMatches)?.winnerId &&
      left.pointsFor === right.pointsFor
    );
  }

  const miniMetrics = buildMiniLeagueMetrics(samePointDiffBucket, completedMatches);
  const leftMetric = miniMetrics.get(left.playerId);
  const rightMetric = miniMetrics.get(right.playerId);

  return (
    (leftMetric?.wins ?? 0) === (rightMetric?.wins ?? 0) &&
    (leftMetric?.pointDiff ?? 0) === (rightMetric?.pointDiff ?? 0) &&
    (leftMetric?.pointsFor ?? 0) === (rightMetric?.pointsFor ?? 0) &&
    left.pointsFor === right.pointsFor
  );
}

function findDirectMatch(
  left: RankingItem,
  right: RankingItem,
  completedMatches: Match[]
): Match | undefined {
  return completedMatches.find(
    (match) =>
      match.groupId === left.groupId &&
      getMatchRankingItemSide(match, left) !== null &&
      getMatchRankingItemSide(match, right) !== null &&
      getMatchRankingItemSide(match, left) !== getMatchRankingItemSide(match, right)
  );
}

interface MiniLeagueMetric {
  wins: number;
  pointDiff: number;
  pointsFor: number;
}

function buildMiniLeagueMetrics(
  bucket: RankingItem[],
  completedMatches: Match[]
): Map<string, MiniLeagueMetric> {
  const metrics = new Map<string, MiniLeagueMetric>(
    bucket.map((item) => [item.playerId, { wins: 0, pointDiff: 0, pointsFor: 0 }])
  );

  completedMatches
    .filter(
      (match) =>
        bucket.some((item) => getMatchRankingItemSide(match, item) === "A") &&
        bucket.some((item) => getMatchRankingItemSide(match, item) === "B") &&
        bucket.some((item) => item.groupId === match.groupId)
    )
    .forEach((match) => {
      const scoreA = match.scoreA ?? 0;
      const scoreB = match.scoreB ?? 0;

      bucket.forEach((item) => {
        const side = getMatchRankingItemSide(match, item);
        const metric = metrics.get(item.playerId);

        if (metric && side === "A") {
          metric.pointsFor += scoreA;
          metric.pointDiff += scoreA - scoreB;
          metric.wins += scoreA > scoreB ? 1 : 0;
        }

        if (metric && side === "B") {
          metric.pointsFor += scoreB;
          metric.pointDiff += scoreB - scoreA;
          metric.wins += scoreB > scoreA ? 1 : 0;
        }
      });
    });

  return metrics;
}

function validateExportPackage(packageBody: Partial<ExportPackage>): string {
  if (packageBody.version !== 1) {
    return "赛事包版本不支持";
  }

  if (!packageBody.event?.id || !packageBody.event.name || !packageBody.event.viewToken) {
    return "赛事包缺少赛事信息";
  }

  if (
    !isValidEventStatus(packageBody.event.status) ||
    !Number.isInteger(packageBody.event.courtCount) ||
    packageBody.event.courtCount <= 0 ||
    (packageBody.event.matchType !== "singles" && packageBody.event.matchType !== "doubles")
  ) {
    return "赛事包赛事字段不合法";
  }

  if (!Array.isArray(packageBody.players)) {
    return "赛事包缺少名单";
  }

  if (!Array.isArray(packageBody.groups)) {
    return "赛事包缺少分组";
  }

  if (!Array.isArray(packageBody.matches)) {
    return "赛事包缺少赛程";
  }

  const eventId = packageBody.event.id;
  const playerIds = new Set<string>();
  const groupIds = new Set<string>();
  const matchIds = new Set<string>();
  const playerIdList = packageBody.players.map((player) => player.id);
  const groupIdList = packageBody.groups.map((group) => group.id);
  const matchIdList = packageBody.matches.map((match) => match.id);
  const hasWrongEventId =
    packageBody.players.some((player) => player.eventId !== eventId) ||
    packageBody.groups.some((group) => group.eventId !== eventId) ||
    packageBody.matches.some((match) => match.eventId !== eventId);

  if (hasWrongEventId) {
    return "赛事包内部 eventId 不一致";
  }

  const invalidPlayer = packageBody.players.find(
    (player) =>
      typeof player.id !== "string" ||
      !player.id ||
      typeof player.name !== "string" ||
      !player.name.trim() ||
      typeof player.studentNo !== "string" ||
      !player.studentNo.trim() ||
      typeof player.className !== "string" ||
      typeof player.note !== "string"
  );

  if (invalidPlayer) {
    return "赛事包名单字段不合法";
  }

  if (new Set(playerIdList).size !== playerIdList.length) {
    return "赛事包名单包含重复学生 ID";
  }

  playerIdList.forEach((playerId) => playerIds.add(playerId));

  const invalidGroupShape = packageBody.groups.find(
    (group) =>
      typeof group.id !== "string" ||
      !group.id ||
      typeof group.name !== "string" ||
      !Array.isArray(group.playerIds) ||
      (group.seedPlayerIds !== undefined && !Array.isArray(group.seedPlayerIds))
  );

  if (invalidGroupShape) {
    return "赛事包分组字段不合法";
  }

  if (new Set(groupIdList).size !== groupIdList.length) {
    return "赛事包分组包含重复小组 ID";
  }

  groupIdList.forEach((groupId) => groupIds.add(groupId));

  const invalidGroupPlayer = packageBody.groups.find((group) =>
    group.playerIds.some((playerId) => !playerIds.has(playerId))
  );

  if (invalidGroupPlayer) {
    return "赛事包分组引用了不存在的学生";
  }

  const invalidSeedGroup = packageBody.groups.find((group) => {
    if (!Array.isArray(group.seedPlayerIds)) {
      return false;
    }

    const playerIdSet = new Set(group.playerIds);
    return group.seedPlayerIds.some((playerId) => !playerIdSet.has(playerId));
  });

  if (invalidSeedGroup) {
    return "赛事包中的种子选手必须属于对应小组";
  }

  const invalidLeaderGroup = packageBody.groups.find(
    (group) => group.leaderPlayerId && !group.playerIds.includes(group.leaderPlayerId)
  );

  if (invalidLeaderGroup) {
    return "赛事包中的组长必须属于对应小组";
  }

  const groupPlayerIdSets = new Map(
    packageBody.groups.map((group) => [group.id, new Set(group.playerIds)])
  );

  const invalidMatchShape = packageBody.matches.find((match) => {
    if (
      typeof match.id !== "string" ||
      !match.id ||
      typeof match.groupId !== "string" ||
      !groupIds.has(match.groupId) ||
      !Number.isInteger(match.roundNo) ||
      !Number.isInteger(match.courtNo) ||
      !Number.isInteger(match.sequenceNo) ||
      (match.status !== "not_started" && match.status !== "completed")
    ) {
      return true;
    }

    const sideAIds = match.playerATeamIds?.length ? match.playerATeamIds : [match.playerAId];
    const sideBIds = match.playerBTeamIds?.length ? match.playerBTeamIds : [match.playerBId];
    const sideIds = [...sideAIds, ...sideBIds];
    const groupPlayerIds = groupPlayerIdSets.get(match.groupId);
    if (
      sideAIds.length === 0 ||
      sideBIds.length === 0 ||
      sideAIds.some((playerId) => !playerIds.has(playerId)) ||
      sideBIds.some((playerId) => !playerIds.has(playerId)) ||
      new Set(sideIds).size !== sideIds.length ||
      !groupPlayerIds ||
      sideIds.some((playerId) => !groupPlayerIds.has(playerId))
    ) {
      return true;
    }

    if (match.status === "not_started") {
      return match.scoreA !== null || match.scoreB !== null || match.winnerId !== null;
    }

    if (!isIntegerNumber(match.scoreA) || !isIntegerNumber(match.scoreB)) {
      return true;
    }

    if (validateMatchScore(match.scoreA, match.scoreB)) {
      return true;
    }

    const expectedWinnerId = match.scoreA > match.scoreB ? match.playerAId : match.playerBId;
    return match.winnerId !== expectedWinnerId;
  });

  if (invalidMatchShape) {
    return "赛事包赛程或比分字段不合法";
  }

  if (new Set(matchIdList).size !== matchIdList.length) {
    return "赛事包赛程包含重复比赛 ID";
  }

  return "";
}

function isValidEventStatus(status: unknown): status is EventStatus {
  return status === "draft" || status === "scheduled" || status === "in_progress" || status === "completed";
}
