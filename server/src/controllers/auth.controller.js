import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import prisma from "../config/prisma.js";

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const publicUserFields = { id: true, name: true, email: true };

function normalizeEmail(email) {
  return typeof email === "string" ? email.trim().toLowerCase() : "";
}

function isValidPassword(password) {
  return typeof password === "string" && password.length > 0
    && Buffer.byteLength(password, "utf8") <= 72;
}

function toPublicUser({ id, name, email }) {
  return { id, username: name, email };
}

export async function register(req, res) {
  const { username, email, password } = req.body ?? {};
  const normalizedEmail = normalizeEmail(email);
  const name = typeof username === "string" ? username.trim() : "";

  if (!name || !emailPattern.test(normalizedEmail)) {
    return res.status(400).json({ message: "Username and a valid email are required" });
  }

  if (!isValidPassword(password) || [...password].length < 8) {
    return res.status(400).json({
      message: "Password must be at least 8 characters and at most 72 UTF-8 bytes",
    });
  }

  const passwordHash = await bcrypt.hash(password, 12);
  try {
    const user = await prisma.user.create({
      data: { name, email: normalizedEmail, passwordHash },
      select: publicUserFields,
    });

    return res.status(201).json({
      message: "User created successfully",
      user: toPublicUser(user),
    });
  } catch (error) {
    if (error.code === "P2002") {
      return res.status(409).json({ message: "Email already registered" });
    }
    throw error;
  }
}

export async function login(req, res) {
  const { email, password } = req.body ?? {};
  const normalizedEmail = normalizeEmail(email);

  if (!emailPattern.test(normalizedEmail) || !isValidPassword(password)) {
    return res.status(400).json({ message: "A valid email and password are required" });
  }

  const user = await prisma.user.findUnique({
    where: { email: normalizedEmail },
    select: { ...publicUserFields, passwordHash: true },
  });

  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    return res.status(401).json({ message: "Invalid email or password" });
  }

  const accessToken = jwt.sign(
    { userId: user.id },
    process.env.JWT_SECRET,
    { expiresIn: "15m" },
  );

  return res.status(200).json({
    message: "Login successful",
    accessToken,
    user: toPublicUser(user),
  });
}
