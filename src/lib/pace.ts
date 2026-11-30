/**
 * 月間目標に対する今日時点の「予定ペース」。営業日（月〜金）の経過割合で按分する。
 * 目標が未設定なら null（未計測）。
 */
export function paceOf(actual: number, goal: number | null, days: { total: number; elapsed: number }) {
  if (!goal || !days.total) return null;
  const expected = (goal * days.elapsed) / days.total;
  // 今日も残りの営業日に含める（今日の途中経過を含めて、残り何件を何日で取るか）
  const remainingDays = Math.max(days.total - days.elapsed + 1, 1);
  const remaining = Math.max(goal - actual, 0);
  return {
    pct: actual / goal,
    expected,
    diff: actual - expected,
    remaining,
    perDay: remaining / remainingDays,
    remainingDays,
    achieved: actual >= goal,
  };
}

/** 比較（前日同時刻・先週同曜日）の差分。比較対象が 0 のときは率を出さない */
export function deltaOf(current: number, base: number) {
  const diff = current - base;
  return { diff, rate: base > 0 ? diff / base : null };
}
