import { type Db } from "./ledger";
import prisma from "../utils/prisma";

export function rulesFor(userId: string, db: Db = prisma) {
  return db.categorizationRule.findMany({
    where: { scope: { in: ["system", userId] }, category: { scope: { in: ["system", userId] } } },
    include: { category: true },
    orderBy: { confidence: "desc" },
  });
}
export { categorize, inferPaymentMode } from "./merchant";
export async function learn(db: Db, scope: string, description: string, categoryId: string) {
  // Only learn explicit merchant corrections. Never derive a rule from a UPI handle or reference.
  const keyword = description.trim().toUpperCase();
  if (!/^[A-Z][A-Z &.'-]{2,54}$/.test(keyword)) return;
  await db.categorizationRule.deleteMany({ where: { scope, keyword } });
  await db.categorizationRule.create({
    data: { scope, keyword, categoryId, confidence: 1, createdFromUserEdit: true },
  });
}
