import { NextResponse } from "next/server";
import {
  buildOpportunitiesFromSignals,
  generateDailyContentIdeas,
} from "@/lib/services/trend-service";

export async function GET() {
  const opportunities = buildOpportunitiesFromSignals();
  const ideas = await generateDailyContentIdeas();
  return NextResponse.json({ opportunities, ideas });
}
