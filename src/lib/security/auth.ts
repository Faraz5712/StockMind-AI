import crypto from "node:crypto";
import { cookies } from "next/headers";
import { getDb, logAuditEvent } from "../db";

export const SESSION_COOKIE_NAME = "stockmind_session";

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  role: string;
}

function hashPassword(password: string, salt?: string): string {
  const s = salt || crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, s, 64).toString("hex");
  return `${s}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(":");
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, "hex");
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function hashSessionToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function getAuthSummary(): {
  hasRegisteredUsers: boolean;
  userCount: number;
} {
  const db = getDb();
  const row = db.prepare(`SELECT COUNT(*) as c FROM users`).get() as { c: number };
  const count = Number(row.c);
  return { hasRegisteredUsers: count > 0, userCount: count };
}

export function registerUser(params: {
  email: string;
  displayName: string;
  password: string;
}): { user: AuthUser; token: string; expiresAt: string } {
  const db = getDb();
  const normalizedEmail = params.email.trim().toLowerCase();
  const existing = db
    .prepare(`SELECT id FROM users WHERE email = ?`)
    .get(normalizedEmail) as { id: string } | undefined;

  if (existing) {
    throw new Error("An account with this email already exists.");
  }

  const userId = crypto.randomUUID();
  const now = new Date().toISOString();
  const pwHash = hashPassword(params.password);

  db.prepare(
    `INSERT INTO users (id, email, display_name, password_hash, role, created_at)
     VALUES (?, ?, ?, ?, 'contributor', ?)`
  ).run(userId, normalizedEmail, params.displayName.trim(), pwHash, now);

  logAuditEvent("user_registered", "user", userId, { email: normalizedEmail });

  const session = createSessionForUser(userId);
  return {
    user: {
      id: userId,
      email: normalizedEmail,
      displayName: params.displayName.trim(),
      role: "contributor",
    },
    ...session,
  };
}

export function authenticateUser(params: {
  email: string;
  password: string;
}): { user: AuthUser; token: string; expiresAt: string } {
  const db = getDb();
  const normalizedEmail = params.email.trim().toLowerCase();
  const row = db
    .prepare(`SELECT * FROM users WHERE email = ?`)
    .get(normalizedEmail) as
    | {
        id: string;
        email: string;
        display_name: string;
        password_hash: string;
        role: string;
      }
    | undefined;

  if (!row || !verifyPassword(params.password, row.password_hash)) {
    throw new Error("Invalid email or password.");
  }

  logAuditEvent("user_logged_in", "user", row.id, {});
  const session = createSessionForUser(row.id);
  return {
    user: {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      role: row.role,
    },
    ...session,
  };
}

function createSessionForUser(userId: string): { token: string; expiresAt: string } {
  const db = getDb();
  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashSessionToken(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 7 * 24 * 3600 * 1000).toISOString();

  db.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(crypto.randomUUID(), userId, tokenHash, expiresAt, now.toISOString());

  return { token, expiresAt };
}

export async function getCurrentSessionUser(): Promise<AuthUser | null> {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (!token) return null;
    return getUserBySessionToken(token);
  } catch {
    return null;
  }
}

export function getUserBySessionToken(token: string): AuthUser | null {
  const db = getDb();
  const tokenHash = hashSessionToken(token);
  const row = db
    .prepare(
      `SELECT u.id, u.email, u.display_name, u.role, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as
    | { id: string; email: string; display_name: string; role: string; expires_at: string }
    | undefined;

  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
    return null;
  }

  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
  };
}

export function revokeSessionToken(token: string): void {
  const db = getDb();
  db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(hashSessionToken(token));
}

/**
 * Enforces authentication when at least one contributor account is registered.
 * When 0 accounts exist, local single-user workspace mode is active.
 */
export async function requireAuthIfEnabled(): Promise<
  { ok: true; user: AuthUser | null } | { ok: false; status: 401; error: string }
> {
  const { hasRegisteredUsers } = getAuthSummary();
  if (!hasRegisteredUsers) {
    return { ok: true, user: null };
  }
  const user = await getCurrentSessionUser();
  if (!user) {
    return {
      ok: false,
      status: 401,
      error: "Authentication required. Please sign in under Account & Security.",
    };
  }
  return { ok: true, user };
}

