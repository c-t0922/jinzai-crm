import { Badge } from "@/components/ui/badge";

export type CampaignRow = {
  id: string; name: string; channel: "email" | "sms"; subject: string; body: string; status: string; targetCount: number; createdAt: string;
  queued: number; sending: number; sent: number; opened: number; booked: number; failed: number; skipped: number; callWanted: number; replied: number; notInterested: number; optOut: number;
};

export const STATUS_BADGE: Record<string, React.ReactNode> = {
  ready: <Badge tone="blue">送信可能</Badge>,
  paused: <Badge tone="amber">一時停止</Badge>,
  done: <Badge tone="emerald">完了</Badge>,
};
