import express from "express";
import { login, register } from "../controllers/auth.controller.js";

const router = express.Router();

router.use(express.json());
router.post("/register", register);
router.post("/login", login);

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
