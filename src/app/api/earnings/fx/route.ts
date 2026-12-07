import { NextRequest, NextResponse } from "next/server";
import { requireAuthIfEnabled } from "@/lib/security/auth";
import { listEarnings } from "@/lib/services/creator-ops-service";
import {
  convertCurrencyAmount,
  getCachedFxRates,
  refreshLiveFxRates,
} from "@/lib/services/fx-service";

export async function GET(req: NextRequest) {
  const auth = await requireAuthIfEnabled();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const target = (req.nextUrl.searchParams.get("target") || "USD").toUpperCase();
  const forceRefresh = req.nextUrl.searchParams.get("refresh") === "true";

  const snapshot = forceRefresh
    ? await refreshLiveFxRates("USD")
    : getCachedFxRates("USD") || (await refreshLiveFxRates("USD"));

  const earnings = listEarnings();
  let convertedTotal: number | null = 0;
  let unconvertibleCount = 0;

  for (const item of earnings.items) {
    const conv = convertCurrencyAmount(item.amount, item.currency, target, snapshot);
    if (conv === null) {
      unconvertibleCount++;
      convertedTotal = null;
    } else if (convertedTotal !== null) {
      convertedTotal = Number((convertedTotal + conv).toFixed(2));
    }
  }

  return NextResponse.json({
    targetCurrency: target,
    convertedTotal,
    unconvertibleCount,
    fx: {
      source: snapshot.source,
      sourceUrl: snapshot.sourceUrl,
      rateDate: snapshot.rateDate,
      fetchedAt: snapshot.fetchedAt,
      freshness: snapshot.freshness,
      error: snapshot.error || null,
    },
  });
}
