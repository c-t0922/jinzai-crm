import "server-only";
import { pageQuery, pickFields, type KintoneRecord } from "@/lib/import/kintone";
import type { KintoneReader } from "./types";

/**
 * 開発・E2E 用の架空 kintone アプリ（実データは含まない）。
 * 件数は KINTONE_MOCK_TOTAL（既定 1,234 件）。レコード番号は $id と同じ。
 */
const PROPS = {
  レコード番号: { type: "RECORD_NUMBER", code: "レコード番号", label: "レコード番号" },
  氏名: { type: "SINGLE_LINE_TEXT", code: "氏名", label: "氏名" },
  フリガナ: { type: "SINGLE_LINE_TEXT", code: "フリガナ", label: "フリガナ" },
  携帯電話: { type: "LINK", code: "携帯電話", label: "携帯電話" },
  都道府県: { type: "DROP_DOWN", code: "都道府県", label: "都道府県", options: { 東京都: { label: "東京都", index: "0" }, 大阪府: { label: "大阪府", index: "1" } } },
  性別: { type: "RADIO_BUTTON", code: "性別", label: "性別", options: { 男性: { label: "男性", index: "0" }, 女性: { label: "女性", index: "1" } } },
  人材案内: { type: "DROP_DOWN", code: "人材案内", label: "人材事業の案内", options: { 同意: { label: "同意", index: "0" }, 不同意: { label: "不同意", index: "1" } } },
  作成日時: { type: "CREATED_TIME", code: "作成日時", label: "作成日時" },
  ローン審査結果: { type: "DROP_DOWN", code: "ローン審査結果", label: "住宅ローン審査結果" },
  担当者: { type: "USER_SELECT", code: "担当者", label: "担当者" },
};

function fake(id: number): KintoneRecord {
  const p = (n: number, w: number) => String(n).padStart(w, "0");
  return {
    $id: { type: "__ID__", value: String(id) },
    レコード番号: { type: "RECORD_NUMBER", value: String(id) },
    氏名: { type: "SINGLE_LINE_TEXT", value: `架空 太郎${id}` },
    フリガナ: { type: "SINGLE_LINE_TEXT", value: `カクウ タロウ` },
    携帯電話: { type: "LINK", value: id % 10 === 0 ? "" : `090-0000-${p(id % 10000, 4)}` },
    都道府県: { type: "DROP_DOWN", value: id % 2 ? "東京都" : "大阪府" },
    性別: { type: "RADIO_BUTTON", value: id % 3 ? "男性" : "女性" },
    人材案内: { type: "DROP_DOWN", value: id % 5 === 0 ? "同意" : id % 7 === 0 ? "不同意" : null },
    作成日時: { type: "CREATED_TIME", value: `2024-0${(id % 9) + 1}-15T01:00:00Z` },
    ローン審査結果: { type: "DROP_DOWN", value: "（架空）" },
    担当者: { type: "USER_SELECT", value: [] },
  };
}

export function createMockKintoneReader(total = Number(process.env.KINTONE_MOCK_TOTAL ?? 1234)): KintoneReader {
  return {
    mode: "mock",
    appId: "mock",
    async getFields() {
      return pickFields(PROPS);
    },
    async count(afterId) {
      return Math.max(0, total - Math.max(0, Math.floor(afterId)));
    },
    async getRecords(afterId, codes, limit) {
      const m = pageQuery(afterId, limit).match(/^\$id > (\d+) order by \$id asc limit (\d+)$/);
      const [from, l] = [Number(m?.[1] ?? 0), Number(m?.[2] ?? 500)];
      const keep = new Set(["$id", ...codes]);
      const out: KintoneRecord[] = [];
      for (let id = from + 1; id <= Math.min(total, from + l); id++) {
        out.push(Object.fromEntries(Object.entries(fake(id)).filter(([k]) => keep.has(k))));
      }
      return out;
    },
  };
}
