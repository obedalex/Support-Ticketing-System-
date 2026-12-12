import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createRequire } from "node:module";
import { createInterface } from "node:readline";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";

const databaseUrl = process.env.TEST_DATABASE_URL;
const secret = randomUUID();
const emailPrefix = "auth-test-" + randomUUID() + "-";
const password = "  test password  ";
const serverEntry = fileURLToPath(new URL("../src/server.js", import.meta.url));
const serverDir = fileURLToPath(new URL("../", import.meta.url));
const testDir = fileURLToPath(new URL("./", import.meta.url));
const require = createRequire(import.meta.url);
const serverEnv = { ...process.env, DATABASE_URL: databaseUrl, PORT: "0" };

let prisma;
let server;
let baseUrl;

before(async () => {
  assert.ok(databaseUrl, "Set TEST_DATABASE_URL to a dedicated PostgreSQL test database");
  const prismaCli = require.resolve("prisma/build/index.js");
  execFileSync(process.execPath, [prismaCli, "migrate", "deploy"], {
    cwd: serverDir,
    env: serverEnv,
    timeout: 30000,
  });

  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  server = spawn(process.execPath, [serverEntry], {
    cwd: testDir,
    env: { ...serverEnv, JWT_SECRET: secret },
    stdio: ["ignore", "pipe", "inherit"],
  });

  const output = createInterface({ input: server.stdout });
  const signal = AbortSignal.timeout(10000);
  const [line] = await Promise.race([
    once(output, "line", { signal }),
    once(server, "exit", { signal }).then(([code]) => {
      throw new Error("Server exited during startup with code " + code);
    }),
  ]);
  const port = /^Server running on port (\d+)$/.exec(line)?.[1];
  assert.ok(port, "Could not read server port from: " + line);
  baseUrl = "http://127.0.0.1:" + port;
});

after(async () => {
  if (server?.pid && server.exitCode === null && server.signalCode === null) {
    const exited = once(server, "exit");
    server.kill();
    await exited;
  }
  if (prisma) {
    try {
      await prisma.user.deleteMany({ where: { email: { startsWith: emailPrefix } } });
    } finally {
      await prisma.$disconnect();
    }
  }
});

function emailFor(label) {
  return emailPrefix + label + "@example.test";
}

async function post(path, body) {
  const response = await fetch(baseUrl + "/auth/" + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  return { status: response.status, body: await response.json() };
}

test("registers a worker and stores a bcrypt hash", async () => {
  const email = emailFor("register");
  const result = await post("register", {
    username: "  Support Worker  ",
    email: "  " + email.toUpperCase() + "  ",
    password,
    role: "DEVELOPER",
  });
  assert.equal(result.status, 201);
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  assert.deepEqual(result.body, {
    message: "User created successfully",
    user: { id: user.id, username: "Support Worker", email },
  });
  assert.equal(user.name, "Support Worker");
  assert.equal(user.role, "WORKER");
  assert.equal(bcrypt.getRounds(user.passwordHash), 12);
  assert.ok(await bcrypt.compare(password, user.passwordHash));
});

test("rejects malformed JSON, missing fields, and invalid input", async () => {
  const email = emailFor("invalid");
  const valid = { username: "Worker", email, password };
  for (const body of [
    '{"username":',
    {},
    { ...valid, username: 123 },
    { ...valid, email: "invalid-email" },
    { ...valid, password: 123 },
    { ...valid, password: "a".repeat(7) },
    { ...valid, password: "a".repeat(73) },
    { ...valid, password: "\u00e9".repeat(37) },
  ]) {
    const result = await post("register", body);
    assert.equal(result.status, 400);
    assert.deepEqual(Object.keys(result.body), ["message"]);
  }
  assert.equal(await prisma.user.count({ where: { email } }), 0);

  for (const body of [
    '{"email":',
    {},
    { email: "invalid-email", password },
    { email, password: 123 },
    { email, password: "\u00e9".repeat(37) },
  ]) {
    const result = await post("login", body);
    assert.equal(result.status, 400);
    assert.deepEqual(Object.keys(result.body), ["message"]);
  }
});

test("accepts passwords at the minimum character and maximum byte limits", async () => {
  for (const [label, boundaryPassword] of [["min", "a".repeat(8)], ["max", "\u00e9".repeat(36)]]) {
    const email = emailFor(label);
    const registration = await post("register", { username: "Worker", email, password: boundaryPassword });
    assert.equal(registration.status, 201);
    assert.equal((await post("login", { email, password: boundaryPassword })).status, 200);
  }
});

test("rejects duplicate email regardless of casing and handles concurrent registration", async () => {
  const email = emailFor("duplicate");
  const account = { username: "Worker", email, password };
  assert.equal((await post("register", account)).status, 201);
  assert.equal((await post("register", { ...account, email: email.toUpperCase() })).status, 409);

  const concurrent = { ...account, email: emailFor("concurrent") };
  const results = await Promise.all([post("register", concurrent), post("register", concurrent)]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [201, 409]);
  assert.equal(await prisma.user.count({ where: { email: concurrent.email } }), 1);
});

test("logs in with normalized email and issues a signed 15-minute token", async () => {
  const email = emailFor("login");
  const registration = await post("register", { username: "Worker", email, password });
  assert.equal(registration.status, 201);
  const result = await post("login", { email: "  " + email.toUpperCase() + "  ", password });
  assert.equal(result.status, 200);
  const { accessToken } = result.body;
  assert.deepEqual(result.body, {
    message: "Login successful",
    accessToken,
    user: registration.body.user,
  });
  const claims = jwt.verify(accessToken, secret, { algorithms: ["HS256"] });
  assert.equal(claims.userId, registration.body.user.id);
  assert.equal(claims.exp - claims.iat, 900);
});

test("returns the same 401 response for unknown accounts and incorrect passwords", async () => {
  const email = emailFor("incorrect");
  const registration = await post("register", { username: "Worker", email, password });
  assert.equal(registration.status, 201);
  const wrongPassword = await post("login", { email, password: password.trim() });
  const unknownAccount = await post("login", { email: emailFor("unknown"), password });
  assert.deepEqual(wrongPassword, {
    status: 401,
    body: { message: "Invalid email or password" },
  });
  assert.deepEqual(unknownAccount, wrongPassword);
});

test("keeps both health endpoints available", async () => {
  for (const path of ["/", "/health/db"]) {
    const response = await fetch(baseUrl + path, { signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, 200);
    await response.json();
  }
});

test("fails startup when JWT_SECRET is absent", () => {
  const env = { ...serverEnv };
  delete env.JWT_SECRET;
  const result = spawnSync(process.execPath, [serverEntry], {
    cwd: testDir,
    env,
    encoding: "utf8",
    timeout: 5000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /JWT_SECRET is required/);
  assert.doesNotMatch(result.stdout, /Server running/);
});
