import { z } from "zod";

export const LANGS = ["hi", "en"] as const;
export const VOICES = ["Kore", "Aoede", "Leda", "Zephyr", "Puck", "Charon", "Fenrir", "Orus"];

export const AgentSchema = z.object({
  name: z.string().trim().min(1).max(40),
  business: z.string().trim().min(1).max(80),
  personality: z.string().trim().max(500),
  languages: z.array(z.enum(LANGS)).min(1).max(2),
  greeting: z.string().trim().min(1).max(300),
  guidelines: z.string().trim().max(2000),
  escalation: z.string().trim().max(500),
  voice: z.enum(VOICES as [string, ...string[]]),
});
export type Agent = z.infer<typeof AgentSchema>;

export const FaqSchema = z.object({
  question: z.string().trim().min(1).max(300),
  answer: z.string().trim().min(1).max(2048),
});
export const MAX_FAQS = 50;

export type OrderStatus = "processing" | "shipped" | "out_for_delivery" | "delayed" | "delivered" | "cancelled";
export type Order = {
  orderId: string; customer: string; status: OrderStatus; eta: string | null; carrier: string;
  items: string[]; lastUpdate: string; note?: string;
};
export type Ticket = {
  ref: string; orderId: string | null; issueType: string; summary: string; priority: string; callId: string; createdAt: string;
};
export type Summary = {
  text: string; intent: string; language: "hi" | "en" | "mixed"; details: Record<string, string>;
  actionsCompleted: string[]; unresolved: string[];
  outcome: "resolved" | "ticket_created" | "escalated" | "abandoned" | "info_only";
  sentiment: "positive" | "neutral" | "negative";
};
export type ToolEvent = {
  type: "tool"; id: string; name: string; args: unknown; status: "started" | "ok" | "rejected" | "error";
  result?: unknown; error?: string; ms?: number;
};
export type CallEvent = { type: string; [k: string]: unknown };
