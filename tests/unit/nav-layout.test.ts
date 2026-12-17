import { describe, expect, it } from "vitest";
import { NAV, applyNavLayout, defaultNavLayout } from "@/components/layout/nav";
import { DEFAULT_BRAND, parseBrand } from "@/lib/app-brand";

const hrefs = (g: ReturnType<typeof applyNavLayout>) => g.map((x) => [x.label, x.items.map((i) => i.href)]);
const all = NAV.flatMap((g) => g.items.map((i) => i.href));

describe("サイドメニューの並び", () => {
  it("初期の並びでは DMの反応 のすぐ下に DM配信", () => {
    const flat = NAV.flatMap((g) => g.items.map((i) => i.href));
    expect(flat.indexOf("/dm")).toBe(flat.indexOf("/dm-live") + 1);
  });

  it("保存値が無い・壊れている・空なら既定の並び", () => {
    expect(applyNavLayout(null)).toBe(NAV);
    expect(applyNavLayout("x")).toBe(NAV);
    expect(applyNavLayout([])).toBe(NAV);
    expect(hrefs(applyNavLayout(defaultNavLayout()))).toEqual(hrefs(NAV));
  });

  it("保存した順番・グループ名で並ぶ（グループをまたいで移動できる）", () => {
    const layout = defaultNavLayout();
    layout[0].items = layout[0].items.filter((h) => h !== "/contacts");
    layout[1] = { label: "DMまわり", items: ["/dm", "/dm-live", "/contacts"] };
    const g = applyNavLayout(layout);
    expect(g[1].label).toBe("DMまわり");
    expect(g[1].items.map((i) => i.href)).toEqual(["/dm", "/dm-live", "/contacts"]);
    expect(g[0].items.map((i) => i.href)).not.toContain("/contacts");
  });

  it("知らない画面・重複は捨て、並びに無い画面は既定のグループの末尾に足す（全画面がちょうど 1 回ずつ出る）", () => {
    const g = applyNavLayout([{ label: "よく使う", items: ["/dm", "/evil", "/dm", "/dashboard"] }]);
    expect(g[0].items.map((i) => i.href)).toEqual(["/dm", "/dashboard"]);
    const out = g.flatMap((x) => x.items.map((i) => i.href));
    expect([...out].sort()).toEqual([...all].sort());
    // DM配信を抜かれた「DM」グループには DMの反応・SMS管理・SMSのやり取りが残る
    expect(g.find((x) => x.label === "DM")?.items.map((i) => i.href)).toEqual(["/dm-live", "/sms", "/messages"]);
  });

  it("権限・表示名は保存値ではなくコードの定義を使う", () => {
    const g = applyNavLayout([{ label: "A", items: ["/admin/users"] }]);
    expect(g[0].items[0]).toEqual(NAV.flatMap((x) => x.items).find((i) => i.href === "/admin/users"));
  });
});

describe("アプリの名前", () => {
  it("保存値が不正なら既定の名前", () => {
    expect(parseBrand(null)).toEqual(DEFAULT_BRAND);
    expect(parseBrand({ name: "", tagline: "", mark: "x" })).toEqual(DEFAULT_BRAND);
    expect(parseBrand({ name: "ヒトガオ", tagline: "", mark: "ヒ" })).toEqual({ name: "ヒトガオ", tagline: "", mark: "ヒ" });
  });
});
