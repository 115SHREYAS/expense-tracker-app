import { Router, Response } from "express";
import { authenticate, AuthRequest } from "../middleware/auth";
import prisma from "../utils/prisma";

import { amount as validAmount, budgets } from "../services/ledger";
import { z } from "zod";

const router = Router();

router.get("/", authenticate, async (req: AuthRequest, res) => {
  const year = z.coerce.number().int().min(1900).max(9999).parse(req.query.year);
  const month = z.coerce.number().int().min(1).max(12).parse(req.query.month);
  res.json({ budgets: await budgets(req.userId!, year, month) });
});

// POST / — Create a budget
router.post("/", authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const { categoryId, amount, month, year } = req.body;

    if (!categoryId || !amount || !month || !year) {
      res.status(400).json({ error: "categoryId, amount, month, and year are required" });
      return;
    }

    if (amount <= 0) {
      res.status(400).json({ error: "Amount must be greater than 0" });
      return;
    }

    if (month < 1 || month > 12) {
      res.status(400).json({ error: "Month must be between 1 and 12" });
      return;
    }

    if (
      !validAmount.safeParse(amount).success ||
      !Number.isInteger(month) ||
      !Number.isInteger(year) ||
      typeof categoryId !== "string" ||
      !(await prisma.category.findFirst({ where: { id: categoryId, scope: { in: ["system", req.userId!] } } }))
    ) {
      res.status(400).json({ error: "Check the category, amount and period" });
      return;
    }
    // Check for duplicate
    const existing = await prisma.budget.findUnique({
      where: {
        userId_categoryId_month_year: {
          userId: req.userId!,
          categoryId,
          month,
          year,
        },
      },
    });

    if (existing) {
      res.status(409).json({ error: "Budget already exists for this category and month" });
      return;
    }

    const budget = await prisma.budget.create({
      data: {
        userId: req.userId!,
        categoryId,
        amount,
        month,
        year,
      },
      include: { category: { select: { id: true, name: true, icon: true } } },
    });

    res.status(201).json({ ...budget, amount: Number(budget.amount) });
  } catch (error) {
    console.error("Create budget error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// PUT /:id — Update budget amount
router.put("/:id", authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const id = req.params.id as string;
    const { amount } = req.body;

    if (!validAmount.safeParse(amount).success) {
      res.status(400).json({ error: "Amount must be greater than 0" });
      return;
    }

    const budget = await prisma.budget.findFirst({
      where: { id, userId: req.userId! },
    });

    if (!budget) {
      res.status(404).json({ error: "Budget not found" });
      return;
    }

    const updated = await prisma.budget.update({
      where: { id },
      data: { amount },
      include: { category: { select: { id: true, name: true, icon: true } } },
    });

    res.json({ ...updated, amount: Number(updated.amount) });
  } catch (error) {
    console.error("Update budget error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// DELETE /:id — Delete budget
router.delete("/:id", authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const id = req.params.id as string;

    const budget = await prisma.budget.findFirst({
      where: { id, userId: req.userId! },
    });

    if (!budget) {
      res.status(404).json({ error: "Budget not found" });
      return;
    }

    await prisma.budget.delete({ where: { id } });
    res.json({ success: true });
  } catch (error) {
    console.error("Delete budget error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
