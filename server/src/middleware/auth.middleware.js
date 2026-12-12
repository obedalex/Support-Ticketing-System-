import jwt from "jsonwebtoken";
import prisma from "../config/prisma.js";

export async function authenticate(req, res, next) {
  const token = /^Bearer +([^\s]+)$/i.exec(req.get("authorization") ?? "")?.[1];
  if (!token) {
    return res.status(401).json({ message: "Authentication required" });
  }

  let claims;
  try {
    claims = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
  } catch (error) {
    if (!(error instanceof jwt.JsonWebTokenError)) throw error;
    return res.status(401).json({ message: "Invalid or expired access token" });
  }

  if (typeof claims?.userId !== "string" || !claims.userId || !Number.isFinite(claims.exp)) {
    return res.status(401).json({ message: "Invalid or expired access token" });
  }

  const user = await prisma.user.findUnique({
    where: { id: claims.userId },
    select: { id: true, name: true, email: true, role: true },
  });
  if (!user) {
    return res.status(401).json({ message: "Invalid or expired access token" });
  }

  req.user = user;
  next();
}
