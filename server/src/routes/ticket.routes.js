import express from "express";
import { createTicket, getTicket, listTickets, updateTicketStatus } from "../controllers/ticket.controller.js";
import { authenticate } from "../middleware/auth.middleware.js";

const router = express.Router();

router.use(authenticate);
router.use(express.json());
router.post("/", createTicket);
router.get("/", listTickets);
router.get("/:id", getTicket);
router.patch("/:id/status", updateTicketStatus);
router.use((_req, res) => res.status(404).json({ message: "Ticket endpoint not found" }));

router.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.status >= 400 && error.status < 500) {
    return res.status(error.status).json({ message: "Invalid ticket request" });
  }
  console.error("Ticket request failed", error.name, error.code);
  return res.status(500).json({ message: "Internal server error" });
});

export default router;
