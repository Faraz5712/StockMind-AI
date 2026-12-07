import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import {
  SESSION_COOKIE_NAME,
  authenticateUser,
  getAuthSummary,
  getCurrentSessionUser,
  registerUser,
  revokeSessionToken,
} from "@/lib/security/auth";

const AuthActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("register"),
    email: z.string().email(),
    displayName: z.string().min(2).max(80),
    password: z.string().min(8).max(128),
  }),
  z.object({
    action: z.literal("login"),
    email: z.string().email(),
    password: z.string().min(1),
  }),
  z.object({
    action: z.literal("logout"),
  }),
]);

export async function GET() {
  const user = await getCurrentSessionUser();
  const summary = getAuthSummary();
  return NextResponse.json({ user, ...summary });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = AuthActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid authentication request.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    if (parsed.data.action === "logout") {
      const cookieStore = await cookies();
      const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
      if (token) revokeSessionToken(token);
      const res = NextResponse.json({ ok: true, user: null });
      res.cookies.delete(SESSION_COOKIE_NAME);
      return res;
    }

    const result =
      parsed.data.action === "register"
        ? registerUser(parsed.data)
        : authenticateUser(parsed.data);

    const res = NextResponse.json({ user: result.user });
    res.cookies.set(SESSION_COOKIE_NAME, result.token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      expires: new Date(result.expiresAt),
    });
    return res;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Authentication failed." },
      { status: 400 }
    );
  }
}
