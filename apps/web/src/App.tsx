import { ChangeEvent, FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import {
  parseRosterText,
  type EventDetail,
  type EventListItem,
  type EventMatchType,
  type EventSeasonMode,
  type EventSeasonTerm,
  type EventStatus,
  type ExportPackage,
  type DoublesCourtAllocation,
  type DoublesLevel,
  type Group,
  type HealthResponse,
  type LeaderScoreSessionResponse,
  type LeaderScoreSettingsResponse,
  type Match,
  type BackupListItem,
  type OperationLogEntry,
  type Player,
  type PlayerDraft,
  type PublicEventDetail,
  type RankingItem,
  type RosterParseResult,
  type SecondTermLevelRange,
  type TeacherAuthStatusResponse
} from "@tennis-score/shared";
import {
  clearLeaderScore,
  clearTeacherAuthToken,
  clearScore,
  completeEvent,
  createBackup,
  createEvent,
  deleteEvent,
  disableLeaderScoreSettings,
  exportEventPackage,
  generateSchedule,
  generateSecondTermRoster,
  getEvent,
  getGroups,
  getHealth,
  getLeaderScorePublicStatus,
  getLeaderScoreSession,
  getLeaderScoreSettings,
  getNetworkInfo,
  getPlayers,
  getRankings,
  getSchedule,
  getTeacherAuthStatus,
  getViewerEvent,
  importEventPackage,
  importPlayers,
  listBackups,
  listEvents,
  listOperationLogs,
  loginLeaderScore,
  loginTeacher,
  randomizeGroups,
  saveLeaderScore,
  saveScore,
  restoreBackup,
  updateLeaderScoreSettings,
  updateGroupLeader,
  updateEvent,
  updatePlayer,
  updatePlayerFinalScore,
  updateGroups,
  updateTeacherPassword
} from "./api/client";
import {
  buildEventDocumentBlob,
  buildEventWorkbookBlob,
  buildGroupResultWorkbookBlob,
  buildGroupScheduleWorkbookBlob,
  buildGroupedResultsWorkbookBlob,
  buildGroupedRosterWorkbookBlob,
  buildGroupedScheduleWorkbookBlob
} from "./exportReports";

type ApiState =
  | { status: "loading" }
  | { status: "ready"; data: HealthResponse }
  | { status: "error"; message: string };

type ImportSource = "paste" | "csv";
type MessageTone = "info" | "success" | "warning" | "error";
type RankingFilters = { groupId: string; className: string };
type TeacherPage =
  | "home"
  | "classroom"
  | "roster"
  | "groups"
  | "scores"
  | "rankings"
  | "exports"
  | "history";
type ExportFormat = "json" | "xlsx" | "docx";
type RosterWorkspace = "import" | "view";
type LeaderScoreDuration = "30" | "60" | "90" | "manual" | "custom";
type SecondTermLevelRangeDraft = Record<DoublesLevel, { fromRank: number; toRank: number }>;
type LoadedEventState = {
  event: EventDetail;
  players: Player[];
  groups: Group[];
  matches: Match[];
  rankings: RankingItem[];
  leaderScoreSettings: LeaderScoreSettingsResponse;
};

const currentEventKey = "tennis-score-current-event-id";
const leaderScoreSessionPrefix = "tennis-score-leader-session";
const doublesLevelOrder: DoublesLevel[] = ["A", "B", "C"];
const defaultSecondTermLevelRangeDraft: SecondTermLevelRangeDraft = {
  A: { fromRank: 1, toRank: 8 },
  B: { fromRank: 9, toRank: 16 },
  C: { fromRank: 17, toRank: 999 }
};
const teacherPages: Array<{ id: TeacherPage; label: string; description: string; icon: string }> = [
  { id: "home", label: "赛事首页", description: "创建、恢复、自测", icon: "⌂" },
  { id: "classroom", label: "课堂模式", description: "二维码、进度、录分", icon: "◱" },
  { id: "roster", label: "名单", description: "导入和检查名单", icon: "☷" },
  { id: "groups", label: "分组排赛", description: "分组、调整、排赛", icon: "☰" },
  { id: "scores", label: "录比分", description: "按轮次录入比分", icon: "✎" },
  { id: "rankings", label: "排名分享", description: "排名、二维码、导出", icon: "↗" },
  { id: "exports", label: "导出中心", description: "赛事包、名单、成绩", icon: "⇩" },
  { id: "history", label: "历史赛事", description: "搜索、恢复、删除", icon: "◫" }
];
const teacherPageIds = new Set<TeacherPage>(teacherPages.map((page) => page.id));

function getViewerTokenFromPath(): string {
  return window.location.pathname.match(/^\/view\/([^/]+)$/)?.[1] ?? "";
}

function getLeaderEventIdFromPath(): string {
  return window.location.pathname.match(/^\/leader\/([^/]+)$/)?.[1] ?? "";
}

function getTeacherPageFromQuery(): TeacherPage {
  const page = new URLSearchParams(window.location.search).get("page") as TeacherPage | null;
  return page && teacherPageIds.has(page) ? page : "home";
}

function replaceTeacherUrl(eventId?: string) {
  const query = new URLSearchParams(window.location.search);
  const page = query.get("page") as TeacherPage | null;

  if (eventId) {
    query.set("eventId", eventId);
  } else {
    query.delete("eventId");
  }

  if (page && !teacherPageIds.has(page)) {
    query.delete("page");
  }

  const nextUrl = query.toString() ? `${window.location.pathname}?${query.toString()}` : window.location.pathname;
  window.history.replaceState(null, "", nextUrl);
}

export function App() {
  const viewerToken = getViewerTokenFromPath();
  const leaderEventId = getLeaderEventIdFromPath();

  if (viewerToken) {
    return <ViewerApp viewToken={viewerToken} />;
  }

  if (leaderEventId) {
    return <LeaderScoreApp eventId={leaderEventId} />;
  }

  return <TeacherAuthGate />;
}

type TeacherAuthGateState =
  | { status: "checking" }
  | { status: "login"; auth: TeacherAuthStatusResponse; message?: string }
  | { status: "ready"; auth: TeacherAuthStatusResponse };

function TeacherAuthGate() {
  const [authState, setAuthState] = useState<TeacherAuthGateState>({ status: "checking" });

  useEffect(() => {
    let active = true;

    async function checkAuth() {
      try {
        const auth = await getTeacherAuthStatus();
        if (!active) {
          return;
        }

        setAuthState(auth.authenticated ? { status: "ready", auth } : { status: "login", auth });
      } catch (error) {
        if (active) {
          setAuthState({
            status: "login",
            auth: {
              authenticated: false,
              configured: false,
              expiresAt: null,
              username: null
            },
            message: getErrorMessage(error, "无法检查登录状态")
          });
        }
      }
    }

    void checkAuth();

    return () => {
      active = false;
    };
  }, []);

  function handleLoginSuccess(auth: TeacherAuthStatusResponse) {
    setAuthState({ status: "ready", auth });
  }

  function handleLogout() {
    clearTeacherAuthToken();
    setAuthState({
      status: "login",
      auth: {
        authenticated: false,
        configured: true,
        expiresAt: null,
        username: null
      },
      message: "已退出老师管理端"
    });
  }

  function handlePasswordUpdated() {
    clearTeacherAuthToken();
    setAuthState({
      status: "login",
      auth: {
        authenticated: false,
        configured: true,
        expiresAt: null,
        username: null
      },
      message: "密码已修改，请使用新密码重新登录"
    });
  }

  if (authState.status === "checking") {
    return (
      <main className="teacher-login-shell">
        <section className="teacher-login-card teacher-login-card--compact">
          <span className="tennis-mark login-tennis-mark" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          <p className="meta-label">老师管理登录</p>
          <h1>正在检查登录状态</h1>
          <p>请稍候。</p>
        </section>
      </main>
    );
  }

  if (authState.status === "login") {
    return (
      <TeacherLoginScreen
        auth={authState.auth}
        initialMessage={authState.message}
        onLoginSuccess={handleLoginSuccess}
      />
    );
  }

  return (
    <TeacherApp
      onTeacherPasswordUpdated={handlePasswordUpdated}
      onTeacherLogout={handleLogout}
      teacherUsername={authState.auth.username ?? "老师"}
    />
  );
}

function TeacherLoginScreen({
  auth,
  initialMessage,
  onLoginSuccess
}: {
  auth: TeacherAuthStatusResponse;
  initialMessage?: string;
  onLoginSuccess: (auth: TeacherAuthStatusResponse) => void;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState(initialMessage ?? "");
  const [messageTone, setMessageTone] = useState<MessageTone>(initialMessage ? "warning" : "info");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(eventSubmit: FormEvent<HTMLFormElement>) {
    eventSubmit.preventDefault();
    setIsSubmitting(true);
    setMessage("");

    try {
      const response = await loginTeacher({ username, password });
      onLoginSuccess({
        authenticated: true,
        configured: true,
        expiresAt: response.expiresAt,
        username: response.username
      });
    } catch (error) {
      setMessage(getErrorMessage(error, "登录失败"));
      setMessageTone("error");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="teacher-login-shell">
      <section className="teacher-login-card">
        <div className="teacher-login-system-brand">
          <span className="tennis-mark login-tennis-mark" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          <strong>网球课堂计分系统</strong>
        </div>

        <div className="teacher-login-visual" aria-hidden="true">
          <span className="teacher-login-court-line teacher-login-court-line--front" />
          <span className="teacher-login-ball">
            <span className="teacher-login-ball-core" />
          </span>
          <strong>网球课堂计分系统</strong>
          <small>专业教学 · 智能计分 · 高效管理</small>
        </div>

        <div className="teacher-login-panel">
          <div className="teacher-login-brand">
            <span className="teacher-login-admin-icon" aria-hidden="true">
              <span />
            </span>
            <div>
              <h1>老师管理登录</h1>
              <p>网球课堂计分系统</p>
            </div>
          </div>

          {!auth.configured && (
            <p className="message-line message-line--warning">
              服务器还没有配置管理员账号，请先设置 ADMIN_USERNAME、ADMIN_PASSWORD 和 ADMIN_SESSION_SECRET。
            </p>
          )}
          {message && <p className={`message-line message-line--${messageTone}`}>{message}</p>}

          <form className="teacher-login-form" onSubmit={handleSubmit}>
            <label>
              <span className="teacher-login-field-label">管理账号</span>
              <span className="teacher-login-field-icon teacher-login-field-icon--user" aria-hidden="true" />
              <input
                aria-label="管理账号"
                autoComplete="username"
                disabled={!auth.configured || isSubmitting}
                onChange={(eventChange) => setUsername(eventChange.target.value)}
                placeholder="管理账号"
                value={username}
              />
            </label>
            <label>
              <span className="teacher-login-field-label">管理密码</span>
              <span className="teacher-login-field-icon teacher-login-field-icon--lock" aria-hidden="true" />
              <PasswordField
                aria-label="管理密码"
                autoComplete="current-password"
                disabled={!auth.configured || isSubmitting}
                onChange={(eventChange) => setPassword(eventChange.target.value)}
                placeholder="管理密码"
                value={password}
              />
            </label>
            <button disabled={!auth.configured || isSubmitting} type="submit">
              {isSubmitting ? "登录中..." : "进入管理端"}
            </button>
          </form>

          <p className="teacher-login-copy">
            学生查看与组长计分功能保持独立，互不影响。
          </p>
        </div>
      </section>
    </main>
  );
}

function PasswordField({
  autoComplete,
  disabled,
  minLength,
  onChange,
  placeholder,
  value,
  ...inputProps
}: {
  "aria-label": string;
  autoComplete: string;
  disabled?: boolean;
  minLength?: number;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  placeholder: string;
  value: string;
}) {
  const [isVisible, setIsVisible] = useState(false);
  const label = inputProps["aria-label"];

  return (
    <div className="password-field">
      <input
        {...inputProps}
        autoComplete={autoComplete}
        disabled={disabled}
        minLength={minLength}
        onChange={onChange}
        placeholder={placeholder}
        type={isVisible ? "text" : "password"}
        value={value}
      />
      <button
        aria-label={isVisible ? `隐藏${label}` : `显示${label}`}
        className="password-visibility-button"
        disabled={disabled}
        onClick={() => setIsVisible((current) => !current)}
        onMouseDown={(event) => event.preventDefault()}
        type="button"
      >
        {isVisible ? "隐藏" : "显示"}
      </button>
    </div>
  );
}

function TeacherApp({
  onTeacherPasswordUpdated,
  onTeacherLogout,
  teacherUsername
}: {
  onTeacherPasswordUpdated: () => void;
  onTeacherLogout: () => void;
  teacherUsername: string;
}) {
  const [apiState, setApiState] = useState<ApiState>({ status: "loading" });
  const [event, setEvent] = useState<EventDetail | null>(null);
  const [players, setPlayers] = useState<Player[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [savedGroupSignature, setSavedGroupSignature] = useState(getGroupsSignature([]));
  const [matches, setMatches] = useState<Match[]>([]);
  const [rankings, setRankings] = useState<RankingItem[]>([]);
  const [viewerQrCode, setViewerQrCode] = useState("");
  const [leaderScoreQrCode, setLeaderScoreQrCode] = useState("");
  const [leaderScoreSettings, setLeaderScoreSettings] =
    useState<LeaderScoreSettingsResponse | null>(null);
  const [leaderScorePassword, setLeaderScorePassword] = useState("");
  const [leaderScoreDuration, setLeaderScoreDuration] = useState<LeaderScoreDuration>("60");
  const [leaderScoreCustomExpiresAt, setLeaderScoreCustomExpiresAt] = useState("");
  const [lanOrigins, setLanOrigins] = useState<string[]>([]);
  const [shareOrigin, setShareOrigin] = useState(window.location.origin);
  const [eventName, setEventName] = useState("网球课堂赛");
  const [eventNameDraft, setEventNameDraft] = useState("");
  const [isEditingEventName, setIsEditingEventName] = useState(false);
  const [courtCount, setCourtCount] = useState(4);
  const [eventSeasonMode, setEventSeasonMode] = useState<EventSeasonMode>("single");
  const [eventMatchType, setEventMatchType] = useState<EventMatchType>("singles");
  const [secondTermMatchType, setSecondTermMatchType] = useState<EventMatchType>("doubles");
  const [secondTermLevelRanges, setSecondTermLevelRanges] =
    useState<SecondTermLevelRangeDraft>(defaultSecondTermLevelRangeDraft);
  const [doublesCourtAllocation, setDoublesCourtAllocation] = useState<DoublesCourtAllocation>(
    () => buildDefaultDoublesCourtAllocation(4)
  );
  const [secondTermDoublesCourtAllocation, setSecondTermDoublesCourtAllocation] =
    useState<DoublesCourtAllocation>(() => buildDefaultDoublesCourtAllocation(4));
  const [rosterWorkspace, setRosterWorkspace] = useState<RosterWorkspace>("import");
  const [rosterSearch, setRosterSearch] = useState("");
  const [assignmentSearch, setAssignmentSearch] = useState("");
  const [eventSearch, setEventSearch] = useState("");
  const [eventList, setEventList] = useState<EventListItem[]>([]);
  const [selectedEventIds, setSelectedEventIds] = useState<string[]>([]);
  const [isEventListLoading, setIsEventListLoading] = useState(false);
  const [backups, setBackups] = useState<BackupListItem[]>([]);
  const [operationLogs, setOperationLogs] = useState<OperationLogEntry[]>([]);
  const [operationLogScope, setOperationLogScope] = useState<"event" | "all">("event");
  const [isSafetyPanelLoading, setIsSafetyPanelLoading] = useState(false);
  const [rosterText, setRosterText] = useState(sampleRoster);
  const [importSource, setImportSource] = useState<ImportSource>("paste");
  const [importFileName, setImportFileName] = useState("");
  const [groupCount, setGroupCount] = useState(4);
  const [message, setMessage] = useState("");
  const [messageTone, setMessageTone] = useState<MessageTone>("info");
  const [rankingFilters, setRankingFilters] = useState<RankingFilters>({
    groupId: "",
    className: ""
  });
  const [isAccountSettingsOpen, setIsAccountSettingsOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isSavingPassword, setIsSavingPassword] = useState(false);
  const [accountSettingsMessage, setAccountSettingsMessage] = useState("");
  const [accountSettingsMessageTone, setAccountSettingsMessageTone] = useState<MessageTone>("info");
  const [activePage, setActivePage] = useState<TeacherPage>(() => getTeacherPageFromQuery());
  const [isBusy, setIsBusy] = useState(false);
  const workbenchRef = useRef<HTMLElement | null>(null);

  const rosterResult = useMemo<RosterParseResult>(
    () => parseRosterText(rosterText, importSource),
    [importSource, rosterText]
  );
  const shareOrigins = useMemo(
    () => buildShareOrigins(window.location.origin, lanOrigins),
    [lanOrigins]
  );
  const viewerUrl = event ? `${shareOrigin}/view/${event.viewToken}` : "";
  const leaderScoreUrl = event ? `${shareOrigin}/leader/${event.id}` : "";
  const teacherLeaderScoreUrl = leaderScoreUrl ? `${leaderScoreUrl}?from=teacher` : "";
  const completedMatchCount = matches.filter((match) => match.status === "completed").length;
  const pendingMatchCount = matches.length - completedMatchCount;
  const doublesCourtTotal =
    doublesCourtAllocation.A + doublesCourtAllocation.B + doublesCourtAllocation.C;
  const secondTermDoublesCourtTotal =
    secondTermDoublesCourtAllocation.A +
    secondTermDoublesCourtAllocation.B +
    secondTermDoublesCourtAllocation.C;
  const doublesCourtAllocationError =
    eventMatchType === "doubles" && doublesCourtTotal <= 0
      ? "双打赛事至少要给甲乙丙分配 1 片场地"
      : eventMatchType === "doubles" && doublesCourtTotal > courtCount
        ? `甲乙丙场地总数不能超过 ${courtCount} 片`
        : "";
  const secondTermDoublesCourtAllocationError =
    eventSeasonMode === "two_term" &&
    secondTermMatchType === "doubles" &&
    secondTermDoublesCourtTotal <= 0
      ? "下半学期双打赛事至少要给甲乙丙分配 1 片场地"
      : eventSeasonMode === "two_term" &&
          secondTermMatchType === "doubles" &&
          secondTermDoublesCourtTotal > courtCount
        ? `下半学期甲乙丙场地总数不能超过 ${courtCount} 片`
        : "";
  const seasonEvents = useMemo(
    () => buildSeasonEvents(event, eventList),
    [event, eventList]
  );
  const secondTermTargetEvent = seasonEvents.find((seasonEvent) => seasonEvent.seasonTerm === "second_half");
  const shouldConfigureSecondTermLevels =
    event?.seasonMode === "two_term" &&
    event.seasonTerm === "first_half" &&
    secondTermTargetEvent?.matchType === "doubles";
  const secondTermLevelRangesPayload = useMemo(
    () => buildSecondTermLevelRanges(secondTermLevelRanges),
    [secondTermLevelRanges]
  );
  const secondTermLevelRangeError = shouldConfigureSecondTermLevels
    ? validateSecondTermLevelRanges(secondTermLevelRangesPayload)
    : "";
  const classOptions = useMemo(
    () =>
      [...new Set(players.map((player) => player.className || "未填写学院"))].sort((left, right) =>
        formatCollegeName(left).localeCompare(formatCollegeName(right), "zh-Hans-CN")
      ),
    [players]
  );
  const rosterDirectoryPlayers = useMemo(() => {
    const query = rosterSearch.trim().toLowerCase();

    return players.filter((player) => {
      const matchesQuery =
        !query ||
        [
          player.name,
          player.studentNo,
          player.className,
          player.note,
          formatDoublesLevelLabel(player.doublesLevel)
        ]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(query));
      return matchesQuery;
    });
  }, [players, rosterSearch]);
  const rosterDirectorySeedCount = useMemo(
    () => players.filter((player) => player.isSeed).length,
    [players]
  );
  const assignmentPlayers = useMemo(() => {
    const query = assignmentSearch.trim().toLowerCase();

    if (!query) {
      return players;
    }

    return players.filter((player) => {
      const groupIndex = groups.findIndex((group) => group.playerIds.includes(player.id));
      const assignedGroup = groupIndex >= 0 ? groups[groupIndex] : undefined;
      return [player.name, player.studentNo, player.className, player.note, assignedGroup?.name, groupIndex >= 0 ? `第${groupIndex + 1}组` : ""]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(query));
    });
  }, [assignmentSearch, groups, players]);
  const currentStep = getCurrentStep(players, groups, matches, event?.status ?? "draft");
  const doublesLevelGroupCount = useMemo(
    () => new Set(players.map((player) => player.doublesLevel).filter(Boolean)).size,
    [players]
  );
  const expectedGroupCount =
    event?.matchType === "doubles" ? doublesLevelGroupCount : event?.courtCount ?? groupCount;

  function showMessage(text: string, tone: MessageTone = "info") {
    setMessage(text);
    setMessageTone(tone);
  }

  function handleTeacherPageChange(page: TeacherPage) {
    setActivePage(page);
  }

  function handleOpenAccountSettings() {
    setAccountSettingsMessage("");
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setIsAccountSettingsOpen(true);
  }

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);

    if (activePage === "home") {
      query.delete("page");
    } else {
      query.set("page", activePage);
    }

    const nextUrl = query.toString() ? `${window.location.pathname}?${query.toString()}` : window.location.pathname;
    window.history.replaceState(null, "", nextUrl);
  }, [activePage]);

  useEffect(() => {
    window.requestAnimationFrame(() => {
      workbenchRef.current?.scrollTo({ top: 0 });
      window.scrollTo({ top: 0 });
    });
  }, [activePage]);

  function handleCourtCountChange(value: number) {
    setCourtCount(value);
    setDoublesCourtAllocation(buildDefaultDoublesCourtAllocation(value));
    setSecondTermDoublesCourtAllocation(buildDefaultDoublesCourtAllocation(value));
  }

  function handleDoublesCourtAllocationChange(level: keyof DoublesCourtAllocation, value: number) {
    setDoublesCourtAllocation((current) => ({
      ...current,
      [level]: Number.isFinite(value) ? Math.max(0, value) : 0
    }));
  }

  function handleSecondTermDoublesCourtAllocationChange(
    level: keyof DoublesCourtAllocation,
    value: number
  ) {
    setSecondTermDoublesCourtAllocation((current) => ({
      ...current,
      [level]: Number.isFinite(value) ? Math.max(0, value) : 0
    }));
  }

  function handleSecondTermLevelRangeChange(
    level: DoublesLevel,
    edge: "fromRank" | "toRank",
    value: number
  ) {
    setSecondTermLevelRanges((current) => ({
      ...current,
      [level]: {
        ...current[level],
        [edge]: Number.isFinite(value) ? Math.max(1, Math.floor(value)) : 1
      }
    }));
  }

  useEffect(() => {
    const controller = new AbortController();

    async function loadHealth() {
      try {
        const data = await getHealth(controller.signal);
        setApiState({ status: "ready", data });
      } catch (error) {
        if (controller.signal.aborted) {
          return;
        }

        setApiState({
          status: "error",
          message: error instanceof Error ? error.message : "无法连接 API 服务"
        });
      }
    }

    void loadHealth();

    return () => controller.abort();
  }, []);

  useEffect(() => {
    let active = true;

    async function loadNetworkInfo() {
      try {
        const response = await getNetworkInfo();

        if (!active) {
          return;
        }

        setLanOrigins(response.lanOrigins);
        setShareOrigin((current) =>
          isLocalhostOrigin(current) && response.lanOrigins.length > 0
            ? response.lanOrigins[0] ?? current
            : current
        );
      } catch (_error) {
        if (active) {
          setLanOrigins([]);
        }
      }
    }

    void loadNetworkInfo();

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const timerId = window.setTimeout(async () => {
      setIsEventListLoading(true);

      try {
        const response = await listEvents(eventSearch);

        if (active) {
          setEventList(response.events);
        }
      } catch (error) {
        if (active) {
          setEventList([]);

          if (apiState.status === "ready") {
            showMessage(getErrorMessage(error, "加载历史赛事失败"), "error");
          }
        }
      } finally {
        if (active) {
          setIsEventListLoading(false);
        }
      }
    }, 180);

    return () => {
      active = false;
      window.clearTimeout(timerId);
    };
  }, [apiState.status, eventSearch]);

  useEffect(() => {
    setSelectedEventIds((current) =>
      current.filter((eventId) => eventList.some((eventItem) => eventItem.id === eventId))
    );
  }, [eventList]);

  useEffect(() => {
    let active = true;

    async function renderQrCode() {
      if (!viewerUrl) {
        setViewerQrCode("");
        return;
      }

      const dataUrl = await QRCode.toDataURL(viewerUrl, {
        margin: 1,
        width: 180
      });

      if (active) {
        setViewerQrCode(dataUrl);
      }
    }

    void renderQrCode();

    return () => {
      active = false;
    };
  }, [viewerUrl]);

  useEffect(() => {
    let active = true;

    async function renderQrCode() {
      if (!leaderScoreUrl) {
        setLeaderScoreQrCode("");
        return;
      }

      const dataUrl = await QRCode.toDataURL(leaderScoreUrl, {
        margin: 1,
        width: 180
      });

      if (active) {
        setLeaderScoreQrCode(dataUrl);
      }
    }

    void renderQrCode();

    return () => {
      active = false;
    };
  }, [leaderScoreUrl]);

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const eventId = query.get("eventId") ?? localStorage.getItem(currentEventKey);

    if (!eventId) {
      return;
    }

    void loadEvent(eventId);
  }, []);

  useEffect(() => {
    void refreshDataSafetyPanel(operationLogScope, event?.id ?? "");
  }, [event?.id, operationLogScope]);

  useEffect(() => {
    if (!event && operationLogScope === "event") {
      setOperationLogScope("all");
    }
  }, [event, operationLogScope]);

  useEffect(() => {
    setEventNameDraft(getEditableEventName(event));
    setIsEditingEventName(false);
  }, [event?.id]);

  async function refreshEventList(query = eventSearch) {
    setIsEventListLoading(true);

    try {
      const response = await listEvents(query);
      setEventList(response.events);
    } catch (error) {
      showMessage(getErrorMessage(error, "刷新历史赛事失败"), "error");
    } finally {
      setIsEventListLoading(false);
    }
  }

  async function refreshDataSafetyPanel(scope = operationLogScope, eventId = event?.id ?? "") {
    setIsSafetyPanelLoading(true);

    try {
      const [backupResponse, logResponse] = await Promise.all([
        listBackups(),
        listOperationLogs({
          eventId: scope === "event" ? eventId : "",
          limit: 50
        })
      ]);
      setBackups(backupResponse.backups);
      setOperationLogs(logResponse.logs);
    } catch (error) {
      showMessage(getErrorMessage(error, "刷新数据安全信息失败"), "error");
    } finally {
      setIsSafetyPanelLoading(false);
    }
  }

  async function loadEvent(eventId: string): Promise<LoadedEventState | null> {
    try {
      const [
        { event: loadedEvent },
        { players: loadedPlayers },
        { groups: loadedGroups },
        { matches: loadedMatches },
        { rankings: loadedRankings },
        loadedLeaderScoreSettings
      ] = await Promise.all([
        getEvent(eventId),
        getPlayers(eventId),
        getGroups(eventId),
        getSchedule(eventId),
        getRankings(eventId),
        getLeaderScoreSettings(eventId)
      ]);

      setEvent(loadedEvent);
      setGroupCount(loadedEvent.courtCount);
      setEventSeasonMode(loadedEvent.seasonMode);
      setEventMatchType(loadedEvent.matchType);
      setDoublesCourtAllocation(
        loadedEvent.doublesCourtAllocation ?? buildDefaultDoublesCourtAllocation(loadedEvent.courtCount)
      );
      setPlayers(loadedPlayers);
      setGroups(loadedGroups);
      setSavedGroupSignature(getGroupsSignature(loadedGroups));
      setMatches(loadedMatches);
      setRankings(loadedRankings);
      setLeaderScoreSettings(loadedLeaderScoreSettings);
      setLeaderScorePassword("");
      setLeaderScoreDuration(
        loadedLeaderScoreSettings.expiresAt ? "custom" : loadedLeaderScoreSettings.enabled ? "manual" : "60"
      );
      setLeaderScoreCustomExpiresAt(toDateTimeLocalValue(loadedLeaderScoreSettings.expiresAt));
      setRosterWorkspace(loadedPlayers.length > 0 ? "view" : "import");
      setAssignmentSearch("");
      localStorage.setItem(currentEventKey, loadedEvent.id);
      replaceTeacherUrl(loadedEvent.id);
      return {
        event: loadedEvent,
        players: loadedPlayers,
        groups: loadedGroups,
        matches: loadedMatches,
        rankings: loadedRankings,
        leaderScoreSettings: loadedLeaderScoreSettings
      };
    } catch (error) {
      localStorage.removeItem(currentEventKey);
      showMessage(getErrorMessage(error, "加载赛事失败"), "error");
      return null;
    }
  }

  useEffect(() => {
    if (!event?.id) {
      return;
    }

    let active = true;
    let syncing = false;

    async function syncScoreState() {
      if (!event?.id || isBusy || syncing) {
        return;
      }

      syncing = true;

      try {
        const [{ event: syncedEvent }, { matches: syncedMatches }, { rankings: syncedRankings }] =
          await Promise.all([
            getEvent(event.id),
            getSchedule(event.id),
            getRankings(event.id, rankingFilters)
          ]);

        if (!active) {
          return;
        }

        setEvent(syncedEvent);
        setMatches(syncedMatches);
        setRankings(syncedRankings);
      } catch (error) {
        if (active) {
          console.warn("自动同步比分失败", error);
        }
      } finally {
        syncing = false;
      }
    }

    const intervalId = window.setInterval(() => void syncScoreState(), 5000);

    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [event?.id, isBusy, rankingFilters.className, rankingFilters.groupId]);

  async function handleCreateEvent(eventSubmit: FormEvent<HTMLFormElement>) {
    eventSubmit.preventDefault();
    setIsBusy(true);
    setMessage("");

    try {
      if (doublesCourtAllocationError) {
        showMessage(doublesCourtAllocationError, "warning");
        return;
      }

      if (secondTermDoublesCourtAllocationError) {
        showMessage(secondTermDoublesCourtAllocationError, "warning");
        return;
      }

      const response = await createEvent({
        name: eventName,
        courtCount,
        seasonMode: eventSeasonMode,
        matchType: eventMatchType,
        ...(eventMatchType === "doubles" ? { doublesCourtAllocation } : {}),
        ...(eventSeasonMode === "two_term"
          ? {
              secondTermMatchType,
              ...(secondTermMatchType === "doubles"
                ? { secondTermDoublesCourtAllocation }
                : {})
            }
          : {})
      });
      setEvent(response.event);
      setGroupCount(response.event.courtCount);
      setEventSeasonMode(response.event.seasonMode);
      setEventMatchType(response.event.matchType);
      setDoublesCourtAllocation(
        response.event.doublesCourtAllocation ?? buildDefaultDoublesCourtAllocation(response.event.courtCount)
      );
      setPlayers([]);
      setGroups([]);
      setSavedGroupSignature(getGroupsSignature([]));
      setMatches([]);
      setRankings([]);
      setLeaderScoreSettings(buildLeaderScoreSettingsFromEvent(response.event));
      setLeaderScorePassword("");
      setLeaderScoreDuration("60");
      setLeaderScoreCustomExpiresAt("");
      setRankingFilters({ groupId: "", className: "" });
      setRosterWorkspace("import");
      setAssignmentSearch("");
      localStorage.setItem(currentEventKey, response.event.id);
      replaceTeacherUrl(response.event.id);
      setActivePage("roster");
      if (response.linkedEvents?.length) {
        setEventList((current) => mergeEventList(response.linkedEvents ?? [], current));
      }
      void refreshEventList();
      void refreshDataSafetyPanel();
      showMessage("赛事已创建，可以导入名单。", "success");
    } catch (error) {
      showMessage(getErrorMessage(error, "创建赛事失败"), "error");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleCsvFileChange(eventChange: ChangeEvent<HTMLInputElement>) {
    const file = eventChange.target.files?.[0];

    if (!file) {
      return;
    }

    const text = await file.text();
    setImportSource("csv");
    setRosterText(text);
    setImportFileName(file.name);
    showMessage(`已读取 CSV 文件：${file.name}`, "success");
  }

  async function handleRosterFileChange(eventChange: ChangeEvent<HTMLInputElement>) {
    const file = eventChange.target.files?.[0];

    if (!file) {
      return;
    }

    setIsBusy(true);
    setMessage("");

    try {
      const result = await extractRosterTextFromFile(file);
      setImportSource(result.source);
      setRosterText(result.text);
      setImportFileName(file.name);
      setActivePage("roster");
      setRosterWorkspace("import");
      showMessage(`已读取名单文件：${file.name}`, "success");
    } catch (error) {
      showMessage(getErrorMessage(error, "读取名单文件失败"), "error");
    } finally {
      eventChange.target.value = "";
      setIsBusy(false);
    }
  }

  async function handlePackageFileChange(eventChange: ChangeEvent<HTMLInputElement>) {
    const file = eventChange.target.files?.[0];

    if (!file) {
      return;
    }

    setIsBusy(true);
    setMessage("");

    try {
      const payload = JSON.parse(await file.text()) as ExportPackage;
      const response = await importEventPackage(payload);
      setEvent(response.event);
      setGroupCount(response.event.courtCount);
      setEventSeasonMode(response.event.seasonMode);
      setEventMatchType(response.event.matchType);
      setDoublesCourtAllocation(
        response.event.doublesCourtAllocation ?? buildDefaultDoublesCourtAllocation(response.event.courtCount)
      );
      setPlayers(response.players);
      setGroups(response.groups);
      setSavedGroupSignature(getGroupsSignature(response.groups));
      setMatches(response.matches);
      setRankings(response.rankings);
      setLeaderScoreSettings(buildLeaderScoreSettingsFromEvent(response.event));
      setLeaderScorePassword("");
      setLeaderScoreDuration(response.event.leaderScoreExpiresAt ? "custom" : "60");
      setLeaderScoreCustomExpiresAt(toDateTimeLocalValue(response.event.leaderScoreExpiresAt));
      setRankingFilters({ groupId: "", className: "" });
      setRosterWorkspace(response.players.length > 0 ? "view" : "import");
      setAssignmentSearch("");
      localStorage.setItem(currentEventKey, response.event.id);
      replaceTeacherUrl(response.event.id);
      setActivePage("home");
      void refreshEventList();
      void refreshDataSafetyPanel();
      showMessage(`已恢复赛事包：${response.event.name}`, "success");
    } catch (error) {
      showMessage(getErrorMessage(error, "导入赛事包失败"), "error");
    } finally {
      eventChange.target.value = "";
      setIsBusy(false);
    }
  }

  async function handleImportPlayers() {
    if (!event) {
      showMessage("请先创建赛事。", "warning");
      return;
    }

    if (rosterResult.errors.length > 0 || rosterResult.players.length === 0) {
      showMessage("名单还有错误，修正后再导入。", "warning");
      return;
    }

    if (
      (players.length > 0 || groups.length > 0 || matches.length > 0 || rankings.length > 0) &&
      !window.confirm("导入名单会替换当前名单，并清空已有分组、赛程、比分和排名。确定继续吗？")
    ) {
      return;
    }

    setIsBusy(true);
    setMessage("");

    try {
      const response = await importPlayers(event.id, {
        mode: "replace",
        players: rosterResult.players
      });
      setPlayers(response.players);
      setGroups([]);
      setSavedGroupSignature(getGroupsSignature([]));
      setMatches([]);
      setRankings([]);
      setEvent((current) => (current ? { ...current, status: "draft" } : current));
      setRankingFilters({ groupId: "", className: "" });
      setRosterWorkspace("view");
      setAssignmentSearch("");
      setActivePage("groups");
      void refreshEventList();
      void refreshDataSafetyPanel();
      showMessage(`已导入 ${response.importedCount} 名学生，分组和赛程已清空。`, "success");
    } catch (error) {
      showMessage(getErrorMessage(error, "导入名单失败"), "error");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleRandomizeGroups() {
    if (!event) {
      showMessage("请先创建赛事。", "warning");
      return;
    }

    if (players.length < 2) {
      showMessage("至少需要 2 名学生才能分组。", "warning");
      return;
    }

    if (
      (groups.length > 0 || matches.length > 0 || rankings.length > 0) &&
      !window.confirm("随机分组会清空已有分组、赛程、比分和排名。确定继续吗？")
    ) {
      return;
    }

    setIsBusy(true);
    setMessage("");

    try {
      const response = await randomizeGroups(event.id, {
        mode: "by_group_count",
        groupCount: event.courtCount
      });
      setGroups(response.groups);
      setSavedGroupSignature(getGroupsSignature(response.groups));
      setMatches([]);
      setRankings([]);
      setEvent((current) => (current ? { ...current, status: "draft" } : current));
      setRankingFilters({ groupId: "", className: "" });
      setRosterWorkspace("view");
      void refreshEventList();
      void refreshDataSafetyPanel();
      showMessage(`已随机生成 ${response.groups.length} 个小组，旧赛程已清空。`, "success");
    } catch (error) {
      showMessage(getErrorMessage(error, "随机分组失败"), "error");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleSaveGroups() {
    if (!event) {
      showMessage("请先创建赛事。", "warning");
      return;
    }

    if (groups.length === 0) {
      showMessage("请先生成或调整分组。", "warning");
      return;
    }

    if (
      (matches.length > 0 || rankings.length > 0) &&
      !window.confirm("保存分组会清空已有赛程、比分和排名。确定继续吗？")
    ) {
      return;
    }

    setIsBusy(true);
    setMessage("");

    try {
      const response = await updateGroups(event.id, {
        groups: groups.map((group) => ({
          id: group.id,
          name: group.name,
          playerIds: group.playerIds,
          seedPlayerIds: getGroupSeedPlayerIds(group, players),
          leaderPlayerId: group.leaderPlayerId ?? ""
        }))
      });
      setGroups(response.groups);
      setSavedGroupSignature(getGroupsSignature(response.groups));
      setMatches([]);
      setRankings([]);
      setEvent((current) => (current ? { ...current, status: "draft" } : current));
      setRankingFilters({ groupId: "", className: "" });
      setRosterWorkspace("view");
      void refreshEventList();
      void refreshDataSafetyPanel();
      showMessage("分组已保存，旧赛程已清空。", "success");
    } catch (error) {
      showMessage(getErrorMessage(error, "保存分组失败"), "error");
    } finally {
      setIsBusy(false);
    }
  }

  function handleNewEvent() {
    setEvent(null);
    setPlayers([]);
    setGroups([]);
    setSavedGroupSignature(getGroupsSignature([]));
    setMatches([]);
    setRankings([]);
    setLeaderScoreSettings(null);
    setLeaderScorePassword("");
    setLeaderScoreDuration("60");
    setLeaderScoreCustomExpiresAt("");
    setEventNameDraft("");
    setIsEditingEventName(false);
    setRankingFilters({ groupId: "", className: "" });
    setRosterWorkspace("import");
    setAssignmentSearch("");
    localStorage.removeItem(currentEventKey);
    window.history.replaceState(null, "", window.location.pathname);
    setMessage("");
  }

  async function handleOpenHistoricalEvent(eventId: string) {
    setIsBusy(true);
    setMessage("");

    try {
      const loaded = await loadEvent(eventId);

      if (loaded) {
        setRosterWorkspace(loaded.players.length > 0 ? "view" : "import");
        setActivePage(getLandingPageForEvent(loaded));
        showMessage("历史赛事已打开。", "success");
      }
    } finally {
      setIsBusy(false);
    }
  }

  async function handleOpenSeasonEvent(eventId: string) {
    if (eventId === event?.id) {
      return;
    }

    setIsBusy(true);
    setMessage("");

    try {
      const loaded = await loadEvent(eventId);

      if (loaded) {
        setRosterWorkspace(loaded.players.length > 0 ? "view" : "import");
        setActivePage(getLandingPageForEvent(loaded));
        showMessage(`${formatEventSeasonTerm(loaded.event.seasonTerm)}已打开。`, "success");
      }
    } finally {
      setIsBusy(false);
    }
  }

  async function handleRenameCurrentEvent() {
    if (!event) {
      showMessage("请先打开赛事。", "warning");
      return;
    }

    const nextName = eventNameDraft.trim();
    if (!nextName) {
      showMessage("赛事名称不能为空。", "warning");
      return;
    }

    setIsBusy(true);
    setMessage("");

    try {
      const response = await updateEvent(event.id, { name: nextName });
      const updatedCurrentEvent =
        response.linkedEvents?.find((item) => item.id === event.id) ?? response.event;
      setEvent(updatedCurrentEvent);
      setEventNameDraft(getEditableEventName(updatedCurrentEvent));
      setIsEditingEventName(false);
      setEventList((current) =>
        mergeEventList(response.linkedEvents ?? [response.event], current)
      );
      void refreshEventList();
      void refreshDataSafetyPanel();
      showMessage("赛事名称已保存。", "success");
    } catch (error) {
      showMessage(getErrorMessage(error, "保存赛事名称失败"), "error");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleDeleteHistoricalEvent(eventItem: EventListItem) {
    await handleDeleteHistoricalEvents([eventItem]);
  }

  async function handleDeleteHistoricalEvents(eventItems: EventListItem[]) {
    if (eventItems.length === 0) {
      return;
    }

    const expandedEventItems = expandSeasonEventItems(eventItems, eventList);
    const linkedCount = expandedEventItems.length - eventItems.length;
    const confirmed = window.confirm(
      `确定删除选中的 ${eventItems.length} 个赛事吗？${
        linkedCount > 0 ? `关联的 ${linkedCount} 个上下学期小赛事也会一起删除。` : ""
      }该赛事的名单、分组、赛程和比分都会一起删除。`
    );

    if (!confirmed) {
      return;
    }

    setIsBusy(true);
    setMessage("");

    try {
      const deletingCurrentEvent = expandedEventItems.some((eventItem) => eventItem.id === event?.id);

      for (const eventItem of expandedEventItems) {
        await deleteEvent(eventItem.id);
      }

      const deletedIds = new Set(expandedEventItems.map((item) => item.id));
      setEventList((current) => current.filter((item) => !deletedIds.has(item.id)));
      setSelectedEventIds((current) => current.filter((id) => !deletedIds.has(id)));
      void refreshDataSafetyPanel();

      if (deletingCurrentEvent) {
        handleNewEvent();
      }

      showMessage(`已删除 ${expandedEventItems.length} 个赛事。`, "success");
    } catch (error) {
      showMessage(getErrorMessage(error, "删除赛事失败"), "error");
    } finally {
      setIsBusy(false);
    }
  }

  function handleSelectHistoricalEvent(eventId: string, selected: boolean) {
    setSelectedEventIds((current) =>
      selected ? [...new Set([...current, eventId])] : current.filter((id) => id !== eventId)
    );
  }

  function handleSelectAllHistoricalEvents(selected: boolean) {
    setSelectedEventIds(selected ? eventList.map((eventItem) => eventItem.id) : []);
  }

  function handleAssignmentChange(playerId: string, targetGroupId: string) {
    const isSeed = players.find((player) => player.id === playerId)?.isSeed ?? false;
    setGroups((current) =>
      applySeedStateToGroups(movePlayer(current, playerId, targetGroupId), playerId, isSeed)
    );
  }

  function handleGroupNameChange(groupId: string, name: string) {
    setGroups((current) =>
      current.map((group) => (group.id === groupId ? { ...group, name } : group))
    );
  }

  async function handleGroupLeaderChange(groupId: string, leaderPlayerId: string) {
    if (!event) {
      showMessage("请先创建赛事。", "warning");
      return;
    }

    const group = groups.find((item) => item.id === groupId);
    if (!group) {
      showMessage("未找到这个小组。", "error");
      return;
    }

    if (hasUnsavedGroupChanges(groups, savedGroupSignature)) {
      showMessage("分组已调整但尚未保存。请先点击“保存分组”，再设置组长。", "warning");
      return;
    }

    const nextLeaderPlayerId = group.playerIds.includes(leaderPlayerId) ? leaderPlayerId : "";
    const previousLeaderPlayerId = group.leaderPlayerId ?? "";

    setGroups((current) =>
      current.map((group) =>
        group.id === groupId
          ? {
              ...group,
              leaderPlayerId: nextLeaderPlayerId
            }
          : group
      )
    );

    try {
      const response = await updateGroupLeader(event.id, groupId, {
        leaderPlayerId: nextLeaderPlayerId
      });
      setGroups((current) =>
        current.map((item) => (item.id === response.group.id ? response.group : item))
      );
      setSavedGroupSignature((current) =>
        getGroupsSignature(groups.map((item) => (item.id === response.group.id ? response.group : item))) || current
      );
      void refreshEventList();
      void refreshDataSafetyPanel();
      showMessage(nextLeaderPlayerId ? "组长已保存。" : "已清空组长。", "success");
    } catch (error) {
      setGroups((current) =>
        current.map((item) =>
          item.id === groupId ? { ...item, leaderPlayerId: previousLeaderPlayerId } : item
        )
      );
      showMessage(getErrorMessage(error, "保存组长失败"), "error");
    }
  }

  async function handleRosterSeedToggle(playerId: string, isSeed: boolean) {
    if (!event) {
      showMessage("请先创建赛事。", "warning");
      return;
    }

    const player = players.find((item) => item.id === playerId);
    if (!player) {
      showMessage("未找到这名学生。", "error");
      return;
    }

    if (
      player.isSeed !== isSeed &&
      (groups.length > 0 || matches.length > 0 || rankings.length > 0) &&
      !window.confirm("修改种子选手会清空已有分组、赛程、比分和排名。确定继续吗？")
    ) {
      return;
    }

    setIsBusy(true);
    setMessage("");

    try {
      const response = await updatePlayer(event.id, playerId, {
        name: player.name,
        studentNo: player.studentNo,
        className: player.className,
        note: player.note,
        isSeed
      });

      setPlayers((current) =>
        current.map((item) => (item.id === response.player.id ? response.player : item))
      );
      const seedStateChanged = player.isSeed !== response.player.isSeed;
      if (seedStateChanged) {
        setGroups([]);
        setSavedGroupSignature(getGroupsSignature([]));
        setMatches([]);
        setRankings([]);
        setEvent((current) => (current ? { ...current, status: "draft" } : current));
        setRankingFilters({ groupId: "", className: "" });
      }
      void refreshEventList();
      void refreshDataSafetyPanel();
      showMessage(
        response.player.isSeed
          ? "已设为种子选手，请重新随机分组。"
          : "已取消种子选手，请重新随机分组。",
        "success"
      );
    } catch (error) {
      showMessage(getErrorMessage(error, "更新种子选手失败"), "error");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleRosterDoublesLevelChange(playerId: string, doublesLevel: DoublesLevel | "") {
    if (!event) {
      showMessage("请先创建赛事。", "warning");
      return;
    }

    const player = players.find((item) => item.id === playerId);
    if (!player) {
      showMessage("未找到这名学生。", "error");
      return;
    }

    if (
      player.doublesLevel !== doublesLevel &&
      (groups.length > 0 || matches.length > 0 || rankings.length > 0) &&
      !window.confirm("修改双打甲乙丙组别后，需要重新分组并清空已有赛程、比分和排名。确定继续吗？")
    ) {
      return;
    }

    setIsBusy(true);
    setMessage("");

    try {
      const response = await updatePlayer(event.id, playerId, {
        name: player.name,
        studentNo: player.studentNo,
        className: player.className,
        note: player.note,
        isSeed: player.isSeed,
        doublesLevel
      });

      setPlayers((current) =>
        current.map((item) => (item.id === response.player.id ? response.player : item))
      );
      if (player.doublesLevel !== response.player.doublesLevel) {
        setGroups([]);
        setSavedGroupSignature(getGroupsSignature([]));
        setMatches([]);
        setRankings([]);
        setEvent((current) => (current ? { ...current, status: "draft" } : current));
        setRankingFilters({ groupId: "", className: "" });
      }
      void refreshEventList();
      void refreshDataSafetyPanel();
      showMessage(
        player.doublesLevel !== response.player.doublesLevel
          ? "双打组别已保存，请重新随机分组。"
          : "双打组别已保存。",
        "success"
      );
    } catch (error) {
      showMessage(getErrorMessage(error, "保存双打组别失败"), "error");
    } finally {
      setIsBusy(false);
    }
  }

  async function handlePlayerFinalScoreChange(playerId: string, finalScore: number | null) {
    if (!event) {
      showMessage("请先创建赛事。", "warning");
      return;
    }

    const player = players.find((item) => item.id === playerId);
    if (!player) {
      showMessage("未找到这名学生。", "error");
      return;
    }

    if ((player.finalScore ?? null) === finalScore) {
      return;
    }

    setIsBusy(true);
    setMessage("");

    try {
      const response = await updatePlayerFinalScore(event.id, playerId, { finalScore });
      setPlayers((current) =>
        current.map((item) => (item.id === response.player.id ? response.player : item))
      );
      void refreshEventList();
      void refreshDataSafetyPanel();
      showMessage("课程分数已保存。", "success");
    } catch (error) {
      showMessage(getErrorMessage(error, "保存课程分数失败"), "error");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleGenerateSchedule() {
    if (!event) {
      showMessage("请先创建赛事。", "warning");
      return;
    }

    if (groups.length === 0) {
      showMessage("请先完成分组。", "warning");
      return;
    }

    if (hasUnsavedGroupChanges(groups, savedGroupSignature)) {
      showMessage("当前分组有未保存调整。请先保存分组，再生成赛程。", "warning");
      return;
    }

    if (
      (matches.length > 0 || rankings.length > 0) &&
      !window.confirm("重新生成赛程会覆盖已有赛程、比分和排名。确定继续吗？")
    ) {
      return;
    }

    setIsBusy(true);
    setMessage("");

    try {
      const response = await generateSchedule(event.id);
      setMatches(response.matches);
      setEvent((current) => (current ? { ...current, status: "scheduled" } : current));
      const rankingResponse = await getRankings(event.id, rankingFilters);
      setRankings(rankingResponse.rankings);
      setActivePage("scores");
      void refreshEventList();
      void refreshDataSafetyPanel();
      showMessage(`已生成 ${response.matches.length} 场比赛。`, "success");
    } catch (error) {
      showMessage(getErrorMessage(error, "生成赛程失败"), "error");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleExportPackage(format: ExportFormat = "json", eventId = event?.id) {
    if (!eventId) {
      showMessage("请先创建或导入赛事。", "warning");
      return;
    }

    setIsBusy(true);
    setMessage("");

    try {
      const eventPackage = await exportEventPackage(eventId);
      const fileBaseName = sanitizeFileName(eventPackage.event.name);

      if (format === "xlsx") {
        downloadBlob(`${fileBaseName}-赛事报告.xlsx`, buildEventWorkbookBlob(eventPackage));
        showMessage("Excel 赛事报告已导出。", "success");
        return;
      }

      if (format === "docx") {
        downloadBlob(`${fileBaseName}-赛事报告.docx`, buildEventDocumentBlob(eventPackage));
        showMessage("Word 赛事报告已导出。", "success");
        return;
      }

      downloadJson(`${fileBaseName}-tennis-event.json`, eventPackage);
      showMessage("JSON 赛事包已导出，可用于之后恢复赛事。", "success");
    } catch (error) {
      showMessage(getErrorMessage(error, "导出赛事包失败"), "error");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleBackupAllEvents() {
    setIsBusy(true);
    setMessage("");

    try {
      const response = await listEvents("");

      if (response.events.length === 0) {
        showMessage("当前没有可备份的赛事。", "warning");
        return;
      }

      const backupEvents = await Promise.all(
        response.events.map((eventItem) => exportEventPackage(eventItem.id))
      );
      const exportedAt = new Date().toISOString();

      downloadJson(`网球计分系统-全部赛事备份-${formatDateForFile(exportedAt)}.json`, {
        version: 1,
        type: "tennis-score-full-backup",
        exportedAt,
        eventCount: backupEvents.length,
        events: backupEvents
      });
      showMessage(`已备份 ${backupEvents.length} 个赛事。`, "success");
    } catch (error) {
      showMessage(getErrorMessage(error, "备份全部赛事失败"), "error");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleCreateServerBackup() {
    setIsBusy(true);
    setMessage("");

    try {
      const response = await createBackup();
      await refreshDataSafetyPanel();
      showMessage(`服务器备份已创建：${formatDateTimeLabel(response.backup.createdAt)}`, "success");
    } catch (error) {
      showMessage(getErrorMessage(error, "创建服务器备份失败"), "error");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleRestoreServerBackup(backup: BackupListItem) {
    const confirmed = window.confirm(
      `确定恢复 ${formatDateTimeLabel(backup.createdAt)} 的备份吗？当前服务器数据会被备份内容覆盖，系统会先自动保存一份恢复前备份。`
    );

    if (!confirmed) {
      return;
    }

    setIsBusy(true);
    setMessage("");

    try {
      const response = await restoreBackup(backup.id);
      await refreshEventList();
      await refreshDataSafetyPanel();
      const latestEvents = await listEvents("");
      const currentStillExists = event
        ? latestEvents.events.some((eventItem) => eventItem.id === event.id)
        : false;

      if (event && currentStillExists) {
        await loadEvent(event.id);
      } else {
        handleNewEvent();
      }

      showMessage(
        `已恢复 ${formatDateTimeLabel(response.backup.createdAt)} 的备份，恢复前备份也已保存。`,
        "success"
      );
    } catch (error) {
      showMessage(getErrorMessage(error, "恢复服务器备份失败"), "error");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleExportTotalSchedule() {
    if (!event) {
      showMessage("请先创建或导入赛事。", "warning");
      return;
    }

    if (matches.length === 0) {
      showMessage("生成赛程后才能导出分组赛程表。", "warning");
      return;
    }

    setIsBusy(true);
    setMessage("");

    try {
      const eventPackage = await exportEventPackage(event.id);
      const fileBaseName = sanitizeFileName(eventPackage.event.name);
      downloadBlob(`${fileBaseName}-总赛程表.xlsx`, buildGroupedScheduleWorkbookBlob(eventPackage));
      showMessage("已导出总赛程表，每个小组单独一个工作表。", "success");
    } catch (error) {
      showMessage(getErrorMessage(error, "导出总赛程失败"), "error");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleExportGroupedRoster() {
    if (!event) {
      showMessage("请先创建或导入赛事。", "warning");
      return;
    }

    if (groups.length === 0) {
      showMessage("分组完成后才能导出分组名单。", "warning");
      return;
    }

    const missingLeaderGroup = groups.find(
      (group) => group.playerIds.length > 0 && !group.leaderPlayerId
    );
    if (missingLeaderGroup) {
      showMessage(`请先为${missingLeaderGroup.name || "未命名小组"}选择组长。`, "warning");
      return;
    }

    setIsBusy(true);
    setMessage("");

    try {
      const eventPackage: ExportPackage = {
        version: 1,
        exportedAt: new Date().toISOString(),
        event,
        players,
        groups,
        matches,
        rankings
      };
      const fileBaseName = sanitizeFileName(event.name);
      downloadBlob(`${fileBaseName}-分组名单.xlsx`, buildGroupedRosterWorkbookBlob(eventPackage));
      showMessage("已导出分组名单 Excel。", "success");
    } catch (error) {
      showMessage(getErrorMessage(error, "导出分组名单失败"), "error");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleExportGroupSchedule(groupId: string) {
    if (!event) {
      showMessage("请先创建或导入赛事。", "warning");
      return;
    }

    if (matches.length === 0) {
      showMessage("生成赛程后才能导出小组赛程表。", "warning");
      return;
    }

    setIsBusy(true);
    setMessage("");

    try {
      const eventPackage = await exportEventPackage(event.id);
      const group = eventPackage.groups.find((item) => item.id === groupId);
      const groupName = group?.name || "未命名小组";
      const fileBaseName = sanitizeFileName(eventPackage.event.name);
      const groupFileName = sanitizeFileName(groupName);
      downloadBlob(
        `${fileBaseName}-${groupFileName}-赛程表.xlsx`,
        buildGroupScheduleWorkbookBlob(eventPackage, groupId)
      );
      showMessage(`已导出${groupName}赛程表。`, "success");
    } catch (error) {
      showMessage(getErrorMessage(error, "导出小组赛程失败"), "error");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleExportTotalResults() {
    if (!event) {
      showMessage("请先创建或导入赛事。", "warning");
      return;
    }

    if (rankings.length === 0) {
      showMessage("生成赛程并录入比分后才能导出成绩表。", "warning");
      return;
    }

    if (
      completedMatchCount === 0 ||
      (pendingMatchCount > 0 &&
        !window.confirm(`还有 ${pendingMatchCount} 场未录入比分。仍要导出当前成绩表吗？`))
    ) {
      if (completedMatchCount === 0) {
        showMessage("至少录入一场比分后再导出成绩表。", "warning");
      }
      return;
    }

    setIsBusy(true);
    setMessage("");

    try {
      const eventPackage = await exportEventPackage(event.id);
      const fileBaseName = sanitizeFileName(eventPackage.event.name);
      downloadBlob(`${fileBaseName}-总成绩表.xlsx`, buildGroupedResultsWorkbookBlob(eventPackage));
      showMessage("已导出总成绩表，每个小组都有独立对阵矩阵。", "success");
    } catch (error) {
      showMessage(getErrorMessage(error, "导出总成绩失败"), "error");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleExportGroupResults(groupId: string) {
    if (!event) {
      showMessage("请先创建或导入赛事。", "warning");
      return;
    }

    if (rankings.length === 0) {
      showMessage("生成赛程并录入比分后才能导出小组成绩表。", "warning");
      return;
    }

    if (
      completedMatchCount === 0 ||
      (pendingMatchCount > 0 &&
        !window.confirm(`还有 ${pendingMatchCount} 场未录入比分。仍要导出当前小组成绩表吗？`))
    ) {
      if (completedMatchCount === 0) {
        showMessage("至少录入一场比分后再导出小组成绩表。", "warning");
      }
      return;
    }

    setIsBusy(true);
    setMessage("");

    try {
      const eventPackage = await exportEventPackage(event.id);
      const group = eventPackage.groups.find((item) => item.id === groupId);
      const groupName = group?.name || "未命名小组";
      const fileBaseName = sanitizeFileName(eventPackage.event.name);
      const groupFileName = sanitizeFileName(groupName);
      downloadBlob(
        `${fileBaseName}-${groupFileName}-成绩表.xlsx`,
        buildGroupResultWorkbookBlob(eventPackage, groupId)
      );
      showMessage(`已导出${groupName}成绩表。`, "success");
    } catch (error) {
      showMessage(getErrorMessage(error, "导出小组成绩失败"), "error");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleSaveScore(matchId: string, scoreA: number, scoreB: number) {
    if (!event) {
      showMessage("请先创建赛事。", "warning");
      return;
    }

    setIsBusy(true);
    setMessage("");

    try {
      const response = await saveScore(event.id, matchId, { scoreA, scoreB });
      const nextMatches = matches.map((match) =>
        match.id === response.match.id ? response.match : match
      );
      setMatches(nextMatches);
      const allCompleted =
        nextMatches.length > 0 && nextMatches.every((match) => match.status === "completed");
      setEvent((current) =>
        current ? { ...current, status: allCompleted ? "completed" : "in_progress" } : current
      );
      const rankingResponse = await getRankings(event.id, rankingFilters);
      setRankings(rankingResponse.rankings);
      void refreshEventList();
      void refreshDataSafetyPanel();
      showMessage("保存成功。", "success");
    } catch (error) {
      showMessage(`保存失败：${getErrorMessage(error, "未知原因")}`, "error");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleClearScore(matchId: string) {
    if (!event) {
      showMessage("请先创建赛事。", "warning");
      return;
    }

    const match = matches.find((item) => item.id === matchId);
    const matchLabel = match
      ? `${formatCourtSequence(match)} ${formatMatchSidePlayers(match, "A", players)} vs ${formatMatchSidePlayers(match, "B", players)}`
      : "这场比赛";

    if (!window.confirm(`确定清空 ${matchLabel} 的比分吗？清空后排名会重新计算。`)) {
      return;
    }

    setIsBusy(true);
    setMessage("");

    try {
      const response = await clearScore(event.id, matchId);
      const nextMatches = matches.map((match) =>
        match.id === response.match.id ? response.match : match
      );
      const completedCount = nextMatches.filter((match) => match.status === "completed").length;

      setMatches(nextMatches);
      setEvent((current) =>
        current ? { ...current, status: completedCount > 0 ? "in_progress" : "scheduled" } : current
      );
      const rankingResponse = await getRankings(event.id, rankingFilters);
      setRankings(rankingResponse.rankings);
      void refreshEventList();
      void refreshDataSafetyPanel();
      showMessage("清空成功。", "success");
    } catch (error) {
      showMessage(`清空失败：${getErrorMessage(error, "未知原因")}`, "error");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleRankingFilterChange(nextFilters: RankingFilters) {
    setRankingFilters(nextFilters);

    if (!event) {
      return;
    }

    try {
      const rankingResponse = await getRankings(event.id, nextFilters);
      setRankings(rankingResponse.rankings);
    } catch (error) {
      showMessage(getErrorMessage(error, "刷新排名失败"), "error");
    }
  }

  async function handleCopyViewerUrl() {
    if (!viewerUrl) {
      showMessage("请先创建赛事。", "warning");
      return;
    }

    try {
      await navigator.clipboard.writeText(viewerUrl);
      showMessage("只读查看链接已复制。", "success");
    } catch (_error) {
      showMessage("浏览器不允许自动复制，请手动复制只读链接。", "warning");
    }
  }

  async function handleCopyLeaderScoreUrl() {
    if (!leaderScoreUrl) {
      showMessage("请先创建赛事。", "warning");
      return;
    }

    try {
      await navigator.clipboard.writeText(leaderScoreUrl);
      showMessage("组长录分链接已复制。", "success");
    } catch (_error) {
      showMessage("浏览器不允许自动复制，请手动复制组长录分链接。", "warning");
    }
  }

  async function handleSaveLeaderScoreSettings() {
    if (!event) {
      showMessage("请先创建赛事。", "warning");
      return;
    }

    const expiresAt = getLeaderScoreExpiresAt(leaderScoreDuration, leaderScoreCustomExpiresAt);
    if (leaderScoreDuration === "custom" && !expiresAt) {
      showMessage("请先选择有效期截止时间。", "warning");
      return;
    }

    if (!leaderScorePassword.trim() && !leaderScoreSettings?.hasPassword) {
      showMessage("请先设置课堂统一口令。", "warning");
      return;
    }

    if (groups.length === 0) {
      showMessage("请先完成分组，再开启组长录分。", "warning");
      setActivePage("groups");
      return;
    }

    if (matches.length === 0) {
      showMessage("请先生成赛程，再开启组长录分。", "warning");
      setActivePage("scores");
      return;
    }

    if (hasUnsavedGroupChanges(groups, savedGroupSignature)) {
      showMessage("当前分组有未保存调整。请先保存分组，再开启组长录分。", "warning");
      setActivePage("groups");
      return;
    }

    const missingLeaderGroup = getFirstGroupMissingLeader(groups);
    if (missingLeaderGroup) {
      showMessage(`请先为${missingLeaderGroup.name || "未命名小组"}选择组长，再开启组长录分。`, "warning");
      setActivePage("groups");
      return;
    }

    setIsBusy(true);
    setMessage("");

    try {
      const settings = await updateLeaderScoreSettings(event.id, {
        enabled: true,
        password: leaderScorePassword.trim() || undefined,
        expiresAt
      });
      const refreshedEvent = await getEvent(event.id);

      setLeaderScoreSettings(settings);
      setEvent(refreshedEvent.event);
      setLeaderScorePassword("");
      setLeaderScoreCustomExpiresAt(toDateTimeLocalValue(settings.expiresAt));
      void refreshEventList();
      void refreshDataSafetyPanel();
      showMessage("组长录分权限已保存。", "success");
    } catch (error) {
      showMessage(getErrorMessage(error, "保存组长录分权限失败"), "error");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleDisableLeaderScoreSettings() {
    if (!event) {
      showMessage("请先创建赛事。", "warning");
      return;
    }

    setIsBusy(true);
    setMessage("");

    try {
      const settings = await disableLeaderScoreSettings(event.id);
      const refreshedEvent = await getEvent(event.id);

      setLeaderScoreSettings(settings);
      setEvent(refreshedEvent.event);
      setLeaderScorePassword("");
      setLeaderScoreDuration("60");
      setLeaderScoreCustomExpiresAt("");
      void refreshEventList();
      void refreshDataSafetyPanel();
      showMessage("已关闭组长录分。", "success");
    } catch (error) {
      showMessage(getErrorMessage(error, "关闭组长录分失败"), "error");
    } finally {
      setIsBusy(false);
    }
  }

  function handleDownloadRosterTemplate() {
    const template =
      eventMatchType === "doubles"
        ? "学号,姓名,学院,是否为种子选手,组别\n202601,张明,信息学院,,甲\n202602,李然,体育学院,,乙\n202603,王一,计算机学院,,丙\n"
        : "学号,姓名,学院,是否为种子选手\n202601,张明,信息学院,是\n202602,李然,体育学院,\n";
    downloadText("网球名单导入模板.csv", template, "text/csv;charset=utf-8");
    showMessage("名单模板已下载，可用 Excel 打开后填写。", "success");
  }

  async function handleCreateDemoEvent() {
    setIsBusy(true);
    setMessage("");

    try {
      const created = await createEvent({
        name: `演示赛事 ${new Date().toLocaleTimeString("zh-CN", {
          hour: "2-digit",
          minute: "2-digit"
        })}`,
        courtCount: 4
      });
      const eventId = created.event.id;
      const imported = await importPlayers(eventId, {
        mode: "replace",
        players: demoPlayers
      });
      const randomized = await randomizeGroups(eventId, {
        mode: "by_group_count",
        groupCount: 4
      });
      const scheduled = await generateSchedule(eventId);
      const scoredMatches: Match[] = [];

      for (const [index, match] of scheduled.matches.slice(0, 6).entries()) {
        const score = demoScores[index % demoScores.length] ?? { scoreA: 7, scoreB: 4 };
        const response = await saveScore(eventId, match.id, score);
        scoredMatches.push(response.match);
      }

      const matchMap = new Map(scoredMatches.map((match) => [match.id, match]));
      const nextMatches = scheduled.matches.map((match) => matchMap.get(match.id) ?? match);
      const rankingResponse = await getRankings(eventId);

      setEvent({ ...created.event, status: scoredMatches.length > 0 ? "in_progress" : "scheduled" });
      setGroupCount(created.event.courtCount);
      setEventMatchType(created.event.matchType);
      setDoublesCourtAllocation(
        created.event.doublesCourtAllocation ?? buildDefaultDoublesCourtAllocation(created.event.courtCount)
      );
      setPlayers(imported.players);
      setGroups(randomized.groups);
      setSavedGroupSignature(getGroupsSignature(randomized.groups));
      setMatches(nextMatches);
      setRankings(rankingResponse.rankings);
      setLeaderScoreSettings(buildLeaderScoreSettingsFromEvent(created.event));
      setLeaderScorePassword("");
      setLeaderScoreDuration("60");
      setLeaderScoreCustomExpiresAt("");
      setRankingFilters({ groupId: "", className: "" });
      setRosterWorkspace("view");
      setRosterText(formatRosterText(demoPlayers));
      setImportSource("paste");
      localStorage.setItem(currentEventKey, eventId);
      replaceTeacherUrl(eventId);
      setActivePage("scores");
      void refreshEventList();
      showMessage("演示赛事已生成：已包含名单、分组、赛程和部分比分，可直接测试排名和二维码。", "success");
    } catch (error) {
      showMessage(getErrorMessage(error, "生成演示赛事失败"), "error");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleCompleteEvent() {
    if (!event) {
      showMessage("请先创建赛事。", "warning");
      return;
    }

    if (matches.length === 0) {
      showMessage("还没有赛程，不能完成赛事。", "warning");
      return;
    }

    if (
      pendingMatchCount > 0 &&
      !window.confirm(`还有 ${pendingMatchCount} 场未录入。仍要完成赛事并停在当前排名吗？`)
    ) {
      return;
    }

    setIsBusy(true);
    setMessage("");

    try {
      const response = await completeEvent(event.id);
      const rankingResponse = await getRankings(event.id, rankingFilters);
      setEvent(response.event);
      setRankings(rankingResponse.rankings);
      void refreshEventList();
      showMessage("赛事已完成，当前排名可用于投屏、打印或导出存档。", "success");
    } catch (error) {
      showMessage(getErrorMessage(error, "完成赛事失败"), "error");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleGenerateSecondTermRoster() {
    if (!event) {
      showMessage("请先打开上半学期赛事。", "warning");
      return;
    }

    if (secondTermLevelRangeError) {
      showMessage(secondTermLevelRangeError, "warning");
      return;
    }

    if (event.status !== "completed") {
      showMessage("请先完成上半学期赛事，再生成下半学期名单。", "warning");
      return;
    }

    if (matches.length === 0) {
      showMessage("上半学期还没有赛程，不能生成下半学期名单。", "warning");
      return;
    }

    if (pendingMatchCount > 0) {
      showMessage(`上半学期还有 ${pendingMatchCount} 场未录入比分，不能生成下半学期名单。`, "warning");
      return;
    }

    const confirmed = window.confirm(
      "生成下半学期名单会替换下半学期已有名单，并清空下半学期分组、赛程和比分。确定继续吗？"
    );

    if (!confirmed) {
      return;
    }

    setIsBusy(true);
    setMessage("");

    try {
      const response = await generateSecondTermRoster(
        event.id,
        shouldConfigureSecondTermLevels
          ? { forceReplace: true, levelRanges: secondTermLevelRangesPayload }
          : { forceReplace: true }
      );
      setEventList((current) => mergeEventList([response.targetEvent], current));
      void refreshEventList();
      void refreshDataSafetyPanel();
      if (response.targetEvent.matchType === "doubles") {
        showMessage(
          `已生成下半学期名单：甲组 ${response.levelCounts.A} 人，乙组 ${response.levelCounts.B} 人，丙组 ${response.levelCounts.C} 人。`,
          "success"
        );
      } else {
        const seedCount = response.players.filter((player) => player.isSeed).length;
        showMessage(
          `已生成下半学期名单：共 ${response.importedCount} 人，其中种子选手 ${seedCount} 人。`,
          "success"
        );
      }
    } catch (error) {
      showMessage(getErrorMessage(error, "生成下半学期名单失败"), "error");
    } finally {
      setIsBusy(false);
    }
  }

  const canImport = Boolean(event) && rosterResult.players.length > 0 && rosterResult.errors.length === 0 && !isBusy;
  const canRandomize = Boolean(event) && players.length >= 2 && !isBusy;
  const canSaveGroups = Boolean(event) && groups.length > 0 && !isBusy;
  const groupsHaveUnsavedChanges = hasUnsavedGroupChanges(groups, savedGroupSignature);
  const canGenerateSchedule = Boolean(event) && groups.length > 0 && !groupsHaveUnsavedChanges && !isBusy;
  const canGenerateSecondTermRoster =
    Boolean(event) &&
    event?.status === "completed" &&
    matches.length > 0 &&
    pendingMatchCount === 0 &&
    !secondTermLevelRangeError &&
    !isBusy;
  const canExportSchedule = Boolean(event) && matches.length > 0 && !isBusy;
  const canExportResults = Boolean(event) && rankings.length > 0 && completedMatchCount > 0 && !isBusy;
  const canSavePassword =
    currentPassword.trim().length > 0 &&
    newPassword.trim().length >= 8 &&
    confirmPassword.trim().length > 0 &&
    newPassword === confirmPassword &&
    !isSavingPassword;
  const activeTeacherPage =
    teacherPages.find((page) => page.id === activePage) ?? {
      id: "home" as TeacherPage,
      label: "赛事首页",
      description: "创建、恢复、自测",
      icon: "⌂"
    };
  const scheduleProgressPercent =
    matches.length > 0 ? Math.round((completedMatchCount / matches.length) * 100) : 0;

  return (
    <TeacherShell activePage={activePage}>
      <TeacherSidebar
        activePage={activePage}
        completedMatchCount={completedMatchCount}
        event={event}
        groupCount={groups.length}
        matchCount={matches.length}
        onOpenAccountSettings={handleOpenAccountSettings}
        onLogout={onTeacherLogout}
        onPageChange={handleTeacherPageChange}
        playerCount={players.length}
        scheduleProgressPercent={scheduleProgressPercent}
        teacherUsername={teacherUsername}
      />

      <section className="teacher-workbench" ref={workbenchRef}>
        <TeacherContentHeader
          activeTeacherPage={activeTeacherPage}
          canExportResults={canExportResults}
          completedMatchCount={completedMatchCount}
          event={event}
          matchCount={matches.length}
          onExportResults={() => void handleExportTotalResults()}
          pendingMatchCount={pendingMatchCount}
          teacherLeaderScoreUrl={teacherLeaderScoreUrl}
          viewerUrl={viewerUrl}
        />

        {isAccountSettingsOpen && (
          <AccountSettingsDialog
            currentPassword={currentPassword}
            confirmPassword={confirmPassword}
            message={accountSettingsMessage}
            messageTone={accountSettingsMessageTone}
            isSavingPassword={isSavingPassword}
            newPassword={newPassword}
            onClose={() => {
              setAccountSettingsMessage("");
              setIsAccountSettingsOpen(false);
            }}
            onConfirmPasswordChange={(value) => {
              setAccountSettingsMessage("");
              setConfirmPassword(value);
            }}
            onCurrentPasswordChange={(value) => {
              setAccountSettingsMessage("");
              setCurrentPassword(value);
            }}
            onNewPasswordChange={(value) => {
              setAccountSettingsMessage("");
              setNewPassword(value);
            }}
            onSubmit={async () => {
              if (!canSavePassword) {
                return;
              }

              setIsSavingPassword(true);
              setAccountSettingsMessage("");
              try {
                await updateTeacherPassword({
                  currentPassword,
                  newPassword,
                  confirmPassword
                });
                setAccountSettingsMessage("密码已修改，请使用新密码重新登录");
                setAccountSettingsMessageTone("success");
                setIsAccountSettingsOpen(false);
                setCurrentPassword("");
                setNewPassword("");
                setConfirmPassword("");
                onTeacherPasswordUpdated();
              } catch (error) {
                setAccountSettingsMessage(getErrorMessage(error, "修改密码失败"));
                setAccountSettingsMessageTone("error");
              } finally {
                setIsSavingPassword(false);
              }
            }}
          />
        )}

        <section className="classroom-strip" aria-label="课堂进度概览">
          <div className="step-card step-card--active">
            <p className="meta-label">当前建议</p>
            <strong>{currentStep.title}</strong>
            <span>{currentStep.detail}</span>
          </div>
          <div className="step-card">
            <p className="meta-label">名单 / 分组</p>
            <strong>
              {players.length} 人 · {groups.length} 组
            </strong>
            <span>{groups.length > 0 ? "可继续调整后排赛" : "导入名单后随机分组"}</span>
          </div>
          <div className="step-card">
            <p className="meta-label">赛程进度</p>
            <strong>
              {completedMatchCount}/{matches.length} 场
            </strong>
            <span>{pendingMatchCount > 0 ? `还剩 ${pendingMatchCount} 场未录入` : "暂无待录比分"}</span>
          </div>
          <div className="step-card">
            <p className="meta-label">赛事状态</p>
            <strong>{formatEventStatus(event?.status ?? "draft")}</strong>
            <span>{event ? "课堂数据保存在本机 JSON" : "先创建或恢复赛事"}</span>
          </div>
        </section>

        {message && <p className={`message-line global-message message-line--${messageTone}`}>{message}</p>}

        {event?.seasonMode === "two_term" && (
          <section className="season-switch-card" aria-label="上下学期赛事切换">
          <div>
            <p className="meta-label">当前分期</p>
            <strong>{formatEventSeasonTerm(event.seasonTerm)}</strong>
            <span>{event.name}</span>
          </div>
          <div className="season-switch-buttons">
            {seasonEvents.map((seasonEvent) => (
              <button
                className={seasonEvent.id === event.id ? "active" : ""}
                disabled={isBusy}
                key={seasonEvent.id}
                onClick={() => void handleOpenSeasonEvent(seasonEvent.id)}
                type="button"
              >
                {formatEventSeasonTerm(seasonEvent.seasonTerm)}
              </button>
            ))}
          </div>
          {event.seasonTerm === "first_half" && (
            <div className="season-generate-panel">
              {shouldConfigureSecondTermLevels && (
                <div className="season-level-range-card">
                  <div>
                    <span>下半学期分层</span>
                    <small>按上半学期各小组内名次生成甲乙丙名单，未覆盖名次默认进入丙组。</small>
                  </div>
                  <div className="season-level-range-grid">
                    {doublesLevelOrder.map((level) => (
                      <label key={level}>
                        {formatDoublesLevelLabel(level)}
                        <span>
                          第
                          <input
                            min={1}
                            type="number"
                            value={secondTermLevelRanges[level].fromRank}
                            onChange={(eventChange) =>
                              handleSecondTermLevelRangeChange(
                                level,
                                "fromRank",
                                Number(eventChange.target.value)
                              )
                            }
                          />
                          至
                          <input
                            min={1}
                            type="number"
                            value={secondTermLevelRanges[level].toRank}
                            onChange={(eventChange) =>
                              handleSecondTermLevelRangeChange(
                                level,
                                "toRank",
                                Number(eventChange.target.value)
                              )
                            }
                          />
                          名
                        </span>
                      </label>
                    ))}
                  </div>
                  {secondTermLevelRangeError && (
                    <p className="field-warning">{secondTermLevelRangeError}</p>
                  )}
                </div>
              )}
              <button
                className="ghost-button season-generate-button"
                disabled={!canGenerateSecondTermRoster}
                onClick={() => void handleGenerateSecondTermRoster()}
                type="button"
              >
                生成下半学期名单
              </button>
            </div>
          )}
          </section>
        )}

        {activePage === "home" && (
          <HomeOverviewPanel
            completedMatchCount={completedMatchCount}
            currentStep={currentStep}
            event={event}
            groups={groups}
            matches={matches}
            onGoGroups={() => handleTeacherPageChange("groups")}
            onGoRankings={() => handleTeacherPageChange("rankings")}
            onGoScores={() => handleTeacherPageChange("scores")}
            pendingMatchCount={pendingMatchCount}
            players={players}
            scheduleProgressPercent={scheduleProgressPercent}
          />
        )}

        <section className="workspace">
        <aside className="side-panel setup-panel">
          <div className="panel-header">
            <span>01</span>
            <h2>创建赛事</h2>
          </div>

          <form className="stack-form" onSubmit={handleCreateEvent}>
            <label>
              赛事名称
              <input
                value={eventName}
                onChange={(eventChange) => setEventName(eventChange.target.value)}
                placeholder="例如：高一网球课第 3 周"
              />
            </label>
            <label>
              场地数量
              <input
                min={1}
                type="number"
                value={courtCount}
                onChange={(eventChange) => handleCourtCountChange(Number(eventChange.target.value))}
              />
            </label>
            <div className="event-type-field">
              <span>赛事结构</span>
              <div className="segmented" aria-label="赛事结构">
                <button
                  className={eventSeasonMode === "single" ? "active" : ""}
                  onClick={() => setEventSeasonMode("single")}
                  type="button"
                >
                  单个赛事
                </button>
                <button
                  className={eventSeasonMode === "two_term" ? "active" : ""}
                  onClick={() => setEventSeasonMode("two_term")}
                  type="button"
                >
                  上下学期
                </button>
              </div>
            </div>
            <div className="event-type-field">
              <span>{eventSeasonMode === "two_term" ? "上半学期项目" : "赛事项目"}</span>
              <div className="segmented" aria-label="赛事项目">
                <button
                  className={eventMatchType === "singles" ? "active" : ""}
                  onClick={() => setEventMatchType("singles")}
                  type="button"
                >
                  单打
                </button>
                <button
                  className={eventMatchType === "doubles" ? "active" : ""}
                  onClick={() => setEventMatchType("doubles")}
                  type="button"
                >
                  双打
                </button>
              </div>
            </div>
            {eventMatchType === "doubles" && (
              <div className="doubles-court-field">
                <div>
                  <span>双打场地分配</span>
                  <small>
                    已分配 {doublesCourtTotal}/{courtCount || 0} 片，后续甲乙丙会按这里的场地数排赛。
                  </small>
                </div>
                <div className="doubles-court-grid">
                  <label>
                    甲组
                    <input
                      min={0}
                      type="number"
                      value={doublesCourtAllocation.A}
                      onChange={(eventChange) =>
                        handleDoublesCourtAllocationChange("A", Number(eventChange.target.value))
                      }
                    />
                  </label>
                  <label>
                    乙组
                    <input
                      min={0}
                      type="number"
                      value={doublesCourtAllocation.B}
                      onChange={(eventChange) =>
                        handleDoublesCourtAllocationChange("B", Number(eventChange.target.value))
                      }
                    />
                  </label>
                  <label>
                    丙组
                    <input
                      min={0}
                      type="number"
                      value={doublesCourtAllocation.C}
                      onChange={(eventChange) =>
                        handleDoublesCourtAllocationChange("C", Number(eventChange.target.value))
                      }
                    />
                  </label>
                </div>
                {doublesCourtAllocationError && (
                  <p className="field-warning">{doublesCourtAllocationError}</p>
                )}
              </div>
            )}
            {eventSeasonMode === "two_term" && (
              <div className="term-create-card">
                <div className="event-type-field">
                  <span>下半学期项目</span>
                  <div className="segmented" aria-label="下半学期项目">
                    <button
                      className={secondTermMatchType === "singles" ? "active" : ""}
                      onClick={() => setSecondTermMatchType("singles")}
                      type="button"
                    >
                      单打
                    </button>
                    <button
                      className={secondTermMatchType === "doubles" ? "active" : ""}
                      onClick={() => setSecondTermMatchType("doubles")}
                      type="button"
                    >
                      双打
                    </button>
                  </div>
                </div>
                {secondTermMatchType === "doubles" && (
                  <div className="doubles-court-field">
                    <div>
                      <span>下半学期双打场地</span>
                      <small>
                        已分配 {secondTermDoublesCourtTotal}/{courtCount || 0} 片。
                      </small>
                    </div>
                    <div className="doubles-court-grid">
                      <label>
                        甲组
                        <input
                          min={0}
                          type="number"
                          value={secondTermDoublesCourtAllocation.A}
                          onChange={(eventChange) =>
                            handleSecondTermDoublesCourtAllocationChange(
                              "A",
                              Number(eventChange.target.value)
                            )
                          }
                        />
                      </label>
                      <label>
                        乙组
                        <input
                          min={0}
                          type="number"
                          value={secondTermDoublesCourtAllocation.B}
                          onChange={(eventChange) =>
                            handleSecondTermDoublesCourtAllocationChange(
                              "B",
                              Number(eventChange.target.value)
                            )
                          }
                        />
                      </label>
                      <label>
                        丙组
                        <input
                          min={0}
                          type="number"
                          value={secondTermDoublesCourtAllocation.C}
                          onChange={(eventChange) =>
                            handleSecondTermDoublesCourtAllocationChange(
                              "C",
                              Number(eventChange.target.value)
                            )
                          }
                        />
                      </label>
                    </div>
                    {secondTermDoublesCourtAllocationError && (
                      <p className="field-warning">{secondTermDoublesCourtAllocationError}</p>
                    )}
                  </div>
                )}
              </div>
            )}
            <button disabled={isBusy} type="submit">
              {event ? "创建新赛事" : "创建赛事"}
            </button>
          </form>

          <EventLibrary
            currentEventId={event?.id ?? ""}
            events={eventList}
            onBackupAll={() => void handleBackupAllEvents()}
            onDeleteSelected={() =>
              void handleDeleteHistoricalEvents(
                eventList.filter((eventItem) => selectedEventIds.includes(eventItem.id))
              )
            }
            isBusy={isBusy}
            isLoading={isEventListLoading}
            onDelete={handleDeleteHistoricalEvent}
            onExport={handleExportPackage}
            onOpen={handleOpenHistoricalEvent}
            onSelect={handleSelectHistoricalEvent}
            onSelectAll={handleSelectAllHistoricalEvents}
            selectedEventIds={selectedEventIds}
            onSearchChange={setEventSearch}
            search={eventSearch}
          />

          <DataSafetyPanel
            backups={backups}
            disabled={isBusy}
            isLoading={isSafetyPanelLoading}
            logs={operationLogs}
            logScope={operationLogScope}
            onCreateBackup={() => void handleCreateServerBackup()}
            onRefresh={() => void refreshDataSafetyPanel()}
            onRestore={(backup) => void handleRestoreServerBackup(backup)}
            onScopeChange={setOperationLogScope}
            hasCurrentEvent={Boolean(event)}
          />

          {event && (
            <div className="event-card">
              <p className="meta-label">当前赛事</p>
              <div className="event-name-editor">
                {isEditingEventName ? (
                  <>
                    <input
                      autoFocus
                      disabled={isBusy}
                      onChange={(eventChange) => setEventNameDraft(eventChange.target.value)}
                      onKeyDown={(eventKey) => {
                        if (eventKey.key === "Enter") {
                          void handleRenameCurrentEvent();
                        }

                        if (eventKey.key === "Escape") {
                          setEventNameDraft(getEditableEventName(event));
                          setIsEditingEventName(false);
                        }
                      }}
                      value={eventNameDraft}
                    />
                    <button
                      disabled={isBusy}
                      onClick={() => void handleRenameCurrentEvent()}
                      type="button"
                    >
                      保存
                    </button>
                    <button
                      className="ghost-button"
                      disabled={isBusy}
                      onClick={() => {
                        setEventNameDraft(getEditableEventName(event));
                        setIsEditingEventName(false);
                      }}
                      type="button"
                    >
                      取消
                    </button>
                  </>
                ) : (
                  <>
                    <strong>{event.name}</strong>
                    <button
                      className="ghost-button"
                      disabled={isBusy}
                      onClick={() => {
                        setEventNameDraft(getEditableEventName(event));
                        setIsEditingEventName(true);
                      }}
                      type="button"
                    >
                      编辑名称
                    </button>
                  </>
                )}
              </div>
              <span>
                {formatEventMatchType(event.matchType)} · {event.courtCount} 片场地 · 抢七到 7 分 ·{" "}
                {formatEventStatus(event.status)}
              </span>
              {event.matchType === "doubles" && event.doublesCourtAllocation && (
                <span>
                  双打场地：甲 {event.doublesCourtAllocation.A} · 乙 {event.doublesCourtAllocation.B} · 丙{" "}
                  {event.doublesCourtAllocation.C}
                </span>
              )}
              <code>{event.id}</code>
              <div className="viewer-share">
                <p className="meta-label">只读查看</p>
                <label className="share-origin-select">
                  学生访问地址
                  <select
                    value={shareOrigin}
                    onChange={(eventChange) => setShareOrigin(eventChange.target.value)}
                  >
                    {shareOrigins.map((origin) => (
                      <option key={origin} value={origin}>
                        {formatShareOriginLabel(origin)}
                      </option>
                    ))}
                  </select>
                </label>
                <code>{viewerUrl}</code>
                <p className="share-hint">
                  {isLocalhostOrigin(shareOrigin)
                    ? "当前是本机地址，学生手机扫码通常打不开。请优先选择 192.168 开头的局域网地址。"
                    : "学生手机需要和老师电脑连接同一个 Wi-Fi 或局域网。"}
                </p>
                <div className="share-actions">
                  <button className="ghost-button" onClick={handleCopyViewerUrl} type="button">
                    复制链接
                  </button>
                  <a href={viewerUrl} rel="noreferrer" target="_blank">
                    打开查看端
                  </a>
                </div>
                {viewerQrCode && (
                  <div className="qr-panel">
                    <img alt="只读查看二维码" src={viewerQrCode} />
                    <span>学生扫码只读查看</span>
                  </div>
                )}
              </div>
              <button disabled={isBusy} onClick={handleCompleteEvent} type="button">
                完成赛事 / 停机排名
              </button>
              <ExportActions
                disabled={isBusy}
                onExport={(format) => void handleExportPackage(format)}
              />
              <button className="ghost-button" onClick={handleNewEvent} type="button">
                退出当前赛事
              </button>
            </div>
          )}

          <div className="notice-card package-card">
            <p className="meta-label">赛事包恢复</p>
            <p>导入之前导出的 JSON 赛事包，可恢复名单、分组、赛程、比分和排名。</p>
            <label className="file-button">
              导入赛事包
              <input accept=".json,application/json" onChange={handlePackageFileChange} type="file" />
            </label>
          </div>

          <div className="notice-card">
            <p className="meta-label">名单模板</p>
            <p>
              下载 CSV 模板，按学号、姓名、学院、是否为种子选手
              {eventMatchType === "doubles" ? "、组别" : ""}填写后可直接导入。
            </p>
            <button className="ghost-button" onClick={handleDownloadRosterTemplate} type="button">
              下载名单模板
            </button>
          </div>

          <div className="notice-card demo-card">
            <p className="meta-label">课前自测</p>
            <p>一键生成演示赛事，包含名单、分组、赛程和部分比分，方便测试投屏和二维码。</p>
            <button disabled={isBusy} onClick={handleCreateDemoEvent} type="button">
              生成演示数据
            </button>
          </div>
        </aside>

        <section className="main-panel flow-panel">
          <ClassroomModePanel
            canExportResults={canExportResults}
            canExportSchedule={canExportSchedule}
            completedMatchCount={completedMatchCount}
            disabled={isBusy}
            event={event}
            groups={groups}
            leaderScoreQrCode={leaderScoreQrCode}
            leaderScoreSettings={leaderScoreSettings}
            leaderScoreUrl={leaderScoreUrl}
            matches={matches}
            onCopyLeaderScoreUrl={handleCopyLeaderScoreUrl}
            onCopyViewerUrl={handleCopyViewerUrl}
            onExportResults={() => void handleExportTotalResults()}
            onExportSchedule={() => void handleExportTotalSchedule()}
            onGoRankings={() => handleTeacherPageChange("rankings")}
            onGoScores={() => handleTeacherPageChange("scores")}
            onGoGroups={() => handleTeacherPageChange("groups")}
            players={players}
            shareOrigin={shareOrigin}
            shareOrigins={shareOrigins}
            teacherLeaderScoreUrl={teacherLeaderScoreUrl}
            viewerQrCode={viewerQrCode}
            viewerUrl={viewerUrl}
            onShareOriginChange={setShareOrigin}
          />

          <section className="export-center-panel" aria-label="导出中心">
            <div className="panel-header">
              <span>07</span>
              <div>
                <h2>导出中心</h2>
                <p>把老师常用资料集中在这里：赛事包、分组名单、赛程表和最终成绩。</p>
              </div>
            </div>

            <ExportOverviewCard
              completedMatchCount={completedMatchCount}
              event={event}
              groupCount={groups.length}
              matchCount={matches.length}
              playerCount={players.length}
              rankingCount={rankings.length}
            />

            <div className="export-center-grid">
              <article className="export-center-card export-center-card--primary">
                <div>
                  <p className="meta-label">完整赛事包</p>
                  <strong>{event ? event.name : "请先打开赛事"}</strong>
                  <span>包含名单、分组、赛程、比分和排名，适合备份或交接。</span>
                </div>
                <ExportActions
                  disabled={isBusy || !event}
                  onExport={(format) => void handleExportPackage(format)}
                />
              </article>

              <article className="export-center-card">
                <div>
                  <p className="meta-label">分组名单</p>
                  <strong>{groups.length} 个小组</strong>
                  <span>按小组区分，标注种子选手和组长。</span>
                </div>
                <button
                  className="ghost-button"
                  disabled={groups.length === 0 || isBusy}
                  onClick={() => void handleExportGroupedRoster()}
                  type="button"
                >
                  导出分组名单
                </button>
              </article>

              <article className="export-center-card">
                <div>
                  <p className="meta-label">总赛程表</p>
                  <strong>{matches.length} 场比赛</strong>
                  <span>每个小组单独工作表，每轮之间留空，方便课堂查看。</span>
                </div>
                <button
                  className="ghost-button"
                  disabled={!canExportSchedule}
                  onClick={() => void handleExportTotalSchedule()}
                  type="button"
                >
                  导出总赛程
                </button>
              </article>

              <article className="export-center-card">
                <div>
                  <p className="meta-label">总成绩表</p>
                  <strong>{rankings.length} 条排名</strong>
                  <span>包含对阵矩阵、胜场、净胜分、排名和课程分。</span>
                </div>
                <button
                  className="ghost-button"
                  disabled={!canExportResults}
                  onClick={() => void handleExportTotalResults()}
                  type="button"
                >
                  导出总成绩
                </button>
              </article>
            </div>

            <section className="export-group-panel">
              <div className="panel-header">
                <span>{String(groups.length).padStart(2, "0")}</span>
                <div>
                  <h2>按小组导出</h2>
                  <p>需要单独发给某一组时，可以只导出该组赛程或成绩。</p>
                </div>
              </div>
              <div className="export-group-list">
                {groups.length === 0 ? (
                  <div className="empty-state">分组后这里会出现每个小组的导出按钮。</div>
                ) : (
                  groups.map((group, index) => (
                    <article className="export-group-row" key={group.id}>
                      <div>
                        <strong>{formatGroupLabel(group, index)}</strong>
                        <span>
                          {group.playerIds.length} 人 ·{" "}
                          {matches.filter((match) => match.groupId === group.id).length} 场
                        </span>
                      </div>
                      <div className="export-group-actions">
                        <button
                          className="ghost-button"
                          disabled={!canExportSchedule}
                          onClick={() => void handleExportGroupSchedule(group.id)}
                          type="button"
                        >
                          赛程
                        </button>
                        <button
                          className="ghost-button"
                          disabled={!canExportResults}
                          onClick={() => void handleExportGroupResults(group.id)}
                          type="button"
                        >
                          成绩
                        </button>
                      </div>
                    </article>
                  ))
                )}
              </div>
            </section>
          </section>

          <section className="history-center-panel" aria-label="历史赛事管理">
            <HistoryOverviewCard
              currentEventId={event?.id ?? ""}
              events={eventList}
              selectedCount={selectedEventIds.length}
            />

            <EventLibrary
              currentEventId={event?.id ?? ""}
              events={eventList}
              onBackupAll={() => void handleBackupAllEvents()}
              onDeleteSelected={() =>
                void handleDeleteHistoricalEvents(
                  eventList.filter((eventItem) => selectedEventIds.includes(eventItem.id))
                )
              }
              isBusy={isBusy}
              isLoading={isEventListLoading}
              onDelete={handleDeleteHistoricalEvent}
              onExport={handleExportPackage}
              onOpen={handleOpenHistoricalEvent}
              onSelect={handleSelectHistoricalEvent}
              onSelectAll={handleSelectAllHistoricalEvents}
              selectedEventIds={selectedEventIds}
              onSearchChange={setEventSearch}
              search={eventSearch}
            />

            <DataSafetyPanel
              backups={backups}
              disabled={isBusy}
              isLoading={isSafetyPanelLoading}
              logs={operationLogs}
              logScope={operationLogScope}
              onCreateBackup={() => void handleCreateServerBackup()}
              onRefresh={() => void refreshDataSafetyPanel()}
              onRestore={(backup) => void handleRestoreServerBackup(backup)}
              onScopeChange={setOperationLogScope}
              hasCurrentEvent={Boolean(event)}
            />
          </section>

          <div className="panel-header">
            <span>02</span>
            <h2>名单工作台</h2>
          </div>

          <RosterOverviewCard
            assignedCount={players.filter((player) =>
              groups.some((group) => group.playerIds.includes(player.id))
            ).length}
            collegeCount={classOptions.length}
            errorCount={rosterResult.errors.length}
            event={event}
            groupCount={groups.length}
            previewCount={rosterResult.players.length}
            previewSeedCount={rosterResult.players.filter((player) => player.isSeed).length}
            seedCount={rosterDirectorySeedCount}
            totalCount={players.length}
            workspace={rosterWorkspace}
          />

          <div className="roster-workspace-tabs" aria-label="名单工作区">
            <button
              className={rosterWorkspace === "import" ? "active" : ""}
              onClick={() => setRosterWorkspace("import")}
              type="button"
            >
              导入名单
            </button>
            <button
              className={rosterWorkspace === "view" ? "active" : ""}
              onClick={() => setRosterWorkspace("view")}
              type="button"
            >
              查看名单
            </button>
          </div>

          {rosterWorkspace === "import" ? (
            <section className="roster-import-panel">
              <div className="roster-subpage-header">
                <div>
                  <p className="meta-label">导入名单</p>
                  <strong>粘贴、CSV、Excel 或 Word 名单</strong>
                </div>
                <span>
                  格式：学号，姓名，学院，是否为种子选手
                  {eventMatchType === "doubles" ? "，组别" : ""}
                </span>
              </div>

              <div className="import-toolbar">
                <div className="segmented" aria-label="导入模式">
                  <button
                    className={importSource === "paste" ? "active" : ""}
                    onClick={() => {
                      setImportSource("paste");
                      setImportFileName("");
                    }}
                    type="button"
                  >
                    粘贴名单
                  </button>
                  <button
                    className={importSource === "csv" ? "active" : ""}
                    onClick={() => {
                      setImportSource("csv");
                      setImportFileName("");
                    }}
                    type="button"
                  >
                    CSV
                  </button>
                </div>
                <label className="file-button">
                  选择 CSV
                  <input accept=".csv,text/csv" onChange={handleCsvFileChange} type="file" />
                </label>
                <label className="file-button">
                  导入文件
                  <input
                    accept=".txt,.csv,.xlsx,.docx,text/plain,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                    onChange={handleRosterFileChange}
                    type="file"
                  />
                </label>
              </div>

              {importFileName && (
                <p className="file-import-note">
                  当前文件：{importFileName}。支持 TXT、CSV、Excel .xlsx 和 Word .docx。
                </p>
              )}

              <textarea
                className="roster-input"
                onChange={(eventChange) => setRosterText(eventChange.target.value)}
                spellCheck={false}
                value={rosterText}
              />

              <div className="summary-row">
                <span>预览 {rosterResult.players.length} 人</span>
                <span>错误 {rosterResult.errors.length} 项</span>
                <button disabled={!canImport} onClick={handleImportPlayers} type="button">
                  确认导入并替换名单
                </button>
              </div>

              {rosterResult.errors.length > 0 ? (
                <div className="error-list">
                  {rosterResult.errors.map((error) => (
                    <p key={`${error.row}-${error.field}-${error.message}`}>
                      第 {error.row} 行：{error.message}
                    </p>
                  ))}
                </div>
              ) : (
                <RosterTable
                  players={rosterResult.players}
                  showDoublesLevel={eventMatchType === "doubles"}
                  title="导入预览"
                />
              )}
            </section>
          ) : (
          <RosterDirectory
            groups={groups}
            isBusy={isBusy}
            onSearchChange={setRosterSearch}
            onSwitchToImport={() => setRosterWorkspace("import")}
            onDoublesLevelChange={handleRosterDoublesLevelChange}
            onToggleSeed={handleRosterSeedToggle}
            players={rosterDirectoryPlayers}
            search={rosterSearch}
            seedCount={rosterDirectorySeedCount}
            showDoublesLevel={event?.matchType === "doubles"}
            totalCount={players.length}
          />
          )}

          <div className="group-panel">
            <div className="group-panel-heading">
              <div className="panel-header">
                <span>03</span>
                <div>
                  <h2>随机分组</h2>
                  <p>
                    {event?.matchType === "doubles"
                      ? "按甲乙丙生成双打小组，每场为两人对两人。"
                      : "按场地生成小组，种子选手会平均分配到各组。"}
                  </p>
                </div>
              </div>
              <div className="group-summary-pill">
                {event
                  ? event.matchType === "doubles"
                    ? `双打 · 甲乙丙 ${expectedGroupCount} 组 · ${players.length} 人`
                    : `${event.courtCount} 片场地 · ${event.courtCount} 个小组 · ${players.length} 人`
                  : "先创建赛事"}
              </div>
            </div>

            <GroupOverviewCard
              assignedCount={players.filter((player) =>
                groups.some((group) => group.playerIds.includes(player.id))
              ).length}
              event={event}
              expectedGroupCount={expectedGroupCount}
              groupCount={groups.length}
              leaderCount={groups.filter((group) => Boolean(group.leaderPlayerId)).length}
              matchCount={matches.length}
              playerCount={players.length}
              seedCount={players.filter((player) => player.isSeed).length}
            />

            <div className="group-toolbar">
              <div className="court-group-rule">
                <p className="meta-label">分组规则</p>
                <p className="group-rule-line">
                  <strong>
                    {event?.matchType === "doubles"
                      ? "甲组 / 乙组 / 丙组"
                      : event
                        ? `${event.courtCount} 片场地`
                        : "未设置场地"}
                  </strong>
                  <span>{event?.matchType === "doubles" ? "作为" : "对应"}</span>
                  <strong>{event ? `${expectedGroupCount} 个小组` : "待创建赛事"}</strong>
                </p>
                <p className="group-rule-note">
                  {event?.matchType === "doubles"
                    ? "同组内自动安排两人/两人的双打赛程。"
                    : "每个小组固定使用对应场地比赛。"}
                </p>
              </div>

              <div className="group-controls">
                <label className="group-count-control">
                  <span>小组数量</span>
                  <input readOnly type="number" value={expectedGroupCount} />
                </label>

                <button disabled={!canRandomize} onClick={handleRandomizeGroups} type="button">
                  随机分组
                </button>
                <button disabled={!canSaveGroups} onClick={handleSaveGroups} type="button">
                  保存分组
                </button>
                <button disabled={!canGenerateSchedule} onClick={handleGenerateSchedule} type="button">
                  生成赛程
                </button>
                <button
                  className="ghost-button"
                  disabled={groups.length === 0 || isBusy}
                  onClick={() => void handleExportGroupedRoster()}
                  type="button"
                >
                  导出名单
                </button>
              </div>
            </div>

            {activePage === "groups" && groups.length > 0 && (
              <div className="group-jump-bar" aria-label="定位到小组">
                <span>定位到</span>
                {groups.map((group, index) => (
                  <button
                    className="ghost-button"
                    key={group.id}
                    onClick={() => scrollToTeacherGroup(group.id)}
                    type="button"
                  >
                    {formatGroupLabel(group, index)}
                  </button>
                ))}
              </div>
            )}

            <div className="group-grid">
              {groups.length === 0 ? (
                <div className="empty-state">
                  还没有分组。先导入名单，再点击“随机分组”。
                </div>
              ) : (
                groups.map((group, index) => (
                  <article className="group-card" id={getTeacherGroupElementId(group.id)} key={group.id}>
                    <div className="group-card-header">
                      <div>
                        <p className="meta-label">{formatGroupLabel(group, index)}</p>
                        <input
                          className="group-name-input"
                          value={group.name}
                          onChange={(eventChange) =>
                            handleGroupNameChange(group.id, eventChange.target.value)
                          }
                        />
                      </div>
                      <span>{group.playerIds.length} 人</span>
                    </div>

                    <div className="group-leader-row">
                      <label>
                        组长
                        <select
                          disabled={group.playerIds.length === 0}
                          value={group.leaderPlayerId ?? ""}
                          onChange={(eventChange) =>
                            void handleGroupLeaderChange(group.id, eventChange.target.value)
                          }
                        >
                          <option value="">请选择组长</option>
                          {group.playerIds.map((playerId) => {
                            const player = players.find((item) => item.id === playerId);
                            return player ? (
                              <option key={player.id} value={player.id}>
                                {player.name}
                              </option>
                            ) : null;
                          })}
                        </select>
                      </label>
                    </div>

                    <div className="group-members">
                      {group.playerIds.length === 0 ? (
                        <p>暂无成员</p>
                      ) : (
                        group.playerIds.map((playerId) => {
                          const player = players.find((item) => item.id === playerId);
                          const isSeed = Boolean(player?.isSeed);
                          const isLeader = group.leaderPlayerId === playerId;
                          return player ? (
                            <div
                              className={`member-chip ${isSeed ? "seed-chip--active" : ""}`}
                              key={player.id}
                            >
                              <span>{player.name}</span>
                              <span className="member-status-badges">
                                {isSeed && <span className="member-seed-badge">种子</span>}
                                {isLeader && <span className="member-leader-badge">组长</span>}
                              </span>
                            </div>
                          ) : null;
                        })
                      )}
                    </div>
                    {group.playerIds.length > 0 && (
                      <p className="seed-hint">种子在名单页维护，组长由老师手动指定。</p>
                    )}
                  </article>
                ))
              )}
            </div>

            <div className="assignment-panel">
              <div className="panel-header">
                <span>04</span>
                <h2>手动调整</h2>
              </div>

              <div className="assignment-toolbar">
                <label className="assignment-search">
                  搜索学生
                  <input
                    onChange={(eventChange) => setAssignmentSearch(eventChange.target.value)}
                    placeholder="输入学号、姓名、学院或小组"
                    value={assignmentSearch}
                  />
                </label>
                <div className="assignment-summary">
                  <span>显示 {assignmentPlayers.length} / {players.length} 人</span>
                  <button
                    className="ghost-button"
                    disabled={!assignmentSearch}
                    onClick={() => setAssignmentSearch("")}
                    type="button"
                  >
                    清空搜索
                  </button>
                </div>
              </div>

              <div className="table-wrap">
                <table className="assignment-table">
                  <thead>
                    <tr>
                      <th>学号/编号</th>
                      <th>姓名</th>
                      <th>学院</th>
                      <th>所属小组</th>
                    </tr>
                  </thead>
                  <tbody>
                    {players.length === 0 ? (
                      <tr>
                        <td colSpan={4}>导入名单后可调整分组</td>
                      </tr>
                    ) : assignmentPlayers.length === 0 ? (
                      <tr>
                        <td colSpan={4}>没有匹配的学生。</td>
                      </tr>
                    ) : (
                      assignmentPlayers.map((player) => {
                        const assignedGroupId = findGroupId(groups, player.id);
                        return (
                          <tr key={player.id}>
                            <td>{player.studentNo}</td>
                            <td>{player.name}</td>
                            <td>{formatCollegeName(player.className)}</td>
                            <td>
                              <select
                                disabled={groups.length === 0}
                                value={assignedGroupId}
                                onChange={(eventChange) =>
                                  handleAssignmentChange(player.id, eventChange.target.value)
                                }
                              >
                                <option value="">未分组</option>
                                {groups.map((group) => (
                                  <option key={group.id} value={group.id}>
                                    {group.name || "未命名小组"}
                                  </option>
                                ))}
                              </select>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              <div className="assignment-mobile-list" aria-label="手动调整学生列表">
                {players.length === 0 ? (
                  <div className="mobile-empty-card">导入名单后可调整分组</div>
                ) : assignmentPlayers.length === 0 ? (
                  <div className="mobile-empty-card">没有匹配的学生。</div>
                ) : (
                  assignmentPlayers.map((player) => {
                    const assignedGroupId = findGroupId(groups, player.id);
                    const assignedGroupName =
                      groups.find((group) => group.id === assignedGroupId)?.name ?? "未分组";

                    return (
                      <article className="assignment-mobile-card" key={`mobile-${player.id}`}>
                        <div>
                          <strong>{player.name}</strong>
                          <span>{player.studentNo}</span>
                        </div>
                        <p>{formatCollegeName(player.className)}</p>
                        <label>
                          所属小组
                          <select
                            disabled={groups.length === 0}
                            value={assignedGroupId}
                            onChange={(eventChange) =>
                              handleAssignmentChange(player.id, eventChange.target.value)
                            }
                          >
                            <option value="">未分组</option>
                            {groups.map((group) => (
                              <option key={group.id} value={group.id}>
                                {group.name || "未命名小组"}
                              </option>
                            ))}
                          </select>
                        </label>
                        <small>当前：{assignedGroupName || "未分组"}</small>
                      </article>
                    );
                  })
                )}
              </div>
            </div>

            <section className="schedule-panel">
              <div className="panel-header">
                <span>05</span>
                <h2>自动排赛</h2>
              </div>

              <div className="schedule-actions">
                <div>
                  <p className="meta-label">排赛规则</p>
                  <p>
                    每个小组固定对应一个场地：第 1 组在 1 号场，第 2 组在 2 号场。
                    小组内部采用定位轮转法单循环，奇数人数每轮会显示轮空休息。
                  </p>
                </div>
                <div className="schedule-action-buttons">
                  <button
                    disabled={!canGenerateSchedule}
                    onClick={handleGenerateSchedule}
                    type="button"
                  >
                    生成赛程
                  </button>
                  <button
                    className="ghost-button"
                    disabled={!canExportSchedule}
                    onClick={() => void handleExportTotalSchedule()}
                    type="button"
                  >
                    导出总赛程
                  </button>
                </div>
              </div>

              {activePage === "scores" && (
                <ScoreFocusPanel
                  event={event}
                  groups={groups}
                  isBusy={isBusy}
                  matches={matches}
                  onClearScore={handleClearScore}
                  onSaveScore={handleSaveScore}
                  players={players}
                />
              )}

              <ScheduleList
                groups={groups}
                isBusy={isBusy}
                matches={matches}
                onClearScore={handleClearScore}
                onExportGroupSchedule={handleExportGroupSchedule}
                onSaveScore={handleSaveScore}
                players={players}
                singleGroupView={activePage === "scores"}
              />
            </section>

            <section className="ranking-panel">
              <div className="panel-header">
                <span>06</span>
                <h2>实时排名</h2>
              </div>

              <RankingOverviewCard
                completedMatchCount={completedMatchCount}
                event={event}
                groups={groups}
                matchCount={matches.length}
                players={players}
                rankings={rankings}
              />

              <div className="ranking-toolbar">
                <label>
                  小组筛选
                  <select
                    value={rankingFilters.groupId}
                    onChange={(eventChange) =>
                      void handleRankingFilterChange({
                        ...rankingFilters,
                        groupId: eventChange.target.value
                      })
                    }
                  >
                    <option value="">全部小组</option>
                    {groups.map((group) => (
                      <option key={group.id} value={group.id}>
                        {group.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  学院筛选
                  <select
                    value={rankingFilters.className}
                    onChange={(eventChange) =>
                      void handleRankingFilterChange({
                        ...rankingFilters,
                        className: eventChange.target.value
                      })
                    }
                  >
                    <option value="">全部学院</option>
                    {classOptions.map((className) => (
                      <option
                        key={className}
                        value={className === "未填写学院" ? "__empty__" : className}
                      >
                        {formatCollegeName(className)}
                      </option>
                    ))}
                  </select>
                </label>
                <button className="ghost-button" onClick={() => window.print()} type="button">
                  打印 / 投屏排名
                </button>
                <button
                  className="ghost-button"
                  disabled={!canExportResults}
                  onClick={() => void handleExportTotalResults()}
                  type="button"
                >
                  导出总成绩
                </button>
              </div>

              <RankingTable
                groups={groups}
                isBusy={isBusy}
                onExportGroupResults={handleExportGroupResults}
                onSavePlayerFinalScore={handlePlayerFinalScoreChange}
                players={players}
                rankings={rankings}
                singleGroupView={activePage === "rankings"}
              />

              {event && (
                <aside className="ranking-side-column" aria-label="排名分享与组长录分">
                  <div className="ranking-share-card">
                    <div>
                      <p className="meta-label">只读查看</p>
                      <label className="share-origin-select">
                        学生访问地址
                        <select
                          value={shareOrigin}
                          onChange={(eventChange) => setShareOrigin(eventChange.target.value)}
                        >
                          {shareOrigins.map((origin) => (
                            <option key={origin} value={origin}>
                              {formatShareOriginLabel(origin)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <code>{viewerUrl}</code>
                      <p className="share-hint">
                        {isLocalhostOrigin(shareOrigin)
                          ? "当前是本机地址，学生手机扫码通常打不开。请优先选择 192.168 开头的局域网地址。"
                          : "学生手机需要和老师电脑连接同一个 Wi-Fi 或局域网。"}
                      </p>
                      <div className="share-actions">
                        <button className="ghost-button" onClick={handleCopyViewerUrl} type="button">
                          复制链接
                        </button>
                        <a href={viewerUrl} rel="noreferrer" target="_blank">
                          打开查看端
                        </a>
                      </div>
                    </div>
                    {viewerQrCode && (
                      <div className="qr-panel">
                        <img alt="只读查看二维码" src={viewerQrCode} />
                        <span>学生扫码只读查看</span>
                      </div>
                    )}
                    <div className="ranking-share-actions">
                      <button disabled={isBusy} onClick={handleCompleteEvent} type="button">
                        完成赛事 / 停机排名
                      </button>
                      <button
                        className="ghost-button"
                        disabled={!canExportResults}
                        onClick={() => void handleExportTotalResults()}
                        type="button"
                      >
                        导出总成绩
                      </button>
                      <ExportActions
                        disabled={isBusy}
                        onExport={(format) => void handleExportPackage(format)}
                      />
                    </div>
                  </div>

                  <section className="leader-score-card">
                    <div className="leader-score-main">
                      <div>
                        <p className="meta-label">组长录分</p>
                        <h3>组长统一入口</h3>
                        <p>
                          所有组长共用这个二维码，输入自己的学号和课堂口令后，只能录入本组比分。
                        </p>
                      </div>

                      <div className="leader-score-status">
                        <span className={`leader-score-pill leader-score-pill--${leaderScoreSettings?.status ?? "disabled"}`}>
                          {formatLeaderScoreStatus(leaderScoreSettings)}
                        </span>
                        <small>{formatLeaderScoreExpiry(leaderScoreSettings?.expiresAt ?? null)}</small>
                      </div>
                    </div>

                    <div className="leader-score-settings-grid">
                      <label>
                        课堂统一口令
                        <PasswordField
                          aria-label="课堂统一口令"
                          autoComplete="new-password"
                          onChange={(eventChange) => setLeaderScorePassword(eventChange.target.value)}
                          placeholder={leaderScoreSettings?.hasPassword ? "留空则沿用当前口令" : "例如 123456"}
                          value={leaderScorePassword}
                        />
                      </label>
                      <label>
                        有效期
                        <select
                          value={leaderScoreDuration}
                          onChange={(eventChange) =>
                            setLeaderScoreDuration(eventChange.target.value as LeaderScoreDuration)
                          }
                        >
                          <option value="30">30 分钟</option>
                          <option value="60">60 分钟</option>
                          <option value="90">90 分钟</option>
                          <option value="manual">手动关闭</option>
                          <option value="custom">自定义截止时间</option>
                        </select>
                      </label>
                      {leaderScoreDuration === "custom" && (
                        <label>
                          截止时间
                          <input
                            onChange={(eventChange) => setLeaderScoreCustomExpiresAt(eventChange.target.value)}
                            type="datetime-local"
                            value={leaderScoreCustomExpiresAt}
                          />
                        </label>
                      )}
                    </div>

                    <div className="leader-score-share">
                      <div>
                        <code>{leaderScoreUrl}</code>
                        <div className="share-actions">
                          <button className="ghost-button" onClick={handleCopyLeaderScoreUrl} type="button">
                            复制链接
                          </button>
                          <a href={teacherLeaderScoreUrl}>
                            打开组长端
                          </a>
                        </div>
                      </div>
                      {leaderScoreQrCode && (
                        <div className="qr-panel">
                          <img alt="组长录分二维码" src={leaderScoreQrCode} />
                          <span>组长扫码录分</span>
                        </div>
                      )}
                    </div>

                    <div className="leader-score-actions">
                      <button disabled={isBusy} onClick={() => void handleSaveLeaderScoreSettings()} type="button">
                        保存并开启
                      </button>
                      <button
                        className="ghost-button"
                        disabled={isBusy || leaderScoreSettings?.status === "disabled"}
                        onClick={() => void handleDisableLeaderScoreSettings()}
                        type="button"
                      >
                        关闭组长录分
                      </button>
                    </div>
                  </section>
                </aside>
              )}
            </section>
          </div>
        </section>
        </section>
      </section>
    </TeacherShell>
  );
}

function TeacherShell({
  activePage,
  children
}: {
  activePage: TeacherPage;
  children: ReactNode;
}) {
  return <main className={`app-shell teacher-app teacher-page--${activePage}`}>{children}</main>;
}

function TeacherSidebar({
  activePage,
  completedMatchCount,
  event,
  groupCount,
  matchCount,
  onOpenAccountSettings,
  onLogout,
  onPageChange,
  playerCount,
  scheduleProgressPercent,
  teacherUsername
}: {
  activePage: TeacherPage;
  completedMatchCount: number;
  event: EventDetail | null;
  groupCount: number;
  matchCount: number;
  onOpenAccountSettings: () => void;
  onLogout: () => void;
  onPageChange: (page: TeacherPage) => void;
  playerCount: number;
  scheduleProgressPercent: number;
  teacherUsername: string;
}) {
  return (
    <aside className="teacher-sidebar-shell" aria-label="老师端固定导航">
      <div className="teacher-sidebar-brand">
        <span className="tennis-mark" aria-hidden="true" />
        <div>
          <strong>网球课堂</strong>
          <small>计分系统</small>
        </div>
      </div>

      <div className="teacher-sidebar-event">
        <p className="meta-label">{event ? "当前赛事" : "准备开始"}</p>
        <strong>{event?.name ?? "创建或导入赛事"}</strong>
        <span>
          {event
            ? `${formatEventMatchType(event.matchType)} · ${formatEventStatus(event.status)}`
            : "先打开赛事，再进行名单和排赛"}
        </span>
        <div className="sidebar-progress" aria-label={`赛程完成度 ${scheduleProgressPercent}%`}>
          <span style={{ width: `${scheduleProgressPercent}%` }} />
        </div>
        <small>
          {matchCount > 0
            ? `${completedMatchCount}/${matchCount} 场 · ${playerCount} 人 · ${groupCount} 组`
            : `${playerCount} 人 · ${groupCount} 组 · 暂无赛程`}
        </small>
      </div>

      <nav className="teacher-nav" aria-label="老师端功能导航">
        {teacherPages.map((page) => (
          <button
            aria-pressed={activePage === page.id}
            className={activePage === page.id ? "active" : ""}
            data-page={page.id}
            key={page.id}
            onClick={() => onPageChange(page.id)}
            type="button"
          >
            <span aria-hidden="true">{page.icon}</span>
            <strong>{page.label}</strong>
            <small>{page.description}</small>
          </button>
        ))}
      </nav>

      <div className="teacher-sidebar-auth">
        <span>已登录：{teacherUsername}</span>
        <div className="teacher-sidebar-auth-actions">
          <button className="ghost-button" onClick={onOpenAccountSettings} type="button">
            个人设置
          </button>
          <button className="ghost-button" onClick={onLogout} type="button">
            退出登录
          </button>
        </div>
      </div>
    </aside>
  );
}

function TeacherContentHeader({
  activeTeacherPage,
  canExportResults,
  completedMatchCount,
  event,
  matchCount,
  onExportResults,
  pendingMatchCount,
  teacherLeaderScoreUrl,
  viewerUrl
}: {
  activeTeacherPage: { id: TeacherPage; label: string; description: string; icon: string };
  canExportResults: boolean;
  completedMatchCount: number;
  event: EventDetail | null;
  matchCount: number;
  onExportResults: () => void;
  pendingMatchCount: number;
  teacherLeaderScoreUrl: string;
  viewerUrl: string;
}) {
  return (
    <section className="top-bar">
      <div className="top-bar-heading">
        <p className="eyebrow">本地课堂版 · {activeTeacherPage.description}</p>
        <h1>{activeTeacherPage.label}</h1>
        {event && (
          <p className="top-bar-event-name">
            {formatEventSeasonTerm(event.seasonTerm)} · {event.name}
          </p>
        )}
      </div>
      <div className="top-bar-tools">
        <div className="top-bar-status" aria-label="当前赛事状态">
          <span>{formatEventStatus(event?.status ?? "draft")}</span>
          <strong>{completedMatchCount}/{matchCount || 0} 场</strong>
          <small>{pendingMatchCount > 0 ? `剩余 ${pendingMatchCount} 场` : "暂无待录比分"}</small>
        </div>
        {event && (
          <div className="top-bar-actions" aria-label="课堂常用入口">
            <a href={viewerUrl} rel="noreferrer" target="_blank">
              查看端
            </a>
            <a href={teacherLeaderScoreUrl} rel="noreferrer" target="_blank">
              组长端
            </a>
            <button
              className="ghost-button"
              disabled={!canExportResults}
              onClick={onExportResults}
              type="button"
            >
              导出成绩
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

function AccountSettingsDialog({
  confirmPassword,
  currentPassword,
  message,
  messageTone,
  isSavingPassword,
  newPassword,
  onClose,
  onConfirmPasswordChange,
  onCurrentPasswordChange,
  onNewPasswordChange,
  onSubmit
}: {
  confirmPassword: string;
  currentPassword: string;
  message: string;
  messageTone: MessageTone;
  isSavingPassword: boolean;
  newPassword: string;
  onClose: () => void;
  onConfirmPasswordChange: (value: string) => void;
  onCurrentPasswordChange: (value: string) => void;
  onNewPasswordChange: (value: string) => void;
  onSubmit: () => Promise<void>;
}) {
  const canSubmit =
    currentPassword.trim().length > 0 &&
    newPassword.trim().length >= 8 &&
    confirmPassword.trim().length > 0 &&
    newPassword === confirmPassword &&
    !isSavingPassword;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) {
      return;
    }

    await onSubmit();
  }

  return (
    <div className="account-settings-backdrop" role="presentation">
      <section
        aria-labelledby="account-settings-title"
        aria-modal="true"
        className="account-settings-dialog"
        role="dialog"
      >
        <div className="account-settings-header">
          <div>
            <p className="meta-label">个人设置</p>
            <h2 id="account-settings-title">修改管理密码</h2>
          </div>
          <button aria-label="关闭个人设置" className="account-settings-close" onClick={onClose} type="button">
            ×
          </button>
        </div>

        <p className="account-settings-note">
          修改后当前登录会失效，需要使用新密码重新进入管理端。
        </p>

        {message && <p className={`message-line account-settings-message message-line--${messageTone}`}>{message}</p>}

        <form className="account-settings-form" onSubmit={(event) => void handleSubmit(event)}>
          <label>
            <span>原密码</span>
            <PasswordField
              aria-label="原密码"
              autoComplete="current-password"
              onChange={(eventChange) => onCurrentPasswordChange(eventChange.target.value)}
              placeholder="输入当前管理密码"
              value={currentPassword}
            />
          </label>
          <label>
            <span>新密码</span>
            <PasswordField
              aria-label="新密码"
              autoComplete="new-password"
              minLength={8}
              onChange={(eventChange) => onNewPasswordChange(eventChange.target.value)}
              placeholder="至少 8 位"
              value={newPassword}
            />
          </label>
          <label>
            <span>确认新密码</span>
            <PasswordField
              aria-label="确认新密码"
              autoComplete="new-password"
              minLength={8}
              onChange={(eventChange) => onConfirmPasswordChange(eventChange.target.value)}
              placeholder="再次输入新密码"
              value={confirmPassword}
            />
          </label>

          <div className="account-settings-actions">
            <button className="ghost-button" disabled={isSavingPassword} onClick={onClose} type="button">
              取消
            </button>
            <button disabled={!canSubmit} type="submit">
              {isSavingPassword ? "保存中..." : "保存修改"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

function HomeOverviewPanel({
  completedMatchCount,
  currentStep,
  event,
  groups,
  matches,
  onGoGroups,
  onGoRankings,
  onGoScores,
  pendingMatchCount,
  players,
  scheduleProgressPercent
}: {
  completedMatchCount: number;
  currentStep: { title: string; detail: string };
  event: EventDetail | null;
  groups: Group[];
  matches: Match[];
  onGoGroups: () => void;
  onGoRankings: () => void;
  onGoScores: () => void;
  pendingMatchCount: number;
  players: Player[];
  scheduleProgressPercent: number;
}) {
  const seedCount = players.filter((player) => player.isSeed).length;
  const displayMatches = (matches.some((match) => match.status !== "completed")
    ? matches.filter((match) => match.status !== "completed")
    : matches
  ).slice(0, 4);
  const groupedSchedules = groupMatchesByGroup(groups, matches).slice(0, 4);
  const completionLabel =
    matches.length > 0 ? `${completedMatchCount}/${matches.length}` : "0/0";
  const stageIndex = !event
    ? 0
    : players.length === 0
      ? 1
      : groups.length === 0
        ? 2
        : matches.length === 0
          ? 3
          : pendingMatchCount > 0
            ? 4
            : 5;
  const stages = [
    "创建赛事",
    "名单导入",
    "分组排赛",
    "录入比分",
    "赛事完成"
  ];

  return (
    <section className="home-overview-panel" aria-label="赛事首页概览">
      <article className="home-hero-card">
        <div className="home-hero-mark" aria-hidden="true" />
        <div className="home-hero-main">
          <p className="meta-label">当前赛事</p>
          <h2>{event?.name ?? "创建或打开一场网球课堂赛"}</h2>
          <div className="home-hero-meta">
            <span>{event ? formatEventSeasonTerm(event.seasonTerm) : "本地课堂版"}</span>
            <span>{event ? formatEventMatchType(event.matchType) : "单打 / 双打"}</span>
            <span>{players.length} 人参加</span>
            <span>{groups.length} 个小组</span>
          </div>
        </div>
        <div className="home-progress-card" aria-label={`赛事进度 ${scheduleProgressPercent}%`}>
          <p className="meta-label">赛事进度</p>
          <strong>{completionLabel}</strong>
          <span>{pendingMatchCount > 0 ? `还剩 ${pendingMatchCount} 场` : "等待排赛或已录完"}</span>
          <div className="home-progress-track">
            <span style={{ width: `${scheduleProgressPercent}%` }} />
          </div>
        </div>
      </article>

      <div className="home-stage-track" aria-label="赛事进度">
        <div className="home-stage-line" aria-hidden="true" />
        {stages.map((stage, index) => {
          const stepNo = index + 1;
          const stateClass =
            stageIndex >= stepNo ? "is-complete" : stageIndex + 1 === stepNo ? "is-active" : "";

          return (
            <div className={`home-stage-item ${stateClass}`} key={stage}>
              <span>{stepNo}</span>
              <strong>{stage}</strong>
            </div>
          );
        })}
      </div>

      <div className="home-stat-grid" aria-label="赛事统计">
        <article className="home-stat-card">
          <span>参与人数</span>
          <strong>{players.length}</strong>
        </article>
        <article className="home-stat-card">
          <span>小组数量</span>
          <strong>{groups.length}</strong>
        </article>
        <article className="home-stat-card">
          <span>种子选手</span>
          <strong>{seedCount}</strong>
        </article>
        <article className="home-stat-card">
          <span>赛事进度</span>
          <strong>{scheduleProgressPercent}%</strong>
        </article>
        <article className="home-stat-card">
          <span>已完成场次</span>
          <strong>{completedMatchCount}</strong>
        </article>
      </div>

      <section className="home-next-card">
        <div className="home-section-title">
          <div>
            <p className="meta-label">下一步操作</p>
            <h3>{currentStep.title}</h3>
          </div>
          <button
            className="ghost-button"
            onClick={matches.length > 0 ? onGoScores : groups.length > 0 ? onGoGroups : onGoGroups}
            type="button"
          >
            {matches.length > 0 ? "前往录比分" : "前往分组排赛"}
          </button>
        </div>
        <p>{currentStep.detail}</p>
        <div className="home-quick-actions">
          <button disabled={!event} onClick={onGoGroups} type="button">
            分组排赛
          </button>
          <button disabled={!event || matches.length === 0} onClick={onGoScores} type="button">
            录入比分
          </button>
          <button className="ghost-button" disabled={!event} onClick={onGoRankings} type="button">
            查看排名
          </button>
        </div>
      </section>

      <section className="home-schedule-card">
        <div className="home-section-title">
          <div>
            <p className="meta-label">今日赛程</p>
            <h3>{displayMatches.length > 0 ? "待关注比赛" : "暂无赛程"}</h3>
          </div>
          <button className="ghost-button" disabled={matches.length === 0} onClick={onGoScores} type="button">
            查看全部
          </button>
        </div>
        {displayMatches.length === 0 ? (
          <div className="empty-state">保存分组并生成赛程后，这里会显示最近需要关注的比赛。</div>
        ) : (
          <div className="home-match-list">
            {displayMatches.map((match) => (
              <article className="home-match-row" key={match.id}>
                <span>{formatCourtSequence(match)}</span>
                <strong>
                  {formatMatchSidePlayers(match, "A", players)} vs {formatMatchSidePlayers(match, "B", players)}
                </strong>
                <em>{match.status === "completed" ? `${match.scoreA}:${match.scoreB}` : "未录入"}</em>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="home-group-card">
        <div className="home-section-title">
          <div>
            <p className="meta-label">小组概览</p>
            <h3>{groups.length > 0 ? "场地分组" : "等待分组"}</h3>
          </div>
          <button className="ghost-button" disabled={!event} onClick={onGoGroups} type="button">
            调整小组
          </button>
        </div>
        {groups.length === 0 ? (
          <div className="empty-state">导入名单后，按场地数量随机分组。</div>
        ) : (
          <div className="home-group-grid">
            {groupedSchedules.map(({ group, matches: groupMatches }, index) => {
              const done = groupMatches.filter((match) => match.status === "completed").length;
              return (
                <article className="home-group-mini" key={group.id}>
                  <strong>{formatGroupLabel(group, index)}</strong>
                  <span>{group.playerIds.length} 人</span>
                  <small>{groupMatches.length > 0 ? `已录 ${done} / ${groupMatches.length} 场` : "等待赛程"}</small>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </section>
  );
}

function ClassroomModePanel({
  canExportResults,
  canExportSchedule,
  completedMatchCount,
  disabled,
  event,
  groups,
  leaderScoreQrCode,
  leaderScoreSettings,
  leaderScoreUrl,
  matches,
  onCopyLeaderScoreUrl,
  onCopyViewerUrl,
  onExportResults,
  onExportSchedule,
  onGoGroups,
  onGoRankings,
  onGoScores,
  onShareOriginChange,
  players,
  shareOrigin,
  shareOrigins,
  teacherLeaderScoreUrl,
  viewerQrCode,
  viewerUrl
}: {
  canExportResults: boolean;
  canExportSchedule: boolean;
  completedMatchCount: number;
  disabled: boolean;
  event: EventDetail | null;
  groups: Group[];
  leaderScoreQrCode: string;
  leaderScoreSettings: LeaderScoreSettingsResponse | null;
  leaderScoreUrl: string;
  matches: Match[];
  onCopyLeaderScoreUrl: () => void;
  onCopyViewerUrl: () => void;
  onExportResults: () => void;
  onExportSchedule: () => void;
  onGoGroups: () => void;
  onGoRankings: () => void;
  onGoScores: () => void;
  onShareOriginChange: (value: string) => void;
  players: Player[];
  shareOrigin: string;
  shareOrigins: string[];
  teacherLeaderScoreUrl: string;
  viewerQrCode: string;
  viewerUrl: string;
}) {
  const pendingMatchCount = matches.length - completedMatchCount;
  const seedCount = players.filter((player) => player.isSeed).length;
  const groupedSchedules = groupMatchesByGroup(groups, matches);

  return (
    <section className="classroom-mode-panel" aria-label="课堂模式">
      <div className="classroom-mode-hero">
        <div>
          <p className="meta-label">课堂模式</p>
          <h2>{event?.name ?? "还没有打开赛事"}</h2>
          <p>
            {event
              ? `${players.length} 人 · ${seedCount} 名种子 · ${groups.length} 组 · ${formatEventStatus(event.status)}`
              : "先在赛事首页创建或打开赛事，再开始课堂操作。"}
          </p>
        </div>
        <div className="classroom-mode-score">
          <strong>
            {completedMatchCount}/{matches.length || 0}
          </strong>
          <span>{pendingMatchCount > 0 ? `剩余 ${pendingMatchCount} 场` : "比分已录完或暂无赛程"}</span>
        </div>
      </div>

      <div className="classroom-quick-actions" aria-label="课堂常用操作">
        <button disabled={!event || disabled} onClick={onGoGroups} type="button">
          分组和组长
        </button>
        <button disabled={!event || matches.length === 0 || disabled} onClick={onGoScores} type="button">
          录入比分
        </button>
        <button disabled={!event || disabled} onClick={onGoRankings} type="button">
          排名和二维码
        </button>
        <button
          className="ghost-button"
          disabled={!canExportSchedule}
          onClick={onExportSchedule}
          type="button"
        >
          导出赛程
        </button>
        <button
          className="ghost-button"
          disabled={!canExportResults}
          onClick={onExportResults}
          type="button"
        >
          导出成绩
        </button>
      </div>

      <div className="classroom-share-grid">
        <section className="classroom-share-card">
          <div className="share-card-header">
            <div>
              <p className="meta-label">学生端</p>
              <strong>学生查看端</strong>
            </div>
            <span>自动刷新</span>
          </div>
          <label className="share-origin-select">
            学生访问地址
            <select value={shareOrigin} onChange={(changeEvent) => onShareOriginChange(changeEvent.target.value)}>
              {shareOrigins.map((origin) => (
                <option key={origin} value={origin}>
                  {formatShareOriginLabel(origin)}
                </option>
              ))}
            </select>
          </label>
          <code>{viewerUrl || "创建赛事后生成学生查看链接"}</code>
          <div className="share-actions">
            <button className="ghost-button" disabled={!viewerUrl} onClick={onCopyViewerUrl} type="button">
              复制链接
            </button>
            {viewerUrl ? (
              <a href={viewerUrl} rel="noreferrer" target="_blank">
                打开学生端
              </a>
            ) : (
              <span className="disabled-link">打开学生端</span>
            )}
          </div>
          {viewerQrCode && (
            <div className="qr-panel compact-qr-panel">
              <img alt="只读查看二维码" src={viewerQrCode} />
              <span>学生扫码查看</span>
            </div>
          )}
        </section>

        <section className="classroom-share-card classroom-share-card--leader">
          <div className="share-card-header">
            <div>
              <p className="meta-label">组长端</p>
              <strong>组长录分端</strong>
            </div>
            <span>{formatLeaderScoreStatus(leaderScoreSettings)}</span>
          </div>
          <p className="leader-score-compact-note">
            {formatLeaderScoreExpiry(leaderScoreSettings?.expiresAt ?? null)}
          </p>
          <code>{leaderScoreUrl || "创建赛事后生成组长录分链接"}</code>
          <div className="share-actions">
            <button className="ghost-button" disabled={!leaderScoreUrl} onClick={onCopyLeaderScoreUrl} type="button">
              复制链接
            </button>
            {teacherLeaderScoreUrl ? (
              <a href={teacherLeaderScoreUrl}>打开组长端</a>
            ) : (
              <span className="disabled-link">打开组长端</span>
            )}
          </div>
          {leaderScoreQrCode && (
            <div className="qr-panel compact-qr-panel">
              <img alt="组长录分二维码" src={leaderScoreQrCode} />
              <span>组长扫码录分</span>
            </div>
          )}
        </section>
      </div>

      <section className="classroom-group-progress">
        <div className="share-card-header">
          <div>
            <p className="meta-label">小组进度</p>
            <strong>按场地查看录分完成情况</strong>
          </div>
          <span>{groups.length} 组</span>
        </div>

        {groups.length === 0 ? (
          <div className="empty-state">完成分组后，这里会显示每组场地、组长和比分进度。</div>
        ) : (
          <div className="classroom-progress-list">
            {groupedSchedules.map(({ courtNo, group, matches: groupMatches }, index) => {
              const done = groupMatches.filter((match) => match.status === "completed").length;
              const leader = players.find((player) => player.id === group.leaderPlayerId);
              const percent = groupMatches.length > 0 ? Math.round((done / groupMatches.length) * 100) : 0;

              return (
                <article className="classroom-progress-row" key={group.id}>
                  <div>
                    <strong>{group.name || `第 ${index + 1} 组`}</strong>
                    <span>
                      {courtNo} 号场 · {group.playerIds.length} 人 · 组长：{leader?.name ?? "未设置"}
                    </span>
                  </div>
                  <div className="classroom-progress-meter" aria-label={`${group.name}完成度 ${percent}%`}>
                    <span style={{ width: `${percent}%` }} />
                  </div>
                  <strong className="classroom-progress-count">
                    {done}/{groupMatches.length}
                  </strong>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </section>
  );
}

function ViewerApp({ viewToken }: { viewToken: string }) {
  const [event, setEvent] = useState<PublicEventDetail | null>(null);
  const [players, setPlayers] = useState<Player[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [matches, setMatches] = useState<Match[]>([]);
  const [rankings, setRankings] = useState<RankingItem[]>([]);
  const [activeTab, setActiveTab] = useState<"schedule" | "groups" | "rankings">("schedule");
  const [activeViewerGroupId, setActiveViewerGroupId] = useState("");
  const [lastUpdated, setLastUpdated] = useState("");
  const [error, setError] = useState("");
  const [retryTick, setRetryTick] = useState(0);
  const [isRetrying, setIsRetrying] = useState(false);

  useEffect(() => {
    let active = true;

    async function loadViewerEvent() {
      try {
        const response = await getViewerEvent(viewToken);

        if (!active) {
          return;
        }

        setEvent(response.event);
        setPlayers(response.players);
        setGroups(response.groups);
        setMatches(response.matches);
        setRankings(response.rankings);
        setLastUpdated(new Date().toLocaleTimeString());
        setError("");
      } catch {
        if (!active) {
          return;
        }

        setError("暂时无法加载最新比赛信息，请检查链接或稍后重试。");
      } finally {
        if (active) {
          setIsRetrying(false);
        }
      }
    }

    void loadViewerEvent();
    const intervalId = window.setInterval(loadViewerEvent, 5000);

    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [retryTick, viewToken]);

  function handleViewerRetry() {
    setError("");
    setIsRetrying(true);
    setRetryTick((current) => current + 1);
  }

  return (
    <main className="viewer-shell">
      <section className="viewer-header">
        <div>
          <p className="eyebrow">只读查看端</p>
          <h1>{event?.name ?? "网球课堂计分系统"}</h1>
        </div>
        <div className="viewer-status">
          <span className={`status-dot status-dot--${error ? "error" : "ready"}`} />
          <p>{error ? "查看端暂时无法更新" : `自动刷新 · ${lastUpdated || "正在加载"}`}</p>
        </div>
      </section>

      <nav className="viewer-tabs" aria-label="查看端导航">
        <button
          className={activeTab === "schedule" ? "active" : ""}
          onClick={() => setActiveTab("schedule")}
          type="button"
        >
          赛程
        </button>
        <button
          className={activeTab === "groups" ? "active" : ""}
          onClick={() => setActiveTab("groups")}
          type="button"
        >
          分组
        </button>
        <button
          className={activeTab === "rankings" ? "active" : ""}
          onClick={() => setActiveTab("rankings")}
          type="button"
        >
          排名
        </button>
      </nav>

      <section className="viewer-panel">
        {error && (
          <div className="viewer-error-card" role="status">
            <div>
              <p className="meta-label">连接提示</p>
              <strong>{error}</strong>
              {lastUpdated && <span>当前页面仍保留上次更新内容：{lastUpdated}</span>}
            </div>
            <button disabled={isRetrying} onClick={handleViewerRetry} type="button">
              {isRetrying ? "正在重试" : "重新加载"}
            </button>
          </div>
        )}
        {activeTab === "schedule" && (
          <ScheduleList
            activeGroupId={activeViewerGroupId}
            groups={groups}
            isBusy={false}
            matches={matches}
            onActiveGroupChange={setActiveViewerGroupId}
            players={players}
            singleGroupView
          />
        )}
        {activeTab === "groups" && (
          <ReadonlyGroups
            activeGroupId={activeViewerGroupId}
            groups={groups}
            onActiveGroupChange={setActiveViewerGroupId}
            players={players}
            singleGroupView
          />
        )}
        {activeTab === "rankings" && (
          <RankingTable
            activeGroupId={activeViewerGroupId}
            groups={groups}
            onActiveGroupChange={setActiveViewerGroupId}
            players={players}
            rankings={rankings}
            singleGroupView
          />
        )}
      </section>
    </main>
  );
}

function LeaderScoreApp({ eventId }: { eventId: string }) {
  const storageKey = `${leaderScoreSessionPrefix}-${eventId}`;
  const showTeacherBackLink = new URLSearchParams(window.location.search).get("from") === "teacher";
  const [event, setEvent] = useState<PublicEventDetail | null>(null);
  const [player, setPlayer] = useState<Player | null>(null);
  const [group, setGroup] = useState<Group | null>(null);
  const [players, setPlayers] = useState<Player[]>([]);
  const [matches, setMatches] = useState<Match[]>([]);
  const [rankings, setRankings] = useState<RankingItem[]>([]);
  const [settings, setSettings] = useState<LeaderScoreSettingsResponse | null>(null);
  const [token, setToken] = useState(() => sessionStorage.getItem(storageKey) ?? "");
  const [studentNo, setStudentNo] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [messageTone, setMessageTone] = useState<MessageTone>("info");
  const [isBusy, setIsBusy] = useState(false);
  const [lastUpdated, setLastUpdated] = useState("");

  function showLeaderMessage(text: string, tone: MessageTone = "info") {
    setMessage(text);
    setMessageTone(tone);
  }

  function applySession(response: LeaderScoreSessionResponse) {
    setToken(response.token);
    sessionStorage.setItem(storageKey, response.token);
    setEvent(response.event);
    setPlayer(response.player);
    setGroup(response.group);
    setPlayers(response.players);
    setMatches(response.matches);
    setRankings(response.rankings);
    setSettings(response.settings);
    setLastUpdated(new Date().toLocaleTimeString());
  }

  async function refreshSession(currentToken = token, silent = false) {
    if (!currentToken) {
      return;
    }

    try {
      const response = await getLeaderScoreSession(currentToken);
      applySession(response);
      if (!silent) {
        showLeaderMessage("已刷新本组赛程。", "success");
      }
    } catch (error) {
      sessionStorage.removeItem(storageKey);
      setToken("");
      if (!silent) {
        showLeaderMessage(getErrorMessage(error, "组长登录已失效，请重新登录"), "error");
      }
    }
  }

  useEffect(() => {
    let active = true;

    async function loadInitialState() {
      try {
        const { event: loadedEvent, settings: loadedSettings } = await getLeaderScorePublicStatus(eventId);

        if (!active) {
          return;
        }

        setEvent(loadedEvent);
        setSettings(loadedSettings);
      } catch (error) {
        if (active) {
          showLeaderMessage(getErrorMessage(error, "加载赛事失败"), "error");
        }
      }
    }

    void loadInitialState();

    return () => {
      active = false;
    };
  }, [eventId]);

  useEffect(() => {
    if (!token) {
      return;
    }

    void refreshSession(token, true);
    const intervalId = window.setInterval(() => void refreshSession(token, true), 5000);

    return () => window.clearInterval(intervalId);
  }, [token]);

  async function handleLeaderLogin(submitEvent: FormEvent<HTMLFormElement>) {
    submitEvent.preventDefault();
    setIsBusy(true);
    setMessage("");

    try {
      const response = await loginLeaderScore(eventId, {
        studentNo,
        password
      });
      applySession(response);
      setPassword("");
      showLeaderMessage("登录成功，可以录入本组比分。", "success");
    } catch (error) {
      showLeaderMessage(getErrorMessage(error, "登录失败"), "error");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleLeaderSaveScore(matchId: string, scoreA: number, scoreB: number) {
    if (!token) {
      showLeaderMessage("请先登录组长录分入口。", "warning");
      return;
    }

    setIsBusy(true);
    setMessage("");

    try {
      const response = await saveLeaderScore(token, matchId, { scoreA, scoreB });
      setMatches((current) =>
        current.map((match) => (match.id === response.match.id ? response.match : match))
      );
      await refreshSession(token, true);
      showLeaderMessage("比分保存成功。", "success");
    } catch (error) {
      showLeaderMessage(`保存失败：${getErrorMessage(error, "未知原因")}`, "error");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleLeaderClearScore(matchId: string) {
    if (!token) {
      showLeaderMessage("请先登录组长录分入口。", "warning");
      return;
    }

    const match = matches.find((item) => item.id === matchId);
    const matchLabel = match
      ? `${formatCourtSequence(match)} ${formatMatchSidePlayers(match, "A", players)} vs ${formatMatchSidePlayers(match, "B", players)}`
      : "这场比赛";

    if (!window.confirm(`确定清空 ${matchLabel} 的比分吗？`)) {
      return;
    }

    setIsBusy(true);
    setMessage("");

    try {
      const response = await clearLeaderScore(token, matchId);
      setMatches((current) =>
        current.map((match) => (match.id === response.match.id ? response.match : match))
      );
      await refreshSession(token, true);
      showLeaderMessage("比分清空成功。", "success");
    } catch (error) {
      showLeaderMessage(`清空失败：${getErrorMessage(error, "未知原因")}`, "error");
    } finally {
      setIsBusy(false);
    }
  }

  function handleLeaderLogout() {
    sessionStorage.removeItem(storageKey);
    setToken("");
    setPlayer(null);
    setGroup(null);
    setPlayers([]);
    setMatches([]);
    setRankings([]);
    showLeaderMessage("已退出组长录分。", "success");
  }

  const viewerUrl = event ? `/view/${event.viewToken}` : "/";
  const teacherUrl = `/?eventId=${eventId}`;
  const isLoggedIn = Boolean(token && player && group);
  const canEditScores = settings?.status === "active";
  const pendingLeaderMatches = matches.filter((match) => match.status !== "completed");
  const completedLeaderMatches = matches.filter((match) => match.status === "completed");

  return (
    <main className="viewer-shell leader-shell">
      <section className="viewer-header leader-header">
        <div>
          {showTeacherBackLink && (
            <a className="leader-back-link" href={teacherUrl}>
              返回管理端
            </a>
          )}
          <p className="eyebrow">组长录分端</p>
          <h1>{event?.name ?? "网球课堂计分系统"}</h1>
        </div>
        <div className="viewer-status">
          <span className={`status-dot status-dot--${messageTone === "error" ? "error" : "ready"}`} />
          <p>{lastUpdated ? `自动刷新 · ${lastUpdated}` : "输入学号和课堂口令"}</p>
        </div>
      </section>

      {message && <p className={`message-line global-message message-line--${messageTone}`}>{message}</p>}

      {!isLoggedIn ? (
        <section className="leader-login-panel">
          <div>
            <p className="meta-label">录分权限</p>
            <h2>{formatLeaderScoreStatus(settings)}</h2>
            <p>{formatLeaderScoreExpiry(settings?.expiresAt ?? null)}</p>
          </div>

          <form className="leader-login-form" onSubmit={handleLeaderLogin}>
            <label>
              组长学号
              <input
                autoComplete="username"
                onChange={(eventChange) => setStudentNo(eventChange.target.value)}
                placeholder="输入自己的学号"
                value={studentNo}
              />
            </label>
            <label>
              课堂口令
              <PasswordField
                aria-label="课堂口令"
                autoComplete="current-password"
                onChange={(eventChange) => setPassword(eventChange.target.value)}
                placeholder="老师公布的统一口令"
                value={password}
              />
            </label>
            <button disabled={isBusy || !studentNo.trim() || !password.trim()} type="submit">
              进入本组录分
            </button>
          </form>

          <a className="leader-viewer-link" href={viewerUrl}>
            只查看赛程和排名
          </a>
        </section>
      ) : (
        <section className="leader-score-workspace">
          <div className="leader-score-summary">
            <div>
              <p className="meta-label">当前小组</p>
              <h2>{group!.name || "未命名小组"}</h2>
              <p>
                组长：{player!.name} · {matches.filter((match) => match.status === "completed").length}/
                {matches.length} 场已录入
              </p>
            </div>
            <div className="leader-score-summary-actions">
              <span className={`leader-score-pill leader-score-pill--${settings?.status ?? "disabled"}`}>
                {formatLeaderScoreStatus(settings)}
              </span>
              <button className="ghost-button" onClick={handleLeaderLogout} type="button">
                退出
              </button>
            </div>
          </div>

          {!canEditScores && (
            <p className="message-line message-line--warning">
              当前口令不可保存比分：{formatLeaderScoreStatus(settings)}。你仍然可以查看本组赛程。
            </p>
          )}

          <section className="leader-score-task-card leader-score-task-card--pending">
            <div className="leader-score-task-header">
              <div>
                <p className="meta-label">待录比分</p>
                <h3>{pendingLeaderMatches.length} 场</h3>
              </div>
              <span>优先处理</span>
            </div>
            {pendingLeaderMatches.length === 0 ? (
              <div className="empty-state">本组暂无待录比分。</div>
            ) : (
              <ScheduleList
                groups={[group!]}
                isBusy={isBusy || !canEditScores}
                matches={pendingLeaderMatches}
                onClearScore={handleLeaderClearScore}
                onSaveScore={handleLeaderSaveScore}
                players={players}
              />
            )}
          </section>

          <section className="leader-score-task-card">
            <div className="leader-score-task-header">
              <div>
                <p className="meta-label">已录比分</p>
                <h3>{completedLeaderMatches.length} 场</h3>
              </div>
              <span>可复核修改</span>
            </div>
            {completedLeaderMatches.length === 0 ? (
              <div className="empty-state">录入完成后会出现在这里。</div>
            ) : (
              <ScheduleList
                groups={[group!]}
                isBusy={isBusy || !canEditScores}
                matches={completedLeaderMatches}
                onClearScore={handleLeaderClearScore}
                onSaveScore={handleLeaderSaveScore}
                players={players}
              />
            )}
          </section>

          <RankingTable groups={[group!]} players={players} rankings={rankings} />
        </section>
      )}
    </main>
  );
}

function ReadonlyGroups({
  activeGroupId,
  groups,
  onActiveGroupChange,
  singleGroupView = false,
  players
}: {
  activeGroupId?: string;
  groups: Group[];
  onActiveGroupChange?: (groupId: string) => void;
  players: Player[];
  singleGroupView?: boolean;
}) {
  const groupIds = groups.map((group) => group.id).join("|");
  const [activeReadonlyGroupId, setActiveReadonlyGroupId] = useState("");
  const showReadonlyGroupJump = groups.length > 1;
  const controlledGroupId = activeGroupId && groups.some((group) => group.id === activeGroupId)
    ? activeGroupId
    : "";
  const currentReadonlyGroupId = controlledGroupId || activeReadonlyGroupId || groups[0]?.id || "";

  useEffect(() => {
    if (groups.length === 0) {
      setActiveReadonlyGroupId("");
      return;
    }

    const fallbackGroupId = groups[0]?.id ?? "";

    if (activeGroupId && !groups.some((group) => group.id === activeGroupId)) {
      onActiveGroupChange?.(fallbackGroupId);
      return;
    }

    if (!activeGroupId && !groups.some((group) => group.id === activeReadonlyGroupId)) {
      setActiveReadonlyGroupId(fallbackGroupId);
    }
  }, [activeGroupId, activeReadonlyGroupId, groupIds, onActiveGroupChange]);

  if (groups.length === 0) {
    return <div className="empty-state">还没有分组。</div>;
  }

  return (
    <div className={`group-grid readonly-group-grid ${singleGroupView ? "readonly-group-grid--paged" : ""}`}>
      {showReadonlyGroupJump && (
        <div className="readonly-group-jump-bar" aria-label="定位到小组">
          <span>{singleGroupView ? "小组成员" : "定位到"}</span>
          {groups.map((group, index) => (
            <button
              className={`ghost-button ${currentReadonlyGroupId === group.id ? "active" : ""}`}
              key={group.id}
              onClick={() => {
                onActiveGroupChange?.(group.id);
                setActiveReadonlyGroupId(group.id);

                if (!singleGroupView) {
                  scrollToReadonlyGroup(group.id);
                }
              }}
              type="button"
            >
              {formatGroupLabel(group, index)}
            </button>
          ))}
        </div>
      )}

      {groups.map((group, index) => (
        <article
          className="group-card"
          data-active={currentReadonlyGroupId === group.id}
          id={getReadonlyGroupElementId(group.id)}
          key={group.id}
        >
          <div className="group-card-header">
            <div>
              <p className="meta-label">{formatGroupLabel(group, index)}</p>
              <strong>{group.name}</strong>
            </div>
            <span>{group.playerIds.length} 人</span>
          </div>

          <div className="group-members">
            {group.playerIds.map((playerId) => {
              const player = players.find((item) => item.id === playerId);
              const isSeed = Boolean(player?.isSeed);
              const isLeader = group.leaderPlayerId === playerId;

              return player ? (
                <div className="member-chip" key={player.id}>
                  <span>{player.name}</span>
                  {(isSeed || isLeader) && (
                    <span className="member-status-badges">
                      {isSeed && <span className="member-seed-badge">种子</span>}
                      {isLeader && <span className="member-leader-badge">组长</span>}
                    </span>
                  )}
                </div>
              ) : null;
            })}
          </div>
        </article>
      ))}
    </div>
  );
}

type EventLibraryEntry = {
  id: string;
  title: string;
  events: EventListItem[];
  primaryEvent: EventListItem;
  updatedAt: string;
  isTwoTerm: boolean;
};

type EventLibraryArchiveGroup = {
  yearLabel: string;
  entries: EventLibraryEntry[];
};

function HistoryOverviewCard({
  currentEventId,
  events,
  selectedCount
}: {
  currentEventId: string;
  events: EventListItem[];
  selectedCount: number;
}) {
  const entries = buildEventLibraryEntries(events, currentEventId);
  const allEventItems = entries.flatMap((entry) => entry.events);
  const completedCount = allEventItems.filter((eventItem) => eventItem.status === "completed").length;
  const twoTermCount = entries.filter((entry) => entry.isTwoTerm).length;
  const totalMatches = allEventItems.reduce((sum, eventItem) => sum + eventItem.matchCount, 0);
  const completedMatches = allEventItems.reduce(
    (sum, eventItem) => sum + eventItem.completedMatchCount,
    0
  );
  const latestEntry = entries[0];
  const historyStats = [
    { label: "赛事档案", value: entries.length },
    { label: "上下学期", value: twoTermCount },
    { label: "已完成", value: completedCount },
    { label: "已选中", value: selectedCount }
  ];
  const progressPercent = totalMatches > 0 ? Math.round((completedMatches / totalMatches) * 100) : 0;

  return (
    <section className="history-overview-card" aria-label="历史赛事概览">
      <div className="history-overview-main">
        <div className="history-overview-archive" aria-hidden="true">
          <span />
        </div>
        <div>
          <p className="meta-label">赛事档案</p>
          <h3>{latestEntry?.title ?? "还没有历史赛事"}</h3>
          <span>
            {latestEntry
              ? `最近更新于 ${formatDateTimeLabel(latestEntry.updatedAt)}`
              : "创建赛事后会自动保留在这里"}
          </span>
        </div>
      </div>

      <div className="history-overview-stats">
        {historyStats.map((stat) => (
          <article key={stat.label}>
            <span>{stat.label}</span>
            <strong>{stat.value}</strong>
          </article>
        ))}
      </div>

      <div className="history-overview-progress">
        <p className="meta-label">历史赛程完成度</p>
        <strong>{progressPercent}%</strong>
        <span>
          {completedMatches}/{totalMatches} 场已录入
        </span>
        <div className="history-progress-meter" aria-hidden="true">
          <span style={{ width: `${progressPercent}%` }} />
        </div>
      </div>
    </section>
  );
}

function buildEventLibraryEntries(
  events: EventListItem[],
  currentEventId: string
): EventLibraryEntry[] {
  const seriesGroups = new Map<string, EventListItem[]>();
  const singleEntries: EventLibraryEntry[] = [];

  events.forEach((eventItem) => {
    if (eventItem.seasonMode !== "two_term") {
      singleEntries.push({
        id: eventItem.id,
        title: eventItem.name,
        events: [eventItem],
        primaryEvent: eventItem,
        updatedAt: eventItem.updatedAt,
        isTwoTerm: false
      });
      return;
    }

    const seriesId = eventItem.seriesId || eventItem.id;
    seriesGroups.set(seriesId, [...(seriesGroups.get(seriesId) ?? []), eventItem]);
  });

  const seasonEntries = [...seriesGroups.entries()].map<EventLibraryEntry>(([seriesId, items]) => {
    const sortedItems = items.slice().sort(sortSeasonEvents);
    const primaryEvent = choosePrimarySeasonEvent(sortedItems, currentEventId);

    return {
      id: `series-${seriesId}`,
      title: getSeasonBaseName(primaryEvent.name),
      events: sortedItems,
      primaryEvent,
      updatedAt:
        sortedItems.map((item) => item.updatedAt).sort((left, right) => right.localeCompare(left))[0] ??
        primaryEvent.updatedAt,
      isTwoTerm: true
    };
  });

  return [...singleEntries, ...seasonEntries].sort((left, right) =>
    right.updatedAt.localeCompare(left.updatedAt)
  );
}

function getEventArchiveYear(updatedAt: string): string {
  const updatedDate = new Date(updatedAt);

  if (Number.isNaN(updatedDate.getTime())) {
    return "未知年份";
  }

  return `${updatedDate.getFullYear()} 年`;
}

function groupEventLibraryEntriesByYear(
  entries: EventLibraryEntry[]
): EventLibraryArchiveGroup[] {
  const archiveGroups = new Map<string, EventLibraryEntry[]>();

  entries.forEach((entry) => {
    const yearLabel = getEventArchiveYear(entry.updatedAt);
    archiveGroups.set(yearLabel, [...(archiveGroups.get(yearLabel) ?? []), entry]);
  });

  return [...archiveGroups.entries()].map(([yearLabel, groupEntries]) => ({
    yearLabel,
    entries: groupEntries
  }));
}

function choosePrimarySeasonEvent(events: EventListItem[], currentEventId: string): EventListItem {
  const primaryEvent =
    events.find((eventItem) => eventItem.id === currentEventId) ??
    events.find((eventItem) => eventItem.status !== "completed") ??
    events.find((eventItem) => eventItem.seasonTerm === "first_half") ??
    events[0];

  if (!primaryEvent) {
    throw new Error("Missing season event");
  }

  return primaryEvent;
}

function EventLibrary({
  currentEventId,
  events,
  isBusy,
  isLoading,
  onBackupAll,
  onDelete,
  onDeleteSelected,
  onExport,
  onOpen,
  onSelect,
  onSelectAll,
  onSearchChange,
  selectedEventIds,
  search
}: {
  currentEventId: string;
  events: EventListItem[];
  isBusy: boolean;
  isLoading: boolean;
  onBackupAll: () => void;
  onDelete: (eventItem: EventListItem) => void;
  onDeleteSelected: () => void;
  onExport: (format: ExportFormat, eventId: string) => void;
  onOpen: (eventId: string) => void;
  onSelect: (eventId: string, selected: boolean) => void;
  onSelectAll: (selected: boolean) => void;
  onSearchChange: (value: string) => void;
  selectedEventIds: string[];
  search: string;
}) {
  const selectAllCheckboxRef = useRef<HTMLInputElement | null>(null);
  const eventEntries = useMemo(() => buildEventLibraryEntries(events, currentEventId), [
    currentEventId,
    events
  ]);
  const eventArchiveGroups = useMemo(
    () => groupEventLibraryEntriesByYear(eventEntries),
    [eventEntries]
  );
  const selectedCount = eventEntries.filter((entry) =>
    entry.events.some((eventItem) => selectedEventIds.includes(eventItem.id))
  ).length;
  const allSelected =
    eventEntries.length > 0 &&
    eventEntries.every((entry) =>
      entry.events.some((eventItem) => selectedEventIds.includes(eventItem.id))
    );

  useEffect(() => {
    if (selectAllCheckboxRef.current) {
      selectAllCheckboxRef.current.indeterminate = selectedCount > 0 && !allSelected;
    }
  }, [allSelected, selectedCount]);

  const renderEventEntry = (entry: EventLibraryEntry) => {
    const isCurrent = entry.events.some((eventItem) => eventItem.id === currentEventId);
    const isSelected = entry.events.some((eventItem) => selectedEventIds.includes(eventItem.id));

    return (
      <article
        className={`event-history-row ${isCurrent ? "event-history-row--active" : ""}`}
        key={entry.id}
      >
        <div className="event-history-topline">
          <label className="event-select-checkbox" title={`选择赛事 ${entry.title}`}>
            <input
              checked={isSelected}
              disabled={isBusy}
              onChange={(eventChange) =>
                entry.events.forEach((eventItem) =>
                  onSelect(eventItem.id, eventChange.target.checked)
                )
              }
              type="checkbox"
            />
          </label>

          <div className="event-history-main">
            <div className="event-history-titleline">
              <strong title={entry.title}>{entry.title}</strong>
              <span>
                {isCurrent
                  ? "当前打开"
                  : entry.isTwoTerm
                    ? "上下学期"
                    : formatEventStatus(entry.primaryEvent.status)}
              </span>
            </div>
            {entry.isTwoTerm ? (
              <div className="event-season-summary">
                {entry.events.map((eventItem) => (
                  <span key={eventItem.id}>
                    {formatEventSeasonTerm(eventItem.seasonTerm)} ·{" "}
                    {formatEventMatchType(eventItem.matchType)} · {formatEventStatus(eventItem.status)} ·{" "}
                    {eventItem.playerCount} 人 · {eventItem.completedMatchCount}/
                    {eventItem.matchCount} 场
                  </span>
                ))}
              </div>
            ) : (
              <p>
                {formatEventMatchType(entry.primaryEvent.matchType)} · {entry.primaryEvent.playerCount} 人 ·{" "}
                {entry.primaryEvent.groupCount} 组 · {entry.primaryEvent.completedMatchCount}/
                {entry.primaryEvent.matchCount} 场
              </p>
            )}
          </div>

          <div className="event-open-actions">
            {entry.isTwoTerm ? (
              entry.events.map((eventItem) => (
                <button
                  className={eventItem.id === currentEventId ? "active" : ""}
                  disabled={isBusy}
                  key={eventItem.id}
                  onClick={() => onOpen(eventItem.id)}
                  type="button"
                >
                  {eventItem.seasonTerm === "first_half" ? "上半" : "下半"}
                </button>
              ))
            ) : (
              <button disabled={isBusy} onClick={() => onOpen(entry.primaryEvent.id)} type="button">
                打开
              </button>
            )}
          </div>
        </div>

        <div className="event-history-tools">
          <small>更新于 {formatDateTimeLabel(entry.updatedAt)}</small>
          <div className="event-history-actions">
            <ExportActions
              compact
              disabled={isBusy}
              onExport={(format) => onExport(format, entry.primaryEvent.id)}
            />
            <button
              className="danger-button"
              disabled={isBusy}
              onClick={() => onDelete(entry.primaryEvent)}
              type="button"
            >
              删除
            </button>
          </div>
        </div>
      </article>
    );
  };

  return (
    <section className="event-library-card" aria-label="历史赛事">
      <div className="event-library-header">
        <div>
          <p className="meta-label">历史赛事</p>
          <strong>{eventEntries.length} 个赛事</strong>
        </div>
        {isLoading && <span>搜索中...</span>}
      </div>

      <label className="event-search">
        搜索赛事
        <input
          onChange={(eventChange) => onSearchChange(eventChange.target.value)}
          placeholder="输入赛事名称或编号"
          value={search}
        />
      </label>

      <div className="event-bulk-toolbar">
        <label className="event-select-all">
          <input
            ref={selectAllCheckboxRef}
            checked={allSelected}
            disabled={eventEntries.length === 0 || isBusy}
            onChange={(eventChange) => onSelectAll(eventChange.target.checked)}
            type="checkbox"
          />
          全选当前列表
        </label>
        <span className="event-selection-count">已选 {selectedCount} 个</span>
        <button
          className="danger-button"
          disabled={selectedCount === 0 || isBusy}
          onClick={onDeleteSelected}
          type="button"
        >
          批量删除
        </button>
        <button
          className="ghost-button event-backup-button"
          disabled={isBusy || isLoading}
          onClick={onBackupAll}
          type="button"
        >
          备份全部赛事
        </button>
      </div>

      <div className="event-history-list event-history-timeline">
        {eventEntries.length === 0 ? (
          <div className="event-history-empty">
            {search.trim() ? "没有找到匹配赛事。" : "创建赛事后会保存在这里。"}
          </div>
        ) : (
          eventArchiveGroups.map((group) => (
            <section className="event-history-year-group" key={group.yearLabel}>
              <div className="event-history-year-marker">
                <span>{group.yearLabel}</span>
                <small>{group.entries.length} 个赛事</small>
              </div>
              <div className="event-history-year-list">
                {group.entries.map((entry) => renderEventEntry(entry))}
              </div>
            </section>
          ))
        )}
      </div>
    </section>
  );
}

function DataSafetyPanel({
  backups,
  disabled,
  hasCurrentEvent,
  isLoading,
  logs,
  logScope,
  onCreateBackup,
  onRefresh,
  onRestore,
  onScopeChange
}: {
  backups: BackupListItem[];
  disabled: boolean;
  hasCurrentEvent: boolean;
  isLoading: boolean;
  logs: OperationLogEntry[];
  logScope: "event" | "all";
  onCreateBackup: () => void;
  onRefresh: () => void;
  onRestore: (backup: BackupListItem) => void;
  onScopeChange: (scope: "event" | "all") => void;
}) {
  const visibleBackups = backups.slice(0, 3);
  const visibleLogs = logs.slice(0, 6);

  return (
    <section className="data-safety-card" aria-label="数据备份与操作记录">
      <div className="event-library-header">
        <div>
          <p className="meta-label">数据安全</p>
          <strong>备份与操作记录</strong>
        </div>
        {isLoading && <span>刷新中...</span>}
      </div>

      <div className="data-safety-actions">
        <button disabled={disabled || isLoading} onClick={onCreateBackup} type="button">
          服务器备份
        </button>
        <button className="ghost-button" disabled={disabled || isLoading} onClick={onRefresh} type="button">
          刷新
        </button>
      </div>

      <div className="data-safety-section">
        <div className="data-safety-section-title">
          <strong>最近备份</strong>
          <span>{backups.length} 份</span>
        </div>
        {visibleBackups.length === 0 ? (
          <p className="data-safety-empty">还没有服务器备份。</p>
        ) : (
          <div className="backup-list">
            {visibleBackups.map((backup) => (
              <article className="backup-row" key={backup.id}>
                <div>
                  <strong>{formatDateTimeLabel(backup.createdAt)}</strong>
                  <span>{backup.reason}</span>
                  <small>
                    {backup.eventCount} 个赛事 · {formatFileSize(backup.sizeBytes)}
                  </small>
                </div>
                <button
                  className="ghost-button"
                  disabled={disabled || isLoading}
                  onClick={() => onRestore(backup)}
                  type="button"
                >
                  恢复
                </button>
              </article>
            ))}
          </div>
        )}
      </div>

      <div className="data-safety-section">
        <div className="data-safety-section-title">
          <strong>最近操作</strong>
          <div className="scope-toggle" aria-label="操作记录范围">
            <button
              className={logScope === "event" ? "active" : ""}
              disabled={!hasCurrentEvent}
              onClick={() => onScopeChange("event")}
              type="button"
            >
              当前赛事
            </button>
            <button
              className={logScope === "all" ? "active" : ""}
              onClick={() => onScopeChange("all")}
              type="button"
            >
              全部
            </button>
          </div>
        </div>
        {visibleLogs.length === 0 ? (
          <p className="data-safety-empty">暂无操作记录。</p>
        ) : (
          <div className="operation-log-list">
            {visibleLogs.map((log) => (
              <article className="operation-log-row" key={log.id}>
                <strong>{log.summary}</strong>
                <span>
                  {formatDateTimeLabel(log.createdAt)} · {log.actor.name}
                </span>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function ExportActions({
  compact = false,
  disabled,
  onExport
}: {
  compact?: boolean;
  disabled: boolean;
  onExport: (format: ExportFormat) => void;
}) {
  return (
    <div className={`export-actions ${compact ? "export-actions--compact" : ""}`}>
      <button disabled={disabled} onClick={() => onExport("json")} type="button">
        JSON
      </button>
      <button className="ghost-button" disabled={disabled} onClick={() => onExport("xlsx")} type="button">
        Excel
      </button>
      <button className="ghost-button" disabled={disabled} onClick={() => onExport("docx")} type="button">
        Word
      </button>
    </div>
  );
}

function ScoreFocusPanel({
  event,
  groups,
  isBusy,
  matches,
  onClearScore,
  onSaveScore,
  players
}: {
  event: EventDetail | null;
  groups: Group[];
  isBusy: boolean;
  matches: Match[];
  onClearScore?: (matchId: string) => void;
  onSaveScore: (matchId: string, scoreA: number, scoreB: number) => void;
  players: Player[];
}) {
  const groupSchedules = groupMatchesByGroup(groups, matches).filter((schedule) => schedule.matches.length > 0);
  const scheduleGroupIds = groupSchedules.map((schedule) => schedule.group.id).join("|");
  const [mode, setMode] = useState<"pending" | "completed">("pending");
  const [activeGroupId, setActiveGroupId] = useState("");
  const [activeMatchId, setActiveMatchId] = useState("");
  const currentGroupId = activeGroupId || groupSchedules[0]?.group.id || "";
  const currentSchedule = groupSchedules.find((schedule) => schedule.group.id === currentGroupId) ?? groupSchedules[0];
  const currentGroupMatches = currentSchedule?.matches ?? [];
  const currentFilteredMatches = currentGroupMatches.filter((match) =>
    mode === "pending" ? match.status !== "completed" : match.status === "completed"
  );
  const fallbackMatches = mode === "pending"
    ? matches.filter((match) => match.status !== "completed").sort(sortScheduleMatches)
    : matches.filter((match) => match.status === "completed").sort(sortScheduleMatches);
  const focusMatch =
    currentFilteredMatches.find((match) => match.id === activeMatchId) ??
    currentFilteredMatches[0] ??
    fallbackMatches[0];
  const focusSchedule = focusMatch
    ? groupSchedules.find((schedule) => schedule.group.id === focusMatch.groupId)
    : currentSchedule;
  const focusGroupIndex = focusSchedule
    ? groupSchedules.findIndex((schedule) => schedule.group.id === focusSchedule.group.id)
    : -1;
  const focusGroupLabel = focusSchedule
    ? formatGroupLabel(focusSchedule.group, Math.max(focusGroupIndex, 0))
    : "未分组";
  const pendingCount = matches.filter((match) => match.status !== "completed").length;
  const completedCount = matches.filter((match) => match.status === "completed").length;
  const groupCompletedCount = currentGroupMatches.filter((match) => match.status === "completed").length;
  const groupProgressPercent =
    currentGroupMatches.length > 0 ? Math.round((groupCompletedCount / currentGroupMatches.length) * 100) : 0;
  const matchList = currentFilteredMatches.length > 0 ? currentFilteredMatches : currentGroupMatches;

  useEffect(() => {
    if (groupSchedules.length === 0) {
      setActiveGroupId("");
      return;
    }

    if (!groupSchedules.some((schedule) => schedule.group.id === activeGroupId)) {
      setActiveGroupId(groupSchedules[0]?.group.id ?? "");
    }
  }, [activeGroupId, scheduleGroupIds]);

  useEffect(() => {
    if (!focusMatch) {
      setActiveMatchId("");
      return;
    }

    if (focusMatch.id !== activeMatchId) {
      setActiveMatchId(focusMatch.id);
    }
  }, [activeMatchId, focusMatch]);

  if (matches.length === 0) {
    return null;
  }

  return (
    <section className="score-focus-panel" aria-label="当前比赛录分">
      <div className="score-focus-top">
        <div>
          <p className="meta-label">录比分</p>
          <h3>当前比赛</h3>
          <span>
            {event ? formatEventMatchType(event.matchType) : "网球"} · {pendingCount} 场待录 ·{" "}
            {completedCount} 场已完成
          </span>
        </div>
        <div className="score-focus-tabs" aria-label="比分筛选">
          <button
            className={mode === "pending" ? "active" : ""}
            onClick={() => setMode("pending")}
            type="button"
          >
            待录入
          </button>
          <button
            className={mode === "completed" ? "active" : ""}
            onClick={() => setMode("completed")}
            type="button"
          >
            已完成
          </button>
        </div>
      </div>

      {groupSchedules.length > 1 && (
        <div className="score-focus-groups" aria-label="选择小组">
          {groupSchedules.map((schedule, index) => {
            const done = schedule.matches.filter((match) => match.status === "completed").length;
            return (
              <button
                className={`ghost-button ${currentGroupId === schedule.group.id ? "active" : ""}`}
                key={schedule.group.id}
                onClick={() => {
                  setActiveGroupId(schedule.group.id);
                  setActiveMatchId("");
                }}
                type="button"
              >
                <strong>{formatGroupLabel(schedule.group, index)}</strong>
                <span>
                  {done}/{schedule.matches.length}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div className="score-focus-layout">
        <article className="score-focus-card">
          {focusMatch ? (
            <>
              <div className="score-focus-meta">
                <span>{focusGroupLabel}</span>
                <span>{formatCourtSequence(focusMatch)}</span>
                <span>第 {focusMatch.roundNo} 轮</span>
                <strong>{focusMatch.status === "completed" ? "已提交" : "待录分"}</strong>
              </div>
              <div className="score-focus-vs">
                <div className="score-player-card">
                  <span>A 方</span>
                  <strong>{formatMatchSidePlayers(focusMatch, "A", players)}</strong>
                </div>
                <div className="score-focus-score" aria-label="当前比分">
                  <span>抢七比分</span>
                  <strong>
                    {focusMatch.status === "completed" ? focusMatch.scoreA : "-"}
                    <em>:</em>
                    {focusMatch.status === "completed" ? focusMatch.scoreB : "-"}
                  </strong>
                </div>
                <div className="score-player-card score-player-card--right">
                  <span>B 方</span>
                  <strong>{formatMatchSidePlayers(focusMatch, "B", players)}</strong>
                </div>
              </div>
              <FocusScoreEditor
                isBusy={isBusy}
                match={focusMatch}
                onClearScore={onClearScore}
                onSaveScore={onSaveScore}
              />
            </>
          ) : (
            <div className="empty-state">当前筛选下没有比赛。</div>
          )}
        </article>

        <aside className="score-focus-side">
          <div>
            <p className="meta-label">本组进度</p>
            <strong>
              {groupCompletedCount}/{currentGroupMatches.length}
            </strong>
            <span>{currentSchedule ? currentSchedule.group.name : "暂无小组"}</span>
            <div className="score-focus-progress">
              <span style={{ width: `${groupProgressPercent}%` }} />
            </div>
          </div>

          <div className="score-focus-match-list" aria-label="本组比赛">
            {matchList.length === 0 ? (
              <p>当前没有可显示的比赛。</p>
            ) : (
              matchList.slice(0, 8).map((match) => (
                <button
                  className={`score-focus-match-item ${focusMatch?.id === match.id ? "active" : ""}`}
                  key={match.id}
                  onClick={() => setActiveMatchId(match.id)}
                  type="button"
                >
                  <span>
                    第 {match.roundNo} 轮 · {match.sequenceNo ? `第${match.sequenceNo}场` : `${match.courtNo}号场`}
                  </span>
                  <strong>
                    {formatMatchSidePlayers(match, "A", players)} vs {formatMatchSidePlayers(match, "B", players)}
                  </strong>
                  <em>{match.status === "completed" ? `${match.scoreA}:${match.scoreB}` : "未录入"}</em>
                </button>
              ))
            )}
          </div>
        </aside>
      </div>
    </section>
  );
}

function FocusScoreEditor({
  isBusy,
  match,
  onClearScore,
  onSaveScore
}: {
  isBusy: boolean;
  match: Match;
  onClearScore?: (matchId: string) => void;
  onSaveScore: (matchId: string, scoreA: number, scoreB: number) => void;
}) {
  const [scoreA, setScoreA] = useState(match.scoreA?.toString() ?? "");
  const [scoreB, setScoreB] = useState(match.scoreB?.toString() ?? "");

  useEffect(() => {
    setScoreA(match.scoreA?.toString() ?? "");
    setScoreB(match.scoreB?.toString() ?? "");
  }, [match.id, match.scoreA, match.scoreB]);

  const parsedScoreA = Number(scoreA);
  const parsedScoreB = Number(scoreB);
  const canSave =
    scoreA !== "" &&
    scoreB !== "" &&
    Number.isInteger(parsedScoreA) &&
    Number.isInteger(parsedScoreB) &&
    parsedScoreA >= 0 &&
    parsedScoreA <= 7 &&
    parsedScoreB >= 0 &&
    parsedScoreB <= 7 &&
    parsedScoreA !== parsedScoreB;
  const quickScores = [
    [7, 0],
    [7, 1],
    [7, 2],
    [7, 3],
    [7, 4],
    [7, 5],
    [7, 6],
    [6, 7]
  ];

  return (
    <div className="score-focus-editor">
      <div className="score-focus-inputs">
        <label>
          A 方
          <input
            aria-label="A 方比分"
            inputMode="numeric"
            max={7}
            min={0}
            onChange={(eventChange) => setScoreA(eventChange.target.value)}
            placeholder="0"
            type="number"
            value={scoreA}
          />
        </label>
        <span>:</span>
        <label>
          B 方
          <input
            aria-label="B 方比分"
            inputMode="numeric"
            max={7}
            min={0}
            onChange={(eventChange) => setScoreB(eventChange.target.value)}
            placeholder="0"
            type="number"
            value={scoreB}
          />
        </label>
      </div>
      <div className="score-quick-grid" aria-label="快捷比分">
        {quickScores.map(([left, right]) => (
          <button
            className="ghost-button"
            key={`${left}-${right}`}
            onClick={() => {
              setScoreA(String(left));
              setScoreB(String(right));
            }}
            type="button"
          >
            {left}:{right}
          </button>
        ))}
      </div>
      <div className="score-focus-actions">
        <button
          disabled={isBusy || !canSave}
          onClick={() => onSaveScore(match.id, Number(scoreA), Number(scoreB))}
          type="button"
        >
          保存比分
        </button>
        <button
          className="ghost-button"
          disabled={isBusy || match.status !== "completed" || !onClearScore}
          onClick={() => onClearScore?.(match.id)}
          type="button"
        >
          清空比分
        </button>
      </div>
    </div>
  );
}

function ScheduleList({
  activeGroupId,
  groups,
  isBusy,
  matches,
  onActiveGroupChange,
  onClearScore,
  onExportGroupSchedule,
  onSaveScore,
  players,
  singleGroupView = false
}: {
  activeGroupId?: string;
  groups: Group[];
  isBusy: boolean;
  matches: Match[];
  onActiveGroupChange?: (groupId: string) => void;
  onClearScore?: (matchId: string) => void;
  onExportGroupSchedule?: (groupId: string) => void;
  onSaveScore?: (matchId: string, scoreA: number, scoreB: number) => void;
  players: Player[];
  singleGroupView?: boolean;
}) {
  const groupSchedules = groupMatchesByGroup(groups, matches);
  const scheduleGroupIds = groupSchedules.map((schedule) => schedule.group.id).join("|");
  const [activeScheduleGroupId, setActiveScheduleGroupId] = useState("");
  const showScheduleJump = groupSchedules.length > 1;
  const controlledGroupId =
    activeGroupId && groupSchedules.some((schedule) => schedule.group.id === activeGroupId)
      ? activeGroupId
      : "";
  const currentScheduleGroupId = controlledGroupId || activeScheduleGroupId || groupSchedules[0]?.group.id || "";

  useEffect(() => {
    if (groupSchedules.length === 0) {
      setActiveScheduleGroupId("");
      return;
    }

    const fallbackGroupId = groupSchedules[0]?.group.id ?? "";

    if (activeGroupId && !groupSchedules.some((schedule) => schedule.group.id === activeGroupId)) {
      onActiveGroupChange?.(fallbackGroupId);
      return;
    }

    if (!activeGroupId && !groupSchedules.some((schedule) => schedule.group.id === activeScheduleGroupId)) {
      setActiveScheduleGroupId(fallbackGroupId);
    }
  }, [activeGroupId, activeScheduleGroupId, onActiveGroupChange, scheduleGroupIds]);

  if (matches.length === 0) {
    return <div className="empty-state">还没有赛程。保存分组后点击“生成赛程”。</div>;
  }

  return (
    <div className={`schedule-by-group ${singleGroupView ? "schedule-by-group--paged" : ""}`}>
      {showScheduleJump && (
        <div className="schedule-jump-bar" aria-label="定位到小组">
          <span>{singleGroupView ? "小组赛程" : "定位到"}</span>
          {groupSchedules.map((schedule, index) => (
            <button
              className={`ghost-button ${currentScheduleGroupId === schedule.group.id ? "active" : ""}`}
              key={schedule.group.id}
              onClick={() => {
                onActiveGroupChange?.(schedule.group.id);
                setActiveScheduleGroupId(schedule.group.id);

                if (!singleGroupView) {
                  scrollToScheduleGroup(schedule.group.id);
                }
              }}
              type="button"
            >
              {formatGroupLabel(schedule.group, index)}
            </button>
          ))}
        </div>
      )}

      <div className="group-schedule-list">
        {groupSchedules.map((schedule, index) => (
          <GroupSchedule
            isActive={currentScheduleGroupId === schedule.group.id}
            groupIndex={index}
            isBusy={isBusy}
            key={schedule.group.id}
            onClearScore={onClearScore}
            onExportGroupSchedule={onExportGroupSchedule}
            onSaveScore={onSaveScore}
            players={players}
            schedule={schedule}
          />
        ))}
      </div>
    </div>
  );
}

interface GroupScheduleBlock {
  courtNo: number;
  group: Group;
  matches: Match[];
  rounds: Array<[number, Match[]]>;
}

function GroupSchedule({
  groupIndex,
  isActive = true,
  isBusy,
  onClearScore,
  onExportGroupSchedule,
  onSaveScore,
  players,
  schedule
}: {
  groupIndex: number;
  isActive?: boolean;
  isBusy: boolean;
  onClearScore?: (matchId: string) => void;
  onExportGroupSchedule?: (groupId: string) => void;
  onSaveScore?: (matchId: string, scoreA: number, scoreB: number) => void;
  players: Player[];
  schedule: GroupScheduleBlock;
}) {
  const groupLabel = formatGroupLabel(schedule.group, groupIndex);
  const isDoublesLevelGroup = isDoublesLevelGroupName(schedule.group.name);

  return (
    <article className="schedule-group-card" data-active={isActive} id={getScheduleGroupElementId(schedule.group.id)}>
      <div className="schedule-group-header">
        <div>
          <span>{isDoublesLevelGroup ? "双打组别" : groupLabel}</span>
          <strong>{schedule.group.name || "未命名小组"}</strong>
        </div>
        <div className="schedule-group-meta">
          <p>
            {schedule.courtNo} 号场 · {schedule.matches.length} 场
          </p>
          {onExportGroupSchedule && (
            <button
              className="ghost-button"
              disabled={isBusy || schedule.matches.length === 0}
              onClick={() => onExportGroupSchedule(schedule.group.id)}
              type="button"
            >
              导出本组
            </button>
          )}
        </div>
      </div>

      <div className="round-list">
        {schedule.rounds.length === 0 ? (
          <div className="empty-state">该小组还没有赛程。</div>
        ) : (
          schedule.rounds.map(([roundNo, roundMatches]) => (
            <RoundSchedule
              group={schedule.group}
              isBusy={isBusy}
              key={`${schedule.group.id}-${roundNo}`}
              onClearScore={onClearScore}
              onSaveScore={onSaveScore}
              players={players}
              roundMatches={roundMatches}
              roundNo={roundNo}
            />
          ))
        )}
      </div>
    </article>
  );
}

function RoundSchedule({
  group,
  isBusy,
  onClearScore,
  onSaveScore,
  players,
  roundMatches,
  roundNo
}: {
  group: Group;
  isBusy: boolean;
  onClearScore?: (matchId: string) => void;
  onSaveScore?: (matchId: string, scoreA: number, scoreB: number) => void;
  players: Player[];
  roundMatches: Match[];
  roundNo: number;
}) {
  const byeRestItems = getRoundByeRestItems(roundMatches, [group], players);

  return (
    <article className="round-card">
      <div className="round-card-header">
        <strong>第 {roundNo} 轮</strong>
        <span>{roundMatches.length} 场</span>
      </div>

      {byeRestItems.length > 0 && (
        <div className="bye-rest-list">
          {byeRestItems.map((item) => (
            <span key={`${item.groupId}-${item.playerId}`}>{item.playerName} 轮空休息</span>
          ))}
        </div>
      )}

      <div className="match-list">
        {roundMatches.map((match) => {
          return (
            <div className="match-row match-row--grouped" key={match.id}>
              <span>{formatCourtSequence(match)}</span>
              <p>
                {formatMatchSidePlayers(match, "A", players)} vs {formatMatchSidePlayers(match, "B", players)}
              </p>
              {onSaveScore ? (
                <ScoreEditor
                  isBusy={isBusy}
                  match={match}
                  onClearScore={onClearScore}
                  onSaveScore={onSaveScore}
                />
              ) : (
                <MatchScore match={match} />
              )}
            </div>
          );
        })}
      </div>
    </article>
  );
}

function MatchScore({ match }: { match: Match }) {
  if (match.status !== "completed") {
    return <span className="readonly-score">未录入</span>;
  }

  return (
    <strong className="readonly-score">
      {match.scoreA}:{match.scoreB}
    </strong>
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

function formatMatchSidePlayers(match: Match, side: "A" | "B", players: Player[]): string {
  return getMatchSideIds(match, side)
    .map((playerId) => players.find((player) => player.id === playerId)?.name ?? "未知选手")
    .join(" / ");
}

function formatCourtSequence(match: Match): string {
  return match.sequenceNo ? `${match.courtNo}号场 · 第${match.sequenceNo}场` : `场地 ${match.courtNo}`;
}

function ScoreEditor({
  isBusy,
  match,
  onClearScore,
  onSaveScore
}: {
  isBusy: boolean;
  match: Match;
  onClearScore?: (matchId: string) => void;
  onSaveScore: (matchId: string, scoreA: number, scoreB: number) => void;
}) {
  const [scoreA, setScoreA] = useState(match.scoreA?.toString() ?? "");
  const [scoreB, setScoreB] = useState(match.scoreB?.toString() ?? "");

  useEffect(() => {
    setScoreA(match.scoreA?.toString() ?? "");
    setScoreB(match.scoreB?.toString() ?? "");
  }, [match.id, match.scoreA, match.scoreB]);

  const parsedScoreA = Number(scoreA);
  const parsedScoreB = Number(scoreB);
  const canSave =
    scoreA !== "" &&
    scoreB !== "" &&
    Number.isInteger(parsedScoreA) &&
    Number.isInteger(parsedScoreB) &&
    parsedScoreA >= 0 &&
    parsedScoreA <= 7 &&
    parsedScoreB >= 0 &&
    parsedScoreB <= 7 &&
    parsedScoreA !== parsedScoreB;

  return (
    <div className="score-editor">
      <input
        aria-label="左侧选手比分"
        inputMode="numeric"
        max={7}
        min={0}
        step={1}
        onChange={(eventChange) => setScoreA(eventChange.target.value)}
        placeholder="0"
        type="number"
        value={scoreA}
      />
      <span>:</span>
      <input
        aria-label="右侧选手比分"
        inputMode="numeric"
        max={7}
        min={0}
        step={1}
        onChange={(eventChange) => setScoreB(eventChange.target.value)}
        placeholder="0"
        type="number"
        value={scoreB}
      />
      <button
        disabled={isBusy || !canSave}
        onClick={() => onSaveScore(match.id, Number(scoreA), Number(scoreB))}
        type="button"
      >
        保存
      </button>
      <button
        className="ghost-button score-clear-button"
        disabled={isBusy || match.status !== "completed" || !onClearScore}
        onClick={() => onClearScore?.(match.id)}
        type="button"
      >
        清空
      </button>
    </div>
  );
}

function RankingTable({
  activeGroupId,
  groups,
  isBusy,
  onActiveGroupChange,
  onExportGroupResults,
  onSavePlayerFinalScore,
  players,
  rankings,
  singleGroupView = false
}: {
  activeGroupId?: string;
  groups: Group[];
  isBusy?: boolean;
  onActiveGroupChange?: (groupId: string) => void;
  onExportGroupResults?: (groupId: string) => void;
  onSavePlayerFinalScore?: (playerId: string, finalScore: number | null) => void;
  players: Player[];
  rankings: RankingItem[];
  singleGroupView?: boolean;
}) {
  const playerMap = new Map(players.map((player) => [player.id, player]));
  const groupRankingBlocks = groupRankingsByGroup(groups, rankings);
  const rankingGroupIds = groupRankingBlocks.map(({ group }) => group.id).join("|");
  const [activeRankingGroupId, setActiveRankingGroupId] = useState("");
  const showRankingJump = groupRankingBlocks.length > 1;
  const controlledGroupId =
    activeGroupId && groupRankingBlocks.some(({ group }) => group.id === activeGroupId)
      ? activeGroupId
      : "";
  const currentRankingGroupId = controlledGroupId || activeRankingGroupId || groupRankingBlocks[0]?.group.id || "";
  const visibleRankingBlocks = singleGroupView
    ? groupRankingBlocks.filter(({ group }) => group.id === currentRankingGroupId)
    : groupRankingBlocks;

  useEffect(() => {
    if (groupRankingBlocks.length === 0) {
      setActiveRankingGroupId("");
      return;
    }

    const fallbackGroupId = groupRankingBlocks[0]?.group.id ?? "";

    if (activeGroupId && !groupRankingBlocks.some(({ group }) => group.id === activeGroupId)) {
      onActiveGroupChange?.(fallbackGroupId);
      return;
    }

    if (!activeGroupId && !groupRankingBlocks.some(({ group }) => group.id === activeRankingGroupId)) {
      setActiveRankingGroupId(fallbackGroupId);
    }
  }, [activeGroupId, activeRankingGroupId, onActiveGroupChange, rankingGroupIds]);

  if (groups.length === 0) {
    return <div className="empty-state">完成分组后会显示排名。</div>;
  }

  if (rankings.length === 0) {
    return <div className="empty-state">生成赛程后会显示实时排名。</div>;
  }

  return (
    <div className={`ranking-by-group ${singleGroupView ? "ranking-by-group--paged" : ""}`}>
      <details className="ranking-rule-card">
        <summary>排名规则</summary>
        <div>
          <p>单打按个人排名，双打按固定组合排名。</p>
          <p>先比较胜场；只有两个排名单位胜场相同时，优先看两者直接胜负关系。</p>
          <p>三人或三组以上胜场相同时比较净胜分；净胜分也相同则直接并列，并列后跳过对应名次。</p>
        </div>
      </details>
      {showRankingJump && (
        <div className="ranking-jump-bar" aria-label="定位到小组排名">
          <span>{singleGroupView ? "小组排名" : "定位到"}</span>
          {groupRankingBlocks.map(({ group }, index) => (
            <button
              className={`ghost-button ${currentRankingGroupId === group.id ? "active" : ""}`}
              key={group.id}
              onClick={() => {
                onActiveGroupChange?.(group.id);
                setActiveRankingGroupId(group.id);
                if (!singleGroupView) {
                  scrollToRankingGroup(group.id);
                }
              }}
              type="button"
            >
              {formatGroupLabel(group, index)}
            </button>
          ))}
        </div>
      )}

      <div className="ranking-group-list">
        {visibleRankingBlocks.map(({ group, rankings: groupRankings }) => {
          const groupIndex = groupRankingBlocks.findIndex(({ group: item }) => item.id === group.id);

          const groupLabel = formatGroupLabel(group, groupIndex);
          const isDoublesLevelGroup = isDoublesLevelGroupName(group.name);
          const groupUnitLabel = groupRankings.some(isDoublesRanking) ? "组组合" : "人";

          return (
          <article
            className="ranking-group-card"
            data-active={currentRankingGroupId === group.id}
            id={getRankingGroupElementId(group.id)}
            key={group.id}
          >
            <div className="ranking-group-header">
              <div className="ranking-group-title">
                <span>{isDoublesLevelGroup ? "双打组别" : "小组排名"}</span>
                <strong>{groupLabel}</strong>
              </div>
              <div className="ranking-group-meta">
                <p className="ranking-group-count">{groupRankings.length} {groupUnitLabel}</p>
                {onExportGroupResults && (
                  <button
                    className="ghost-button"
                    disabled={isBusy || groupRankings.length === 0}
                    onClick={() => onExportGroupResults(group.id)}
                    type="button"
                  >
                    导出本组成绩
                  </button>
                )}
              </div>
            </div>

            <div className="table-wrap ranking-table-shell">
              <table className="ranking-table">
                <thead>
                  <tr>
                    <th>名次</th>
                    <th>组合 / 姓名</th>
                    <th>课程分数</th>
                    <th>胜</th>
                    <th>负</th>
                    <th>得分</th>
                    <th>失分</th>
                    <th>净胜分</th>
                    <th>备注</th>
                  </tr>
                </thead>
                <tbody>
                  {groupRankings.length === 0 ? (
                    <tr>
                      <td colSpan={9}>该小组暂无排名数据</td>
                    </tr>
                  ) : (
                    groupRankings.map((ranking) => {
                      const rankingPlayers = getRankingPlayers(ranking, playerMap);

                      return (
                        <tr key={`${ranking.groupId}-${ranking.playerId}`}>
                          <td>{ranking.rank}</td>
                          <td>
                            <div className="ranking-competitor">
                              <strong>{formatRankingCompetitorName(rankingPlayers)}</strong>
                              <span>{formatRankingCompetitorMeta(rankingPlayers)}</span>
                            </div>
                          </td>
                          <td>
                            <RankingScoreEditor
                              disabled={isBusy || !onSavePlayerFinalScore}
                              onSave={onSavePlayerFinalScore}
                              players={rankingPlayers}
                              rank={ranking.rank}
                            />
                          </td>
                          <td>{ranking.wins}</td>
                          <td>{ranking.losses}</td>
                          <td>{ranking.pointsFor}</td>
                          <td>{ranking.pointsAgainst}</td>
                          <td>{ranking.pointDiff}</td>
                          <td>{ranking.tieNote}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="ranking-mobile-list" aria-label={`${group.name || "未命名小组"} 的排名`}>
              {groupRankings.length === 0 ? (
                <div className="ranking-mobile-empty">该小组暂无排名数据</div>
              ) : (
                groupRankings.map((ranking) => {
                  const rankingPlayers = getRankingPlayers(ranking, playerMap);

                  return (
                    <article className="ranking-mobile-card" key={`mobile-${ranking.groupId}-${ranking.playerId}`}>
                      <div className="ranking-mobile-head">
                        <span
                          className={`ranking-rank-badge ranking-rank-badge--${
                            ranking.rank <= 3 ? ranking.rank : "default"
                          }`}
                        >
                          <b>{ranking.rank}</b>
                          <small>名</small>
                        </span>
                        <strong>{formatRankingCompetitorName(rankingPlayers)}</strong>
                      </div>
                      <div className="ranking-mobile-meta">
                        <span>{formatRankingCompetitorMeta(rankingPlayers)}</span>
                        <span>
                          {ranking.wins} 胜 / {ranking.losses} 负
                        </span>
                      </div>
                      <div className="ranking-mobile-stats">
                        <span>得 {ranking.pointsFor}</span>
                        <span>失 {ranking.pointsAgainst}</span>
                        <span>净 {ranking.pointDiff}</span>
                      </div>
                      <RankingScoreEditor
                        disabled={isBusy || !onSavePlayerFinalScore}
                        onSave={onSavePlayerFinalScore}
                        players={rankingPlayers}
                        rank={ranking.rank}
                      />
                      {ranking.tieNote && <p className="ranking-mobile-note">{ranking.tieNote}</p>}
                    </article>
                  );
                })
              )}
            </div>
          </article>
          );
        })}
      </div>
    </div>
  );
}

function RankingScoreEditor({
  disabled,
  onSave,
  players,
  rank
}: {
  disabled?: boolean;
  onSave?: (playerId: string, finalScore: number | null) => void;
  players: Player[];
  rank: number;
}) {
  return (
    <div className="ranking-score-editor">
      {players.map((player) => (
        <PlayerFinalScoreInput
          defaultScore={calculateRankScore(rank)}
          disabled={disabled}
          key={player.id}
          onSave={onSave}
          player={player}
        />
      ))}
    </div>
  );
}

function PlayerFinalScoreInput({
  defaultScore,
  disabled,
  onSave,
  player
}: {
  defaultScore: number | "";
  disabled?: boolean;
  onSave?: (playerId: string, finalScore: number | null) => void;
  player: Player;
}) {
  const scoreValue = player.finalScore ?? defaultScore;
  const [draft, setDraft] = useState(scoreValue === "" ? "" : String(scoreValue));

  useEffect(() => {
    const nextValue = player.finalScore ?? defaultScore;
    setDraft(nextValue === "" ? "" : String(nextValue));
  }, [defaultScore, player.finalScore]);

  function commitScore() {
    if (!onSave || disabled) {
      return;
    }

    const trimmed = draft.trim();
    const nextScore = trimmed === "" ? null : Number(trimmed);

    if (
      trimmed !== "" &&
      (nextScore === null || !Number.isInteger(nextScore) || nextScore < 0 || nextScore > 100)
    ) {
      setDraft(scoreValue === "" ? "" : String(scoreValue));
      return;
    }

    onSave(player.id, nextScore);
  }

  if (!onSave) {
    return (
      <div className="ranking-score-readonly">
        <span>{player.name}</span>
        <strong>{scoreValue === "" ? "-" : scoreValue}</strong>
      </div>
    );
  }

  return (
    <label className="ranking-score-input">
      <span>{player.name}</span>
      <input
        disabled={disabled}
        inputMode="numeric"
        max={100}
        min={0}
        onBlur={commitScore}
        onChange={(eventChange) => setDraft(eventChange.target.value)}
        onKeyDown={(eventKey) => {
          if (eventKey.key === "Enter") {
            eventKey.currentTarget.blur();
          }
        }}
        type="number"
        value={draft}
      />
    </label>
  );
}

function getRankingPlayers(ranking: RankingItem, playerMap: Map<string, Player>): Player[] {
  const playerIds = ranking.playerIds?.length ? ranking.playerIds : [ranking.playerId];
  return playerIds
    .map((playerId) => playerMap.get(playerId))
    .filter((player): player is Player => Boolean(player));
}

function formatRankingCompetitorName(players: Player[]): string {
  return players.length > 0 ? players.map((player) => player.name).join(" / ") : "未知学生";
}

function formatRankingCompetitorMeta(players: Player[]): string {
  const classNames = [...new Set(players.map((player) => formatCollegeName(player.className)))];
  return classNames.join(" / ");
}

function formatCollegeName(value?: string): string {
  const text = (value ?? "").trim();
  if (!text || text === "__empty__") {
    return "未填写学院";
  }

  const shortened = text.replace(/[（(].*?[）)]/g, "").trim();
  return shortened || text;
}

function isDoublesRanking(ranking: RankingItem): boolean {
  return (ranking.playerIds?.length ?? 1) > 1;
}

function RosterOverviewCard({
  assignedCount,
  collegeCount,
  errorCount,
  event,
  groupCount,
  previewCount,
  previewSeedCount,
  seedCount,
  totalCount,
  workspace
}: {
  assignedCount: number;
  collegeCount: number;
  errorCount: number;
  event: EventDetail | null;
  groupCount: number;
  previewCount: number;
  previewSeedCount: number;
  seedCount: number;
  totalCount: number;
  workspace: RosterWorkspace;
}) {
  const isImportWorkspace = workspace === "import";
  const primaryCount = isImportWorkspace ? previewCount : totalCount;
  const primarySeedCount = isImportWorkspace ? previewSeedCount : seedCount;
  const subtitle = event
    ? `${formatEventSeasonTerm(event.seasonTerm)} · ${formatEventMatchType(event.matchType)} · ${formatEventStatus(event.status)}`
    : "先创建赛事，再导入课堂名单";
  const rosterStats = [
    { label: isImportWorkspace ? "预览人数" : "总人数", value: primaryCount },
    { label: "种子选手", value: primarySeedCount },
    { label: "学院", value: isImportWorkspace ? "-" : collegeCount },
    { label: "已分组", value: isImportWorkspace ? "-" : `${assignedCount}/${totalCount}` }
  ];

  return (
    <section className="roster-overview-card" aria-label="名单概览">
      <div className="roster-overview-main">
        <div className="roster-overview-mark" aria-hidden="true" />
        <div>
          <p className="meta-label">名单概览</p>
          <h3>{event?.name ?? "网球课堂赛名单"}</h3>
          <span>{subtitle}</span>
        </div>
      </div>
      <div className="roster-overview-stats">
        {rosterStats.map((stat) => (
          <article className="roster-overview-stat" key={stat.label}>
            <span>{stat.label}</span>
            <strong>{stat.value}</strong>
          </article>
        ))}
      </div>
      <div className="roster-overview-note">
        <strong>{isImportWorkspace ? "导入预览" : `${groupCount} 个小组`}</strong>
        <span>
          {isImportWorkspace
            ? errorCount > 0
              ? `发现 ${errorCount} 项需要修正`
              : "格式检查通过后即可替换当前名单"
            : "种子、组别和分组状态会同步到后续排赛"}
        </span>
      </div>
    </section>
  );
}

function GroupOverviewCard({
  assignedCount,
  event,
  expectedGroupCount,
  groupCount,
  leaderCount,
  matchCount,
  playerCount,
  seedCount
}: {
  assignedCount: number;
  event: EventDetail | null;
  expectedGroupCount: number;
  groupCount: number;
  leaderCount: number;
  matchCount: number;
  playerCount: number;
  seedCount: number;
}) {
  const isDoubles = event?.matchType === "doubles";
  const groupStats = [
    { label: "参赛人数", value: playerCount },
    { label: isDoubles ? "双打组别" : "小组数量", value: `${groupCount}/${expectedGroupCount || 0}` },
    { label: "组长", value: `${leaderCount}/${groupCount || 0}` },
    { label: "种子", value: seedCount }
  ];

  return (
    <section className="group-overview-card" aria-label="分组排赛概览">
      <div className="group-overview-main">
        <div className="group-overview-court" aria-hidden="true">
          <span />
        </div>
        <div>
          <p className="meta-label">分组排赛</p>
          <h3>{event?.name ?? "等待创建赛事"}</h3>
          <span>
            {event
              ? `${formatEventSeasonTerm(event.seasonTerm)} · ${formatEventMatchType(event.matchType)} · ${event.courtCount} 片场地`
              : "导入名单后即可按场地生成小组"}
          </span>
        </div>
      </div>
      <div className="group-overview-stats">
        {groupStats.map((stat) => (
          <article className="group-overview-stat" key={stat.label}>
            <span>{stat.label}</span>
            <strong>{stat.value}</strong>
          </article>
        ))}
      </div>
      <div className="group-overview-note">
        <strong>{matchCount > 0 ? `${matchCount} 场赛程` : `${assignedCount}/${playerCount} 已分配`}</strong>
        <span>
          {isDoubles
            ? "甲乙丙按组别排赛，同组内安排双打单循环。"
            : "每组固定对应一个场地，组内采用定位轮转法。"}
        </span>
      </div>
    </section>
  );
}

function RankingOverviewCard({
  completedMatchCount,
  event,
  groups,
  matchCount,
  players,
  rankings
}: {
  completedMatchCount: number;
  event: EventDetail | null;
  groups: Group[];
  matchCount: number;
  players: Player[];
  rankings: RankingItem[];
}) {
  const playerMap = new Map(players.map((player) => [player.id, player]));
  const sortedRankings = [...rankings].sort(
    (left, right) =>
      left.rank - right.rank ||
      right.wins - left.wins ||
      right.pointDiff - left.pointDiff ||
      left.playerId.localeCompare(right.playerId)
  );
  const topRankings = sortedRankings.slice(0, 3);
  const completionPercent = matchCount > 0 ? Math.round((completedMatchCount / matchCount) * 100) : 0;
  const isDoubles = event?.matchType === "doubles";
  const rankingStats = [
    { label: "排名单位", value: rankings.length },
    { label: "小组数量", value: groups.length },
    { label: "已完成", value: `${completedMatchCount}/${matchCount}` },
    { label: "进度", value: `${completionPercent}%` }
  ];

  return (
    <section className="ranking-overview-card" aria-label="排名分享概览">
      <div className="ranking-overview-main">
        <div className="ranking-overview-medal" aria-hidden="true">
          <span>1</span>
        </div>
        <div>
          <p className="meta-label">排名分享</p>
          <h3>{event?.name ?? "等待赛事排名"}</h3>
          <span>
            {event
              ? `${formatEventSeasonTerm(event.seasonTerm)} · ${formatEventMatchType(event.matchType)} · ${formatEventStatus(event.status)}`
              : "生成赛程并录入比分后展示排名"}
          </span>
        </div>
      </div>

      <div className="ranking-overview-stats">
        {rankingStats.map((stat) => (
          <article className="ranking-overview-stat" key={stat.label}>
            <span>{stat.label}</span>
            <strong>{stat.value}</strong>
          </article>
        ))}
      </div>

      <div className="ranking-podium-preview">
        <p className="meta-label">{isDoubles ? "组合前三" : "当前前三"}</p>
        {topRankings.length === 0 ? (
          <span>录入比分后自动生成排名</span>
        ) : (
          topRankings.map((ranking) => {
            const rankingPlayers = getRankingPlayers(ranking, playerMap);
            return (
              <article className="ranking-podium-item" key={`${ranking.groupId}-${ranking.playerId}`}>
                <span>#{ranking.rank}</span>
                <strong>{formatRankingCompetitorName(rankingPlayers)}</strong>
                <em>
                  {ranking.wins} 胜 · 净 {ranking.pointDiff}
                </em>
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}

function ExportOverviewCard({
  completedMatchCount,
  event,
  groupCount,
  matchCount,
  playerCount,
  rankingCount
}: {
  completedMatchCount: number;
  event: EventDetail | null;
  groupCount: number;
  matchCount: number;
  playerCount: number;
  rankingCount: number;
}) {
  const completionPercent = matchCount > 0 ? Math.round((completedMatchCount / matchCount) * 100) : 0;
  const exportStats = [
    { label: "名单", value: `${playerCount} 人`, ready: playerCount > 0 },
    { label: "分组", value: `${groupCount} 组`, ready: groupCount > 0 },
    { label: "赛程", value: `${matchCount} 场`, ready: matchCount > 0 },
    { label: "成绩", value: `${rankingCount} 条`, ready: rankingCount > 0 }
  ];

  return (
    <section className="export-overview-card" aria-label="导出状态概览">
      <div className="export-overview-main">
        <div className="export-overview-file" aria-hidden="true">
          <span />
        </div>
        <div>
          <p className="meta-label">文件中心</p>
          <h3>{event?.name ?? "等待打开赛事"}</h3>
          <span>
            {event
              ? `${formatEventSeasonTerm(event.seasonTerm)} · ${formatEventMatchType(event.matchType)} · ${formatEventStatus(event.status)}`
              : "创建赛事后可以导出课堂资料"}
          </span>
        </div>
      </div>

      <div className="export-overview-stats">
        {exportStats.map((stat) => (
          <article className={stat.ready ? "is-ready" : ""} key={stat.label}>
            <span>{stat.label}</span>
            <strong>{stat.value}</strong>
            <em>{stat.ready ? "可导出" : "待生成"}</em>
          </article>
        ))}
      </div>

      <div className="export-overview-progress">
        <p className="meta-label">赛事完成度</p>
        <strong>{completionPercent}%</strong>
        <span>
          {completedMatchCount}/{matchCount} 场已录入
        </span>
        <div className="export-progress-meter" aria-hidden="true">
          <span style={{ width: `${completionPercent}%` }} />
        </div>
      </div>
    </section>
  );
}

function RosterDirectory({
  groups,
  isBusy,
  onDoublesLevelChange,
  onSearchChange,
  onSwitchToImport,
  onToggleSeed,
  players,
  search,
  seedCount,
  showDoublesLevel,
  totalCount
}: {
  groups: Group[];
  isBusy: boolean;
  onDoublesLevelChange: (playerId: string, doublesLevel: DoublesLevel | "") => void;
  onSearchChange: (value: string) => void;
  onSwitchToImport: () => void;
  onToggleSeed: (playerId: string, isSeed: boolean) => void;
  players: Player[];
  search: string;
  seedCount: number;
  showDoublesLevel: boolean;
  totalCount: number;
}) {
  const playerGroupNames = new Map<string, string>();

  groups.forEach((group, index) => {
    group.playerIds.forEach((playerId) => {
      playerGroupNames.set(playerId, group.name || `第 ${index + 1} 组`);
    });
  });

  const visibleCollegeCount = new Set(players.map((player) => formatCollegeName(player.className))).size;
  const visibleAssignedCount = players.filter((player) => playerGroupNames.has(player.id)).length;
  const doublesLevelCounts = countDoublesLevels(players);
  const isSearching = search.trim().length > 0;
  const tableColumnCount = showDoublesLevel ? 6 : 5;

  return (
    <section className="roster-directory-panel">
      <div className="roster-subpage-header">
        <div>
          <p className="meta-label">查看名单</p>
          <strong>已导入学生名单</strong>
        </div>
        <button className="ghost-button" onClick={onSwitchToImport} type="button">
          重新导入
        </button>
      </div>

      <div className="roster-directory-toolbar">
        <label className="roster-search">
          搜索学生
          <input
            onChange={(eventChange) => onSearchChange(eventChange.target.value)}
            placeholder="输入学号、姓名或学院"
            value={search}
          />
        </label>
        <div className="roster-stat-grid" aria-label="名单统计">
          <div className="roster-stat-card">
            <span>总人数</span>
            <strong>{totalCount}</strong>
          </div>
          <div className="roster-stat-card">
            <span>种子</span>
            <strong>{seedCount}</strong>
          </div>
          <div className="roster-stat-card">
            <span>学院</span>
            <strong>{visibleCollegeCount}</strong>
          </div>
          <div className="roster-stat-card">
            <span>已分组</span>
            <strong>{visibleAssignedCount}</strong>
          </div>
        </div>
        {showDoublesLevel && (
          <div className="doubles-level-summary" aria-label="双打组别统计">
            <span>甲 {doublesLevelCounts.A}</span>
            <span>乙 {doublesLevelCounts.B}</span>
            <span>丙 {doublesLevelCounts.C}</span>
            <span>未分层 {doublesLevelCounts.unassigned}</span>
          </div>
        )}
      </div>

      <div className="table-panel roster-directory-table">
        <div className="panel-header">
          <span>{String(players.length).padStart(2, "0")}</span>
          <h2>{isSearching ? "搜索结果" : "名单列表"}</h2>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>学号/编号</th>
                <th>姓名</th>
                <th>学院</th>
                <th>种子选手</th>
                {showDoublesLevel && <th>双打组别</th>}
                <th>所属小组</th>
              </tr>
            </thead>
            <tbody>
              {totalCount === 0 ? (
                <tr>
                  <td colSpan={tableColumnCount}>还没有导入名单。请切到“导入名单”完成导入。</td>
                </tr>
              ) : players.length === 0 ? (
                <tr>
                  <td colSpan={tableColumnCount}>没有匹配的学生。</td>
                </tr>
              ) : (
                players.map((player) => (
                  <tr key={player.id}>
                    <td>{player.studentNo}</td>
                    <td>{player.name}</td>
                    <td>{formatCollegeName(player.className)}</td>
                    <td>
                      <label className="table-checkbox">
                        <input
                          checked={player.isSeed}
                          disabled={isBusy}
                          onChange={(eventChange) =>
                            onToggleSeed(player.id, eventChange.target.checked)
                          }
                          type="checkbox"
                        />
                        {player.isSeed ? "是" : "否"}
                      </label>
                    </td>
                    {showDoublesLevel && (
                      <td>
                        <DoublesLevelSelect
                          disabled={isBusy}
                          onChange={(value) => onDoublesLevelChange(player.id, value)}
                          value={player.doublesLevel ?? ""}
                        />
                      </td>
                    )}
                    <td>{playerGroupNames.get(player.id) ?? "未分组"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="roster-mobile-list" aria-label="手机名单列表">
          {totalCount === 0 ? (
            <div className="mobile-empty-card">还没有导入名单。请切到“导入名单”完成导入。</div>
          ) : players.length === 0 ? (
            <div className="mobile-empty-card">没有匹配的学生。</div>
          ) : (
            players.map((player) => (
              <article className="roster-mobile-card" key={`mobile-${player.id}`}>
                <div className="roster-mobile-head">
                  <div>
                    <strong>{player.name}</strong>
                    <span>{player.studentNo}</span>
                  </div>
                  <label className="seed-toggle-card">
                    <input
                      checked={player.isSeed}
                      disabled={isBusy}
                      onChange={(eventChange) =>
                        onToggleSeed(player.id, eventChange.target.checked)
                      }
                      type="checkbox"
                    />
                    种子
                  </label>
                </div>
                <div className="roster-mobile-meta">
                  <span>{formatCollegeName(player.className)}</span>
                  <span>{playerGroupNames.get(player.id) ?? "未分组"}</span>
                </div>
                {showDoublesLevel && (
                  <label className="mobile-level-field">
                    <span>双打组别</span>
                    <DoublesLevelSelect
                      disabled={isBusy}
                      onChange={(value) => onDoublesLevelChange(player.id, value)}
                      value={player.doublesLevel ?? ""}
                    />
                  </label>
                )}
              </article>
            ))
          )}
        </div>
      </div>
    </section>
  );
}

function DoublesLevelSelect({
  disabled,
  onChange,
  value
}: {
  disabled?: boolean;
  onChange: (value: DoublesLevel | "") => void;
  value: DoublesLevel | "";
}) {
  return (
    <select
      className="doubles-level-select"
      disabled={disabled}
      onChange={(eventChange) => onChange(eventChange.target.value as DoublesLevel | "")}
      value={value}
    >
      <option value="">未分层</option>
      <option value="A">甲组</option>
      <option value="B">乙组</option>
      <option value="C">丙组</option>
    </select>
  );
}

function RosterTable({
  players,
  showDoublesLevel = false,
  title
}: {
  players: Array<Player | PlayerDraft>;
  showDoublesLevel?: boolean;
  title: string;
}) {
  const tableColumnCount = showDoublesLevel ? 5 : 4;

  return (
    <section className="table-panel">
      <div className="panel-header">
        <span>{String(players.length).padStart(2, "0")}</span>
        <h2>{title}</h2>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>学号/编号</th>
              <th>姓名</th>
              <th>学院</th>
              <th>种子选手</th>
              {showDoublesLevel && <th>双打组别</th>}
            </tr>
          </thead>
          <tbody>
            {players.length === 0 ? (
              <tr>
                <td colSpan={tableColumnCount}>暂无名单</td>
              </tr>
            ) : (
              players.map((player) => (
                <tr key={`${player.studentNo}-${player.name}`}>
                  <td>{player.studentNo}</td>
                  <td>{player.name}</td>
                  <td>{formatCollegeName(player.className)}</td>
                  <td>{player.isSeed ? "是" : "否"}</td>
                  {showDoublesLevel && (
                    <td>{formatDoublesLevelLabel(player.doublesLevel) || "未分层"}</td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="roster-mobile-list" aria-label={`${title} 手机预览`}>
        {players.length === 0 ? (
          <div className="mobile-empty-card">暂无名单</div>
        ) : (
          players.map((player) => (
            <article className="roster-mobile-card roster-mobile-card--preview" key={`${player.studentNo}-${player.name}`}>
              <div className="roster-mobile-head">
                <div>
                  <strong>{player.name}</strong>
                  <span>{player.studentNo}</span>
                </div>
                <span
                  className={`seed-toggle-card seed-toggle-card--readonly ${
                    player.isSeed ? "seed-toggle-card--active" : ""
                  }`}
                >
                  {player.isSeed ? "种子" : "普通"}
                </span>
              </div>
              <div className="roster-mobile-meta">
                <span>{formatCollegeName(player.className)}</span>
                <span>
                  {showDoublesLevel
                    ? formatDoublesLevelLabel(player.doublesLevel) || "未分层"
                    : "导入预览"}
                </span>
              </div>
            </article>
          ))
        )}
      </div>
    </section>
  );
}

function movePlayer(groups: Group[], playerId: string, targetGroupId: string): Group[] {
  if (!targetGroupId) {
    return groups;
  }

  let movedPlayer: string | null = null;
  const next = groups.map((group) => {
    const filtered = group.playerIds.filter((id) => {
      if (id === playerId) {
        movedPlayer = id;
        return false;
      }
      return true;
    });

    return {
      ...group,
      playerIds: filtered,
      seedPlayerIds: (group.seedPlayerIds ?? []).filter((id) => id !== playerId),
      leaderPlayerId: group.leaderPlayerId === playerId ? "" : group.leaderPlayerId
    };
  });

  if (!movedPlayer) {
    return groups;
  }

  return next.map((group) =>
    group.id === targetGroupId ? { ...group, playerIds: [...group.playerIds, playerId] } : group
  );
}

function applySeedStateToGroups(groups: Group[], playerId: string, isSeed: boolean): Group[] {
  return groups.map((group) => {
    if (!group.playerIds.includes(playerId)) {
      return {
        ...group,
        seedPlayerIds: (group.seedPlayerIds ?? []).filter((id) => id !== playerId)
      };
    }

    const seedPlayerIds = new Set(group.seedPlayerIds ?? []);
    if (isSeed) {
      seedPlayerIds.add(playerId);
    } else {
      seedPlayerIds.delete(playerId);
    }

    return { ...group, seedPlayerIds: [...seedPlayerIds] };
  });
}

function findGroupId(groups: Group[], playerId: string): string {
  return groups.find((group) => group.playerIds.includes(playerId))?.id ?? "";
}

function getGroupSeedPlayerIds(group: Group, players: Player[]): string[] {
  return group.playerIds.filter((playerId) =>
    players.find((player) => player.id === playerId)?.isSeed
  );
}

function getGroupsSignature(groups: Group[]): string {
  return JSON.stringify(
    groups.map((group) => ({
      id: group.id,
      name: group.name,
      playerIds: group.playerIds,
      seedPlayerIds: group.seedPlayerIds ?? [],
      leaderPlayerId: group.leaderPlayerId ?? ""
    }))
  );
}

function hasUnsavedGroupChanges(groups: Group[], savedGroupSignature: string): boolean {
  return groups.length > 0 && getGroupsSignature(groups) !== savedGroupSignature;
}

function getFirstGroupMissingLeader(groups: Group[]): Group | undefined {
  return groups.find((group) => group.playerIds.length > 0 && !group.leaderPlayerId);
}

function groupMatchesByGroup(groups: Group[], matches: Match[]): GroupScheduleBlock[] {
  const knownGroupIds = new Set(groups.map((group) => group.id));
  const fallbackGroupIds = [...new Set(matches.map((match) => match.groupId))].filter(
    (groupId) => !knownGroupIds.has(groupId)
  );
  const fallbackGroups = fallbackGroupIds.map<Group>((groupId) => ({
    id: groupId,
    eventId: matches.find((match) => match.groupId === groupId)?.eventId ?? "",
    name: "未命名小组",
    playerIds: [],
    seedPlayerIds: [],
    leaderPlayerId: ""
  }));
  const orderedGroups = [...groups, ...fallbackGroups];

  return orderedGroups.map((group, index) => {
    const groupMatches = matches
      .filter((match) => match.groupId === group.id)
      .sort(sortScheduleMatches);
    const courtNo = groupMatches[0]?.courtNo ?? index + 1;

    return {
      courtNo,
      group,
      matches: groupMatches,
      rounds: groupMatchesByRound(groupMatches)
    };
  });
}

function groupMatchesByRound(matches: Match[]): Array<[number, Match[]]> {
  const rounds = new Map<number, Match[]>();

  matches.forEach((match) => {
    const current = rounds.get(match.roundNo) ?? [];
    current.push(match);
    rounds.set(match.roundNo, current);
  });

  return [...rounds.entries()]
    .sort(([leftRound], [rightRound]) => leftRound - rightRound)
    .map(([roundNo, roundMatches]) => [
      roundNo,
      roundMatches.sort(sortScheduleMatches)
    ]);
}

function sortScheduleMatches(left: Match, right: Match): number {
  return (
    left.roundNo - right.roundNo ||
    left.courtNo - right.courtNo ||
    (left.sequenceNo ?? 0) - (right.sequenceNo ?? 0)
  );
}

function groupRankingsByGroup(
  groups: Group[],
  rankings: RankingItem[]
): Array<{ group: Group; rankings: RankingItem[] }> {
  const knownGroupIds = new Set(groups.map((group) => group.id));
  const fallbackGroupIds = [...new Set(rankings.map((ranking) => ranking.groupId))].filter(
    (groupId) => !knownGroupIds.has(groupId)
  );
  const fallbackGroups = fallbackGroupIds.map<Group>((groupId) => ({
    id: groupId,
    eventId: "",
    name: "未命名小组",
    playerIds: [],
    seedPlayerIds: [],
    leaderPlayerId: ""
  }));

  return [...groups, ...fallbackGroups].map((group) => ({
    group,
    rankings: rankings
      .filter((ranking) => ranking.groupId === group.id)
      .sort((left, right) => left.rank - right.rank || right.wins - left.wins)
  }));
}

function getScheduleGroupElementId(groupId: string): string {
  return `schedule-group-${groupId}`;
}

function scrollToScheduleGroup(groupId: string) {
  document
    .getElementById(getScheduleGroupElementId(groupId))
    ?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function getTeacherGroupElementId(groupId: string): string {
  return `teacher-group-${groupId}`;
}

function scrollToTeacherGroup(groupId: string) {
  document
    .getElementById(getTeacherGroupElementId(groupId))
    ?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function getRankingGroupElementId(groupId: string): string {
  return `ranking-group-${groupId}`;
}

function scrollToRankingGroup(groupId: string) {
  document
    .getElementById(getRankingGroupElementId(groupId))
    ?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function getReadonlyGroupElementId(groupId: string): string {
  return `readonly-group-${groupId}`;
}

function scrollToReadonlyGroup(groupId: string) {
  document
    .getElementById(getReadonlyGroupElementId(groupId))
    ?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function getRoundByeRestItems(
  roundMatches: Match[],
  groups: Group[],
  players: Player[]
): Array<{ groupId: string; groupName: string; playerId: string; playerName: string }> {
  const playerMap = new Map(players.map((player) => [player.id, player]));

  return groups.flatMap((group) => {
    const activePlayerIds = new Set<string>();
    roundMatches
      .filter((match) => match.groupId === group.id)
      .forEach((match) => {
        getMatchSideIds(match, "A").forEach((playerId) => activePlayerIds.add(playerId));
        getMatchSideIds(match, "B").forEach((playerId) => activePlayerIds.add(playerId));
      });

    if (activePlayerIds.size >= group.playerIds.length) {
      return [];
    }

    return group.playerIds
      .filter((playerId) => !activePlayerIds.has(playerId))
      .map((playerId) => {
        const player = playerMap.get(playerId);
        return player
          ? {
              groupId: group.id,
              groupName: group.name || "未命名小组",
              playerId,
              playerName: player.name
            }
          : null;
      })
      .filter((item): item is { groupId: string; groupName: string; playerId: string; playerName: string } =>
        Boolean(item)
      );
  });
}

function downloadJson(fileName: string, payload: unknown) {
  downloadText(fileName, `${JSON.stringify(payload, null, 2)}\n`, "application/json");
}

function downloadBlob(fileName: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

function downloadText(fileName: string, content: string, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

async function extractRosterTextFromFile(file: File): Promise<{ text: string; source: ImportSource }> {
  const extension = getFileExtension(file.name);

  if (extension === "csv") {
    return { text: await file.text(), source: "csv" };
  }

  if (extension === "txt") {
    return { text: await file.text(), source: "paste" };
  }

  if (extension === "xlsx") {
    const rows = await readXlsxRows(file);
    return { text: rowsToRosterText(rows), source: "paste" };
  }

  if (extension === "docx") {
    return { text: await extractRosterTextFromDocx(file), source: "paste" };
  }

  if (extension === "xls") {
    throw new Error("暂不支持旧版 .xls，请在 Excel 中另存为 .xlsx 后导入。");
  }

  if (extension === "doc") {
    throw new Error("暂不支持旧版 .doc，请在 Word 中另存为 .docx 后导入。");
  }

  throw new Error("暂只支持 TXT、CSV、Excel .xlsx 和 Word .docx 名单文件。");
}

function rowsToRosterText(rows: unknown[][]): string {
  return rows
    .map((row) => row.map(formatRosterCell).join("\t").trim())
    .filter((line) => line.length > 0)
    .join("\n");
}

async function extractRosterTextFromDocx(file: File): Promise<string> {
  const { default: mammoth } = await import("mammoth");
  const input = { arrayBuffer: await file.arrayBuffer() };
  const htmlResult = await mammoth.convertToHtml(input);
  const tableRows = extractRowsFromHtmlTables(htmlResult.value);

  if (tableRows.length > 0) {
    return rowsToRosterText(tableRows);
  }

  const textResult = await mammoth.extractRawText(input);
  return textResult.value;
}

async function readXlsxRows(file: File): Promise<unknown[][]> {
  try {
    const { readSheet } = await import("read-excel-file/browser");
    return await readSheet(file);
  } catch (_error) {
    return readXlsxRowsFromXml(file);
  }
}

async function readXlsxRowsFromXml(file: File): Promise<string[][]> {
  const { unzipSync } = await import("fflate");
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()));
  const sharedStrings = parseSharedStrings(readZipText(files, "xl/sharedStrings.xml", false));
  const sheetPath = findFirstSheetPath(files) ?? "xl/worksheets/sheet1.xml";
  const sheetXml = readZipText(files, sheetPath, true);
  const sheetDocument = new DOMParser().parseFromString(sheetXml, "application/xml");
  const rows: string[][] = [];

  for (const row of [...sheetDocument.getElementsByTagNameNS("*", "row")]) {
    const rowValues: string[] = [];

    for (const cell of [...row.getElementsByTagNameNS("*", "c")]) {
      const reference = cell.getAttribute("r") ?? "";
      const columnIndex = columnIndexFromCellReference(reference) ?? rowValues.length;
      rowValues[columnIndex] = readXlsxCellValue(cell, sharedStrings);
    }

    if (rowValues.some((value) => value?.trim())) {
      rows.push(rowValues.map((value) => value ?? ""));
    }
  }

  return rows;
}

function findFirstSheetPath(files: Record<string, Uint8Array>): string | null {
  const workbookXml = readZipText(files, "xl/workbook.xml", false);
  const relationshipsXml = readZipText(files, "xl/_rels/workbook.xml.rels", false);

  if (!workbookXml || !relationshipsXml) {
    return files["xl/worksheets/sheet1.xml"] ? "xl/worksheets/sheet1.xml" : null;
  }

  const workbookDocument = new DOMParser().parseFromString(workbookXml, "application/xml");
  const firstSheet = workbookDocument.getElementsByTagNameNS("*", "sheet")[0];
  const relationshipId =
    firstSheet?.getAttribute("r:id") ??
    firstSheet?.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");

  if (!relationshipId) {
    return files["xl/worksheets/sheet1.xml"] ? "xl/worksheets/sheet1.xml" : null;
  }

  const relationshipsDocument = new DOMParser().parseFromString(
    relationshipsXml,
    "application/xml"
  );
  const relationship = [...relationshipsDocument.getElementsByTagNameNS("*", "Relationship")].find(
    (item) => item.getAttribute("Id") === relationshipId
  );
  const target = relationship?.getAttribute("Target");

  if (!target) {
    return files["xl/worksheets/sheet1.xml"] ? "xl/worksheets/sheet1.xml" : null;
  }

  const normalized = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
  return files[normalized] ? normalized : null;
}

function readXlsxCellValue(cell: Element, sharedStrings: string[]): string {
  const type = cell.getAttribute("t") ?? "";

  if (type === "s") {
    const index = Number(getFirstChildText(cell, "v"));
    return Number.isInteger(index) ? sharedStrings[index] ?? "" : "";
  }

  if (type === "inlineStr") {
    return [...cell.getElementsByTagNameNS("*", "t")]
      .map((item) => item.textContent ?? "")
      .join("");
  }

  if (type === "b") {
    return getFirstChildText(cell, "v") === "1" ? "TRUE" : "FALSE";
  }

  return getFirstChildText(cell, "v");
}

function parseSharedStrings(xml: string): string[] {
  if (!xml) {
    return [];
  }

  const document = new DOMParser().parseFromString(xml, "application/xml");
  return [...document.getElementsByTagNameNS("*", "si")].map((item) =>
    [...item.getElementsByTagNameNS("*", "t")].map((text) => text.textContent ?? "").join("")
  );
}

function getFirstChildText(parent: Element, tagName: string): string {
  return parent.getElementsByTagNameNS("*", tagName)[0]?.textContent?.trim() ?? "";
}

function columnIndexFromCellReference(reference: string): number | null {
  const letters = reference.match(/^[A-Z]+/i)?.[0];

  if (!letters) {
    return null;
  }

  return [...letters.toUpperCase()].reduce((value, letter) => value * 26 + letter.charCodeAt(0) - 64, 0) - 1;
}

function readZipText(
  files: Record<string, Uint8Array>,
  path: string,
  required: boolean
): string {
  const content = files[path];

  if (!content) {
    if (required) {
      throw new Error("Excel 文件缺少工作表内容，请检查文件是否损坏。");
    }

    return "";
  }

  return new TextDecoder().decode(content);
}

function extractRowsFromHtmlTables(html: string): string[][] {
  const document = new DOMParser().parseFromString(html, "text/html");
  const rows = [...document.querySelectorAll("tr")].map((row) =>
    [...row.querySelectorAll("th,td")].map((cell) => cell.textContent?.trim() ?? "")
  );

  return rows.filter((row) => row.some((cell) => cell.length > 0));
}

function formatRosterCell(value: unknown): string {
  if (value instanceof Date) {
    return value.toLocaleDateString("zh-CN");
  }

  return value === null || value === undefined ? "" : String(value).trim();
}

function getFileExtension(fileName: string): string {
  return fileName.split(".").pop()?.toLowerCase() ?? "";
}

function sanitizeFileName(value: string): string {
  return value.trim().replace(/[\\/:*?"<>|]/g, "-") || "tennis-event";
}

function formatDateForFile(value: string): string {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "unknown-time";
  }

  return date
    .toISOString()
    .replace(/\.\d{3}Z$/, "")
    .replace(/[-:T]/g, "");
}

function formatRosterText(players: PlayerDraft[], includeDoublesLevel = false): string {
  const rows = players.map((player) =>
    [
      player.studentNo,
      player.name,
      player.className ?? "",
      player.isSeed ? "是" : "",
      ...(includeDoublesLevel ? [formatDoublesLevelLabel(player.doublesLevel)] : [])
    ].join(" ")
  );

  return [
    includeDoublesLevel ? "学号 姓名 学院 是否为种子选手 组别" : "学号 姓名 学院 是否为种子选手",
    ...rows
  ].join("\n");
}

function buildShareOrigins(currentOrigin: string, lanOrigins: string[]): string[] {
  return [currentOrigin, ...lanOrigins].filter(
    (origin, index, origins) => origins.indexOf(origin) === index
  );
}

function isLocalhostOrigin(origin: string): boolean {
  try {
    const hostname = new URL(origin).hostname;
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
  } catch (_error) {
    return false;
  }
}

function formatShareOriginLabel(origin: string): string {
  if (isLocalhostOrigin(origin)) {
    return `${origin}（仅老师本机）`;
  }

  return `${origin}（学生扫码优先）`;
}

function buildLeaderScoreSettingsFromEvent(event: EventDetail): LeaderScoreSettingsResponse {
  const expired = Boolean(
    event.leaderScoreExpiresAt && new Date(event.leaderScoreExpiresAt).getTime() <= Date.now()
  );

  return {
    enabled: event.leaderScoreEnabled,
    expiresAt: event.leaderScoreExpiresAt,
    updatedAt: event.leaderScoreUpdatedAt,
    hasPassword: Boolean(event.leaderScorePasswordHash),
    status: event.leaderScoreEnabled ? (expired ? "expired" : "active") : "disabled"
  };
}

function getLeaderScoreExpiresAt(duration: LeaderScoreDuration, customValue: string): string | null {
  if (duration === "manual") {
    return null;
  }

  if (duration === "custom") {
    return customValue ? new Date(customValue).toISOString() : null;
  }

  return new Date(Date.now() + Number(duration) * 60 * 1000).toISOString();
}

function toDateTimeLocalValue(value: string | null): string {
  if (!value) {
    return "";
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "";
  }

  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60 * 1000);
  return local.toISOString().slice(0, 16);
}

function formatLeaderScoreStatus(settings: LeaderScoreSettingsResponse | null): string {
  if (!settings || settings.status === "disabled") {
    return "未开启";
  }

  if (settings.status === "expired") {
    return "已过期";
  }

  return "有效中";
}

function formatLeaderScoreExpiry(value: string | null): string {
  if (!value) {
    return "有效期：手动关闭前一直有效";
  }

  return `有效至 ${formatDateTimeLabel(value)}`;
}

function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }

  return fallback;
}

function getEditableEventName(event: EventDetail | null): string {
  if (!event) {
    return "";
  }

  return event.seasonMode === "two_term" ? getSeasonBaseName(event.name) : event.name;
}

function getSeasonBaseName(name: string): string {
  return name
    .replace(/[（(]\s*上半学期\s*[）)]$/u, "")
    .replace(/[（(]\s*下半学期\s*[）)]$/u, "")
    .trim();
}

function formatEventStatus(status: EventStatus): string {
  const labels: Record<EventStatus, string> = {
    draft: "准备中",
    scheduled: "已排赛",
    in_progress: "录分中",
    completed: "已完成"
  };

  return labels[status];
}

function formatEventMatchType(matchType: EventMatchType): string {
  return matchType === "doubles" ? "双打" : "单打";
}

function formatEventSeasonTerm(term?: EventSeasonTerm): string {
  if (term === "first_half") {
    return "上半学期";
  }

  if (term === "second_half") {
    return "下半学期";
  }

  return "单个赛事";
}

function formatDoublesLevelLabel(level?: DoublesLevel): string {
  const labels: Record<DoublesLevel, string> = {
    A: "甲组",
    B: "乙组",
    C: "丙组"
  };

  return level ? labels[level] : "";
}

function formatGroupLabel(group: Pick<Group, "name">, index: number): string {
  const name = group.name?.trim();

  return isDoublesLevelGroupName(name) ? name : `第 ${index + 1} 组`;
}

function isDoublesLevelGroupName(name?: string): name is "甲组" | "乙组" | "丙组" {
  return Boolean(name && /^[甲乙丙]组$/u.test(name));
}

function calculateRankScore(rank: number | undefined): number | "" {
  if (!rank || !Number.isFinite(rank) || rank <= 0) {
    return "";
  }

  if (rank === 1) {
    return 95;
  }

  if (rank <= 3) {
    return 90;
  }

  if (rank <= 5) {
    return 85;
  }

  if (rank <= 7) {
    return 80;
  }

  if (rank <= 9) {
    return 75;
  }

  if (rank <= 12) {
    return 70;
  }

  return 59;
}

function countDoublesLevels(players: Player[]) {
  return players.reduce(
    (counts, player) => {
      if (player.doublesLevel) {
        counts[player.doublesLevel] += 1;
      } else {
        counts.unassigned += 1;
      }

      return counts;
    },
    { A: 0, B: 0, C: 0, unassigned: 0 }
  );
}

function buildSeasonEvents(
  currentEvent: EventDetail | null,
  events: EventListItem[]
): EventListItem[] {
  if (!currentEvent || currentEvent.seasonMode !== "two_term") {
    return [];
  }

  const seriesId = currentEvent.seriesId || currentEvent.id;
  const related = [
    eventDetailToListItem(currentEvent),
    ...events.filter((eventItem) => (eventItem.seriesId || eventItem.id) === seriesId)
  ];

  return dedupeEvents(related).sort(sortSeasonEvents);
}

function mergeEventList(eventsToMerge: EventDetail[], current: EventListItem[]): EventListItem[] {
  return dedupeEvents([
    ...eventsToMerge.map(eventDetailToListItem),
    ...current
  ]).sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

function expandSeasonEventItems(
  selectedItems: EventListItem[],
  allEvents: EventListItem[]
): EventListItem[] {
  const selectedSeriesIds = new Set(
    selectedItems
      .filter((item) => item.seasonMode === "two_term")
      .map((item) => item.seriesId || item.id)
  );

  return dedupeEvents([
    ...selectedItems,
    ...allEvents.filter(
      (item) => item.seasonMode === "two_term" && selectedSeriesIds.has(item.seriesId || item.id)
    )
  ]);
}

function eventDetailToListItem(event: EventDetail): EventListItem {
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
    playerCount: 0,
    groupCount: 0,
    matchCount: 0,
    completedMatchCount: 0
  };
}

function dedupeEvents<TEvent extends { id: string }>(events: TEvent[]): TEvent[] {
  const seen = new Set<string>();
  return events.filter((event) => {
    if (seen.has(event.id)) {
      return false;
    }

    seen.add(event.id);
    return true;
  });
}

function sortSeasonEvents(left: EventListItem, right: EventListItem): number {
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

function buildDefaultDoublesCourtAllocation(courtCount: number): DoublesCourtAllocation {
  const safeCourtCount = Number.isInteger(courtCount) && courtCount > 0 ? courtCount : 1;

  return {
    A: Math.max(1, safeCourtCount - 2),
    B: safeCourtCount >= 2 ? 1 : 0,
    C: safeCourtCount >= 3 ? 1 : 0
  };
}

function buildSecondTermLevelRanges(draft: SecondTermLevelRangeDraft): SecondTermLevelRange[] {
  return doublesLevelOrder.map((level) => ({
    level,
    fromRank: draft[level].fromRank,
    toRank: draft[level].toRank
  }));
}

function validateSecondTermLevelRanges(ranges: SecondTermLevelRange[]): string {
  for (const range of ranges) {
    if (
      !Number.isInteger(range.fromRank) ||
      !Number.isInteger(range.toRank) ||
      range.fromRank < 1 ||
      range.toRank < 1
    ) {
      return "名次区间必须是从 1 开始的正整数";
    }

    if (range.fromRank > range.toRank) {
      return `${formatDoublesLevelLabel(range.level)}的起始名次不能大于结束名次`;
    }
  }

  const sorted = ranges.slice().sort((left, right) => left.fromRank - right.fromRank);

  if (sorted[0]?.fromRank !== 1) {
    return "名次区间需要从第 1 名开始";
  }

  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1]!;
    const current = sorted[index]!;

    if (current.fromRank <= previous.toRank) {
      return "甲乙丙名次区间不能重叠";
    }
  }

  return "";
}

function formatDateTimeLabel(value: string): string {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function formatFileSize(sizeBytes: number): string {
  if (sizeBytes < 1024) {
    return `${sizeBytes} B`;
  }

  if (sizeBytes < 1024 * 1024) {
    return `${(sizeBytes / 1024).toFixed(1)} KB`;
  }

  return `${(sizeBytes / 1024 / 1024).toFixed(1)} MB`;
}

function getLandingPageForEvent(loaded: LoadedEventState): TeacherPage {
  if (loaded.players.length === 0) {
    return "roster";
  }

  if (loaded.groups.length === 0 || loaded.matches.length === 0) {
    return "groups";
  }

  if (loaded.event.status === "completed") {
    return "rankings";
  }

  return "scores";
}

function getCurrentStep(
  players: Player[],
  groups: Group[],
  matches: Match[],
  status: EventStatus
): { title: string; detail: string } {
  if (players.length === 0) {
    return { title: "导入名单", detail: "学号、姓名、学院和种子标记" };
  }

  if (groups.length === 0) {
    return { title: "随机分组", detail: "组数固定等于场地数" };
  }

  if (matches.length === 0) {
    return { title: "生成赛程", detail: "每组固定场地，尽量避免背靠背" };
  }

  const pending = matches.filter((match) => match.status !== "completed").length;
  if (pending > 0) {
    return { title: "录入比分", detail: `抢七到 7 分，还剩 ${pending} 场` };
  }

  if (status !== "completed") {
    return { title: "确认完成", detail: "排名已完整，可完成赛事或导出" };
  }

  return { title: "展示排名", detail: "可投屏、打印或导出赛事包" };
}

const sampleRoster = `学号 姓名 学院 是否为种子选手
202601 张明 信息学院 是
202602 李然 体育学院
202603 王一 计算机学院 √
202604 赵晴 外国语学院`;

const demoPlayers: PlayerDraft[] = [
  { name: "张明", studentNo: "202601", className: "信息学院", isSeed: true },
  { name: "李然", studentNo: "202602", className: "信息学院" },
  { name: "陈宇", studentNo: "202603", className: "信息学院" },
  { name: "王一", studentNo: "202604", className: "体育学院", isSeed: true },
  { name: "赵晴", studentNo: "202605", className: "体育学院" },
  { name: "刘洋", studentNo: "202606", className: "体育学院" },
  { name: "周宁", studentNo: "202607", className: "计算机学院", isSeed: true },
  { name: "孙悦", studentNo: "202608", className: "计算机学院" },
  { name: "黄睿", studentNo: "202609", className: "计算机学院" },
  { name: "吴桐", studentNo: "202610", className: "外国语学院", isSeed: true },
  { name: "何嘉", studentNo: "202611", className: "外国语学院" },
  { name: "林澈", studentNo: "202612", className: "外国语学院" }
];

const demoScores = [
  { scoreA: 7, scoreB: 3 },
  { scoreA: 4, scoreB: 7 },
  { scoreA: 7, scoreB: 5 },
  { scoreA: 2, scoreB: 7 },
  { scoreA: 7, scoreB: 6 },
  { scoreA: 1, scoreB: 7 }
];
