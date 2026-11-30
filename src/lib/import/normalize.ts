/**
 * kintone 等から出力した顧客 CSV の正規化（ブラウザ・サーバー共通、純粋関数）。
 * 個人情報を含むため、ここでログ出力はしない。
 */

/** 取り込み先の項目 */
export const TARGET_FIELDS = {
  recordId: { label: "レコード番号（kintone）", required: true, hints: ["レコード番号", "$id", "レコードID", "record_id", "id", "顧客番号", "顧客ID"] },
  fullName: { label: "氏名（姓名まとめて）", required: false, hints: ["氏名", "お名前", "名前", "顧客名", "契約者名"] },
  lastName: { label: "姓", required: false, hints: ["姓", "苗字", "名字"] },
  firstName: { label: "名", required: false, hints: ["名"] },
  fullKana: { label: "フリガナ（まとめて）", required: false, hints: ["フリガナ", "ふりがな", "氏名カナ", "カナ", "氏名（カナ）", "氏名(カナ)"] },
  lastKana: { label: "セイ", required: false, hints: ["セイ", "姓カナ", "姓（カナ）"] },
  firstKana: { label: "メイ", required: false, hints: ["メイ", "名カナ", "名（カナ）"] },
  phone1: { label: "電話番号1", required: false, hints: ["携帯電話", "携帯", "携帯番号", "電話番号", "TEL", "電話"] },
  phone2: { label: "電話番号2", required: false, hints: ["自宅電話", "固定電話", "電話番号2", "TEL2", "自宅"] },
  email: { label: "メールアドレス", required: false, hints: ["メールアドレス", "メール", "Email", "E-mail", "mail"] },
  pref: { label: "都道府県", required: false, hints: ["都道府県", "住所（都道府県）", "県"] },
  city: { label: "市区町村", required: false, hints: ["市区町村", "住所（市区町村）", "市町村"] },
  gender: { label: "性別", required: false, hints: ["性別", "男女", "性別（本人）"] },
  birthDate: { label: "生年月日", required: false, hints: ["生年月日", "誕生日", "生年月日（本人）"] },
  age: { label: "年齢（生年月日がない場合）", required: false, hints: ["年齢", "年令", "年齢（本人）"] },
  income: { label: "年収（帯で保存）", required: false, hints: ["年収", "年収（本人）", "本人年収"] },
  debt: { label: "借入額（帯で保存）", required: false, hints: ["借入額", "借り入れ額", "借入総額"] },
  employment: { label: "雇用形態", required: false, hints: ["雇用形態", "就業形態", "職業", "勤務形態"] },
  inquiredAt: { label: "初回問合せ日", required: false, hints: ["問合せ日", "問い合わせ日", "反響日", "初回問合せ日", "登録日", "作成日時"] },
  sourceDetail: { label: "流入元の詳細（媒体・LP名）", required: false, hints: ["流入元", "媒体", "反響媒体", "問合せ経路", "流入経路"] },
  consent: { label: "人材事業の利用許諾", required: false, hints: ["人材", "利用許諾", "同意", "キャリア案内"] },
} as const;
export type TargetField = keyof typeof TARGET_FIELDS;
export type Mapping = Partial<Record<TargetField, number>>;

/**
 * 取り込み禁止の列（指示書：住宅ローン審査結果・借入状況・資産情報をターゲティングに使わない）。
 * 列名にこれらの語を含む列は対応付けできず、データも送信しない。
 * 年収は 2026-11-30 の社長判断で対象から外した（金額は持たず、帯だけ保存する。docs/13 E12）。
 * 借入額（本人申告）も同日の社長判断で、ランク付け・リスト管理用に帯だけ取り込む（docs/13 E13）。
 * 「借入状況」「事前審査」などそれ以外の借入・審査の項目は引き続き取り込まない。
 */
const ALLOWED_EXCEPTIONS = /^(借入額|借り入れ額|借入総額)(（本人申告）)?$/;
const BLOCKED = ["ローン", "CIC", "JICC", "信用情報", "借入", "借り入れ", "審査", "資産", "預金", "貯金", "融資", "返済", "債務", "与信", "勤続", "自己資金", "頭金", "金利", "銀行", "保証"];
export function isBlockedColumn(header: string) {
  if (ALLOWED_EXCEPTIONS.test(header.trim())) return false;
  return BLOCKED.some((w) => header.includes(w));
}

/** 全角英数・記号を半角へ */
export function toHalfWidth(s: string) {
  return s.replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/　/g, " ");
}

/** 日本の電話番号 → E.164（+81…）。判定できなければ null */
export function normalizePhoneJp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let d = toHalfWidth(String(raw)).replace(/[^\d+]/g, "");
  if (d.startsWith("+81")) d = "0" + d.slice(3);
  else if (d.startsWith("81") && (d.length === 11 || d.length === 12)) d = "0" + d.slice(2);
  d = d.replace(/\D/g, "");
  // 先頭の 0 が Excel で落ちたもの（例：9012345678）
  if (/^[1-9]\d{8,9}$/.test(d)) d = "0" + d;
  if (/^0[789]0\d{8}$/.test(d)) return "+81" + d.slice(1); // 携帯
  if (/^0[1-9]\d{8}$/.test(d) && !/^0120|^0800|^0570|^0990/.test(d)) return "+81" + d.slice(1); // 固定
  return null;
}

export function isMobileE164(e164: string) {
  return /^\+81[789]0/.test(e164);
}

export function splitName(full: string): [string, string] {
  const s = toHalfWidth(full).trim().replace(/\s+/g, " ");
  const i = s.indexOf(" ");
  return i < 0 ? [s, ""] : [s.slice(0, i), s.slice(i + 1).replace(/ /g, "")];
}

/** 2024/1/5、2024-01-05 10:00、2024年1月5日、20240105 → ISO（JST） */
export function parseDateJst(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = toHalfWidth(String(raw)).trim();
  let m = s.match(/^(\d{4})[/\-.年](\d{1,2})[/\-.月](\d{1,2})日?(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) {
    const c = s.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (c) m = [s, c[1], c[2], c[3]] as unknown as RegExpMatchArray;
  }
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return null;
  const hh = m[4] ? Number(m[4]) : 0, mm = m[5] ? Number(m[5]) : 0;
  const iso = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+09:00`;
  return Number.isNaN(Date.parse(iso)) ? null : new Date(iso).toISOString();
}

export const PREFS = ["北海道", "青森県", "岩手県", "宮城県", "秋田県", "山形県", "福島県", "茨城県", "栃木県", "群馬県", "埼玉県", "千葉県", "東京都", "神奈川県", "新潟県", "富山県", "石川県", "福井県", "山梨県", "長野県", "岐阜県", "静岡県", "愛知県", "三重県", "滋賀県", "京都府", "大阪府", "兵庫県", "奈良県", "和歌山県", "鳥取県", "島根県", "岡山県", "広島県", "山口県", "徳島県", "香川県", "愛媛県", "高知県", "福岡県", "佐賀県", "長崎県", "熊本県", "大分県", "宮崎県", "鹿児島県", "沖縄県"];
/** 「東京」「東京都港区…」→「東京都」 */
export function normalizePref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim();
  const hit = PREFS.find((p) => s.startsWith(p)) ?? PREFS.find((p) => s.startsWith(p.replace(/[都府県]$/, "")));
  return hit ?? null;
}

/** 「男」「男性」「M」→ male など。判定できなければ null */
export function normalizeGender(raw: string | null | undefined): "male" | "female" | "other" | null {
  if (!raw) return null;
  const v = toHalfWidth(raw).trim().toLowerCase();
  if (["男", "男性", "m", "male", "1"].includes(v)) return "male";
  if (["女", "女性", "f", "female", "2"].includes(v)) return "female";
  if (["その他", "other", "回答しない"].includes(v)) return "other";
  return null;
}

const ERA: Record<string, number> = { 明治: 1867, 大正: 1911, 昭和: 1925, 平成: 1988, 令和: 2018, M: 1867, T: 1911, S: 1925, H: 1988, R: 2018 };
/** 生年月日 → YYYY-MM-DD。西暦・和暦（昭和55年1月2日、S55.1.2）に対応。未来日・1900年より前は null */
export function parseBirthDate(raw: string | null | undefined, today = new Date()): string | null {
  if (!raw) return null;
  const s = toHalfWidth(String(raw)).trim();
  let y: number, mo: number, d: number;
  const w = s.match(/^(明治|大正|昭和|平成|令和|[MTSHR])\s*(\d{1,2}|元)[年/.\-](\d{1,2})[月/.\-](\d{1,2})日?$/i);
  const g = s.match(/^(\d{4})[/\-.年](\d{1,2})[/\-.月](\d{1,2})日?/) ?? s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (w) {
    y = ERA[w[1].toUpperCase()] ?? ERA[w[1]];
    y += w[2] === "元" ? 1 : Number(w[2]);
    mo = Number(w[3]);
    d = Number(w[4]);
  } else if (g) {
    [y, mo, d] = [Number(g[1]), Number(g[2]), Number(g[3])];
  } else return null;
  if (!y || mo < 1 || mo > 12 || d < 1 || d > 31 || y < 1900) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1 || dt.getTime() > today.getTime()) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * 年齢 → 生まれ年（概算）。「35」「35歳」のほか、「30代」「30代前半」「30代後半」「50代以上」にも対応する
 * （前半は +2、後半は +7、それ以外は +5 歳として計算）。基準日は問合せ日（なければ今日、JST）。
 */
export function birthYearFromAge(raw: string | null | undefined, today = new Date()): number | null {
  if (!raw) return null;
  const s = toHalfWidth(String(raw)).trim().replace(/\s/g, "");
  let a: number;
  const n = s.match(/^(\d{1,3})(歳|才)?$/);
  const d = s.match(/^(\d)0(代|台)(前半|半ば|後半)?(以上)?$/);
  if (n) a = Number(n[1]);
  else if (d) a = Number(d[1]) * 10 + (d[3] === "前半" ? 2 : d[3] === "後半" ? 7 : 5);
  else return null;
  if (a < 15 || a > 110) return null;
  const jstYear = new Date(today.getTime() + 9 * 3600_000).getUTCFullYear();
  return jstYear - a;
}

/** 借入額の帯（本人申告、万円）。金額そのものは保存しない */
export const DEBT_BANDS = {
  none: "なし",
  u100: "100万円未満",
  "100": "100〜199万円",
  "200": "200〜299万円",
  "300": "300〜399万円",
  "400": "400〜499万円",
  "500plus": "500万円以上",
} as const;
export type DebtBand = keyof typeof DEBT_BANDS;
/** 借入額 → 帯。「なし」「なし(0円)」「0」は none。それ以外は年収と同じ帯 */
export function parseDebtBand(raw: string | null | undefined): DebtBand | null {
  if (!raw) return null;
  const s = toHalfWidth(String(raw)).trim().replace(/\s/g, "");
  if (/^(なし|無し|無|0円?)(\(0円\))?$/.test(s)) return "none";
  return parseIncomeBand(s);
}

/** 雇用形態（本人申告） */
export const EMPLOYMENT_TYPES = {
  full_time: "正社員",
  contract: "契約社員",
  dispatch: "派遣",
  part_time: "パート・アルバイト",
  self_employed: "個人事業主・自営業",
  executive: "会社役員・経営者",
  civil_servant: "公務員",
  homemaker: "専業主婦・主夫",
  student: "学生",
  unemployed: "無職・求職中",
  other: "その他",
} as const;
export type EmploymentType = keyof typeof EMPLOYMENT_TYPES;

/** 「正社員」「アルバイト」「個人事業主」等 → 区分。判定できなければ null */
export function normalizeEmployment(raw: string | null | undefined): EmploymentType | null {
  if (!raw) return null;
  const v = toHalfWidth(String(raw)).trim().replace(/\s/g, "");
  if (!v) return null;
  const rules: [RegExp, EmploymentType][] = [
    [/正社員|正規/, "full_time"],
    [/契約|嘱託/, "contract"],
    [/派遣/, "dispatch"],
    [/パート|アルバイト|バイト/, "part_time"],
    [/個人事業|自営|フリーランス/, "self_employed"],
    [/役員|経営者|社長|代表/, "executive"],
    [/公務員/, "civil_servant"],
    [/専業主[婦夫]|主[婦夫]/, "homemaker"],
    [/学生/, "student"],
    [/無職|求職|離職|退職/, "unemployed"],
    [/^その他$/, "other"],
  ];
  return rules.find(([re]) => re.test(v))?.[1] ?? null;
}

/** 年収の帯（万円）。金額そのものは保存しない */
export const INCOME_BANDS = {
  u100: "100万円未満",
  "100": "100〜199万円",
  "200": "200〜299万円",
  "300": "300〜399万円",
  "400": "400〜499万円",
  "500plus": "500万円以上",
} as const;
export type IncomeBand = keyof typeof INCOME_BANDS;

function bandOf(man: number): IncomeBand {
  if (man < 100) return "u100";
  if (man >= 500) return "500plus";
  return String(Math.floor(man / 100) * 100) as IncomeBand;
}

/**
 * 年収 → 帯。「300～399万円」「300万円〜399万円」「100万円未満」「500万円以上」「510」（万円）「5100000」（円）に対応。
 * 範囲は下限で帯を決める。判定できなければ null。
 */
export function parseIncomeBand(raw: string | null | undefined): IncomeBand | null {
  if (!raw) return null;
  const s = toHalfWidth(String(raw)).trim().replace(/[\s,]/g, "").replace(/[〜～~ー－-]/g, "~").replace(/^~/, "");
  if (/^(\d+)万円?未満$/.test(s)) {
    const v = Number(s.match(/^(\d+)/)![1]);
    return v <= 100 ? "u100" : bandOf(v - 1);
  }
  const r = s.match(/^(\d+)(万円?|円)?(以上|~)/);
  if (r) return bandOf(r[2] === "円" ? Number(r[1]) / 10000 : Number(r[1]));
  const p = s.match(/^(\d+)(万円?|円)?$/);
  if (p) {
    const v = Number(p[1]);
    const man = p[2] === "円" || (!p[2] && v >= 10000) ? v / 10000 : v;
    return man > 0 && man < 100000 ? bandOf(man) : null;
  }
  return null;
}

export type ConsentRule = { column: number; grantedValues: string[]; deniedValues: string[] };

export type ImportRow = {
  recordId: string;
  lastName: string;
  firstName: string;
  lastKana: string | null;
  firstKana: string | null;
  phones: string[];
  email: string | null;
  pref: string | null;
  city: string | null;
  inquiredAt: string | null;
  sourceDetail: string | null;
  consent: "granted" | "denied" | null;
  gender: "male" | "female" | "other" | null;
  birthDate: string | null;
  birthYear: number | null;
  incomeBand: IncomeBand | null;
  employment: EmploymentType | null;
  debtBand: DebtBand | null;
};

export type RowResult = { ok: true; row: ImportRow; warnings: string[] } | { ok: false; reason: string };

const cell = (r: string[], i: number | undefined) => (i === undefined ? "" : (r[i] ?? "").trim());

/** CSV の 1 行を取り込み形式に変換する。必須：レコード番号・氏名 */
export function convertRow(r: string[], map: Mapping, consent?: ConsentRule | null): RowResult {
  const recordId = toHalfWidth(cell(r, map.recordId));
  if (!recordId) return { ok: false, reason: "レコード番号がありません" };
  let last = cell(r, map.lastName), first = cell(r, map.firstName);
  if (!last && map.fullName !== undefined) [last, first] = splitName(cell(r, map.fullName));
  if (!last) return { ok: false, reason: "氏名がありません" };
  let lk: string | null = cell(r, map.lastKana) || null, fk: string | null = cell(r, map.firstKana) || null;
  if (!lk && map.fullKana !== undefined && cell(r, map.fullKana)) {
    const [a, b] = splitName(cell(r, map.fullKana));
    lk = a || null;
    fk = b || null;
  }
  const warnings: string[] = [];
  const phones: string[] = [];
  for (const k of ["phone1", "phone2"] as const) {
    const raw = cell(r, map[k]);
    if (!raw) continue;
    const p = normalizePhoneJp(raw);
    if (p) {
      if (!phones.includes(p)) phones.push(p);
    } else warnings.push(`電話番号の形式が不正（${TARGET_FIELDS[k].label}）`);
  }
  phones.sort((a, b) => Number(isMobileE164(b)) - Number(isMobileE164(a)));
  if (!phones.length) warnings.push("有効な電話番号なし（架電対象外になります）");
  const emailRaw = toHalfWidth(cell(r, map.email)).toLowerCase();
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRaw) ? emailRaw : null;
  if (emailRaw && !email) warnings.push("メールアドレスの形式が不正");
  const inqRaw = cell(r, map.inquiredAt);
  const inquiredAt = parseDateJst(inqRaw);
  if (inqRaw && !inquiredAt) warnings.push("問合せ日の形式が不正");
  let c: ImportRow["consent"] = null;
  if (consent) {
    const v = cell(r, consent.column);
    if (v && consent.grantedValues.includes(v)) c = "granted";
    else if (v && consent.deniedValues.includes(v)) c = "denied";
  }
  const genderRaw = cell(r, map.gender);
  const gender = normalizeGender(genderRaw);
  if (genderRaw && !gender) warnings.push("性別の値を判定できません");
  const bdRaw = cell(r, map.birthDate);
  const birthDate = parseBirthDate(bdRaw);
  if (bdRaw && !birthDate) warnings.push("生年月日の形式が不正");
  const ageRaw = cell(r, map.age);
  const birthYear = birthDate ? Number(birthDate.slice(0, 4)) : birthYearFromAge(ageRaw, inquiredAt ? new Date(inquiredAt) : new Date());
  if (!birthDate && ageRaw && birthYear === null) warnings.push("年齢の形式が不正");
  const incomeRaw = cell(r, map.income);
  const incomeBand = parseIncomeBand(incomeRaw);
  if (incomeRaw && !incomeBand) warnings.push("年収の形式が不正");
  const empRaw = cell(r, map.employment);
  const employment = normalizeEmployment(empRaw);
  if (empRaw && !employment) warnings.push("雇用形態を判定できません");
  const debtRaw = cell(r, map.debt);
  const debtBand = parseDebtBand(debtRaw);
  if (debtRaw && !debtBand) warnings.push("借入額の形式が不正");
  const prefRaw = cell(r, map.pref);
  return {
    ok: true,
    warnings,
    row: {
      recordId,
      lastName: toHalfWidth(last).slice(0, 50),
      firstName: toHalfWidth(first).slice(0, 50),
      lastKana: lk?.slice(0, 50) ?? null,
      firstKana: fk?.slice(0, 50) ?? null,
      phones: phones.slice(0, 3),
      email,
      pref: normalizePref(prefRaw) ?? normalizePref(cell(r, map.city)),
      city: cell(r, map.city).slice(0, 100) || null,
      inquiredAt,
      sourceDetail: cell(r, map.sourceDetail).slice(0, 100) || null,
      consent: c,
      gender,
      birthDate,
      birthYear,
      incomeBand,
      employment,
      debtBand,
    },
  };
}

/** 列名から対応付けを推測（取り込み禁止列は除外） */
export function guessMapping(headers: string[]): Mapping {
  const map: Mapping = {};
  const used = new Set<number>();
  const norm = (h: string) => toHalfWidth(h).replace(/\s/g, "");
  for (const [field, def] of Object.entries(TARGET_FIELDS) as [TargetField, (typeof TARGET_FIELDS)[TargetField]][]) {
    if (field === "consent") continue; // 許諾は必ず人が選ぶ
    for (const hint of def.hints) {
      const i = headers.findIndex((h, idx) => !used.has(idx) && !isBlockedColumn(h) && norm(h) === norm(hint));
      if (i >= 0) {
        map[field] = i;
        used.add(i);
        break;
      }
    }
  }
  if (map.fullName === undefined && map.lastName === undefined) {
    const i = headers.findIndex((h, idx) => !used.has(idx) && !isBlockedColumn(h) && /氏名|名前/.test(h) && !/カナ|フリガナ/.test(h));
    if (i >= 0) map.fullName = i;
  }
  return map;
}
