import { strToU8, zipSync } from "fflate";
import type { EventStatus, ExportPackage, Group, Match, Player, RankingItem } from "@tennis-score/shared";

type CellValue = string | number;

interface SheetSpec {
  name: string;
  rows: CellValue[][];
  compactMatrix?: boolean;
}

interface ReportContext {
  eventPackage: ExportPackage;
  groupMap: Map<string, Group>;
  playerMap: Map<string, Player>;
}

interface GroupScheduleBlock {
  courtNo: number;
  group: Group;
  matches: Match[];
  rounds: Array<[number, Match[]]>;
}

const xlsxMime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const docxMime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export function buildEventWorkbookBlob(eventPackage: ExportPackage): Blob {
  const sheets = ensureUniqueSheetNames(buildWorkbookSheets(eventPackage));
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": xmlFile(buildXlsxContentTypes(sheets.length)),
    "_rels/.rels": xmlFile(buildPackageRelationships("xl/workbook.xml")),
    "docProps/core.xml": xmlFile(buildCoreProperties(eventPackage.event.name, eventPackage.exportedAt)),
    "docProps/app.xml": xmlFile(buildAppProperties("Microsoft Excel")),
    "xl/workbook.xml": xmlFile(buildWorkbookXml(sheets)),
    "xl/_rels/workbook.xml.rels": xmlFile(buildWorkbookRelationships(sheets.length)),
    "xl/styles.xml": xmlFile(buildWorkbookStyles())
  };

  sheets.forEach((sheet, index) => {
    files[`xl/worksheets/sheet${index + 1}.xml`] = xmlFile(buildWorksheetXml(sheet));
  });

  return zipFilesToBlob(files, xlsxMime);
}

export function buildGroupedScheduleWorkbookBlob(eventPackage: ExportPackage): Blob {
  const sheets = buildGroupedScheduleSheets(eventPackage);
  return buildWorkbookBlobFromSheets(eventPackage, sheets);
}

export function buildGroupScheduleWorkbookBlob(eventPackage: ExportPackage, groupId: string): Blob {
  const sheets = buildSingleGroupScheduleSheets(eventPackage, groupId);
  return buildWorkbookBlobFromSheets(eventPackage, sheets);
}

export function buildGroupedResultsWorkbookBlob(eventPackage: ExportPackage): Blob {
  const sheets = buildGroupedResultSheets(eventPackage);
  return buildWorkbookBlobFromSheets(eventPackage, sheets);
}

export function buildGroupResultWorkbookBlob(eventPackage: ExportPackage, groupId: string): Blob {
  const sheets = buildSingleGroupResultSheets(eventPackage, groupId);
  return buildWorkbookBlobFromSheets(eventPackage, sheets);
}

export function buildGroupedRosterWorkbookBlob(eventPackage: ExportPackage): Blob {
  const sheets = buildGroupedRosterSheets(eventPackage);
  return buildWorkbookBlobFromSheets(eventPackage, sheets);
}

function buildWorkbookBlobFromSheets(eventPackage: ExportPackage, sheets: SheetSpec[]): Blob {
  const workbookSheets = ensureUniqueSheetNames(sheets);
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": xmlFile(buildXlsxContentTypes(workbookSheets.length)),
    "_rels/.rels": xmlFile(buildPackageRelationships("xl/workbook.xml")),
    "docProps/core.xml": xmlFile(buildCoreProperties(eventPackage.event.name, eventPackage.exportedAt)),
    "docProps/app.xml": xmlFile(buildAppProperties("Microsoft Excel")),
    "xl/workbook.xml": xmlFile(buildWorkbookXml(workbookSheets)),
    "xl/_rels/workbook.xml.rels": xmlFile(buildWorkbookRelationships(workbookSheets.length)),
    "xl/styles.xml": xmlFile(buildWorkbookStyles())
  };

  workbookSheets.forEach((sheet, index) => {
    files[`xl/worksheets/sheet${index + 1}.xml`] = xmlFile(buildWorksheetXml(sheet));
  });

  return zipFilesToBlob(files, xlsxMime);
}

export function buildEventDocumentBlob(eventPackage: ExportPackage): Blob {
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": xmlFile(buildDocxContentTypes()),
    "_rels/.rels": xmlFile(buildPackageRelationships("word/document.xml")),
    "docProps/core.xml": xmlFile(buildCoreProperties(eventPackage.event.name, eventPackage.exportedAt)),
    "docProps/app.xml": xmlFile(buildAppProperties("Microsoft Word")),
    "word/_rels/document.xml.rels": xmlFile(buildDocumentRelationships()),
    "word/styles.xml": xmlFile(buildDocumentStyles()),
    "word/document.xml": xmlFile(buildDocumentXml(eventPackage))
  };

  return zipFilesToBlob(files, docxMime);
}

function zipFilesToBlob(files: Record<string, Uint8Array>, type: string): Blob {
  const zipped = zipSync(files);
  const buffer = new ArrayBuffer(zipped.byteLength);
  new Uint8Array(buffer).set(zipped);
  return new Blob([buffer], { type });
}

function buildWorkbookSheets(eventPackage: ExportPackage): SheetSpec[] {
  const context = buildReportContext(eventPackage);
  const { event, players, groups, matches, rankings, exportedAt } = eventPackage;

  return [
    {
      name: "赛事概览",
      rows: [
        ["项目", "内容"],
        ["赛事名称", event.name],
        ["赛事状态", formatEventStatus(event.status)],
        ["场地数量", event.courtCount],
        ["选手数量", players.length],
        ["小组数量", groups.length],
        ["比赛数量", matches.length],
        ["已完成比赛", matches.filter((match) => match.status === "completed").length],
        ["创建时间", formatDateTime(event.createdAt)],
        ["更新时间", formatDateTime(event.updatedAt)],
        ["导出时间", formatDateTime(exportedAt)]
      ]
    },
    {
      name: "名单",
      rows: [
        ["学号", "姓名", "学院", "种子选手", "小组"],
        ...players.map((player) => {
          const group = groups.find((item) => item.playerIds.includes(player.id));
          return [
            player.studentNo,
            player.name,
            player.className || "未填写",
            player.isSeed ? "是" : "否",
            group?.name ?? "未分组"
          ];
        })
      ]
    },
    {
      name: "分组",
      rows: [
        ["小组", "场地", "学号", "姓名", "学院", "种子选手", "组长"],
        ...groups.flatMap((group, index) =>
          group.playerIds.map((playerId) => {
            const player = context.playerMap.get(playerId);
            return [
              group.name || `第${index + 1}组`,
              index + 1,
              player?.studentNo ?? "",
              player?.name ?? "未知选手",
              player?.className || "未填写",
              Boolean(player?.isSeed) ? "是" : "否",
              playerId === group.leaderPlayerId ? "✓" : ""
            ];
          })
        )
      ]
    },
    {
      name: "赛程",
      rows: [
        ["小组", "场地", "轮次", "场序", "选手A", "选手B", "比分", "胜者", "状态"],
        ...matches.map((match) => {
          const group = context.groupMap.get(match.groupId);
          return [
            group?.name ?? "未命名小组",
            match.courtNo,
            match.roundNo,
            match.sequenceNo,
            formatReportMatchSide(match, "A", context.playerMap),
            formatReportMatchSide(match, "B", context.playerMap),
            formatMatchScore(match),
            formatReportWinner(match, context.playerMap),
            match.status === "completed" ? "已完成" : "未录入"
          ];
        })
      ]
    },
    ...buildRankingSheets(rankings, context)
  ];
}

function buildRankingSheets(rankings: RankingItem[], context: ReportContext): SheetSpec[] {
  const rankingGroups = groupRankingsForReport(rankings, context);

  if (rankingGroups.length === 0) {
    return [
      {
        name: "小组排名",
        rows: [["提示"], ["生成赛程并录入比分后会显示小组排名。"]]
      }
    ];
  }

  return rankingGroups.map((item) => ({
    name: `${item.groupName}排名`,
    rows: buildSingleGroupRankingRows(item, context)
  }));
}

function buildGroupedResultSheets(eventPackage: ExportPackage): SheetSpec[] {
  const context = buildReportContext(eventPackage);
  const { event, groups, rankings, exportedAt } = eventPackage;

  return [
    buildResultsOverviewSheet(eventPackage, groups),
    ...groups.map((group, index) => buildGroupResultSheet(event, group, index, context, rankings))
  ];
}

function buildGroupedRosterSheets(eventPackage: ExportPackage): SheetSpec[] {
  const context = buildReportContext(eventPackage);
  const { groups } = eventPackage;

  return [
    buildRosterOverviewSheet(eventPackage, context),
    ...groups.map((group, index) => buildRosterGroupSheet(group, index, context))
  ];
}

function buildRosterOverviewSheet(eventPackage: ExportPackage, context: ReportContext): SheetSpec {
  return {
    name: "分组名单",
    rows: [
      ["人员编号", "姓名", "系级", "成员数", "种子选手", "组长"],
      ...eventPackage.groups.flatMap((group, index) => {
        const leaderPlayerId = group.leaderPlayerId ?? "";
        const groupRows: CellValue[][] = [
          [group.name || `第 ${index + 1} 组`, "", "", group.playerIds.length, "", ""]
        ];

        group.playerIds.forEach((playerId) => {
          const player = context.playerMap.get(playerId);
          groupRows.push([
            player?.studentNo ?? "",
            player?.name ?? "未知选手",
            player?.className || "未填写",
            "",
            Boolean(player?.isSeed) ? "是" : "否",
            playerId === leaderPlayerId ? "✓" : ""
          ]);
        });

        return groupRows;
      })
    ]
  };
}

function buildSingleGroupResultSheets(eventPackage: ExportPackage, groupId: string): SheetSpec[] {
  const context = buildReportContext(eventPackage);
  const group = eventPackage.groups.find((item) => item.id === groupId);

  if (!group) {
    return [
      buildResultsOverviewSheet(eventPackage, []),
      {
        name: "未找到小组",
        rows: [["提示"], ["该小组不存在，无法导出成绩表。"]]
      }
    ];
  }

  const groupIndex = eventPackage.groups.findIndex((item) => item.id === groupId);
  return [
    buildResultsOverviewSheet(eventPackage, [group]),
    buildGroupResultSheet(eventPackage.event, group, groupIndex, context, eventPackage.rankings)
  ];
}

function buildRosterGroupSheet(
  group: Group,
  groupIndex: number,
  context: ReportContext
): SheetSpec {
  const groupPlayers = group.playerIds
    .map((playerId) => context.playerMap.get(playerId))
    .filter(Boolean) as Player[];
  const leaderPlayerId = group.leaderPlayerId ?? "";

  return {
    name: sanitizeSheetName(group.name || `第${groupIndex + 1}组名单`),
    rows: [
      ["小组", "场地", "成员数", "组长"],
      [group.name || `第${groupIndex + 1}组`, groupIndex + 1, groupPlayers.length, ""],
      ["人员编号", "姓名", "系级", "种子选手", "组长"],
      ...groupPlayers.map((player) => [
        player.studentNo,
        player.name,
        player.className || "未填写",
        Boolean(player.isSeed) ? "是" : "否",
        player.id === leaderPlayerId ? "✓" : ""
      ])
    ]
  };
}

function buildResultsOverviewSheet(eventPackage: ExportPackage, groups: Group[]): SheetSpec {
  const { event, matches, rankings, exportedAt } = eventPackage;
  const groupIds = new Set(groups.map((group) => group.id));
  const scopedMatches = groupIds.size === 0 ? matches : matches.filter((match) => groupIds.has(match.groupId));
  const scopedRankings =
    groupIds.size === 0 ? rankings : rankings.filter((ranking) => groupIds.has(ranking.groupId));

  return {
    name: "成绩总览",
    rows: [
      ["项目", "内容"],
      ["赛事名称", event.name],
      ["赛事状态", formatEventStatus(event.status)],
      ["场地数量", event.courtCount],
      ["小组数量", groups.length || event.courtCount],
      ["已完成比赛", scopedMatches.filter((match) => match.status === "completed").length],
      ["记录选手", scopedRankings.length],
      ["导出时间", formatDateTime(exportedAt)]
    ]
  };
}

function buildGroupResultSheet(
  event: ExportPackage["event"],
  group: Group,
  groupIndex: number,
  context: ReportContext,
  rankings: RankingItem[]
): SheetSpec {
  const groupPlayers = group.playerIds.map((playerId) => context.playerMap.get(playerId)).filter(Boolean) as Player[];
  const groupMatches = context.eventPackage.matches.filter((match) => match.groupId === group.id);
  const groupRankings = rankings
    .filter((ranking) => ranking.groupId === group.id)
    .sort((left, right) => left.rank - right.rank || right.wins - left.wins);
  const isDoublesResult = groupRankings.some((ranking) => (ranking.playerIds?.length ?? 1) > 1);

  if (isDoublesResult) {
    return buildDoublesGroupResultSheet(event, group, groupIndex, context, groupRankings, groupMatches);
  }

  const rankingMap = new Map(groupRankings.map((ranking) => [ranking.playerId, ranking]));
  const matrixHeader = [
    "选手",
    ...groupPlayers.map((player) => player.name),
    "胜场",
    "净胜分",
    "排名",
    "分数"
  ];

  const rows: CellValue[][] = [
    ["赛事名称", event.name],
    ["小组", group.name || `第${groupIndex + 1}组`],
    ["场地", `${groupIndex + 1} 号场`],
    matrixHeader
  ];

  groupPlayers.forEach((rowPlayer) => {
    const rowRanking = rankingMap.get(rowPlayer.id);
    const rowCells: CellValue[] = [rowPlayer.name];

    groupPlayers.forEach((colPlayer) => {
      rowCells.push(rowPlayer.id === colPlayer.id ? "-" : getMatchCellScore(groupMatches, rowPlayer.id, colPlayer.id));
    });

    rowCells.push(rowRanking?.wins ?? "");
    rowCells.push(rowRanking?.pointDiff ?? "");
    rowCells.push(rowRanking?.rank ?? "");
    rowCells.push(rowRanking ? getPlayerRankScore(rowPlayer, rowRanking.rank) : "");
    rows.push(rowCells);
  });

  if (groupPlayers.length === 0) {
    rows.push(["", "该小组暂无成员"]);
  }

  return {
    name: `${group.name || `第${groupIndex + 1}组`}成绩`,
    rows,
    compactMatrix: true
  };
}

function getMatchCellScore(matches: Match[], playerAId: string, playerBId: string): string {
  const match = matches.find(
    (item) =>
      (item.playerAId === playerAId && item.playerBId === playerBId) ||
      (item.playerAId === playerBId && item.playerBId === playerAId)
  );

  if (!match || match.status !== "completed" || match.scoreA === null || match.scoreB === null) {
    return "";
  }

  return match.playerAId === playerAId ? `${match.scoreA}:${match.scoreB}` : `${match.scoreB}:${match.scoreA}`;
}

function buildDoublesGroupResultSheet(
  event: ExportPackage["event"],
  group: Group,
  groupIndex: number,
  context: ReportContext,
  groupRankings: RankingItem[],
  groupMatches: Match[]
): SheetSpec {
  const matrixHeader = [
    "组合",
    ...groupRankings.map((ranking) => formatRankingName(ranking, context.playerMap)),
    "胜场",
    "净胜分",
    "排名",
    "成员分数"
  ];
  const rows: CellValue[][] = [
    ["赛事名称", event.name],
    ["小组", group.name || `第${groupIndex + 1}组`],
    ["场地", `${groupIndex + 1} 号场`],
    matrixHeader
  ];

  groupRankings.forEach((rowRanking) => {
    const rowCells: CellValue[] = [formatRankingName(rowRanking, context.playerMap)];

    groupRankings.forEach((colRanking) => {
      rowCells.push(
        rowRanking.playerId === colRanking.playerId
          ? "-"
          : getTeamMatchCellScore(groupMatches, rowRanking, colRanking)
      );
    });

    rowCells.push(rowRanking.wins);
    rowCells.push(rowRanking.pointDiff);
    rowCells.push(rowRanking.rank);
    rowCells.push(formatRankingMemberScores(rowRanking, context.playerMap));
    rows.push(rowCells);
  });

  if (groupRankings.length === 0) {
    rows.push(["", "该小组暂无双打组合"]);
  }

  return {
    name: `${group.name || `第${groupIndex + 1}组`}成绩`,
    rows,
    compactMatrix: true
  };
}

function getTeamMatchCellScore(matches: Match[], left: RankingItem, right: RankingItem): string {
  const match = matches.find((item) => {
    const leftSide = getReportRankingSide(item, left);
    const rightSide = getReportRankingSide(item, right);
    return leftSide && rightSide && leftSide !== rightSide;
  });

  if (!match || match.status !== "completed" || match.scoreA === null || match.scoreB === null) {
    return "";
  }

  return getReportRankingSide(match, left) === "A"
    ? `${match.scoreA}:${match.scoreB}`
    : `${match.scoreB}:${match.scoreA}`;
}

function buildGroupedScheduleSheets(eventPackage: ExportPackage): SheetSpec[] {
  const context = buildReportContext(eventPackage);
  const { event, groups, matches, exportedAt } = eventPackage;
  const groupSchedules = groupMatchesByGroup(groups, matches);

  return [
    buildScheduleOverviewSheet(eventPackage, groupSchedules),
    ...groupSchedules.map((schedule, index) => buildGroupScheduleSheet(event, schedule, context, index))
  ];
}

function buildSingleGroupScheduleSheets(eventPackage: ExportPackage, groupId: string): SheetSpec[] {
  const context = buildReportContext(eventPackage);
  const groupSchedules = groupMatchesByGroup(eventPackage.groups, eventPackage.matches);
  const schedule = groupSchedules.find((item) => item.group.id === groupId);

  if (!schedule) {
    return [
      buildScheduleOverviewSheet(eventPackage, groupSchedules),
      {
        name: "未找到小组",
        rows: [["提示"], ["该小组不存在，无法导出赛程。"]]
      }
    ];
  }

  const groupIndex = groupSchedules.findIndex((item) => item.group.id === groupId);
  return [
    buildScheduleOverviewSheet(eventPackage, [schedule]),
    buildGroupScheduleSheet(eventPackage.event, schedule, context, groupIndex)
  ];
}

function buildScheduleOverviewSheet(
  eventPackage: ExportPackage,
  groupSchedules: GroupScheduleBlock[]
): SheetSpec {
  const { event, matches, exportedAt } = eventPackage;
  const scheduleMatchIds = new Set(groupSchedules.flatMap((schedule) => schedule.matches.map((match) => match.id)));
  const scopedMatches = matches.filter((match) => scheduleMatchIds.has(match.id));

  return {
    name: "赛程总览",
    rows: [
      ["项目", "内容"],
      ["赛事名称", event.name],
      ["赛事状态", formatEventStatus(event.status)],
      ["场地数量", event.courtCount],
      ["小组数量", groupSchedules.length],
      ["比赛数量", scopedMatches.length],
      ["已完成比赛", scopedMatches.filter((match) => match.status === "completed").length],
      ["导出时间", formatDateTime(exportedAt)]
    ]
  };
}

function buildGroupScheduleSheet(
  event: ExportPackage["event"],
  schedule: GroupScheduleBlock,
  context: ReportContext,
  groupIndex: number
): SheetSpec {
  const rows: CellValue[][] = [
    ["赛事名称", event.name],
    ["小组", schedule.group.name || `第${groupIndex + 1}组`],
    ["场地", `${schedule.courtNo} 号场`],
    ["轮次", "场序", "选手A", "选手B", "比分", "胜者", "状态", "轮空选手"]
  ];

  schedule.rounds.forEach(([roundNo, roundMatches], roundIndex) => {
    roundMatches.forEach((match) => {
      rows.push([
        `第${roundNo}轮`,
        match.sequenceNo ?? "",
        formatReportMatchSide(match, "A", context.playerMap),
        formatReportMatchSide(match, "B", context.playerMap),
        formatMatchScore(match),
        formatReportWinner(match, context.playerMap),
        match.status === "completed" ? "已完成" : "未录入",
        ""
      ]);
    });

    const byePlayer = getRoundByePlayer(schedule.group, roundMatches, context.playerMap);
    if (byePlayer) {
      rows.push([`第${roundNo}轮`, "", "", "", "", "", "", `${byePlayer.name} 轮空休息`]);
    }

    if (roundIndex < schedule.rounds.length - 1) {
      rows.push([]);
    }
  });

  if (rows.length === 4) {
    rows.push(["", "", "该小组还没有赛程", "", "", "", "", ""]);
  }

  return {
    name: `${schedule.group.name || `第${groupIndex + 1}组`}赛程`,
    rows
  };
}

function getRoundByePlayer(
  group: Group,
  roundMatches: Match[],
  playerMap: Map<string, Player>
): Player | undefined {
  if (group.playerIds.length % 2 === 0) {
    return undefined;
  }

  const activePlayerIds = new Set<string>();
  roundMatches.forEach((match) => {
    getReportMatchSideIds(match, "A").forEach((playerId) => activePlayerIds.add(playerId));
    getReportMatchSideIds(match, "B").forEach((playerId) => activePlayerIds.add(playerId));
  });

  if (activePlayerIds.size >= group.playerIds.length) {
    return undefined;
  }

  const restPlayerId = group.playerIds.find((playerId) => !activePlayerIds.has(playerId));
  return restPlayerId ? playerMap.get(restPlayerId) : undefined;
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
    seedPlayerIds: []
  }));

  return [...groups, ...fallbackGroups].map((group, index) => {
    const groupMatches = matches
      .filter((match) => match.groupId === group.id)
      .sort(sortScheduleMatches);

    return {
      courtNo: groupMatches[0]?.courtNo ?? index + 1,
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
    .map(([roundNo, roundMatches]) => [roundNo, roundMatches.sort(sortScheduleMatches)]);
}

function sortScheduleMatches(left: Match, right: Match): number {
  return (
    left.roundNo - right.roundNo ||
    left.courtNo - right.courtNo ||
    (left.sequenceNo ?? 0) - (right.sequenceNo ?? 0)
  );
}

function buildGroupedRankingRows(rankings: RankingItem[], context: ReportContext): CellValue[][] {
  const rankingGroups = groupRankingsForReport(rankings, context);

  if (rankingGroups.length === 0) {
    return [["提示"], ["生成赛程并录入比分后会显示小组排名。"]];
  }

  return rankingGroups.flatMap((item, index) => {
    const rows = buildSingleGroupRankingRows(item, context);

    if (index < rankingGroups.length - 1) {
      rows.push([]);
    }

    return rows;
  });
}

function buildGroupedRankingTables(rankings: RankingItem[], context: ReportContext): string[] {
  const rankingGroups = groupRankingsForReport(rankings, context);

  if (rankingGroups.length === 0) {
    return [table([["提示"], ["生成赛程并录入比分后会显示小组排名。"]])];
  }

  return rankingGroups.flatMap((item) => [
    paragraph(`${item.groupName} 排名`, "Heading2"),
    table(
      [
        ["名次", "组合", "分数", "学号", "姓名", "学院", "胜", "负", "得分", "失分", "净胜分", "备注"],
        ...item.rankings.flatMap((ranking) =>
          buildRankingMemberRows(ranking, context).map((row) => row.map((cell) => String(cell)))
        )
      ].concat(item.rankings.length === 0 ? [["", "该小组暂无排名数据", "", "", "", "", "", "", "", "", "", ""]] : []),
      true
    )
  ]);
}

function buildSingleGroupRankingRows(
  item: { groupName: string; rankings: RankingItem[] },
  context: ReportContext
): CellValue[][] {
  const rows: CellValue[][] = [
    [`${item.groupName} 排名`],
    ["名次", "组合", "分数", "学号", "姓名", "学院", "胜", "负", "得分", "失分", "净胜分", "备注"],
    ...item.rankings.flatMap((ranking) => buildRankingMemberRows(ranking, context))
  ];

  if (item.rankings.length === 0) {
    rows.push(["", "该小组暂无排名数据"]);
  }

  return rows;
}

function groupRankingsForReport(
  rankings: RankingItem[],
  context: ReportContext
): Array<{ groupName: string; rankings: RankingItem[] }> {
  const knownGroupIds = new Set(context.eventPackage.groups.map((group) => group.id));
  const fallbackGroupIds = [...new Set(rankings.map((ranking) => ranking.groupId))].filter(
    (groupId) => !knownGroupIds.has(groupId)
  );
  const groups = [
    ...context.eventPackage.groups.map((group, index) => ({
      id: group.id,
      name: group.name || `第${index + 1}组`
    })),
    ...fallbackGroupIds.map((groupId) => ({ id: groupId, name: "未命名小组" }))
  ];

  return groups
    .map((group) => ({
      groupName: group.name,
      rankings: rankings
        .filter((ranking) => ranking.groupId === group.id)
        .sort((left, right) => left.rank - right.rank || right.wins - left.wins)
    }));
}

function buildRankingMemberRows(ranking: RankingItem, context: ReportContext): CellValue[][] {
  const rankingPlayers = getRankingPlayers(ranking, context.playerMap);

  return [
    [
      ranking.rank,
      formatRankingName(ranking, context.playerMap),
      rankingPlayers.map((player) => getPlayerRankScore(player, ranking.rank)).join(" / "),
      rankingPlayers.map((player) => player?.studentNo ?? "").join(" / "),
      rankingPlayers.map((player) => player?.name ?? "未知选手").join(" / "),
      rankingPlayers.map((player) => player?.className || "未填写").join(" / "),
      ranking.wins,
      ranking.losses,
      ranking.pointsFor,
      ranking.pointsAgainst,
      ranking.pointDiff,
      ranking.tieNote
    ]
  ];
}

function getRankingPlayers(ranking: RankingItem, playerMap: Map<string, Player>): Player[] {
  const playerIds = getRankingPlayerIds(ranking);
  const players = playerIds
    .map((playerId) => playerMap.get(playerId))
    .filter((player): player is Player => Boolean(player));

  return players.length > 0
    ? players
    : [
        {
          id: ranking.playerId,
          eventId: "",
          name: "未知选手",
          studentNo: "",
          className: "",
          note: "",
          isSeed: false
        }
      ];
}

function getRankingPlayerIds(ranking: RankingItem): string[] {
  return ranking.playerIds?.length ? ranking.playerIds : [ranking.playerId];
}

function formatRankingName(ranking: RankingItem, playerMap: Map<string, Player>): string {
  return getRankingPlayers(ranking, playerMap).map((player) => player.name).join(" / ");
}

function formatRankingMemberScores(ranking: RankingItem, playerMap: Map<string, Player>): string {
  return getRankingPlayers(ranking, playerMap)
    .map((player) => `${player.name} ${getPlayerRankScore(player, ranking.rank) || "-"}`)
    .join("；");
}

function getPlayerRankScore(player: Player, rank: number): CellValue {
  return player.finalScore ?? calculateRankScore(rank);
}

function buildReportContext(eventPackage: ExportPackage): ReportContext {
  return {
    eventPackage,
    groupMap: new Map(eventPackage.groups.map((group) => [group.id, group])),
    playerMap: new Map(eventPackage.players.map((player) => [player.id, player]))
  };
}

function buildWorksheetXml(sheet: SheetSpec): string {
  const { rows } = sheet;
  const columnCount = Math.max(...rows.map((row) => row.length), 1);
  const columns = Array.from({ length: columnCount }, (_item, index) => {
    const width = getColumnWidth(index, columnCount, Boolean(sheet.compactMatrix));
    return `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`;
  }).join("");
  const rowXml = rows
    .map((row, rowIndex) => {
      const cells = row
        .map((cell, columnIndex) =>
          buildCellXml(cell, columnIndex, rowIndex, getCellStyleId(rowIndex, columnIndex, Boolean(sheet.compactMatrix)))
        )
        .join("");
      const height = sheet.compactMatrix ? ' ht="18" customHeight="1"' : "";
      return `<row r="${rowIndex + 1}"${height}>${cells}</row>`;
    })
    .join("");
  const sheetViews = sheet.compactMatrix
    ? '<sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="4" topLeftCell="B5" activePane="bottomRight" state="frozen"/><selection pane="bottomRight"/></sheetView></sheetViews>'
    : "";
  const sheetFormat = sheet.compactMatrix ? '<sheetFormatPr defaultRowHeight="18"/>' : "";

  return xmlDeclaration(
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${sheetViews}${sheetFormat}<cols>${columns}</cols><sheetData>${rowXml}</sheetData></worksheet>`
  );
}

function getColumnWidth(columnIndex: number, columnCount: number, compactMatrix: boolean): number {
  if (!compactMatrix) {
    return columnIndex === 0 ? 18 : columnIndex === 1 ? 16 : 14;
  }

  if (columnIndex === 0) {
    return 10;
  }

  if (columnIndex >= columnCount - 4) {
    return columnIndex === columnCount - 3 ? 8 : 7;
  }

  return 7.4;
}

function calculateRankScore(rank: number | undefined): CellValue {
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

function getCellStyleId(rowIndex: number, columnIndex: number, compactMatrix: boolean): number {
  if (!compactMatrix) {
    return rowIndex === 0 ? 1 : 0;
  }

  if (rowIndex === 3) {
    return 3;
  }

  if (rowIndex > 3) {
    return columnIndex === 0 ? 2 : 4;
  }

  return rowIndex === 0 ? 1 : 0;
}

function buildCellXml(cell: CellValue, columnIndex: number, rowIndex: number, styleId: number): string {
  const ref = `${columnName(columnIndex)}${rowIndex + 1}`;
  const style = styleId > 0 ? ` s="${styleId}"` : "";

  if (typeof cell === "number" && Number.isFinite(cell)) {
    return `<c r="${ref}"${style}><v>${cell}</v></c>`;
  }

  return `<c r="${ref}" t="inlineStr"${style}><is><t>${escapeXml(String(cell))}</t></is></c>`;
}

function buildWorkbookXml(sheets: SheetSpec[]): string {
  const sheetXml = sheets
    .map(
      (sheet, index) =>
        `<sheet name="${escapeXmlAttribute(sanitizeSheetName(sheet.name))}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`
    )
    .join("");

  return xmlDeclaration(
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheetXml}</sheets></workbook>`
  );
}

function buildWorkbookRelationships(sheetCount: number): string {
  const sheetRelationships = Array.from({ length: sheetCount }, (_item, index) =>
    `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`
  ).join("");
  const styleId = sheetCount + 1;

  return xmlDeclaration(
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheetRelationships}<Relationship Id="rId${styleId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`
  );
}

function buildWorkbookStyles(): string {
  return xmlDeclaration(
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><name val="Arial"/><family val="2"/></font><font><b/><name val="Arial"/><family val="2"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFD9DEE7"/></left><right style="thin"><color rgb="FFD9DEE7"/></right><top style="thin"><color rgb="FFD9DEE7"/></top><bottom style="thin"><color rgb="FFD9DEE7"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf><xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
  );
}

function buildXlsxContentTypes(sheetCount: number): string {
  const sheetOverrides = Array.from({ length: sheetCount }, (_item, index) =>
    `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
  ).join("");

  return xmlDeclaration(
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheetOverrides}</Types>`
  );
}

function buildDocumentXml(eventPackage: ExportPackage): string {
  const context = buildReportContext(eventPackage);
  const { event, players, groups, matches, rankings, exportedAt } = eventPackage;
  const children = [
    paragraph(event.name, "Title"),
    paragraph(`导出时间：${formatDateTime(exportedAt)}    赛事状态：${formatEventStatus(event.status)}`),
    heading("赛事概览"),
    table([
      ["场地数量", String(event.courtCount)],
      ["选手数量", String(players.length)],
      ["小组数量", String(groups.length)],
      ["比赛数量", String(matches.length)],
      ["已完成比赛", String(matches.filter((match) => match.status === "completed").length)]
    ]),
    heading("分组名单"),
    ...groups.map((group, index) =>
      table(
        [
          [`${group.name || `第${index + 1}组`}（${index + 1} 号场）`, "学号", "学院", "种子"],
          ...group.playerIds.map((playerId) => {
            const player = context.playerMap.get(playerId);
            return [
              player?.name ?? "未知选手",
              player?.studentNo ?? "",
              player?.className || "未填写",
              Boolean(player?.isSeed) ? "是" : "否"
            ];
          })
        ],
        true
      )
    ),
    heading("赛程"),
    table(
      [
        ["小组", "场地", "轮次", "场序", "对阵", "比分", "状态"],
        ...matches.map((match) => {
          const group = context.groupMap.get(match.groupId);
          return [
            group?.name ?? "未命名小组",
            `${match.courtNo}号场`,
            `第${match.roundNo}轮`,
            `第${match.sequenceNo}场`,
            `${formatReportMatchSide(match, "A", context.playerMap)} vs ${formatReportMatchSide(match, "B", context.playerMap)}`,
            formatMatchScore(match),
            match.status === "completed" ? "已完成" : "未录入"
          ];
        })
      ],
      true
    ),
    heading("小组排名"),
    ...buildGroupedRankingTables(rankings, context)
  ].join("");

  return xmlDeclaration(
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${children}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`
  );
}

function paragraph(text: string, style?: string): string {
  const paragraphStyle = style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : "";
  return `<w:p>${paragraphStyle}<w:r><w:t>${escapeXml(text)}</w:t></w:r></w:p>`;
}

function heading(text: string): string {
  return paragraph(text, "Heading1");
}

function table(rows: CellValue[][], header = false): string {
  const rowXml = rows
    .map((row, rowIndex) => {
      const cells = row
        .map((cell) => {
          const shading = header && rowIndex === 0 ? '<w:shd w:fill="EFF4EA"/>' : "";
          return `<w:tc><w:tcPr><w:tcW w:w="2400" w:type="dxa"/>${shading}</w:tcPr>${paragraph(String(cell))}</w:tc>`;
        })
        .join("");
      return `<w:tr>${cells}</w:tr>`;
    })
    .join("");

  return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="D8DED4"/><w:left w:val="single" w:sz="4" w:space="0" w:color="D8DED4"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="D8DED4"/><w:right w:val="single" w:sz="4" w:space="0" w:color="D8DED4"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="D8DED4"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="D8DED4"/></w:tblBorders></w:tblPr>${rowXml}</w:tbl>`;
}

function buildDocxContentTypes(): string {
  return xmlDeclaration(
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`
  );
}

function buildDocumentStyles(): string {
  return xmlDeclaration(
    `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Microsoft YaHei"/><w:sz w:val="21"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="34"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="280" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:color w:val="1F6F4D"/><w:sz w:val="26"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="180" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:color w:val="2F6F50"/><w:sz w:val="23"/></w:rPr></w:style></w:styles>`
  );
}

function buildPackageRelationships(officeDocumentTarget: string): string {
  return xmlDeclaration(
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="${escapeXmlAttribute(officeDocumentTarget)}"/></Relationships>`
  );
}

function buildDocumentRelationships(): string {
  return xmlDeclaration(
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'
  );
}

function buildCoreProperties(title: string, exportedAt: string): string {
  return xmlDeclaration(
    `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${escapeXml(title)}</dc:title><dc:creator>网球课堂计分系统</dc:creator><cp:lastModifiedBy>网球课堂计分系统</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${escapeXml(exportedAt)}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${escapeXml(exportedAt)}</dcterms:modified></cp:coreProperties>`
  );
}

function buildAppProperties(application: string): string {
  return xmlDeclaration(
    `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>${escapeXml(application)}</Application></Properties>`
  );
}

function xmlDeclaration(content: string): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${content}`;
}

function xmlFile(content: string): Uint8Array {
  return strToU8(content);
}

function columnName(index: number): string {
  let value = index + 1;
  let name = "";

  while (value > 0) {
    const remainder = (value - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    value = Math.floor((value - 1) / 26);
  }

  return name;
}

function sanitizeSheetName(name: string): string {
  return name.replace(/[\[\]*?/\\:]/g, " ").slice(0, 31) || "Sheet";
}

function ensureUniqueSheetNames(sheets: SheetSpec[]): SheetSpec[] {
  const usedNames = new Set<string>();

  return sheets.map((sheet, index) => ({
    ...sheet,
    name: buildUniqueSheetName(sheet.name || `Sheet${index + 1}`, usedNames)
  }));
}

function buildUniqueSheetName(name: string, usedNames: Set<string>): string {
  const baseName = sanitizeSheetName(name);
  let nextName = baseName;
  let suffixIndex = 2;

  while (usedNames.has(nextName)) {
    const suffix = ` (${suffixIndex})`;
    nextName = `${baseName.slice(0, Math.max(1, 31 - suffix.length))}${suffix}`;
    suffixIndex += 1;
  }

  usedNames.add(nextName);
  return nextName;
}

function formatMatchScore(match: Match): string {
  return match.status === "completed" ? `${match.scoreA}:${match.scoreB}` : "";
}

function getReportMatchSideIds(match: Match, side: "A" | "B"): string[] {
  return side === "A"
    ? match.playerATeamIds?.length
      ? match.playerATeamIds
      : [match.playerAId]
    : match.playerBTeamIds?.length
      ? match.playerBTeamIds
      : [match.playerBId];
}

function getReportRankingSide(match: Match, ranking: RankingItem): "A" | "B" | null {
  if (reportMatchSideEqualsRanking(match, "A", ranking)) {
    return "A";
  }

  if (reportMatchSideEqualsRanking(match, "B", ranking)) {
    return "B";
  }

  return null;
}

function reportMatchSideEqualsRanking(match: Match, side: "A" | "B", ranking: RankingItem): boolean {
  const rankingPlayerIds = getRankingPlayerIds(ranking);
  const sidePlayerIds = getReportMatchSideIds(match, side);

  return rankingPlayerIds.length > 1
    ? buildReportTeamId(rankingPlayerIds) === buildReportTeamId(sidePlayerIds)
    : Boolean(rankingPlayerIds[0] && sidePlayerIds.includes(rankingPlayerIds[0]));
}

function buildReportTeamId(playerIds: string[]): string {
  return [...playerIds].sort((left, right) => left.localeCompare(right)).join("+");
}

function formatReportMatchSide(
  match: Match,
  side: "A" | "B",
  playerMap: Map<string, Player>
): string {
  return getReportMatchSideIds(match, side)
    .map((playerId) => playerMap.get(playerId)?.name ?? "未知选手")
    .join(" / ");
}

function formatReportWinner(match: Match, playerMap: Map<string, Player>): string {
  if (match.status !== "completed" || match.scoreA === null || match.scoreB === null) {
    return "";
  }

  return formatReportMatchSide(match, match.scoreA > match.scoreB ? "A" : "B", playerMap);
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("zh-CN");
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

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function escapeXmlAttribute(value: string): string {
  return escapeXml(value);
}
