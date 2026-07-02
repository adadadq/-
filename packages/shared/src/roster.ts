import type { DoublesLevel, ImportErrorItem, PlayerDraft, RosterParseResult } from "./types.js";

type RosterSource = "paste" | "csv";
type ParsedRosterRow = Required<Omit<PlayerDraft, "doublesLevel">> & {
  doublesLevel?: DoublesLevel;
  rawDoublesLevel?: string;
};

const nameHeaders = new Set(["姓名", "名字", "name", "studentname", "student_name"]);
const studentNoHeaders = new Set([
  "学号",
  "编号",
  "学号/编号",
  "studentno",
  "student_no",
  "id",
  "number"
]);
const classHeaders = new Set(["班级", "class", "classname", "class_name"]);
const academyHeaders = new Set(["学院", "院系", "college", "academy", "department"]);
const noteHeaders = new Set(["备注", "note", "notes", "remark"]);
const seedHeaders = new Set([
  "是否为种子选手",
  "是否种子",
  "种子",
  "种子选手",
  "isseed",
  "is_seed",
  "seed"
]);
const doublesLevelHeaders = new Set([
  "组别",
  "双打组别",
  "双打等级",
  "等级",
  "level",
  "doubleslevel",
  "doubles_level"
]);
const seedTrueValues = new Set(["是", "打勾", "勾", "√", "✓", "true", "1", "yes", "y"]);

export function parseRosterText(text: string, source: RosterSource): RosterParseResult {
  const rows = source === "csv" ? parseCsvRows(text) : parsePastedRows(text);
  const errors: ImportErrorItem[] = [];
  const players: PlayerDraft[] = [];

  if (rows.length === 0) {
    return {
      players,
      errors: [{ row: 1, field: "row", message: "名单内容为空" }]
    };
  }

  const header = getHeaderMap(rows[0] ?? []);
  const startIndex = header.hasHeader ? 1 : 0;

  rows.slice(startIndex).forEach((row, index) => {
    const rowNumber = startIndex + index + 1;
    const draft = header.hasHeader ? fromHeaderRow(row, header) : fromPlainRow(row);
    const name = draft.name.trim();
    const studentNo = draft.studentNo.trim();

    if (!name && !studentNo && !draft.className?.trim() && !draft.note?.trim() && !draft.isSeed) {
      return;
    }

    if (!name) {
      errors.push({ row: rowNumber, field: "name", message: "缺少姓名" });
    }

    if (!studentNo) {
      errors.push({ row: rowNumber, field: "studentNo", message: "缺少学号/编号" });
    }

    const rawDoublesLevel = draft.rawDoublesLevel?.trim() ?? "";
    if (rawDoublesLevel && !draft.doublesLevel) {
      errors.push({
        row: rowNumber,
        field: "doublesLevel",
        message: "双打组别只能填写甲、乙、丙或 A、B、C"
      });
    }

    if (name && studentNo) {
      players.push({
        name,
        studentNo,
        className: draft.className?.trim() ?? "",
        note: draft.note?.trim() ?? "",
        isSeed: draft.isSeed,
        doublesLevel: draft.doublesLevel
      });
    }
  });

  const seen = new Map<string, number>();
  players.forEach((player, index) => {
    const previousRow = seen.get(player.studentNo);
    const currentRow = startIndex + index + 1;

    if (previousRow) {
      errors.push({
        row: currentRow,
        field: "studentNo",
        message: `学号/编号与第 ${previousRow} 行重复`
      });
    } else {
      seen.set(player.studentNo, currentRow);
    }
  });

  return { players: errors.length > 0 ? [] : players, errors };
}

function parsePastedRows(text: string): string[][] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => {
      if (line.includes("\t")) {
        return line.split("\t").map((cell) => cell.trim());
      }

      if (line.includes(",")) {
        return line.split(",").map((cell) => cell.trim());
      }

      return line.split(/\s+/).map((cell) => cell.trim());
    });
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let current = "";
  let row: string[] = [];
  let inQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];

    if (char === "\"" && next === "\"") {
      current += "\"";
      index += 1;
      continue;
    }

    if (char === "\"") {
      inQuotes = !inQuotes;
      continue;
    }

    if (char === "," && !inQuotes) {
      row.push(current.trim());
      current = "";
      continue;
    }

    if ((char === "\n" || char === "\r") && !inQuotes) {
      if (char === "\r" && next === "\n") {
        index += 1;
      }
      row.push(current.trim());
      pushNonEmptyRow(rows, row);
      row = [];
      current = "";
      continue;
    }

    current += char;
  }

  row.push(current.trim());
  pushNonEmptyRow(rows, row);

  return rows;
}

function pushNonEmptyRow(rows: string[][], row: string[]): void {
  if (row.some((cell) => cell.length > 0)) {
    rows.push(row);
  }
}

function getHeaderMap(row: string[]) {
  const normalized = row.map(normalizeHeader);
  const nameIndex = normalized.findIndex((cell) => nameHeaders.has(cell));
  const studentNoIndex = normalized.findIndex((cell) => studentNoHeaders.has(cell));
  const classIndex = normalized.findIndex(
    (cell) => classHeaders.has(cell) || academyHeaders.has(cell)
  );
  const noteIndex = normalized.findIndex((cell) => noteHeaders.has(cell));
  const seedIndex = normalized.findIndex((cell) => seedHeaders.has(cell));
  const doublesLevelIndex = normalized.findIndex((cell) => doublesLevelHeaders.has(cell));

  return {
    hasHeader: nameIndex >= 0 && studentNoIndex >= 0,
    nameIndex,
    studentNoIndex,
    classIndex,
    noteIndex,
    seedIndex,
    doublesLevelIndex
  };
}

function normalizeHeader(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, "");
}

function fromHeaderRow(
  row: string[],
  header: ReturnType<typeof getHeaderMap>
): ParsedRosterRow {
  const seedCell = header.seedIndex >= 0 ? row[header.seedIndex] ?? "" : "";
  const shiftedDoublesLevel =
    header.doublesLevelIndex >= 0 &&
    row[header.doublesLevelIndex] === undefined &&
    parseDoublesLevel(seedCell);
  const rawDoublesLevel =
    header.doublesLevelIndex >= 0
      ? shiftedDoublesLevel
        ? seedCell
        : row[header.doublesLevelIndex] ?? ""
      : "";

  return {
    name: row[header.nameIndex] ?? "",
    studentNo: row[header.studentNoIndex] ?? "",
    className: header.classIndex >= 0 ? row[header.classIndex] ?? "" : "",
    note: header.noteIndex >= 0 ? row[header.noteIndex] ?? "" : "",
    isSeed: header.seedIndex >= 0 && !shiftedDoublesLevel ? parseSeedFlag(seedCell) : false,
    doublesLevel: parseDoublesLevel(rawDoublesLevel),
    rawDoublesLevel
  };
}

function fromPlainRow(row: string[]): ParsedRosterRow {
  const fourthCell = row[3] ?? "";
  const fifthCell = row[4] ?? "";
  const fourthCellDoublesLevel = parseDoublesLevel(fourthCell);
  const rawDoublesLevel = row.length > 4 ? fifthCell : fourthCellDoublesLevel ? fourthCell : "";

  return {
    studentNo: row[0] ?? "",
    name: row[1] ?? "",
    className: row[2] ?? "",
    note: "",
    isSeed: parseSeedFlag(fourthCell),
    doublesLevel: parseDoublesLevel(rawDoublesLevel),
    rawDoublesLevel
  };
}

function parseSeedFlag(value: string): boolean {
  return seedTrueValues.has(value.trim().toLowerCase());
}

function parseDoublesLevel(value: string): DoublesLevel | undefined {
  const normalized = value.trim().toLowerCase();

  if (!normalized) {
    return undefined;
  }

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
