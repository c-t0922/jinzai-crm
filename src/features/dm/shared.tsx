import { Badge } from "@/components/ui/badge";

export type CampaignRow = {
  id: string; name: string; subject: string; body: string; status: string; targetCount: number; createdAt: string;
  queued: number; sending: number; sent: number; failed: number; skipped: number; callWanted: number; notInterested: number; optOut: number;
};

export const STATUS_BADGE: Record<string, React.ReactNode> = {
  ready: <Badge tone="blue">送信可能</Badge>,
  paused: <Badge tone="amber">一時停止</Badge>,
  done: <Badge tone="emerald">完了</Badge>,
};
