import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  entries: defineTable({
    caseId: v.string(),
    amount: v.number(),
  }).index("by_caseId", ["caseId"]),
});
