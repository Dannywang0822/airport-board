"use client";

import { Button } from "@/components/ui/button";
import {
  formatBeijingStamp,
  livePhaseLabel,
  secondsSince,
  secondsUntil,
  type LivePhase,
} from "@/lib/live-update";

export function LiveControls({
  phase,
  liveEnabled,
  fetchedAt,
  nextRefreshAt,
  now,
  refreshing,
  canRetry,
  onToggleLive,
  onRefresh,
}: {
  phase: LivePhase;
  liveEnabled: boolean;
  fetchedAt: string | null;
  nextRefreshAt: string | null;
  now: Date;
  refreshing: boolean;
  canRetry: boolean;
  onToggleLive: () => void;
  onRefresh: () => void;
}) {
  const age = fetchedAt ? secondsSince(fetchedAt, now) : null;
  const until = liveEnabled && phase !== "hidden" ? secondsUntil(nextRefreshAt, now) : null;

  return (
    <section className="module live-module" aria-label="实时更新">
      <div className="live-status">
        <p className="live-phase" data-phase={phase} role="status">
          {livePhaseLabel(phase)}
        </p>
        <p className="meta tabular" suppressHydrationWarning>
          {fetchedAt ? `上次更新 ${formatBeijingStamp(fetchedAt)} 北京时间` : "尚未取得航班"}
          {age != null ? ` · ${age} 秒前` : ""}
          {until != null && phase === "live" ? (until === 0 ? " · 即将刷新" : ` · 下次刷新 ${until} 秒`) : ""}
        </p>
      </div>
      <div className="live-actions">
        <Button
          type="button"
          variant="ghost"
          className="live-btn h-auto min-h-11 rounded-[8px] border-0 px-3.5 shadow-none active:translate-y-0"
          aria-pressed={liveEnabled}
          onClick={onToggleLive}
        >
          {liveEnabled ? "暂停更新" : "开启更新"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="live-btn h-auto min-h-11 rounded-[8px] border-0 px-3.5 shadow-none active:translate-y-0"
          disabled={refreshing}
          onClick={onRefresh}
        >
          {canRetry ? "重试" : "立即刷新"}
        </Button>
      </div>
    </section>
  );
}
