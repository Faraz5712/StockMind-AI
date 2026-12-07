import { NextResponse } from "next/server";
import { MARKETPLACE_PROFILES } from "@/lib/marketplaces/profiles";

export async function GET() {
  return NextResponse.json({ profiles: MARKETPLACE_PROFILES });
}
