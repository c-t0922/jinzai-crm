import { Badge } from "@/components/ui/badge";
import { DM_STATE_LABEL, dmProgress, type DmCounts } from "@/lib/dm-progress";

export type CampaignRow = DmCounts & {
  id: string; name: string; channel: "email" | "sms"; subject: string; body: string; createdAt: string; filter: unknown;
  remaining: number; lastSentAt: string | null;
  opened: number; booked: number; callWanted: number; replied: number; notInterested: number; optOut: number;
};

const STATE_TONE = { not_started: "slate", sending: "blue", paused: "amber", done: "emerald" } as const;

/** 配信ステータス（未配信／配信中／一時停止／配信完了） */
export function DmStatusBadge({ row }: { row: DmCounts }) {
  const st = dmProgress(row).state;
  return <Badge tone={STATE_TONE[st]}>{DM_STATE_LABEL[st]}</Badge>;
}
