import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { testGroqConnection } from "@/lib/ai/groq-provider";
import { requireAuthIfEnabled } from "@/lib/security/auth";
import { getGroqIntegrationStatus } from "@/lib/security/credentials";

const TestSchema = z.object({
  apiKey: z.string().trim().min(1).max(300).optional(),
});

// Simple per-process rate limiter (max 15 tests per minute)
const recentTimestamps: number[] = [];

function checkRateLimit(): boolean {
  const now = Date.now();
  while (recentTimestamps.length > 0 && now - recentTimestamps[0] > 60_000) {
    recentTimestamps.shift();
  }
  if (recentTimestamps.length >= 15) return false;
  recentTimestamps.push(now);
  return true;
}

export async function POST(req: NextRequest) {
  const auth = await requireAuthIfEnabled();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (!checkRateLimit()) {
    return NextResponse.json(
      {
        ok: false,
        status: "failed",
        errorCategory: "rate_limited",
        message: "Too many connection test requests. Please wait a minute before retrying.",
      },
      { status: 429 }
    );
  }

  try {
    const body = await req.json().catch(() => ({}));
    const parsed = TestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid test request." }, { status: 400 });
    }

    const candidateKey = parsed.data.apiKey;
    const testResult = await testGroqConnection(candidateKey, !candidateKey);
    const status = getGroqIntegrationStatus();

    return NextResponse.json({ testResult, status });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Connection test failed." },
      { status: 500 }
    );
  }
}
