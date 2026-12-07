import { describe, it, expect, beforeEach, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { closeDbForTests, getDb } from "@/lib/db";
import { computeSha256, storeOriginalAndDerivatives } from "@/lib/storage";
import {
  createSafeSvgRepairCopy,
  inspectVectorAsset,
} from "@/lib/services/vector-lab-service";
import {
  buildOpportunitiesFromSignals,
  exploreKeywords,
  generateDailyContentIdeas,
  importTrendCsvRows,
} from "@/lib/services/trend-service";
import {
  addEarningsRecords,
  createRejectionRecord,
  ensureAndListCalendarEvents,
  getPortfolioAnalytics,
  listEarnings,
  listRejections,
} from "@/lib/services/creator-ops-service";
import {
  authenticateUser,
  getUserBySessionToken,
  registerUser,
  requireAuthIfEnabled,
  revokeSessionToken,
} from "@/lib/security/auth";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "stockmind-ext-test-"));

beforeEach(() => {
  closeDbForTests();
  const runDir = path.join(tmpRoot, `run-${Date.now()}-${Math.random()}`);
  fs.mkdirSync(runDir, { recursive: true });
  process.env.STOCKMIND_DB_PATH = path.join(runDir, "stockmind.db");
  process.env.STOCKMIND_STORAGE_DIR = runDir;
  delete process.env.GROQ_API_KEY;
});

afterAll(() => {
  closeDbForTests();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("Vector Intelligence Lab", () => {
  it("inspects SVG structure and creates a safe derivative repair copy without altering original", async () => {
    const rawSvg = `<!-- Generator: Test --><svg width="800" height="600" xmlns="http://www.w3.org/2000/svg"><g></g><path d="M0 0 L10 10"/><text x="10" y="20">Sample</text></svg>`;
    const buf = Buffer.from(rawSvg, "utf8");
    const assetId = crypto.randomUUID();
    const stored = await storeOriginalAndDerivatives(assetId, "icon.svg", "image/svg+xml", buf);
    const now = new Date().toISOString();

    getDb()
      .prepare(
        `INSERT INTO assets (
          id, user_id, original_filename, sanitized_filename, extension,
          detected_mime, asset_kind, file_size_bytes, width, height, megapixels,
          aspect_ratio, color_space, has_alpha, sha256, dhash, original_path,
          preview_path, thumbnail_path, status, created_at, updated_at
        ) VALUES (?, 'local-contributor', 'icon.svg', 'icon.svg', '.svg',
          'image/svg+xml', 'vector', ?, 800, 600, 0.48, '4:3', 'srgb', 1, ?, NULL, ?, ?, ?, 'uploaded', ?, ?)`
      )
      .run(
        assetId,
        buf.length,
        computeSha256(buf),
        stored.originalPath,
        stored.previewPath,
        stored.thumbnailPath,
        now,
        now
      );

    const details = await inspectVectorAsset(assetId);
    expect(details.parseable).toBe(true);
    expect(details.viewBox).toBeNull();
    expect(details.pathCount).toBe(1);
    expect(details.textCount).toBe(1);

    const repair = createSafeSvgRepairCopy(assetId);
    expect(repair.changes.length).toBeGreaterThanOrEqual(2);

    // Original must remain byte-for-byte unchanged
    expect(fs.readFileSync(stored.originalPath, "utf8")).toBe(rawSvg);

    const afterDetails = await inspectVectorAsset(assetId);
    expect(afterDetails.repairs).toHaveLength(1);
  });
});

describe("Trend Intelligence, Keywords, Opportunities & Calendar", () => {
  it("imports CSV trends, explores keywords, scores opportunities, and lists calendar events", async () => {
    const inserted = importTrendCsvRows([
      { topic: "Solar Microgrid", region: "Global", category: "Energy", metricValue: 85000 },
    ]);
    expect(inserted).toBe(1);

    const kw = exploreKeywords("Solar");
    expect(kw.some((k) => k.dataClass === "Observed")).toBe(true);
    expect(kw.some((k) => k.dataClass === "Estimated")).toBe(true);

    const events = ensureAndListCalendarEvents();
    expect(events.length).toBeGreaterThanOrEqual(5);

    const opps = buildOpportunitiesFromSignals();
    expect(opps.length).toBeGreaterThan(0);

    const ideas = await generateDailyContentIdeas();
    expect(ideas.length).toBeGreaterThan(0);
  });
});

describe("Creator Operations (Rejections, Earnings, Portfolio Analytics)", () => {
  it("normalizes rejections, tracks earnings sources, and computes analytics", () => {
    const rej = createRejectionRecord({
      marketplace: "Adobe Stock",
      rawReason: "Main subject is out of focus / soft",
    });
    expect(rej.normalizedCategory).toBe("Focus / Sharpness");
    expect(listRejections().patterns[0].count).toBe(1);

    addEarningsRecords([
      {
        marketplace: "Adobe Stock",
        amount: 42.5,
        currency: "USD",
        downloads: 12,
        periodDate: "2026-12-01",
        source: "manual",
      },
    ]);
    const earnings = listEarnings();
    expect(earnings.totalsByCurrency[0].totalAmount).toBe(42.5);
    expect(earnings.items[0].source).toBe("manual");

    const analytics = getPortfolioAnalytics();
    expect(analytics.totalAssets).toBe(0);
  });
});

describe("Contributor Authentication & Sessions", () => {
  it("allows local mode when 0 users exist, and enforces auth once an account is registered", async () => {
    const openMode = await requireAuthIfEnabled();
    expect(openMode.ok).toBe(true);

    const reg = registerUser({
      email: "creator@example.com",
      displayName: "Faraz",
      password: "StrongPassword123!",
    });
    expect(reg.user.email).toBe("creator@example.com");

    // Without Next.js request cookie store in unit context, registered mode must deny unauthenticated calls
    const locked = await requireAuthIfEnabled();
    expect(locked.ok).toBe(false);
    if (!locked.ok) expect(locked.status).toBe(401);

    const sessionUser = getUserBySessionToken(reg.token);
    expect(sessionUser?.displayName).toBe("Faraz");

    expect(() =>
      authenticateUser({ email: "creator@example.com", password: "WrongPassword" })
    ).toThrow();

    const login = authenticateUser({
      email: "creator@example.com",
      password: "StrongPassword123!",
    });
    expect(getUserBySessionToken(login.token)?.email).toBe("creator@example.com");

    revokeSessionToken(login.token);
    expect(getUserBySessionToken(login.token)).toBeNull();
  });
});
