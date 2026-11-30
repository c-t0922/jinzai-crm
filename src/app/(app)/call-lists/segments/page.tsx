import { redirect } from "next/navigation";

/** 旧「区分ごとに作成」画面。架電リスト管理（/call-lists）に統合した */
export default function SegmentListsPage() {
  redirect("/call-lists");
}
