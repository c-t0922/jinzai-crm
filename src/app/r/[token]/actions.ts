"use server";
import { z } from "zod";
import { createSupabaseAnon } from "@/lib/supabase/anon";

const schema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{20,40}$/),
  response: z.enum(["call_wanted", "not_interested", "opt_out"]),
  preferred: z.enum(["weekday_day", "weekday_evening", "weekend", "anytime"]).nullable(),
});

/** 本人の反応を記録（未ログイン）。トークンが正しい場合のみ記録される */
export async function submitReply(input: z.input<typeof schema>): Promise<{ ok: boolean }> {
  const p = schema.safeParse(input);
  if (!p.success) return { ok: false };
  const { data, error } = await createSupabaseAnon().rpc("dm_reply_submit", {
    p_token: p.data.token, p_response: p.data.response, p_preferred: p.data.preferred, p_source: "link",
  });
  if (error) {
    console.error("[dm-reply] failed", error.code);
    return { ok: false };
  }
  return { ok: data === true };
}
