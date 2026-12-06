import { z } from "zod";
import type { Db } from "./db.js";

const OrderId = z.string().trim().regex(/^[A-Za-z0-9-]{3,20}$/, "order_id must be 3-20 letters, digits or dashes")
  .transform((s) => s.toUpperCase());

export const LookupArgs = z.object({ order_id: OrderId }).strict();
export const TicketArgs = z.object({
  order_id: OrderId.optional(),
  issue_type: z.enum(["delivery_delay", "damaged", "wrong_item", "refund", "other"]),
  summary: z.string().trim().min(1).max(300),
  priority: z.enum(["low", "normal", "high"]),
}).strict();

export const FUNCTION_DECLARATIONS = [
  {
    name: "lookup_order",
    description: "Look up a Bazaar Basket order by its order ID. Use only when the customer gives an order ID.",
    parametersJsonSchema: {
      type: "object",
      properties: { order_id: { type: "string", description: "Order ID in Latin digits/letters, e.g. 12345" } },
      required: ["order_id"],
    },
  },
  {
    name: "create_support_ticket",
    description: "Create a support ticket so the team follows up. Only call after the customer has agreed to a ticket.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        order_id: { type: "string", description: "Order ID if the issue is about an order" },
        issue_type: { type: "string", enum: ["delivery_delay", "damaged", "wrong_item", "refund", "other"] },
        summary: { type: "string", description: "One-sentence English summary of the issue, max 300 chars" },
        priority: { type: "string", enum: ["low", "normal", "high"] },
      },
      required: ["issue_type", "summary", "priority"],
    },
  },
  {
    name: "end_call",
    description: "Hang up the call. Call it only after the customer has said they need nothing else AND you have already said a short goodbye. Never call it while the customer still has a question or a ticket is pending.",
    parametersJsonSchema: { type: "object", properties: {} },
  },
];

export type ToolOutcome = { status: "ok" | "rejected" | "error"; result: Record<string, unknown>; error?: string };

/** Every handler is scoped to (workspace, callId) supplied by the server, never by the model. */
export function runTool(db: Db, ctx: { workspace: string; callId: string }, name: string, args: unknown): ToolOutcome {
  try {
    if (name === "lookup_order") {
      const p = LookupArgs.safeParse(args ?? {});
      if (!p.success) return reject(p.error.issues[0].message);
      const order = db.getOrder(ctx.workspace, p.data.order_id);
      return { status: "ok", result: order ? { found: true, order } : { found: false } };
    }
    if (name === "create_support_ticket") {
      const p = TicketArgs.safeParse(args ?? {});
      if (!p.success) return reject(p.error.issues[0].message);
      const a = p.data;
      if (a.order_id && !db.getOrder(ctx.workspace, a.order_id)) return reject(`order ${a.order_id} not found`);
      // Dedupe on the call + the identifying args (order, issue). Summary/priority wording drifts between
      // model retries, and a reworded retry must still return the same ticket, not open a second one.
      const key = JSON.stringify([ctx.callId, a.order_id ?? null, a.issue_type]);
      const { ticket, duplicate } = db.createTicket(ctx.workspace, {
        orderId: a.order_id ?? null, issueType: a.issue_type, summary: a.summary, priority: a.priority, callId: ctx.callId,
      }, key);
      return { status: "ok", result: { ok: true, ticket_ref: ticket.ref, ...(duplicate ? { duplicate: true } : {}) } };
    }
    if (name === "end_call") return { status: "ok", result: { ok: true } }; // call-control only; the call loop does the hang-up
    return reject(`unknown tool ${name}`);
  } catch (e) {
    return { status: "error", result: { ok: false, error: "internal error" }, error: (e as Error).message };
  }
}

function reject(msg: string): ToolOutcome {
  return { status: "rejected", result: { ok: false, error: msg }, error: msg };
}
