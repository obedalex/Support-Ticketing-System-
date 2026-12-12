import express from "express";
import cors from "cors";
import prisma from "./config/prisma.js";
import authRouter from "./routes/auth.routes.js";
import ticketRouter from "./routes/ticket.routes.js";

if (!process.env.JWT_SECRET?.trim()) {
  throw new Error("JWT_SECRET is required to start the server");
}

const app = express();

app.use(cors());
app.use("/auth", authRouter);
app.use("/tickets", ticketRouter);

// Health check
app.get("/", (req, res) => {
  res.json({
    message: "Support Ticket API is running",
  });
});

// Database connection check
app.get("/health/db", async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;

    res.json({
      status: "connected",
      database: "PostgreSQL",
    });
  } catch (error) {
    res.status(500).json({
      status: "disconnected",
      message: "Database connection failed",
    });
  }
});

const port = Number(process.env.PORT || 5000);

const server = app.listen(port, () => {
  console.log(`Server running on port ${server.address().port}`);
});
