/**
 * DM 配信の進み具合（P2-DM-14）。純粋関数（単体テスト対象）。
 * 残り配信可能人数 ＝ 配信対象者数 − 配信成功済みのユニーク人数 − 送れない人（送信直前の除外・結果不明・3 回失敗）。
 * 送れない人がいなければ「対象者数 − 配信済み」。DB の dm_campaign_stats と同じ式。
 */

/** 1 つの配信で確定できる対象者の上限（無料枠の DB 容量に収めるため） */
export const DM_MAX_TARGETS = 30000;

export type DmCounts = {
  status: string; targetCount: number; queued: number; sending: number; sent: number; failed: number; failedRetryable: number; skipped: number;
};

export type DmProgress = {
  target: number; sent: number; failed: number; failedRetryable: number; unsendable: number; remaining: number;
  /** 0〜1。対象 0 人は null（未計測） */
  rate: number | null;
  state: "not_started" | "sending" | "paused" | "done";
};

export function dmProgress(c: DmCounts): DmProgress {
  const unsendable = c.skipped + (c.failed - c.failedRetryable);
  const remaining = Math.max(c.targetCount - c.sent - unsendable, 0);
  const state = c.status === "done" ? "done" : c.status === "paused" ? "paused" : c.sent + c.failed + c.sending === 0 ? "not_started" : "sending";
  return {
    target: c.targetCount, sent: c.sent, failed: c.failed, failedRetryable: c.failedRetryable, unsendable, remaining,
    rate: c.targetCount > 0 ? Math.min(c.sent / c.targetCount, 1) : null, state,
  };
}

export const DM_STATE_LABEL: Record<DmProgress["state"], string> = {
  not_started: "未配信",
  sending: "配信中",
  paused: "一時停止",
  done: "配信完了",
};

/** 「今回送信する人数」の初期値：未送信の人数と今日あと送れる数の小さいほう */
export function defaultSendCount(queued: number, roomToday: number) {
  return Math.max(Math.min(queued, roomToday), 0);
}
