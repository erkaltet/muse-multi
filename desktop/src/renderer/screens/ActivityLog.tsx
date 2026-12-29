import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { formatDateTime } from "@shared/format";
import { t } from "@shared/i18n";
import { Button, Empty, Spinner } from "../components/ui";
import { call } from "../lib/api";
import { cx } from "../lib/ui";

// MuseMulti v3.1 — ruler activity log (Settings › Nhật ký hoạt động): who assigned what to which employee and how
// it ended, straight from the main process's `activity.log`. No PIN: it is the owner's own panel on this machine.

interface ActivityEntry {
  at: number | null;
  giver: string;
  employee: string;
  title: string;
  status: string;
  result: string;
}

const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const pick = (row: Record<string, unknown>, keys: string[]): string => {
  for (const k of keys) {
    const v = str(row[k]);
    if (v) return v;
  }
  return "";
};

/** The backend may answer with the rows themselves or wrapped ({ entries } / { items } / { log }). */
export function normalizeActivity(data: unknown): ActivityEntry[] {
  const rows = Array.isArray(data)
    ? data
    : Array.isArray((data as { entries?: unknown })?.entries)
      ? (data as { entries: unknown[] }).entries
      : Array.isArray((data as { items?: unknown })?.items)
        ? (data as { items: unknown[] }).items
        : Array.isArray((data as { log?: unknown })?.log)
          ? (data as { log: unknown[] }).log
          : [];
  return rows
    .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
    .map((r) => {
      const rawAt = r.at ?? r.time ?? r.createdAt ?? r.updatedAt ?? r.timestamp;
      const at = typeof rawAt === "number" ? rawAt : typeof rawAt === "string" ? Date.parse(rawAt) : NaN;
      return {
        at: Number.isFinite(at) ? at : null,
        giver: pick(r, ["giver", "assignedBy", "from", "source", "actor"]),
        employee: pick(r, ["employeeName", "employee", "employeeId", "account", "alias"]),
        title: pick(r, ["title", "taskTitle", "prompt", "code"]),
        status: pick(r, ["status", "state"]),
        result: pick(r, ["result", "outcome", "note", "error"]),
      };
    });
}

export function ActivityLog() {
  const [entries, setEntries] = useState<ActivityEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await call("activity.log", {}, { quiet: true });
      setEntries(normalizeActivity(data));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="glass-card mb-4 rounded-lg p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-md font-semibold text-ink">{t("Nhật ký hoạt động")}</h2>
          <p className="mt-1 text-sm text-ink-2">{t("Ai giao việc gì cho nhân viên nào và kết quả ra sao, mới nhất trước.")}</p>
        </div>
        <Button size="sm" variant="secondary" icon={<RefreshCw className="size-4" />} loading={loading} onClick={() => void load()}>
          {t("Làm mới")}
        </Button>
      </div>
      <div className="mt-4">
        {error && !entries ? (
          <div className="flex flex-col items-start gap-3">
            <p className="text-base text-danger-ink" role="alert">
              {t("Không đọc được nhật ký hoạt động: {error}", { error })}
            </p>
            <Button size="sm" onClick={() => void load()}>
              {t("Thử lại")}
            </Button>
          </div>
        ) : !entries ? (
          <p className="flex items-center gap-2 py-6 text-ink-2">
            <Spinner /> {t("Đang tải")}
          </p>
        ) : entries.length === 0 ? (
          <Empty title={t("Chưa có hoạt động nào")} body={t("Việc được giao cho nhân viên sẽ hiện ở đây.")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead>
                <tr className="border-b border-line text-xs text-ink-2">
                  <th scope="col" className="py-2 pr-3 font-medium">{t("Thời điểm")}</th>
                  <th scope="col" className="py-2 pr-3 font-medium">{t("Người giao")}</th>
                  <th scope="col" className="py-2 pr-3 font-medium">{t("Nhân viên")}</th>
                  <th scope="col" className="py-2 pr-3 font-medium">{t("Tiêu đề")}</th>
                  <th scope="col" className="py-2 font-medium">{t("Trạng thái / kết quả")}</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e, i) => (
                  <tr key={i} className={cx("border-b border-line/60 align-top", i % 2 === 1 && "bg-ink/2")}>
                    <td className="whitespace-nowrap py-2.5 pr-3 font-mono text-xs leading-5 text-ink-2">{e.at !== null ? formatDateTime(e.at) : "—"}</td>
                    <td className="py-2.5 pr-3 text-ink">{e.giver || "—"}</td>
                    <td className="py-2.5 pr-3 text-ink">{e.employee || "—"}</td>
                    <td className="max-w-[320px] py-2.5 pr-3 text-ink" data-selectable>
                      <span className="line-clamp-2 break-words">{e.title || "—"}</span>
                    </td>
                    <td className="py-2.5 text-ink-2">
                      {e.status ? t(e.status) : ""}
                      {e.status && e.result ? " · " : ""}
                      {e.result ? t(e.result) : ""}
                      {!e.status && !e.result ? "—" : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
