import { NextRequest, NextResponse } from "next/server";
import {
  ensureTrendSources,
  importTrendCsvRows,
  listTrendObservations,
  refreshLiveTrendSources,
} from "@/lib/services/trend-service";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const sources = ensureTrendSources();
  const observations = listTrendObservations({
    region: sp.get("region") || undefined,
    category: sp.get("category") || undefined,
    q: sp.get("q") || undefined,
  });
  return NextResponse.json({ sources, observations });
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    action?: "refresh" | "import_csv";
    csvText?: string;
  };

  if (body.action === "import_csv" && body.csvText) {
    const lines = body.csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const parsedRows = lines
      .filter((l, i) => !(i === 0 && l.toLowerCase().startsWith("topic")))
      .map((line) => {
        const [topic, region, category, metricName, metricVal] = line
          .split(",")
          .map((c) => c.trim());
        return {
          topic: topic || "",
          region: region || "Global",
          category: category || "Contributor Import",
          metricName: metricName || "Imported Signal",
          metricValue: metricVal ? Number(metricVal) || null : null,
        };
      });
    const inserted = importTrendCsvRows(parsedRows);
    return NextResponse.json({
      inserted,
      sources: ensureTrendSources(),
      observations: listTrendObservations(),
    });
  }

  const res = await refreshLiveTrendSources();
  return NextResponse.json({
    ...res,
    observations: listTrendObservations(),
  });
}
