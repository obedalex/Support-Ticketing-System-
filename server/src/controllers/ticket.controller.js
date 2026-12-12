import { TicketStatus, UserRole } from "@prisma/client";
import prisma from "../config/prisma.js";
import { changeTicketStatus } from "../services/ticket.service.js";

const ticketStatuses = new Set(Object.values(TicketStatus));

function ticketScope({ id, role }) {
  return role === UserRole.WORKER ? { createdById: id } : { assignedToId: id };
}

export async function createTicket(req, res) {
  if (req.user.role !== UserRole.WORKER) {
    return res.status(403).json({ message: "Only workers can create tickets" });
  }

  const { title, description, ...extra } = req.body ?? {};
  if (typeof title !== "string" || !title.trim()
      || typeof description !== "string" || !description.trim()
      || Object.keys(extra).length) {
    return res.status(400).json({ message: "Provide only a non-empty title and description" });
  }

  const ticket = await prisma.ticket.create({
    data: { title: title.trim(), description: description.trim(), createdById: req.user.id },
  });
  return res.status(201).json({ ticket });
}

export async function listTickets(req, res) {
  const tickets = await prisma.ticket.findMany({
    where: ticketScope(req.user),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  return res.json({ tickets });
}

export async function getTicket(req, res) {
  const ticket = await prisma.ticket.findUnique({
    where: { id: req.params.id, ...ticketScope(req.user) },
  });
  if (!ticket) return res.status(404).json({ message: "Ticket not found" });
  return res.json({ ticket });
}

export async function updateTicketStatus(req, res) {
  if (req.user.role !== UserRole.DEVELOPER) {
    return res.status(403).json({ message: "Only developers can change ticket status" });
  }

  const { status, ...extra } = req.body ?? {};
  if (!ticketStatuses.has(status) || Object.keys(extra).length) {
    return res.status(400).json({ message: "Provide only a valid ticket status" });
  }

  const result = await changeTicketStatus(req.params.id, req.user.id, status);
  if (result.outcome === "missing") return res.status(404).json({ message: "Ticket not found" });
  if (result.outcome === "conflict") {
    return res.status(409).json({ message: "Status change conflicts with the current ticket state" });
  }
  return res.json({ ticket: result.ticket });
}
