import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createRequire } from "node:module";
import { createInterface } from "node:readline";
import { after, before, test } from "node:test";
import { dirname, join } from "node:path";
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
  const prismaCli = join(dirname(require.resolve("prisma/package.json")), "build", "index.js");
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
      const fixtureUsers = { email: { startsWith: emailPrefix } };
      await prisma.ticket.deleteMany({ where: { createdBy: fixtureUsers } });
      await prisma.user.deleteMany({ where: fixtureUsers });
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

const ticketInput = { title: "Printer offline", description: "The second floor printer is offline." };

async function ticketAccount(label, role = "WORKER") {
  const email = emailFor(label);
  const registration = await post("register", { username: label, email, password });
  assert.equal(registration.status, 201);
  const { id } = registration.body.user;
  if (role === "DEVELOPER") await prisma.user.update({ where: { id }, data: { role } });
  const login = await post("login", { email, password });
  assert.equal(login.status, 200);
  return { id, token: login.body.accessToken };
}

test("returns the current public profile and role for a valid bearer token", async () => {
  const worker = await ticketAccount("current-user");
  const getProfile = async (token) => {
    const response = await fetch(baseUrl + "/auth/me", {
      headers: token ? { authorization: "Bearer " + token } : {},
      signal: AbortSignal.timeout(5000),
    });
    return { status: response.status, body: await response.json() };
  };
  const profile = { id: worker.id, username: "current-user", email: emailFor("current-user") };
  assert.deepEqual(await getProfile(worker.token), {
    status: 200,
    body: { user: { ...profile, role: "WORKER" } },
  });
  await prisma.user.update({ where: { id: worker.id }, data: { role: "DEVELOPER" } });
  assert.deepEqual(await getProfile(worker.token), {
    status: 200,
    body: { user: { ...profile, role: "DEVELOPER" } },
  });
  assert.equal((await getProfile()).status, 401);
  assert.equal((await getProfile("invalid")).status, 401);
  assert.equal((await getProfile(jwt.sign({ userId: worker.id }, secret, { expiresIn: -1 }))).status, 401);
  await prisma.user.delete({ where: { id: worker.id } });
  assert.equal((await getProfile(worker.token)).status, 401);
});

async function ticketRequest(token, { path = "", method = "GET", body } = {}) {
  const headers = {};
  if (token !== undefined) headers.authorization = "Bearer " + token;
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(baseUrl + "/tickets" + path, {
    method,
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  return { status: response.status, body: await response.json() };
}

async function createFixtureTicket(worker) {
  const response = await ticketRequest(worker.token, {
    method: "POST",
    body: { title: "  " + ticketInput.title, description: ticketInput.description + "  " },
  });
  assert.equal(response.status, 201);
  return response.body.ticket;
}

function patchStatus(token, id, status) {
  return ticketRequest(token, { path: "/" + id + "/status", method: "PATCH", body: { status } });
}

test("requires a valid login token for ticket routes", async () => {
  const worker = await ticketAccount("ticket-auth");
  const expired = jwt.sign({ userId: worker.id }, secret, { expiresIn: -1 });
  const wrongSecret = jwt.sign({ userId: worker.id }, randomUUID(), { expiresIn: "15m" });
  const missingSubject = jwt.sign({}, secret, { expiresIn: "15m" });
  const missingExpiry = jwt.sign({ userId: worker.id }, secret);
  assert.equal((await ticketRequest(worker.token)).status, 200);
  await prisma.user.delete({ where: { id: worker.id } });

  for (const token of [undefined, "invalid", wrongSecret, expired, missingSubject, missingExpiry, worker.token]) {
    const response = await ticketRequest(token);
    assert.equal(response.status, 401);
    assert.deepEqual(Object.keys(response.body), ["message"]);
  }
});

test("validates ticket creation and scopes ticket reads to the current user", async () => {
  const worker = await ticketAccount("ticket-creator");
  const otherWorker = await ticketAccount("ticket-other-worker");
  const developer = await ticketAccount("ticket-assignee", "DEVELOPER");
  const otherDeveloper = await ticketAccount("ticket-other-developer", "DEVELOPER");

  for (const body of [
    '{"title":',
    {},
    { ...ticketInput, title: " " },
    { ...ticketInput, description: "" },
    { ...ticketInput, title: 123 },
    { ...ticketInput, createdById: otherWorker.id },
    { ...ticketInput, assignedToId: developer.id },
    { ...ticketInput, status: "DONE" },
  ]) {
    const response = await ticketRequest(worker.token, { method: "POST", body });
    assert.equal(response.status, 400);
    assert.deepEqual(Object.keys(response.body), ["message"]);
  }
  assert.equal((await ticketRequest(developer.token, { method: "POST", body: ticketInput })).status, 403);
  assert.equal(await prisma.ticket.count({ where: { createdById: worker.id } }), 0);

  const ticket = await createFixtureTicket(worker);
  assert.deepEqual(ticket, {
    id: ticket.id,
    ...ticketInput,
    status: "SENT",
    createdById: worker.id,
    assignedToId: null,
    createdAt: ticket.createdAt,
    updatedAt: ticket.updatedAt,
  });
  assert.ok(ticket.id && Number.isFinite(Date.parse(ticket.createdAt)) && Number.isFinite(Date.parse(ticket.updatedAt)));
  const second = await createFixtureTicket(worker);
  await prisma.ticket.update({
    where: { id: second.id },
    data: { createdAt: new Date(Date.parse(ticket.createdAt) + 1000) },
  });
  const path = "/" + ticket.id;
  assert.deepEqual(await ticketRequest(worker.token, { path }), { status: 200, body: { ticket } });
  const workerList = await ticketRequest(worker.token);
  assert.equal(workerList.status, 200);
  assert.deepEqual(workerList.body.tickets.map(({ id }) => id), [second.id, ticket.id]);

  const emptyList = { status: 200, body: { tickets: [] } };
  assert.deepEqual(await ticketRequest(otherWorker.token), emptyList);
  assert.deepEqual(await ticketRequest(developer.token), emptyList);
  for (const token of [otherWorker.token, developer.token, otherDeveloper.token]) {
    assert.equal((await ticketRequest(token, { path })).status, 404);
  }
  assert.equal((await ticketRequest(worker.token, { path: "/missing" })).status, 404);

  await prisma.ticket.update({ where: { id: ticket.id }, data: { assignedToId: developer.id } });
  const developerList = await ticketRequest(developer.token);
  assert.equal(developerList.status, 200);
  assert.deepEqual(developerList.body.tickets.map(({ id }) => id), [ticket.id]);
  assert.equal((await ticketRequest(developer.token, { path })).status, 200);
  assert.deepEqual(await ticketRequest(otherDeveloper.token), emptyList);
  assert.equal((await ticketRequest(otherDeveloper.token, { path })).status, 404);
});

test("records the assigned developer's status transitions and rejects disallowed changes", async () => {
  const worker = await ticketAccount("status-creator");
  const developer = await ticketAccount("status-assignee", "DEVELOPER");
  const otherDeveloper = await ticketAccount("status-other-developer", "DEVELOPER");
  const { id } = await createFixtureTicket(worker);

  assert.equal((await patchStatus(worker.token, id, "UNDER_REVIEW")).status, 403);
  assert.equal((await patchStatus(developer.token, id, "UNDER_REVIEW")).status, 404);
  await prisma.ticket.update({ where: { id }, data: { assignedToId: developer.id } });
  assert.equal((await patchStatus(otherDeveloper.token, id, "UNDER_REVIEW")).status, 404);
  assert.equal((await patchStatus(developer.token, "missing", "UNDER_REVIEW")).status, 404);
  for (const body of [{}, { status: "invalid" }, { status: "UNDER_REVIEW", assignedToId: otherDeveloper.id }]) {
    assert.equal((await ticketRequest(developer.token, { path: "/" + id + "/status", method: "PATCH", body })).status, 400);
  }
  assert.equal((await patchStatus(developer.token, id, "DONE")).status, 409);
  assert.equal((await prisma.ticket.findUniqueOrThrow({ where: { id } })).status, "SENT");
  assert.equal(await prisma.ticketHistory.count({ where: { ticketId: id } }), 0);

  const history = [];
  let oldStatus = "SENT";
  for (const newStatus of ["UNDER_REVIEW", "ON_HOLD", "UNDER_REVIEW", "DONE"]) {
    const response = await patchStatus(developer.token, id, newStatus);
    assert.equal(response.status, 200);
    assert.equal(response.body.ticket.status, newStatus);
    history.push({ oldStatus, newStatus, changedById: developer.id });
    oldStatus = newStatus;
  }
  assert.equal((await patchStatus(developer.token, id, "DONE")).status, 409);
  assert.equal((await patchStatus(developer.token, id, "REOPENED")).status, 409);
  const detail = await ticketRequest(worker.token, { path: "/" + id });
  assert.equal(detail.status, 200);
  assert.equal(detail.body.ticket.status, "DONE");
  const persistedHistory = await prisma.ticketHistory.findMany({
    where: { ticketId: id },
    select: { oldStatus: true, newStatus: true, changedById: true },
  });
  assert.equal(persistedHistory.length, history.length);
  for (const entry of history) assert.ok(persistedHistory.some((row) => (
    row.oldStatus === entry.oldStatus && row.newStatus === entry.newStatus && row.changedById === entry.changedById
  )));
});

test("concurrent requests for the same status write only one history entry", async () => {
  const worker = await ticketAccount("concurrent-status-creator");
  const developer = await ticketAccount("concurrent-status-assignee", "DEVELOPER");
  const { id } = await createFixtureTicket(worker);
  await prisma.ticket.update({ where: { id }, data: { assignedToId: developer.id } });

  const results = await Promise.all([
    patchStatus(developer.token, id, "UNDER_REVIEW"),
    patchStatus(developer.token, id, "UNDER_REVIEW"),
  ]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [200, 409]);
  assert.equal((await prisma.ticket.findUniqueOrThrow({ where: { id } })).status, "UNDER_REVIEW");
  assert.deepEqual(await prisma.ticketHistory.findMany({
    where: { ticketId: id },
    select: { oldStatus: true, newStatus: true, changedById: true },
  }), [{ oldStatus: "SENT", newStatus: "UNDER_REVIEW", changedById: developer.id }]);
});
