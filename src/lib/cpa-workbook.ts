import type { Account, Category, CpaNoteRow, Entity, Transaction, TransactionType } from "./types";

// Builds the multi-tab "CPA workbook": per entity an Expense Summary tab followed
// by one tab per account, then a Contributions & Notes tab. Summary cells are live
// SUMIFS formulas pointing at the account tabs (with cached values so previewers
// that don't recalculate still show numbers).

export interface CpaWorkbookInput {
  year: number;
  entities: Entity[];
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  notes: Record<string, CpaNoteRow[]>; // keyed by entityId
  includeExtraColumns: boolean;
}

export interface CpaWorkbookPlan {
  sheets: { name: string; kind: "summary" | "account" | "notes"; rows: number }[];
  warnings: string[];
  uncategorizedCount: number;
}

type Section = "Income" | "Expense" | "Not in P&L";

interface Classified {
  t: Transaction;
  stmt: number; // statement-sign amount (matches the bank/card statement)
  section: Section;
  cls: string;
}

interface AcctInfo {
  account: Account;
  tabName: string;
  header: string;
  liability: boolean;
  rows: Classified[];
  extraCols: string[];
  lastRow: number; // last data row (1-based)
  totalRow: number;
}

export const DEFAULT_NOTE_LABELS = ["Business miles", "Home office sq ft", "Total home sq ft", "Other notes"];

const LIABILITY_TYPES = new Set(["Credit Card", "Loan", "Other Liability"]);
const NON_PNL_LABEL: Partial<Record<TransactionType, string>> = {
  Transfer: "Transfers (incl. card payments)",
  "Owner Draw": "Member Distribution",
  "Owner Contribution": "Member Contribution",
  Loan: "Loan proceeds",
  "Loan Payment": "Loan payments",
  Personal: "Personal (not business)",
};

const MONEY_FMT = '#,##0.00_);(#,##0.00);"-"??_)';
const round2 = (n: number) => Math.round(n * 100) / 100;

function classify(t: Transaction, acct: Account, catById: Map<string, Category>): Classified {
  const liability = LIABILITY_TYPES.has(acct.type);
  const stmt = liability
    ? t.direction === "debit" ? t.amount : -t.amount
    : t.direction === "credit" ? t.amount : -t.amount;

  const nonPnl = NON_PNL_LABEL[t.type];
  const cat = t.categoryId ? catById.get(t.categoryId) : undefined;
  if (nonPnl) {
    return { t, stmt, section: "Not in P&L", cls: cat?.name ?? nonPnl };
  }
  if (cat) {
    return { t, stmt, section: cat.group === "Income" ? "Income" : "Expense", cls: cat.name };
  }
  return t.type === "Income"
    ? { t, stmt, section: "Income", cls: "Uncategorized income" }
    : { t, stmt, section: "Expense", cls: "Uncategorized expense" };
}

// P&L-positive effect of a classified row on its own summary line.
function summaryValue(c: Classified, liability: boolean): number {
  if (c.section === "Income") return liability ? -c.stmt : c.stmt;
  if (c.section === "Expense") return liability ? c.stmt : -c.stmt;
  return c.stmt;
}

function isoToUtcDate(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

function safeSheetName(raw: string, used: Set<string>): string {
  let name = raw.replace(/[\[\]:*?/\\]/g, "-").replace(/^'+|'+$/g, "").trim() || "Sheet";
  if (name.length > 31) name = name.slice(0, 31).trim();
  let candidate = name;
  let n = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffix = ` (${n++})`;
    candidate = name.slice(0, 31 - suffix.length).trim() + suffix;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function quoteSheet(name: string): string {
  return `'${name.replace(/'/g, "''")}'`;
}

// "Laketown Holdings" + "Laketown Industrial" -> "Holdings", "Industrial"
function shortEntityNames(entities: Entity[]): Map<string, string> {
  const out = new Map<string, string>();
  const tokens = entities.map((e) => e.name.trim().split(/\s+/));
  let common = 0;
  if (entities.length > 1) {
    const min = Math.min(...tokens.map((t) => t.length));
    while (common < min - 1 && tokens.every((t) => t[common].toLowerCase() === tokens[0][common].toLowerCase())) common++;
  }
  entities.forEach((e, i) => out.set(e.id, tokens[i].slice(common).join(" ") || e.name));
  return out;
}

function accountLabel(a: Account): string {
  const four = a.lastFour?.trim();
  return four && !a.name.includes(four) ? `${a.name} ${four}` : a.name;
}

function criterion(text: string): string {
  // exact-match criterion; escape wildcards and force text equality
  return "=" + text.replace(/~/g, "~~").replace(/\*/g, "~*").replace(/\?/g, "~?");
}

function build(input: CpaWorkbookInput) {
  const { year, entities, accounts, categories, transactions } = input;
  const catById = new Map(categories.map((c) => [c.id, c]));
  const shortNames = shortEntityNames(entities);
  const usedSheets = new Set<string>();
  const warnings: string[] = [];
  let uncategorizedCount = 0;

  const perEntity = entities.map((entity) => {
    const short = shortNames.get(entity.id)!;
    const summaryName = safeSheetName(`${short} Expense Summary`, usedSheets);
    const entAccounts = accounts
      .filter((a) => a.entityId === entity.id)
      .sort((a, b) => Number(LIABILITY_TYPES.has(a.type)) - Number(LIABILITY_TYPES.has(b.type)) || a.name.localeCompare(b.name));

    const infos: AcctInfo[] = [];
    for (const account of entAccounts) {
      const rows = transactions
        .filter((t) => t.accountId === account.id && !t.ignored && t.date.startsWith(`${year}-`))
        .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt))
        .map((t) => classify(t, account, catById));
      if (rows.length === 0) continue;
      uncategorizedCount += rows.filter((r) => r.cls.startsWith("Uncategorized")).length;
      const extraCols: string[] = [];
      if (input.includeExtraColumns) {
        for (const r of rows) for (const k of Object.keys(r.t.customFields ?? {})) if (!extraCols.includes(k)) extraCols.push(k);
      }
      const label = accountLabel(account);
      const tabName = safeSheetName(`${year} ${short} ${label}`, usedSheets);
      infos.push({
        account, tabName, header: label, liability: LIABILITY_TYPES.has(account.type), rows, extraCols,
        lastRow: rows.length + 1, totalRow: rows.length + 3,
      });
    }
    return { entity, short, summaryName, infos };
  }).filter((e) => e.infos.length > 0);

  const skipped = entities.filter((e) => !perEntity.some((p) => p.entity.id === e.id));
  for (const e of skipped) warnings.push(`${e.name} has no transactions in ${year}, so it was left out.`);
  if (uncategorizedCount > 0) {
    warnings.push(`${uncategorizedCount} transaction${uncategorizedCount === 1 ? " is" : "s are"} uncategorized. They appear as "Uncategorized" lines on the Expense Summary.`);
  }
  for (const p of perEntity) for (const i of p.infos) {
    const wanted = `${year} ${p.short} ${i.header}`;
    if (i.tabName !== wanted) warnings.push(`Tab name shortened to fit Excel's 31-character limit: "${i.tabName}".`);
  }
  const notesName = safeSheetName("Contributions & Notes", usedSheets);
  return { perEntity, notesName, warnings, uncategorizedCount };
}

export function planCpaWorkbook(input: CpaWorkbookInput): CpaWorkbookPlan {
  const b = build(input);
  const sheets: CpaWorkbookPlan["sheets"] = [];
  for (const p of b.perEntity) {
    sheets.push({ name: p.summaryName, kind: "summary", rows: 0 });
    for (const i of p.infos) sheets.push({ name: i.tabName, kind: "account", rows: i.rows.length });
  }
  if (b.perEntity.length > 0) sheets.push({ name: b.notesName, kind: "notes", rows: 0 });
  return { sheets, warnings: b.warnings, uncategorizedCount: b.uncategorizedCount };
}

export async function buildCpaWorkbook(input: CpaWorkbookInput): Promise<ArrayBuffer> {
  const ExcelJS = (await import("exceljs")).default ?? (await import("exceljs"));
  const b = build(input);
  const wb = new ExcelJS.Workbook();
  wb.creator = "KwikBookz";
  wb.created = new Date();

  const BASE_FONT = { name: "Calibri", size: 11 };
  const HEAD_FILL = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFE8EDF2" } };
  const SECTION_FILL = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFF3F5F7" } };
  const WARN_FILL = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFFFF4CC" } };
  const thinTop = { top: { style: "thin" as const } };
  const thinBottom = { bottom: { style: "thin" as const } };

  const colLetter = (n: number): string => {
    let s = "";
    while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
    return s;
  };

  for (const p of b.perEntity) {
    const summary = wb.addWorksheet(p.summaryName);
    // ---------- account tabs (created after the summary so tab order is summary, accounts) ----------
    const acctSheets = p.infos.map((info) => wb.addWorksheet(info.tabName));

    p.infos.forEach((info, idx) => {
      const ws = acctSheets[idx];
      const fixed = ["Date", "Description", "Amount", "Class", "Section", "Type", "Memo", "Receipt"];
      const headers = [...fixed, ...info.extraCols];
      ws.addRow(headers);
      const head = ws.getRow(1);
      head.font = { ...BASE_FONT, bold: true };
      head.fill = HEAD_FILL;
      head.border = thinBottom;
      ws.views = [{ state: "frozen", ySplit: 1 }];
      ws.columns = headers.map((h, i) => ({ width: [11, 46, 14, 30, 12, 18, 30, 9][i] ?? 26 }));

      for (const r of info.rows) {
        const t = r.t;
        const extras = info.extraCols.map((k) => t.customFields?.[k] ?? "");
        const row = ws.addRow([
          isoToUtcDate(t.date), t.description, round2(r.stmt), r.cls, r.section, t.type, t.memo ?? "",
          t.documentIds.length > 0 ? "Yes" : "", ...extras,
        ]);
        row.font = BASE_FONT;
        row.getCell(1).numFmt = "mm/dd/yyyy";
        row.getCell(3).numFmt = MONEY_FMT;
        row.alignment = { vertical: "top" };
        if (r.cls.startsWith("Uncategorized")) row.getCell(4).fill = WARN_FILL;
      }
      const tot = ws.getRow(info.totalRow);
      tot.getCell(2).value = "Total";
      tot.getCell(3).value = {
        formula: `SUM(C2:C${info.lastRow})`,
        result: round2(info.rows.reduce((s, r) => s + r.stmt, 0)),
      };
      tot.getCell(3).numFmt = MONEY_FMT;
      tot.font = { ...BASE_FONT, bold: true };
      tot.getCell(2).border = thinTop;
      tot.getCell(3).border = thinTop;
    });

    // ---------- expense summary ----------
    const nA = p.infos.length;
    const totalCol = nA + 2; // column index of "Total"
    summary.columns = [{ width: 38 }, ...p.infos.map(() => ({ width: 18 })), { width: 16 }];
    summary.getCell("A1").value = `${p.entity.name} Expense Summary - ${input.year}`;
    summary.getCell("A1").font = { ...BASE_FONT, size: 14, bold: true };
    summary.getCell("A2").value = "Classes from every account added together. Amounts link to the account tabs.";
    summary.getCell("A2").font = { ...BASE_FONT, italic: true, color: { argb: "FF6B7280" } };

    const HEAD = 4;
    const hr = summary.getRow(HEAD);
    hr.getCell(1).value = "Class";
    p.infos.forEach((i, k) => { hr.getCell(k + 2).value = i.header; });
    hr.getCell(totalCol).value = "Total";
    hr.font = { ...BASE_FONT, bold: true };
    hr.fill = HEAD_FILL;
    hr.border = thinBottom;
    for (let c = 2; c <= totalCol; c++) hr.getCell(c).alignment = { horizontal: "right" };
    summary.views = [{ state: "frozen", ySplit: HEAD }];

    // cached sums per account / section / class
    const sums = new Map<string, number>();
    const key = (ai: number, s: Section, cls: string) => `${ai}|${s}|${cls}`;
    p.infos.forEach((info, ai) => info.rows.forEach((r) => {
      const k = key(ai, r.section, r.cls);
      sums.set(k, (sums.get(k) ?? 0) + summaryValue(r, info.liability));
    }));
    const classesFor = (s: Section) => {
      const set = new Set<string>();
      p.infos.forEach((info) => info.rows.forEach((r) => { if (r.section === s) set.add(r.cls); }));
      return [...set].sort((a, b) => {
        const ua = a.startsWith("Uncategorized"), ub = b.startsWith("Uncategorized");
        return ua === ub ? a.localeCompare(b) : ua ? 1 : -1;
      });
    };

    let row = HEAD + 1;
    const sectionTotalRow: Partial<Record<Section, number>> = {};
    const sectionTotalVal: Record<Section, number[]> = { Income: [], Expense: [], "Not in P&L": [] };

    const writeSection = (section: Section, title: string, withTotalCol: boolean) => {
      const sr = summary.getRow(row++);
      sr.getCell(1).value = title;
      sr.font = { ...BASE_FONT, bold: true };
      sr.fill = SECTION_FILL;
      for (let c = 2; c <= totalCol; c++) sr.getCell(c).fill = SECTION_FILL;
      const classes = classesFor(section);
      const first = row;
      const colTotals = new Array(nA).fill(0);
      for (const cls of classes) {
        const r = summary.getRow(row);
        r.getCell(1).value = cls;
        r.font = BASE_FONT;
        if (cls.startsWith("Uncategorized")) r.getCell(1).font = { ...BASE_FONT, color: { argb: "FFB45309" } };
        let rowTotal = 0;
        p.infos.forEach((info, ai) => {
          const raw = sums.get(key(ai, section, cls)) ?? 0;
          const val = round2(raw);
          const sign = section === "Income" ? (info.liability ? "-" : "") : section === "Expense" ? (info.liability ? "" : "-") : "";
          const rng = (col: string) => `${quoteSheet(info.tabName)}!$${col}$2:$${col}$${info.lastRow}`;
          const cell = r.getCell(ai + 2);
          cell.value = {
            formula: `${sign}SUMIFS(${rng("C")},${rng("D")},"${criterion(cls).replace(/"/g, '""')}",${rng("E")},"${section}")`,
            result: val,
          };
          cell.numFmt = MONEY_FMT;
          rowTotal += val;
          colTotals[ai] += val;
        });
        if (withTotalCol) {
          const tc = r.getCell(totalCol);
          tc.value = { formula: `SUM(B${row}:${colLetter(nA + 1)}${row})`, result: round2(rowTotal) };
          tc.numFmt = MONEY_FMT;
        }
        row++;
      }
      const last = row - 1;
      if (section !== "Not in P&L") {
        const tr = summary.getRow(row);
        tr.getCell(1).value = section === "Income" ? "Total Income" : "Total Expenses";
        tr.font = { ...BASE_FONT, bold: true };
        for (let c = 1; c <= totalCol; c++) tr.getCell(c).border = thinTop;
        for (let c = 2; c <= (withTotalCol ? totalCol : nA + 1); c++) {
          const L = colLetter(c);
          const v = c === totalCol ? colTotals.reduce((s, x) => s + x, 0) : colTotals[c - 2];
          const cell = tr.getCell(c);
          cell.value = classes.length === 0 ? 0 : { formula: `SUM(${L}${first}:${L}${last})`, result: round2(v) };
          cell.numFmt = MONEY_FMT;
        }
        sectionTotalRow[section] = row;
        sectionTotalVal[section] = [...colTotals.map(round2), round2(colTotals.reduce((s, x) => s + x, 0))];
        row += 2;
      } else {
        // per-account only; combining statement signs across bank + card accounts isn't meaningful
        if (classes.length > 0) {
          const tr = summary.getRow(row);
          tr.getCell(1).value = "Net, by account (statement sign)";
          tr.font = { ...BASE_FONT, bold: true };
          for (let c = 1; c <= nA + 1; c++) tr.getCell(c).border = thinTop;
          for (let c = 2; c <= nA + 1; c++) {
            const L = colLetter(c);
            const cell = tr.getCell(c);
            cell.value = { formula: `SUM(${L}${first}:${L}${last})`, result: round2(colTotals[c - 2]) };
            cell.numFmt = MONEY_FMT;
          }
          sectionTotalRow[section] = row;
          sectionTotalVal[section] = [...colTotals.map(round2), 0];
          row += 2;
        }
      }
    };

    writeSection("Income", "INCOME", true);
    writeSection("Expense", "EXPENSES", true);

    // net income
    {
      const r = summary.getRow(row);
      r.getCell(1).value = "Net Income (Income - Expenses)";
      r.font = { ...BASE_FONT, bold: true };
      const ti = sectionTotalRow.Income, te = sectionTotalRow.Expense;
      for (let c = 1; c <= totalCol; c++) r.getCell(c).border = { top: { style: "thin" }, bottom: { style: "double" } };
      for (let c = 2; c <= totalCol; c++) {
        const L = colLetter(c);
        const inc = sectionTotalVal.Income[c - 2] ?? 0;
        const exp = sectionTotalVal.Expense[c - 2] ?? 0;
        const cell = r.getCell(c);
        cell.value = { formula: `${ti ? `${L}${ti}` : "0"}-${te ? `${L}${te}` : "0"}`, result: round2(inc - exp) };
        cell.numFmt = MONEY_FMT;
      }
      row += 2;
    }

    writeSection("Not in P&L", "NOT INCOME OR EXPENSE (statement sign: matches each account tab)", false);

    // tie-out
    {
      const r = summary.getRow(row);
      r.getCell(1).value = "Tie-out to account tab (should be 0.00)";
      r.font = { ...BASE_FONT, italic: true, color: { argb: "FF6B7280" } };
      const ti = sectionTotalRow.Income, te = sectionTotalRow.Expense, tn = sectionTotalRow["Not in P&L"];
      p.infos.forEach((info, ai) => {
        const L = colLetter(ai + 2);
        const I = ti ? `${L}${ti}` : "0", E = te ? `${L}${te}` : "0", N = tn ? `${L}${tn}` : "0";
        const pnl = info.liability ? `(${E}-${I})` : `(${I}-${E})`;
        const tabTotal = round2(info.rows.reduce((s, x) => s + x.stmt, 0));
        const inc = sectionTotalVal.Income[ai] ?? 0, exp = sectionTotalVal.Expense[ai] ?? 0, non = sectionTotalVal["Not in P&L"][ai] ?? 0;
        const expect = (info.liability ? exp - inc : inc - exp) + non;
        const cell = r.getCell(ai + 2);
        cell.value = { formula: `ROUND(${quoteSheet(info.tabName)}!C${info.totalRow}-(${pnl}+${N}),2)`, result: round2(tabTotal - expect) };
        cell.numFmt = MONEY_FMT;
      });
    }
  }

  // ---------- Contributions & Notes ----------
  if (b.perEntity.length > 0) {
    const ws = wb.addWorksheet(b.notesName);
    ws.columns = [{ width: 14 }, { width: 34 }, { width: 46 }, { width: 16 }];
    ws.getCell("A1").value = `Member Contributions & Notes - ${input.year}`;
    ws.getCell("A1").font = { ...BASE_FONT, size: 14, bold: true };
    let r = 3;
    for (const p of b.perEntity) {
      ws.getCell(r, 1).value = p.entity.name;
      ws.getCell(r, 1).font = { ...BASE_FONT, size: 12, bold: true };
      r += 1;
      const acctName = new Map(p.infos.map((i) => [i.account.id, i.header]));
      const groups: [string, TransactionType][] = [["Member Contributions", "Owner Contribution"], ["Member Distributions", "Owner Draw"]];
      for (const [title, type] of groups) {
        const list = p.infos.flatMap((i) => i.rows.filter((x) => x.t.type === type)).map((x) => x.t)
          .sort((a, b2) => a.date.localeCompare(b2.date));
        const head = ws.getRow(r++);
        head.values = [title, "Account", "Description", "Amount"];
        head.font = { ...BASE_FONT, bold: true };
        head.fill = HEAD_FILL;
        head.border = thinBottom;
        head.getCell(4).alignment = { horizontal: "right" };
        const first = r;
        for (const t of list) {
          const row = ws.getRow(r++);
          row.values = [isoToUtcDate(t.date), acctName.get(t.accountId) ?? "", t.description, round2(t.amount)];
          row.font = BASE_FONT;
          row.getCell(1).numFmt = "mm/dd/yyyy";
          row.getCell(1).alignment = { horizontal: "left" };
          row.getCell(4).numFmt = MONEY_FMT;
        }
        const tr = ws.getRow(r++);
        tr.getCell(3).value = `Total ${title.toLowerCase()}`;
        tr.getCell(4).value = list.length === 0 ? 0 : { formula: `SUM(D${first}:D${r - 2})`, result: round2(list.reduce((s, t) => s + t.amount, 0)) };
        tr.getCell(4).numFmt = MONEY_FMT;
        tr.font = { ...BASE_FONT, bold: true };
        tr.getCell(3).border = thinTop;
        tr.getCell(4).border = thinTop;
        r += 1;
      }
      const head = ws.getRow(r++);
      head.values = ["Notes", "Item", "Value"];
      head.font = { ...BASE_FONT, bold: true };
      head.fill = HEAD_FILL;
      head.border = thinBottom;
      const rows = (input.notes[p.entity.id] ?? []).filter((n) => n.label.trim() || n.value.trim());
      const noteRows = rows.length > 0 ? rows : DEFAULT_NOTE_LABELS.map((label) => ({ label, value: "" }));
      for (const n of noteRows) {
        const row = ws.getRow(r++);
        const num = n.value.trim() !== "" && /^-?[\d,]*\.?\d+$/.test(n.value.trim()) ? Number(n.value.replace(/,/g, "")) : n.value;
        row.getCell(2).value = n.label;
        row.getCell(3).value = num;
        row.getCell(3).alignment = { horizontal: "left", wrapText: true, vertical: "top" };
        row.font = BASE_FONT;
        if (typeof num === "number") row.getCell(3).numFmt = "#,##0.##";
      }
      r += 2;
    }
  }

  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}

export async function downloadCpaWorkbook(input: CpaWorkbookInput) {
  const { triggerDownload } = await import("./export");
  const buf = await buildCpaWorkbook(input);
  const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  triggerDownload(blob, `KwikBookz-CPA-Workbook-${input.year}.xlsx`);
}
