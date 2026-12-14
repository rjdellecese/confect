import { v } from "convex/values";
import { action, mutation, query } from "./_generated/server";

export const append = mutation({
  args: { caseId: v.string(), amount: v.number() },
  returns: v.id("entries"),
  handler: (ctx, entry) => ctx.db.insert("entries", entry),
});

export const list = query({
  args: { caseId: v.string() },
  returns: v.array(
    v.object({
      _id: v.id("entries"),
      _creationTime: v.number(),
      caseId: v.string(),
      amount: v.number(),
    }),
  ),
  handler: (ctx, { caseId }) =>
    ctx.db
      .query("entries")
      .withIndex("by_caseId", (q) => q.eq("caseId", caseId))
      .collect(),
});

export const double = action({
  args: { input: v.string() },
  returns: v.string(),
  handler: (_ctx, { input }) => String(Number(input) * 2),
});
