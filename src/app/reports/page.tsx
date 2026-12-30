"use client";

import * as React from "react";
import { useAppData } from "@/components/AppDataContext";
import { getAll } from "@/lib/db";
import type { Transaction, CpaNoteRow } from "@/lib/types";
import { saveSettings } from "@/lib/seed";
import { downloadCpaWorkbook, planCpaWorkbook, DEFAULT_NOTE_LABELS } from "@/lib/cpa-workbook";
import {
  accountActivity, cashFlow, expenseByVendor, filterTransactions, profitAndLoss,
  projectProfitability, taxDocumentationReport, accountBalance, balanceSheetSnapshot,
  chartOfAccounts, trialBalance,
} from "@/lib/reports";
import { Card, CardContent, Select, Label, Input, Badge } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { formatCurrency, formatDate } from "@/lib/format";
import { downloadCSV, downloadXLSX } from "@/lib/export";
import { Download, CheckCircle2, AlertTriangle, FileSpreadsheet, Plus, X } from "lucide-react";

const REPORT_TYPES = [
  "CPA Workbook", "Profit & Loss", "Expense by Category", "Expense by Vendor", "Account Activity",
  "Cash Flow", "Balance Sheet", "Chart of Accounts", "Trial Balance",
  "Project Profitability", "Tax Documentation Report",
] as const;
type ReportType = (typeof REPORT_TYPES)[number];

export default function ReportsPage() {
  const { accounts, categories, vendors, projects, activeEntityId } = useAppData();
  const [txns, setTxns] = React.useState<Transaction[]>([]);
  const [reportType, setReportType] = React.useState<ReportType>("Profit & Loss");
  const [startDate, setStartDate] = React.useState("");
  const [endDate, setEndDate] = React.useState("");
  const [accountId, setAccountId] = React.useState("");

  React.useEffect(() => { getAll("transactions").then(setTxns); }, []);

  const filtered = filterTransactions(txns, { entityId: activeEntityId, startDate, endDate, accountId: accountId || undefined });

  function exportRows(rows: Record<string, unknown>[], filename: string, xlsx = false) {
    if (xlsx) downloadXLSX(filename, rows);
    else downloadCSV(filename, rows);
  }

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-semibold">Reports</h1>

      <Card>
        <CardContent className="flex flex-wrap items-end gap-3 pt-4">
          <div>
            <Label>Report</Label>
            <Select value={reportType} onChange={(e) => setReportType(e.target.value as ReportType)} className="w-56">
              {REPORT_TYPES.map((r) => <option key={r} value={r}>{r}</option>)}
            </Select>
          </div>
          {reportType !== "CPA Workbook" && <>
          <div><Label>Start date</Label><Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} /></div>
          <div><Label>End date</Label><Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} /></div>
          <div>
            <Label>Account</Label>
            <Select value={accountId} onChange={(e) => setAccountId(e.target.value)} className="w-48">
              <option value="">All accounts</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </Select>
          </div>
          </>}
        </CardContent>
      </Card>

      {reportType === "CPA Workbook" && <CpaWorkbookPanel txns={txns} />}
      {reportType === "Profit & Loss" && <PLReport txns={filtered} categories={categories} onExport={exportRows} />}
      {reportType === "Expense by Category" && <PLReport txns={filtered} categories={categories} onExport={exportRows} expenseOnly />}
      {reportType === "Expense by Vendor" && <VendorReport txns={filtered} vendors={vendors} onExport={exportRows} />}
      {reportType === "Account Activity" && <AccountActivityReport txns={filtered} accounts={accounts} onExport={exportRows} />}
      {reportType === "Cash Flow" && <CashFlowReport txns={filtered} onExport={exportRows} />}
      {reportType === "Balance Sheet" && <BalanceSheetReport txns={txns} accounts={accounts} activeEntityId={activeEntityId} onExport={exportRows} />}
      {reportType === "Chart of Accounts" && <ChartOfAccountsReport accounts={accounts} categories={categories} activeEntityId={activeEntityId} onExport={exportRows} />}
      {reportType === "Trial Balance" && <TrialBalanceReportView accounts={accounts} categories={categories} txns={txns} activeEntityId={activeEntityId} endDate={endDate} startDate={startDate} onExport={exportRows} />}
      {reportType === "Project Profitability" && <ProjectReport txns={filtered} projects={projects} onExport={exportRows} />}
      {reportType === "Tax Documentation Report" && <TaxDocReport txns={filtered} onExport={exportRows} />}
    </div>
  );
}

type ExportFn = (rows: Record<string, unknown>[], filename: string, xlsx?: boolean) => void;

function ExportButtons({ rows, filename, onExport }: { rows: Record<string, unknown>[]; filename: string; onExport: ExportFn }) {
  return (
    <div className="flex gap-2">
      <Button size="sm" variant="outline" onClick={() => onExport(rows, filename)}><Download size={13} /> CSV</Button>
      <Button size="sm" variant="outline" onClick={() => onExport(rows, filename, true)}><Download size={13} /> XLSX</Button>
    </div>
  );
}

function PLReport({ txns, categories, onExport, expenseOnly }: { txns: Transaction[]; categories: { id: string; name: string }[]; onExport: ExportFn; expenseOnly?: boolean }) {
  const report = profitAndLoss(txns, categories as never);
  const rows = report.byCategory.map((c) => ({ Category: c.categoryName, Amount: c.amount }));
  return (
    <Card>
      <CardContent className="space-y-3 pt-4">
        {!expenseOnly && (
          <div className="grid grid-cols-3 gap-4">
            <Stat label="Income" value={report.income} color="text-emerald-700" />
            <Stat label="Expenses" value={report.expenses} color="text-red-700" />
            <Stat label="Net Profit" value={report.netProfit} />
          </div>
        )}
        <div className="flex items-center justify-between">
          <div className="text-sm font-medium text-slate-500">By Category</div>
          <ExportButtons rows={rows} filename={expenseOnly ? "expense-by-category" : "profit-and-loss-by-category"} onExport={onExport} />
        </div>
        <ReportTable rows={rows} />
      </CardContent>
    </Card>
  );
}

function VendorReport({ txns, vendors, onExport }: { txns: Transaction[]; vendors: { id: string; displayName: string }[]; onExport: ExportFn }) {
  const report = expenseByVendor(txns, vendors as never);
  const rows = report.map((r) => ({ Vendor: r.vendorName, Amount: r.amount }));
  return (
    <Card>
      <CardContent className="space-y-3 pt-4">
        <div className="flex items-center justify-between">
          <div className="text-sm font-medium text-slate-500">Expense by Vendor</div>
          <ExportButtons rows={rows} filename="expense-by-vendor" onExport={onExport} />
        </div>
        <ReportTable rows={rows} />
      </CardContent>
    </Card>
  );
}

function AccountActivityReport({ txns, accounts, onExport }: { txns: Transaction[]; accounts: { id: string; name: string }[]; onExport: ExportFn }) {
  const report = accountActivity(txns, accounts as never);
  const rows = report.map((r) => ({ Account: r.accountName, Income: r.income, Expense: r.expense, Transactions: r.count }));
  return (
    <Card>
      <CardContent className="space-y-3 pt-4">
        <div className="flex items-center justify-between">
          <div className="text-sm font-medium text-slate-500">Account Activity</div>
          <ExportButtons rows={rows} filename="account-activity" onExport={onExport} />
        </div>
        <ReportTable rows={rows} />
      </CardContent>
    </Card>
  );
}

function CashFlowReport({ txns, onExport }: { txns: Transaction[]; onExport: ExportFn }) {
  const report = cashFlow(txns);
  const rows = report.map((r) => ({ Month: r.month, In: r.in, Out: r.out, Net: r.net }));
  return (
    <Card>
      <CardContent className="space-y-3 pt-4">
        <div className="flex items-center justify-between">
          <div className="text-sm font-medium text-slate-500">Cash Flow by Month</div>
          <ExportButtons rows={rows} filename="cash-flow" onExport={onExport} />
        </div>
        <ReportTable rows={rows} />
      </CardContent>
    </Card>
  );
}

function BalanceSheetReport({ txns, accounts, activeEntityId, onExport }: { txns: Transaction[]; accounts: import("@/lib/types").Account[]; activeEntityId: string; onExport: ExportFn }) {
  const scoped = accounts.filter((a) => activeEntityId === "all" || a.entityId === activeEntityId);
  const balances = new Map<string, number>();
  for (const a of scoped) {
    const acctTxns = txns.filter((t) => t.accountId === a.id);
    balances.set(a.id, accountBalance(a.openingBalance, acctTxns));
  }
  const snap = balanceSheetSnapshot(scoped, balances);
  const rows = [
    ...snap.assets.map((a) => ({ Type: "Asset", Account: a.name, Balance: balances.get(a.id) ?? a.openingBalance })),
    ...snap.liabilities.map((a) => ({ Type: "Liability", Account: a.name, Balance: balances.get(a.id) ?? a.openingBalance })),
  ];
  return (
    <Card>
      <CardContent className="space-y-3 pt-4">
        <div className="grid grid-cols-3 gap-4">
          <Stat label="Total Assets" value={snap.totalAssets} color="text-emerald-700" />
          <Stat label="Total Liabilities" value={snap.totalLiabilities} color="text-red-700" />
          <Stat label="Equity" value={snap.equity} />
        </div>
        <div className="flex items-center justify-between">
          <div className="text-sm font-medium text-slate-500">Balance Sheet</div>
          <ExportButtons rows={rows} filename="balance-sheet" onExport={onExport} />
        </div>
        <ReportTable rows={rows} />
      </CardContent>
    </Card>
  );
}

function ProjectReport({ txns, projects, onExport }: { txns: Transaction[]; projects: { id: string; name: string }[]; onExport: ExportFn }) {
  const report = projectProfitability(txns, projects as never);
  const rows = report.map((r) => ({ Project: r.projectName, Revenue: r.income, Expenses: r.expense, Profit: r.profit }));
  return (
    <Card>
      <CardContent className="space-y-3 pt-4">
        <div className="flex items-center justify-between">
          <div className="text-sm font-medium text-slate-500">Project Profitability</div>
          <ExportButtons rows={rows} filename="project-profitability" onExport={onExport} />
        </div>
        <ReportTable rows={rows} />
        {rows.length === 0 && <div className="text-sm text-slate-400">No transactions assigned to projects in this range.</div>}
      </CardContent>
    </Card>
  );
}

function TaxDocReport({ txns, onExport }: { txns: Transaction[]; onExport: ExportFn }) {
  const report = taxDocumentationReport(txns);
  const rows = report.missing.map((t) => ({ Date: formatDate(t.date), Description: t.description, Amount: t.amount }));
  return (
    <Card>
      <CardContent className="space-y-3 pt-4">
        <div className="grid grid-cols-3 gap-4">
          <Stat label="Deductible Expenses" value={report.total} isCount />
          <Stat label="With Documentation" value={report.withDocs} isCount color="text-emerald-700" />
          <Stat label="Missing Documentation" value={report.missing.length} isCount color="text-amber-600" />
        </div>
        <div className="flex items-center justify-between">
          <div className="text-sm font-medium text-slate-500">Expenses Missing Documentation</div>
          <ExportButtons rows={rows} filename="tax-documentation-missing" onExport={onExport} />
        </div>
        <ReportTable rows={rows} />
      </CardContent>
    </Card>
  );
}

function Stat({ label, value, color, isCount }: { label: string; value: number; color?: string; isCount?: boolean }) {
  return (
    <div>
      <div className="text-xs text-slate-400">{label}</div>
      <div className={`text-xl font-semibold ${color ?? ""}`}>{isCount ? value : formatCurrency(value)}</div>
    </div>
  );
}

function ReportTable({ rows }: { rows: Record<string, unknown>[] }) {
  if (rows.length === 0) return <div className="text-sm text-slate-400">No data for this range.</div>;
  const headers = Object.keys(rows[0]);
  return (
    <div className="max-h-96 overflow-y-auto rounded-md border border-slate-200">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-slate-50 text-xs text-slate-400">
          <tr>{headers.map((h) => <th key={h} className="px-3 py-2 text-left">{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-slate-100">
              {headers.map((h) => (
                <td key={h} className="px-3 py-1.5">
                  {typeof r[h] === "number" ? formatCurrency(r[h] as number) : String(r[h] ?? "")}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ChartOfAccountsReport({
  accounts, categories, activeEntityId, onExport,
}: { accounts: import("@/lib/types").Account[]; categories: import("@/lib/types").Category[]; activeEntityId: string; onExport: ExportFn }) {
  const scopedAccounts = accounts.filter((a) => activeEntityId === "all" || a.entityId === activeEntityId);
  const coa = chartOfAccounts(scopedAccounts, categories);
  const rows = coa.map((r) => ({ Code: r.code, Name: r.name, Classification: r.classification, Detail: r.detail, "Normal Balance": r.normalBalance }));

  return (
    <Card>
      <CardContent className="space-y-3 pt-4">
        <div className="flex items-center justify-between">
          <div className="text-sm font-medium text-slate-500">Chart of Accounts</div>
          <ExportButtons rows={rows} filename="chart-of-accounts" onExport={onExport} />
        </div>
        <div className="text-xs text-slate-400">
          Every account and category this entity tracks, classified the way a CPA would expect — this list
          has no dollar amounts; see Trial Balance for current balances.
        </div>
        {(["Asset", "Liability", "Equity", "Income", "Expense"] as const).map((cls) => {
          const inClass = coa.filter((r) => r.classification === cls);
          if (inClass.length === 0) return null;
          return (
            <div key={cls}>
              <div className="mt-2 text-xs font-medium uppercase tracking-wide text-slate-400">{cls}</div>
              <div className="rounded-md border border-slate-200">
                <table className="w-full text-sm">
                  <tbody>
                    {inClass.map((r, i) => (
                      <tr key={i} className="border-t border-slate-100 first:border-t-0">
                        <td className="w-16 px-3 py-1.5 text-slate-400">{r.code}</td>
                        <td className="px-3 py-1.5">{r.name}</td>
                        <td className="px-3 py-1.5 text-slate-400">{r.detail}</td>
                        <td className="px-3 py-1.5 text-right text-xs text-slate-400">{r.normalBalance}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

function TrialBalanceReportView({
  accounts, categories, txns, activeEntityId, startDate, endDate, onExport,
}: {
  accounts: import("@/lib/types").Account[]; categories: import("@/lib/types").Category[]; txns: Transaction[];
  activeEntityId: string; startDate: string; endDate: string; onExport: ExportFn;
}) {
  const scopedAccounts = accounts.filter((a) => activeEntityId === "all" || a.entityId === activeEntityId);
  const scopedAccountIds = new Set(scopedAccounts.map((a) => a.id));

  // Balance-sheet accounts need EVERY transaction up to the as-of date
  // (a running balance is cumulative since the account opened) — not just
  // the ones inside a start/end window, or the balance would be wrong.
  const asOf = endDate || undefined;
  const txnsByAccount = new Map<string, Transaction[]>();
  for (const a of scopedAccounts) {
    txnsByAccount.set(
      a.id,
      txns.filter((t) => t.accountId === a.id && !t.ignored && (!asOf || t.date <= asOf))
    );
  }

  // Income/expense/equity activity is period-scoped, same as a P&L.
  const periodTxns = filterTransactions(txns, { entityId: activeEntityId, startDate, endDate }).filter((t) =>
    scopedAccountIds.has(t.accountId)
  );

  const tb = trialBalance(scopedAccounts, categories, txnsByAccount, periodTxns);
  const rows = tb.rows.map((r) => ({ Code: r.code, Name: r.name, Classification: r.classification, Debit: r.debit || "", Credit: r.credit || "" }));

  return (
    <Card>
      <CardContent className="space-y-3 pt-4">
        <div className="flex items-center justify-between">
          <div className="text-sm font-medium text-slate-500">
            Trial Balance{endDate ? ` as of ${formatDate(endDate)}` : ""}
          </div>
          <ExportButtons rows={rows} filename="trial-balance" onExport={onExport} />
        </div>

        {tb.balanced ? (
          <div className="flex items-center gap-1.5 text-sm text-emerald-700"><CheckCircle2 size={15} /> In balance — debits equal credits.</div>
        ) : (
          <div className="flex items-center gap-1.5 text-sm text-amber-700">
            <AlertTriangle size={15} /> Out of balance by {formatCurrency(Math.abs(tb.totalDebit - tb.totalCredit))} — see note below.
          </div>
        )}

        <div className="rounded-md border border-slate-200">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-400">
              <tr>
                <th className="px-3 py-2 text-left">Account</th>
                <th className="px-3 py-2 text-left">Classification</th>
                <th className="px-3 py-2 text-right">Debit</th>
                <th className="px-3 py-2 text-right">Credit</th>
              </tr>
            </thead>
            <tbody>
              {tb.rows.map((r, i) => (
                <tr key={i} className="border-t border-slate-100">
                  <td className="px-3 py-1.5">{r.code ? `${r.code} — ` : ""}{r.name}</td>
                  <td className="px-3 py-1.5 text-slate-400">{r.classification}</td>
                  <td className="px-3 py-1.5 text-right">{r.debit ? formatCurrency(r.debit) : ""}</td>
                  <td className="px-3 py-1.5 text-right">{r.credit ? formatCurrency(r.credit) : ""}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-300 font-medium">
                <td className="px-3 py-1.5" colSpan={2}>Total</td>
                <td className="px-3 py-1.5 text-right">{formatCurrency(tb.totalDebit)}</td>
                <td className="px-3 py-1.5 text-right">{formatCurrency(tb.totalCredit)}</td>
              </tr>
            </tfoot>
          </table>
        </div>

        {(tb.excludedPersonalCount > 0 || tb.excludedTransferCount > 0 || tb.excludedLoanProceedsCount > 0) && (
          <div className="text-xs text-slate-400">
            {tb.excludedPersonalCount > 0 && <>{tb.excludedPersonalCount} personal transaction(s) folded into Owner Draws/Contributions. </>}
            {tb.excludedTransferCount > 0 && <>{tb.excludedTransferCount} transfer leg(s) excluded from Income/Expense (already reflected in account balances). </>}
            {tb.excludedLoanProceedsCount > 0 && <>{tb.excludedLoanProceedsCount} loan-proceeds transaction(s) excluded — record the matching liability account entry manually if this causes an imbalance.</>}
          </div>
        )}
      </CardContent>
    </Card>
  );
}


function CpaWorkbookPanel({ txns }: { txns: Transaction[] }) {
  const { entities, accounts, categories, settings, refresh } = useAppData();
  const years = React.useMemo(
    () => [...new Set(txns.map((t) => t.date.slice(0, 4)).filter((y) => /^\d{4}$/.test(y)))].sort().reverse(),
    [txns]
  );
  const [year, setYear] = React.useState("");
  const [picked, setPicked] = React.useState<string[] | null>(null);
  const [includeExtras, setIncludeExtras] = React.useState(true);
  const [notes, setNotes] = React.useState<Record<string, CpaNoteRow[]>>({});
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const activeYear = year || years[0] || String(new Date().getFullYear());
  const liveEntities = entities.filter((e) => !e.archived);
  const selectedIds = picked ?? liveEntities.map((e) => e.id);
  const selected = liveEntities.filter((e) => selectedIds.includes(e.id));

  // load saved notes for the chosen year (or sensible blank rows)
  React.useEffect(() => {
    const next: Record<string, CpaNoteRow[]> = {};
    for (const e of liveEntities) {
      const saved = settings?.cpaNotes?.[`${e.id}:${activeYear}`];
      next[e.id] = saved && saved.length > 0 ? saved : DEFAULT_NOTE_LABELS.map((label) => ({ label, value: "" }));
    }
    setNotes(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeYear, entities, settings?.cpaNotes]);

  const input = React.useMemo(() => ({
    year: Number(activeYear), entities: selected, accounts, categories, transactions: txns, notes, includeExtraColumns: includeExtras,
  }), [activeYear, selected, accounts, categories, txns, notes, includeExtras]);
  const plan = React.useMemo(() => planCpaWorkbook(input), [input]);

  async function persistNotes() {
    if (!settings) return;
    const cpaNotes = { ...(settings.cpaNotes ?? {}) };
    for (const e of liveEntities) cpaNotes[`${e.id}:${activeYear}`] = notes[e.id] ?? [];
    await saveSettings({ ...settings, cpaNotes });
    await refresh();
  }

  function setNote(entityId: string, idx: number, patch: Partial<CpaNoteRow>) {
    setNotes((n) => ({ ...n, [entityId]: n[entityId].map((r, i) => (i === idx ? { ...r, ...patch } : r)) }));
  }

  async function handleDownload() {
    setBusy(true);
    setError(null);
    try {
      await persistNotes();
      await downloadCpaWorkbook(input);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not build the workbook.");
    } finally {
      setBusy(false);
    }
  }

  const accountTabs = plan.sheets.filter((s) => s.kind === "account").length;

  return (
    <Card>
      <CardContent className="space-y-4 pt-4">
        <div>
          <div className="flex items-center gap-1.5 text-sm font-medium text-slate-700"><FileSpreadsheet size={15} /> CPA Workbook</div>
          <p className="mt-1 text-xs text-slate-500">
            One Excel file for your CPA: an Expense Summary per entity (every account&apos;s classes added together),
            one tab per bank or card account with the original statement columns, and a Contributions &amp; Notes tab.
            Totals are live formulas.
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-4">
          <div>
            <Label>Tax year</Label>
            <Select value={activeYear} onChange={(e) => setYear(e.target.value)} className="w-28">
              {(years.length ? years : [activeYear]).map((y) => <option key={y} value={y}>{y}</option>)}
            </Select>
          </div>
          <div>
            <Label>Entities</Label>
            <div className="flex flex-wrap gap-3 text-sm">
              {liveEntities.map((e) => (
                <label key={e.id} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(e.id)}
                    onChange={(ev) => setPicked(ev.target.checked ? [...selectedIds, e.id] : selectedIds.filter((x) => x !== e.id))}
                  />
                  {e.name}
                </label>
              ))}
              {liveEntities.length === 0 && <span className="text-slate-400">No entities yet.</span>}
            </div>
          </div>
          <label className="flex items-center gap-1.5 pb-2 text-sm">
            <input type="checkbox" checked={includeExtras} onChange={(e) => setIncludeExtras(e.target.checked)} />
            Include imported extra columns (receipt details, addresses…)
          </label>
        </div>

        {plan.sheets.length > 0 ? (
          <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
            <div className="mb-1 font-medium text-slate-700">{plan.sheets.length} tabs · {accountTabs} account tab{accountTabs === 1 ? "" : "s"}</div>
            <ul className="grid gap-x-6 gap-y-0.5 sm:grid-cols-2">
              {plan.sheets.map((s) => (
                <li key={s.name} className="truncate">
                  {s.name}{s.kind === "account" ? <span className="text-slate-400"> · {s.rows} txns</span> : null}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="text-sm text-slate-400">No transactions in {activeYear} for the selected entities.</div>
        )}

        {plan.warnings.map((w) => (
          <div key={w} className="flex items-start gap-1.5 text-xs text-amber-700"><AlertTriangle size={13} className="mt-0.5 shrink-0" /> {w}</div>
        ))}

        {selected.length > 0 && (
          <div className="space-y-3">
            <div className="text-sm font-medium text-slate-700">Notes for the CPA <span className="text-xs font-normal text-slate-400">(miles, square footage, anything else; saved per entity and year)</span></div>
            {selected.map((e) => (
              <div key={e.id} className="rounded-md border border-slate-200 p-3">
                <div className="mb-2 text-xs font-medium text-slate-600">{e.name} · {activeYear}</div>
                <div className="space-y-2">
                  {(notes[e.id] ?? []).map((row, i) => (
                    <div key={i} className="flex gap-2">
                      <Input value={row.label} onChange={(ev) => setNote(e.id, i, { label: ev.target.value })} placeholder="Item" className="w-40 sm:w-52" />
                      <Input value={row.value} onChange={(ev) => setNote(e.id, i, { value: ev.target.value })} placeholder="Value" />
                      <button
                        className="shrink-0 rounded p-1.5 text-slate-400 hover:bg-slate-100"
                        aria-label="Remove row"
                        onClick={() => setNotes((n) => ({ ...n, [e.id]: n[e.id].filter((_, j) => j !== i) }))}
                      ><X size={14} /></button>
                    </div>
                  ))}
                </div>
                <Button size="sm" variant="ghost" className="mt-2" onClick={() => setNotes((n) => ({ ...n, [e.id]: [...(n[e.id] ?? []), { label: "", value: "" }] }))}>
                  <Plus size={13} /> Add row
                </Button>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center gap-3">
          <Button onClick={handleDownload} disabled={busy || plan.sheets.length === 0}>
            <Download size={14} /> {busy ? "Building…" : `Download ${activeYear} CPA Workbook`}
          </Button>
          {error && <span className="text-sm text-red-600">{error}</span>}
        </div>
      </CardContent>
    </Card>
  );
}
