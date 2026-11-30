import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fieldsFromRecord, isoToJst, lastIdOf, pageQuery, pickFields, recordsToRows, valueToString } from "@/lib/import/kintone";
import { createLiveKintoneReader, readKintoneConfig } from "@/server/integrations/kintone/live";
import { createMockKintoneReader } from "@/server/integrations/kintone/mock";
import { convertRow, guessMapping } from "@/lib/import/normalize";

const DIR = path.resolve(import.meta.dirname, "../../src/server/integrations/kintone");

describe("kintone への書き込みが存在しないこと（読み取り専用）", () => {
  const files = readdirSync(DIR).filter((f) => f.endsWith(".ts"));
  it.each(files)("%s に POST / PUT / DELETE / PATCH が無い", (f) => {
    const src = readFileSync(path.join(DIR, f), "utf8");
    expect(src).not.toMatch(/["'`](POST|PUT|DELETE|PATCH)["'`]/i);
    expect(src).not.toMatch(/X-HTTP-Method-Override/i);
    for (const m of src.matchAll(/method:\s*["'`](\w+)["'`]/g)) expect(m[1]).toBe("GET");
  });
  it("fetch を呼ぶのは live.ts の 1 か所だけ", () => {
    const n = files.reduce((s, f) => s + (readFileSync(path.join(DIR, f), "utf8").match(/\bfetch\(/g)?.length ?? 0), 0);
    expect(n).toBe(1);
  });
});

describe("live（fetch を差し替えて検査）", () => {
  afterEach(() => vi.unstubAllGlobals());
  const cfg = { baseUrl: "https://example.cybozu.com", appId: "12", apiToken: "dummy-token" };

  it("GET のみ・$id の昇順・500 件まで・指定フィールドだけ取得", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ records: [{ $id: { type: "__ID__", value: "1001" } }] }), { status: 200 });
    });
    const r = createLiveKintoneReader(cfg);
    const recs = await r.getRecords(1000, ["氏名", "携帯電話"], 9999);
    expect(recs).toHaveLength(1);
    expect(calls).toHaveLength(1);
    const u = new URL(calls[0].url);
    expect(calls[0].init.method).toBe("GET");
    expect(calls[0].init.body).toBeUndefined();
    expect((calls[0].init.headers as Record<string, string>)["X-Cybozu-API-Token"]).toBe("dummy-token");
    expect(u.pathname).toBe("/k/v1/records.json");
    expect(u.searchParams.get("query")).toBe("$id > 1000 order by $id asc limit 500");
    expect([u.searchParams.get("fields[0]"), u.searchParams.get("fields[1]"), u.searchParams.get("fields[2]")]).toEqual(["$id", "氏名", "携帯電話"]);
  });

  it("ゲストスペースのパス", async () => {
    let url = "";
    vi.stubGlobal("fetch", async (u: string) => { url = u; return new Response(JSON.stringify({ totalCount: "250000", records: [] })); });
    const n = await createLiveKintoneReader({ ...cfg, guestSpaceId: "3" }).count(0);
    expect(n).toBe(250000);
    expect(new URL(url).pathname).toBe("/k/guest/3/v1/records.json");
  });

  it("エラーはステータスとコードのみ", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ code: "CB_WA01", message: "x" }), { status: 401 }));
    await expect(createLiveKintoneReader(cfg).count(0)).rejects.toMatchObject({ status: 401, code: "CB_WA01" });
  });

  it("フォーム設定を読めない場合はレコード 1 件から推定（取り込み禁止は除外）", async () => {
    vi.stubGlobal("fetch", async (u: string) => u.includes("/app/form/fields.json")
      ? new Response(JSON.stringify({ code: "CB_NO02" }), { status: 403 })
      : new Response(JSON.stringify({ records: [{ $id: { type: "__ID__", value: "1" }, 氏名: { type: "SINGLE_LINE_TEXT", value: "架空" }, 事前審査: { type: "SINGLE_LINE_TEXT", value: "1" } }] })));
    const { fields, blocked } = await createLiveKintoneReader(cfg).getFields();
    expect(fields.map((f) => f.code)).toEqual(["$id", "氏名"]);
    expect(blocked).toEqual(["事前審査"]);
  });

  it("設定の検証", () => {
    expect(readKintoneConfig({ KINTONE_BASE_URL: "https://a.cybozu.com/", KINTONE_APP_ID: "5", KINTONE_API_TOKEN: "t" } as unknown as NodeJS.ProcessEnv)?.baseUrl).toBe("https://a.cybozu.com");
    expect(readKintoneConfig({ KINTONE_BASE_URL: "http://a.cybozu.com", KINTONE_APP_ID: "5", KINTONE_API_TOKEN: "t" } as unknown as NodeJS.ProcessEnv)).toBeNull();
    expect(readKintoneConfig({ KINTONE_BASE_URL: "https://a.cybozu.com", KINTONE_APP_ID: "abc", KINTONE_API_TOKEN: "t" } as unknown as NodeJS.ProcessEnv)).toBeNull();
    expect(readKintoneConfig({} as unknown as NodeJS.ProcessEnv)).toBeNull();
  });
});

describe("変換", () => {
  it("取り込み禁止フィールド・使えない型は除外", () => {
    const { fields, blocked } = pickFields({
      a: { type: "SINGLE_LINE_TEXT", code: "氏名", label: "氏名" },
      b: { type: "DROP_DOWN", code: "loan", label: "住宅ローン審査結果" },
      c: { type: "NUMBER", code: "kariire", label: "借入状況" },
      d: { type: "USER_SELECT", code: "担当", label: "担当" },
      e: { type: "SUBTABLE", code: "表", label: "表" },
      f: { type: "RADIO_BUTTON", code: "性別", label: "性別", options: { 女性: { label: "女性", index: "1" }, 男性: { label: "男性", index: "0" } } },
    });
    expect(fields.map((f) => f.code)).toEqual(["$id", "氏名", "性別"]);
    expect(fields[2].options).toEqual(["男性", "女性"]);
    expect(blocked).toEqual(["住宅ローン審査結果", "借入状況"]);
  });
  it("日時は JST に変換", () => {
    expect(isoToJst("2024-01-04T15:30:00Z")).toBe("2024-01-05 00:30");
    expect(valueToString({ type: "CREATED_TIME", value: "2024-01-04T15:30:00Z" })).toBe("2024-01-05 00:30");
    expect(valueToString({ type: "CHECK_BOX", value: ["A", "B"] })).toBe("A,B");
    expect(valueToString({ type: "NUMBER", value: null })).toBe("");
    expect(valueToString(undefined)).toBe("");
  });
  it("クエリは offset を使わず $id で進む", () => {
    expect(pageQuery(0, 500)).toBe("$id > 0 order by $id asc limit 500");
    expect(pageQuery(-5, 0)).toBe("$id > 0 order by $id asc limit 1");
    expect(lastIdOf([{ $id: { value: "3" } }, { $id: { value: "10" } }])).toBe(10);
    expect(lastIdOf([])).toBeNull();
  });
  it("フィールドの推定（レコード 1 件から）", () => {
    expect(fieldsFromRecord({ $id: { type: "__ID__", value: "1" }, 電話: { type: "LINK", value: "" } }).fields.map((f) => f.code)).toEqual(["$id", "電話"]);
  });
});

describe("架空 kintone（mock）で全件をページング", () => {
  it("$id 順に重複・欠落なく読み切る", async () => {
    const r = createMockKintoneReader(1234);
    const { fields, blocked } = await r.getFields();
    expect(blocked).toContain("住宅ローン審査結果");
    expect(fields.some((f) => f.code === "ローン審査結果")).toBe(false);
    const labels = fields.map((f) => f.label);
    const g = guessMapping(labels);
    const codes = fields.map((f) => f.code);
    let after = 0, seen = 0, ok = 0;
    for (;;) {
      const recs = await r.getRecords(after, codes, 500);
      expect(recs.every((x) => !("ローン審査結果" in x))).toBe(true);
      for (const row of recordsToRows(recs, codes)) if (convertRow(row, g).ok) ok++;
      seen += recs.length;
      const last = lastIdOf(recs);
      if (last !== null) after = last;
      if (recs.length < 500) break;
    }
    expect(seen).toBe(1234);
    expect(ok).toBe(1234);
    expect(await r.count(1000)).toBe(234);
  });
});
