import express from "express";
import { login, register } from "../controllers/auth.controller.js";
import { authenticate } from "../middleware/auth.middleware.js";

const router = express.Router();

router.use(express.json());
router.post("/register", register);
router.post("/login", login);
router.get("/me", authenticate, (req, res) => {
  const { id, name, email, role } = req.user;
  res.json({ user: { id, username: name, email, role } });
});

router.use((error, req, res, next) => {
  if (res.headersSent) {
    return next(error);
  }

  if (error.status >= 400 && error.status < 500) {
    return res.status(error.status).json({ message: "Invalid JSON request" });
  }

  console.error("Auth request failed", error.name, error.code);
  return res.status(500).json({ message: "Internal server error" });
});

export default router;
