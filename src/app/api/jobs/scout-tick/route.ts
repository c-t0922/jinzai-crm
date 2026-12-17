import { NextResponse, type NextRequest } from "next/server";
import { runScoutTick, scoutOrigin } from "@/server/domain/scout/job";
import { jobTokenOk } from "@/server/domain/scout/job-auth";

export const dynamic = "force-dynamic";

/**
 * 朝のスカウトSMSの自動配信（1 分ごと）。Cloudflare の Cron（cf-worker.ts）か、Xserver の systemd タイマーから呼ぶ。
 * 合言葉（JOB_SECRET、無ければバッチ用の鍵から作る値）が一致したときだけ動く。番号・本文はログに出さない。
 */
export async function POST(req: NextRequest) {
  if (!(await jobTokenOk(req.headers.get("authorization")))) return new NextResponse(null, { status: 401 });
  try {
    const origin = await scoutOrigin(req.nextUrl.origin);
    const r = await runScoutTick(origin);
    if (r.action === "sent") console.info("[scout-tick]", r.date, `sent=${r.sent} failed=${r.failed}${r.test ? " test" : ""}`);
    return NextResponse.json(r);
  } catch (e) {
    console.error("[scout-tick] failed", (e instanceof Error ? e.message : String(e)).slice(0, 120));
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
