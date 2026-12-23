import { Router, Response } from "express";
import { authenticate, AuthRequest } from "../middleware/auth";
import { amount as validAmount, paise, rupees, sum } from "../services/ledger";
import prisma from "../utils/prisma";
import { z } from "zod";
import type { Prisma } from "../generated/prisma/client";

const router = Router();

const goalInclude = {
  contributions: {
    orderBy: { date: "desc" as const },
  },
};

function serializeGoal(goal: Prisma.SavingsGoalGetPayload<{ include: typeof goalInclude }> | null) {
  if (!goal) return null;
  const savedAmount = rupees(sum(goal.contributions, (c) => paise(c.amount)));
  const targetAmount = Number(goal.targetAmount);
  const progress = targetAmount > 0 ? Math.min(100, Math.round((savedAmount / targetAmount) * 100)) : 0;
  const remainingAmount = Math.max(0, rupees(paise(targetAmount) - paise(savedAmount)));

  return {
    ...goal,
    targetAmount,
    contributions: goal.contributions.map((c) => ({ ...c, amount: Number(c.amount) })),
    savedAmount,
    remainingAmount,
    progress,
  };
}

function validGoalInput(body: unknown) {
  const result = z
    .object({
      name: z.string().trim().min(1).max(80),
      targetAmount: validAmount,
      targetDate: z.iso
        .date()
        .nullish()
        .transform((s) => (s ? new Date(s) : null)),
      color: z
        .string()
        .regex(/^#[0-9a-f]{6}$/i)
        .default("#c65c1b"),
    })
    .safeParse(body);
  return result.success ? result.data : { error: "Check the goal name, amount and date" };
}

// List goals with their current saved amount and most recent contributions.
router.get("/", authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const goals = await prisma.savingsGoal.findMany({
      where: { userId: req.userId! },
      include: goalInclude,
      orderBy: { createdAt: "desc" },
    });
    res.json({ goals: goals.map(serializeGoal) });
  } catch (error) {
    console.error("List goals error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/", authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const input = validGoalInput(req.body);
    if ("error" in input) {
      res.status(400).json(input);
      return;
    }

    const goal = await prisma.savingsGoal.create({
      data: { userId: req.userId!, ...input },
      include: goalInclude,
    });
    res.status(201).json(serializeGoal(goal));
  } catch (error) {
    console.error("Create goal error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

router.put("/:id", authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const id = req.params.id as string;
    const input = validGoalInput(req.body);
    if ("error" in input) {
      res.status(400).json(input);
      return;
    }

    const existing = await prisma.savingsGoal.findFirst({ where: { id, userId: req.userId! } });
    if (!existing) {
      res.status(404).json({ error: "Goal not found" });
      return;
    }

    const goal = await prisma.savingsGoal.update({ where: { id }, data: input, include: goalInclude });
    res.json(serializeGoal(goal));
  } catch (error) {
    console.error("Update goal error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/:id/contributions", authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const id = req.params.id as string;
    const amount = Number(req.body.amount);
    const note = typeof req.body.note === "string" ? req.body.note.trim().slice(0, 160) || null : null;
    const date = req.body.date ? new Date(req.body.date) : new Date();

    if (!validAmount.safeParse(amount).success) {
      res.status(400).json({ error: "Contribution amount must be greater than 0" });
      return;
    }
    if (Number.isNaN(date.getTime())) {
      res.status(400).json({ error: "Contribution date is invalid" });
      return;
    }

    const goal = await prisma.savingsGoal.findFirst({ where: { id, userId: req.userId! } });
    if (!goal) {
      res.status(404).json({ error: "Goal not found" });
      return;
    }

    await prisma.goalContribution.create({ data: { goalId: id, amount, note, date } });
    const updated = await prisma.savingsGoal.findUnique({ where: { id }, include: goalInclude });
    res.status(201).json(serializeGoal(updated));
  } catch (error) {
    console.error("Add contribution error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/:id/contributions/:contributionId", authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const id = req.params.id as string;
    const contributionId = req.params.contributionId as string;
    const contribution = await prisma.goalContribution.findFirst({
      where: { id: contributionId, goalId: id, goal: { userId: req.userId! } },
    });
    if (!contribution) {
      res.status(404).json({ error: "Contribution not found" });
      return;
    }

    await prisma.goalContribution.delete({ where: { id: contributionId } });
    res.json({ success: true });
  } catch (error) {
    console.error("Delete contribution error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/:id", authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const id = req.params.id as string;
    const goal = await prisma.savingsGoal.findFirst({ where: { id, userId: req.userId! } });
    if (!goal) {
      res.status(404).json({ error: "Goal not found" });
      return;
    }
    await prisma.savingsGoal.delete({ where: { id } });
    res.json({ success: true });
  } catch (error) {
    console.error("Delete goal error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
