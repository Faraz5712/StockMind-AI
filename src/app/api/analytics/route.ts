import { NextResponse } from "next/server";
import { getPortfolioAnalytics } from "@/lib/services/creator-ops-service";

export async function GET() {
  return NextResponse.json(getPortfolioAnalytics());
}
