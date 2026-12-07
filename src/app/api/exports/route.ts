import fs from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { getDb, logAuditEvent } from "@/lib/db";
import { getMarketplaceProfile, MARKETPLACE_PROFILES } from "@/lib/marketplaces/profiles";
import { testGroqConnection } from "@/lib/ai/groq-provider";
import { requireAuthIfEnabled } from "@/lib/security/auth";
import { getPortfolioAnalytics } from "@/lib/services/creator-ops-service";
import { getStorageRoot } from "@/lib/storage";
import { buildExportZipBuffer } from "@/lib/zip-utils";

function escapeCsv(val: string): string {
  if (/[",\n\r]/.test(val)) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

export async function GET(req: NextRequest) {
  const auth = await requireAuthIfEnabled();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const format = req.nextUrl.searchParams.get("format") || "csv";
  const reportType = req.nextUrl.searchParams.get("report") || "metadata";
  const marketplaceId = req.nextUrl.searchParams.get("marketplace") || "adobe_stock";
  const profile = getMarketplaceProfile(marketplaceId);

  if (reportType === "portfolio") {
    const analytics = getPortfolioAnalytics();
    logAuditEvent("portfolio_exported", "export", "portfolio", { format: "json" });
    return new NextResponse(
      JSON.stringify({ exportedAt: new Date().toISOString(), ...analytics }, null, 2),
      {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Content-Disposition": `attachment; filename="stockmind_portfolio_report.json"`,
        },
      }
    );
  }

  if (reportType === "inspection") {
    const reports = getDb()
      .prepare(
        `SELECT a.original_filename, r.* FROM analysis_reports r JOIN assets a ON a.id = r.asset_id ORDER BY r.created_at DESC`
      )
      .all();
    logAuditEvent("inspection_report_exported", "export", "inspection", { count: reports.length });
    return new NextResponse(
      JSON.stringify({ exportedAt: new Date().toISOString(), reports }, null, 2),
      {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Content-Disposition": `attachment; filename="stockmind_inspection_report.json"`,
        },
      }
    );
  }

  if (reportType === "submission_bundle") {
    const requestedMp = (req.nextUrl.searchParams.get("marketplaces") || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const targetProfiles =
      requestedMp.length > 0
        ? requestedMp
            .map((id) => getMarketplaceProfile(id))
            .filter((p): p is NonNullable<typeof p> => Boolean(p))
        : MARKETPLACE_PROFILES;

    const requestedAssetIds = (req.nextUrl.searchParams.get("assetIds") || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const db = getDb();
    const assetRows = (
      requestedAssetIds.length > 0
        ? db
            .prepare(
              `SELECT id, original_filename, original_path FROM assets WHERE id IN (${requestedAssetIds
                .map(() => "?")
                .join(",")}) ORDER BY created_at DESC`
            )
            .all(...requestedAssetIds)
        : db
            .prepare(`SELECT id, original_filename, original_path FROM assets ORDER BY created_at DESC`)
            .all()
    ) as Array<{ id: string; original_filename: string; original_path: string }>;

    const storageRoot = path.resolve(getStorageRoot());
    const zipEntries: Array<{ name: string; content: string | Buffer }> = [];
    const usedFilenames = new Set<string>();
    const includedAssets: Array<{ id: string; exportFilename: string }> = [];

    for (const a of assetRows) {
      const resolvedPath = path.resolve(a.original_path);
      if (!resolvedPath.startsWith(storageRoot) || !fs.existsSync(resolvedPath)) continue;
      let exportName = path.basename(a.original_filename);
      let n = 2;
      while (usedFilenames.has(exportName)) {
        exportName = exportName.replace(/(\.[^.]+)$/, `_${n}$1`);
        n += 1;
      }
      usedFilenames.add(exportName);
      zipEntries.push({ name: exportName, content: fs.readFileSync(resolvedPath) });
      includedAssets.push({ id: a.id, exportFilename: exportName });
    }

    const header = ["Filename", "Title", "Description", "Keywords", "Category", "AI_Generated"];
    for (const mp of targetProfiles) {
      const lines = [header.join(",")];
      const metaStmt = db.prepare(
        `SELECT title, description, keywords_json, category, is_ai_generated_disclosed
         FROM metadata_sets
         WHERE asset_id = ? AND marketplace = ?
         LIMIT 1`
      );
      for (const item of includedAssets) {
        const meta = metaStmt.get(item.id, mp.id) as Record<string, unknown> | undefined;
        const keywords = (JSON.parse(String(meta?.keywords_json || "[]")) as string[]).join("; ");
        lines.push(
          [
            escapeCsv(item.exportFilename),
            escapeCsv(String(meta?.title || "")),
            escapeCsv(String(meta?.description || "")),
            escapeCsv(keywords),
            escapeCsv(String(meta?.category || "")),
            meta?.is_ai_generated_disclosed ? "yes" : "no",
          ].join(",")
        );
      }
      zipEntries.push({ name: `${mp.id}.csv`, content: lines.join("\n") });
    }

    logAuditEvent("submission_bundle_exported", "export", "bundle", {
      assetCount: includedAssets.length,
      marketplaces: targetProfiles.map((p) => p.id),
    });

    const zipBuf = await buildExportZipBuffer(zipEntries);
    return new NextResponse(new Uint8Array(zipBuf), {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="stockmind_submission_bundle.zip"`,
      },
    });
  }

  if (reportType === "duplicates") {
    const matches = getDb()
      .prepare(
        `SELECT a.original_filename as source_filename, s.* FROM similarity_matches s JOIN assets a ON a.id = s.asset_id ORDER BY s.similarity_score DESC`
      )
      .all();
    logAuditEvent("duplicate_report_exported", "export", "duplicates", { count: matches.length });
    return new NextResponse(
      JSON.stringify({ exportedAt: new Date().toISOString(), matches }, null, 2),
      {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Content-Disposition": `attachment; filename="stockmind_duplicate_report.json"`,
        },
      }
    );
  }

  const db = getDb();
  const rows = db
    .prepare(
      `SELECT a.id, a.original_filename, a.detected_mime, a.width, a.height, a.megapixels,
              m.title, m.description, m.keywords_json, m.category, m.is_ai_generated_disclosed
       FROM assets a
       LEFT JOIN metadata_sets m ON m.asset_id = a.id AND m.marketplace = ?
       ORDER BY a.created_at DESC`
    )
    .all(marketplaceId) as Record<string, unknown>[];

  logAuditEvent("metadata_exported", "export", marketplaceId, {
    format,
    rowCount: rows.length,
  });

  if (format === "txt") {
    const txtBlocks = rows.map((r) => {
      const kws = (JSON.parse(String(r.keywords_json || "[]")) as string[]).join(", ");
      return [
        `File: ${r.original_filename}`,
        `Title: ${r.title || "(none)"}`,
        `Description: ${r.description || "(none)"}`,
        `Category: ${r.category || "(none)"}`,
        `Keywords: ${kws || "(none)"}`,
        `AI Disclosed: ${r.is_ai_generated_disclosed ? "Yes" : "No"}`,
        "---",
      ].join("\n");
    });
    return new NextResponse(txtBlocks.join("\n"), {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Disposition": `attachment; filename="stockmind_${marketplaceId}_export.txt"`,
      },
    });
  }

  if (format === "json") {
    return new NextResponse(
      JSON.stringify(
        {
          marketplace: profile?.name || marketplaceId,
          ruleVersion: profile?.ruleVersion || "custom",
          exportedAt: new Date().toISOString(),
          items: rows.map((r) => ({
            filename: r.original_filename,
            title: r.title || "",
            description: r.description || "",
            keywords: JSON.parse(String(r.keywords_json || "[]")),
            category: r.category || "",
            aiGeneratedDisclosed: Boolean(r.is_ai_generated_disclosed),
          })),
        },
        null,
        2
      ),
      {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Content-Disposition": `attachment; filename="stockmind_${marketplaceId}_export.json"`,
        },
      }
    );
  }

  const header = ["Filename", "Title", "Description", "Keywords", "Category", "AI_Generated"];
  const lines = [header.join(",")];
  for (const r of rows) {
    const keywords = (JSON.parse(String(r.keywords_json || "[]")) as string[]).join("; ");
    lines.push(
      [
        escapeCsv(String(r.original_filename || "")),
        escapeCsv(String(r.title || "")),
        escapeCsv(String(r.description || "")),
        escapeCsv(keywords),
        escapeCsv(String(r.category || "")),
        r.is_ai_generated_disclosed ? "yes" : "no",
      ].join(",")
    );
  }
  const csvContent = lines.join("\n");

  if (format === "zip") {
    const jsonContent = JSON.stringify(
      {
        marketplace: profile?.name || marketplaceId,
        ruleVersion: profile?.ruleVersion || "custom",
        exportedAt: new Date().toISOString(),
        items: rows.map((r) => ({
          filename: r.original_filename,
          title: r.title || "",
          description: r.description || "",
          keywords: JSON.parse(String(r.keywords_json || "[]")),
          category: r.category || "",
          aiGeneratedDisclosed: Boolean(r.is_ai_generated_disclosed),
        })),
      },
      null,
      2
    );
    const zipBuf = await buildExportZipBuffer([
      { name: `stockmind_${marketplaceId}.csv`, content: csvContent },
      { name: `stockmind_${marketplaceId}.json`, content: jsonContent },
      {
        name: "portfolio_summary.json",
        content: JSON.stringify(getPortfolioAnalytics(), null, 2),
      },
    ]);
    return new NextResponse(new Uint8Array(zipBuf), {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="stockmind_${marketplaceId}_bundle.zip"`,
      },
    });
  }

  return new NextResponse(csvContent, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="stockmind_${marketplaceId}_export.csv"`,
    },
  });
}

export async function POST() {
  const result = await testGroqConnection();
  return NextResponse.json(result);
}
