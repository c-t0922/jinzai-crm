import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseAnon } from "@/lib/supabase/anon";

type Inbound = { phoneNumber?: string; message?: string; sender?: string; text?: string };

/** 0 始まりの国内番号も +81 に揃える */
function toE164(v: string | undefined) {
  const d = (v ?? "").replace(/[^\d+]/g, "");
  if (/^\+81\d{9,10}$/.test(d)) return d;
  if (/^0\d{9,10}$/.test(d)) return "+81" + d.slice(1);
  return null;
}

/**
 * Android の SMSGate アプリからの受信通知（sms:received / sms:batch:received）。
 * URL の鍵は DB 側でハッシュ照合する（鍵が違えば何も記録しない）。番号・本文はログに出さない。
 */
export async function POST(req: NextRequest) {
  const key = req.nextUrl.searchParams.get("key") ?? "";
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(key)) return new NextResponse(null, { status: 401 });
  const body = (await req.json().catch(() => null)) as { event?: string; payload?: Inbound & { messages?: Inbound[] } } | null;
  if (!body?.event || !body.payload) return NextResponse.json({ ok: true });
  if (body.event !== "sms:received" && body.event !== "sms:batch:received") return NextResponse.json({ ok: true });
  const msgs = Array.isArray(body.payload.messages) ? body.payload.messages : [body.payload];
  const supabase = createSupabaseAnon();
  for (const m of msgs.slice(0, 50)) {
    const phone = toE164(m.phoneNumber ?? m.sender);
    if (!phone) continue;
    const { data, error } = await supabase.rpc("dm_sms_inbound", { p_key: key, p_phone: phone, p_text: String(m.message ?? m.text ?? "").slice(0, 1000) });
    if (error) {
      console.error("[sms-webhook] failed", error.code);
      return new NextResponse(null, { status: 500 });
    }
    if (data === "unauthorized") return new NextResponse(null, { status: 401 });
  }
  return NextResponse.json({ ok: true });
}
