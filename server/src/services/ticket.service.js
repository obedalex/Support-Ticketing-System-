import { Prisma, TicketStatus } from "@prisma/client";
import prisma from "../config/prisma.js";

const transitions = {
  [TicketStatus.SENT]: [TicketStatus.UNDER_REVIEW],
  [TicketStatus.UNDER_REVIEW]: [TicketStatus.ON_HOLD, TicketStatus.DONE],
  [TicketStatus.ON_HOLD]: [TicketStatus.UNDER_REVIEW],
};

export function changeTicketStatus(id, developerId, status) {
  return prisma.$transaction(async (tx) => {
    const assignment = { id, assignedToId: developerId };
    const current = await tx.ticket.findUnique({
      where: assignment,
      select: { status: true },
    });
    if (!current) return { outcome: "missing" };
    if (!transitions[current.status]?.includes(status)) return { outcome: "conflict" };

    const [ticket] = await tx.ticket.updateManyAndReturn({
      where: { ...assignment, status: current.status },
      data: { status },
    });
    if (!ticket) return { outcome: "conflict" };

    await tx.ticketHistory.create({
      data: {
        ticketId: id,
        changedById: developerId,
        oldStatus: current.status,
        newStatus: status,
      },
    });
    return { outcome: "updated", ticket };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}
