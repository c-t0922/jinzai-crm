/** <input type="datetime-local"> の値（JST）⇔ ISO 文字列 */
export function toLocalInput(iso: string | null | undefined) {
  if (!iso) return "";
  const d = new Date(iso);
  const jst = new Date(d.getTime() + 9 * 3600_000);
  return jst.toISOString().slice(0, 16);
}

export function fromLocalInput(v: string | null | undefined) {
  if (!v) return null;
  return new Date(`${v}:00+09:00`).toISOString().replace("Z", "+00:00");
}

export function presetJst(kind: "1h" | "tomorrow" | "3d" | "1w", now = new Date()) {
  const ms = { "1h": 3600_000, tomorrow: 86400_000, "3d": 3 * 86400_000, "1w": 7 * 86400_000 }[kind];
  const d = new Date(now.getTime() + ms);
  d.setSeconds(0, 0);
  return toLocalInput(d.toISOString());
}

/**
 * 再架電日時の候補（JST）。架電可能時間帯の外になる候補は出さない。
 * 例：1時間後／今日 18:00／明日 10:00／明日 15:00／3日後 10:00／1週間後 10:00
 */
export function recallPresets(now = new Date(), hours: { start: string; end: string } = { start: "10:00", end: "20:00" }) {
  const jstNow = new Date(now.getTime() + 9 * 3600_000); // JST の壁時計を UTC として扱う
  const ymd = (d: Date) => d.toISOString().slice(0, 10);
  const at = (days: number, hm: string) => {
    const d = new Date(jstNow.getTime() + days * 86400_000);
    return `${ymd(d)}T${hm}`;
  };
  const toMin = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
  const nowMin = jstNow.getUTCHours() * 60 + jstNow.getUTCMinutes();
  const within = (hm: string) => toMin(hm) >= toMin(hours.start) && toMin(hm) < toMin(hours.end);
  const out: { key: string; label: string; value: string }[] = [];
  const inHour = new Date(now.getTime() + 3600_000);
  inHour.setSeconds(0, 0);
  const inHourLocal = toLocalInput(inHour.toISOString());
  if (within(inHourLocal.slice(11, 16)) && inHourLocal.slice(0, 10) === ymd(jstNow)) out.push({ key: "1h", label: "1時間後", value: inHourLocal });
  if (nowMin < toMin("17:00") && within("18:00")) out.push({ key: "today18", label: "今日 18時", value: at(0, "18:00") });
  if (within("10:00")) out.push({ key: "tmr10", label: "明日 10時", value: at(1, "10:00") });
  if (within("15:00")) out.push({ key: "tmr15", label: "明日 15時", value: at(1, "15:00") });
  if (within("19:00")) out.push({ key: "tmr19", label: "明日 19時", value: at(1, "19:00") });
  out.push({ key: "3d", label: "3日後", value: at(3, hours.start > "10:00" ? hours.start : "10:00") });
  out.push({ key: "1w", label: "1週間後", value: at(7, hours.start > "10:00" ? hours.start : "10:00") });
  return out;
}
