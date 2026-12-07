import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

let dbInstance: DatabaseSync | null = null;
let currentDbPath: string | null = null;

export function getDbPath(): string {
  return process.env.STOCKMIND_DB_PATH || path.join(process.cwd(), "storage", "stockmind.db");
}

export function getDb(customPath?: string): DatabaseSync {
  const targetPath = customPath || getDbPath();
  if (dbInstance && currentDbPath === targetPath) {
    return dbInstance;
  }

  const dir = path.dirname(targetPath);
  if (targetPath !== ":memory:" && !fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(targetPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  runMigrations(db);

  dbInstance = db;
  currentDbPath = targetPath;
  return db;
}

export function closeDbForTests(): void {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore
    }
    dbInstance = null;
    currentDbPath = null;
  }
}

function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS assets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL DEFAULT 'local-contributor',
      original_filename TEXT NOT NULL,
      sanitized_filename TEXT NOT NULL,
      extension TEXT NOT NULL,
      detected_mime TEXT NOT NULL,
      asset_kind TEXT NOT NULL,
      file_size_bytes INTEGER NOT NULL,
      width INTEGER,
      height INTEGER,
      megapixels REAL,
      aspect_ratio TEXT,
      color_space TEXT,
      has_alpha INTEGER,
      sha256 TEXT NOT NULL,
      dhash TEXT,
      original_path TEXT NOT NULL,
      preview_path TEXT,
      thumbnail_path TEXT,
      status TEXT NOT NULL DEFAULT 'uploaded',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_assets_sha256 ON assets(sha256);
    CREATE INDEX IF NOT EXISTS idx_assets_status ON assets(status);
    CREATE INDEX IF NOT EXISTS idx_assets_created_at ON assets(created_at DESC);

    CREATE TABLE IF NOT EXISTS analysis_reports (
      id TEXT PRIMARY KEY,
      asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      model_id TEXT,
      rule_version TEXT NOT NULL,
      technical_score REAL,
      metadata_score REAL,
      policy_readiness_score REAL,
      overall_readiness_score REAL,
      risk_label TEXT NOT NULL,
      ai_summary TEXT,
      subject_tags_json TEXT NOT NULL DEFAULT '[]',
      style_tags_json TEXT NOT NULL DEFAULT '[]',
      color_palette_json TEXT NOT NULL DEFAULT '[]',
      visible_text_detected TEXT,
      uncertain_attributes_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS analysis_findings (
      id TEXT PRIMARY KEY,
      report_id TEXT NOT NULL REFERENCES analysis_reports(id) ON DELETE CASCADE,
      category TEXT NOT NULL,
      severity TEXT NOT NULL,
      title TEXT NOT NULL,
      explanation TEXT NOT NULL,
      evidence TEXT,
      detection_method TEXT NOT NULL,
      data_class TEXT NOT NULL,
      confidence REAL,
      recommendation TEXT,
      auto_fixable INTEGER NOT NULL DEFAULT 0,
      rule_or_model_version TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS metadata_sets (
      id TEXT PRIMARY KEY,
      asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      marketplace TEXT NOT NULL,
      language TEXT NOT NULL DEFAULT 'en',
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      keywords_json TEXT NOT NULL DEFAULT '[]',
      category TEXT,
      is_ai_generated_disclosed INTEGER NOT NULL DEFAULT 0,
      validation_status TEXT NOT NULL DEFAULT 'valid',
      validation_issues_json TEXT NOT NULL DEFAULT '[]',
      data_class TEXT NOT NULL DEFAULT 'Estimated',
      model_id TEXT,
      revision_number INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL,
      UNIQUE(asset_id, marketplace, language)
    );

    CREATE TABLE IF NOT EXISTS metadata_revisions (
      id TEXT PRIMARY KEY,
      metadata_set_id TEXT NOT NULL REFERENCES metadata_sets(id) ON DELETE CASCADE,
      revision_number INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      keywords_json TEXT NOT NULL,
      category TEXT,
      source TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS marketplace_assessments (
      id TEXT PRIMARY KEY,
      asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      marketplace_id TEXT NOT NULL,
      marketplace_name TEXT NOT NULL,
      rule_version TEXT NOT NULL,
      source_url TEXT NOT NULL,
      last_verified_date TEXT NOT NULL,
      readiness_score REAL,
      status TEXT NOT NULL,
      passed_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      warning_count INTEGER NOT NULL DEFAULT 0,
      unknown_count INTEGER NOT NULL DEFAULT 0,
      results_json TEXT NOT NULL,
      evaluated_at TEXT NOT NULL,
      UNIQUE(asset_id, marketplace_id)
    );

    CREATE TABLE IF NOT EXISTS similarity_matches (
      id TEXT PRIMARY KEY,
      asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      candidate_asset_id TEXT REFERENCES assets(id) ON DELETE CASCADE,
      candidate_filename TEXT,
      source_provider TEXT NOT NULL,
      candidate_url TEXT,
      match_type TEXT NOT NULL,
      similarity_score REAL NOT NULL,
      hamming_distance INTEGER,
      data_class TEXT NOT NULL,
      coverage_note TEXT NOT NULL,
      observed_at TEXT NOT NULL,
      dismissed INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
      batch_id TEXT,
      job_type TEXT NOT NULL,
      status TEXT NOT NULL,
      stage TEXT NOT NULL,
      percent REAL,
      message TEXT NOT NULL,
      provider TEXT,
      model_id TEXT,
      retry_count INTEGER NOT NULL DEFAULT 0,
      error_safe TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS planner_items (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      column_status TEXT NOT NULL,
      asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
      marketplaces_json TEXT NOT NULL DEFAULT '[]',
      due_date TEXT,
      tags_json TEXT NOT NULL DEFAULT '[]',
      notes TEXT NOT NULL DEFAULT '',
      status_source TEXT NOT NULL DEFAULT 'manual',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rejection_records (
      id TEXT PRIMARY KEY,
      asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
      marketplace TEXT NOT NULL,
      raw_reason TEXT NOT NULL,
      normalized_category TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      rejected_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS earnings_records (
      id TEXT PRIMARY KEY,
      marketplace TEXT NOT NULL,
      amount REAL NOT NULL,
      currency TEXT NOT NULL DEFAULT 'USD',
      downloads INTEGER NOT NULL DEFAULT 0,
      period_date TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'manual',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_events (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS integration_configs (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL UNIQUE,
      encrypted_key TEXT,
      iv TEXT,
      auth_tag TEXT,
      masked_key TEXT,
      vision_model TEXT,
      text_model TEXT,
      last_test_status TEXT,
      last_test_error_category TEXT,
      last_test_message TEXT,
      last_tested_at TEXT,
      available_models_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS groq_api_keys (
      id TEXT PRIMARY KEY,
      encrypted_key TEXT NOT NULL,
      iv TEXT NOT NULL,
      auth_tag TEXT NOT NULL,
      masked_key TEXT NOT NULL,
      last_used_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    INSERT OR IGNORE INTO groq_api_keys (
      id, encrypted_key, iv, auth_tag, masked_key, created_at, updated_at
    )
    SELECT id, encrypted_key, iv, auth_tag, masked_key, created_at, updated_at
    FROM integration_configs
    WHERE provider = 'groq'
      AND encrypted_key IS NOT NULL
      AND iv IS NOT NULL
      AND auth_tag IS NOT NULL
      AND masked_key IS NOT NULL;

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'contributor',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS trend_sources (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_url TEXT NOT NULL,
      last_collected_at TEXT,
      freshness_state TEXT NOT NULL DEFAULT 'stale',
      last_error TEXT,
      enabled INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS trend_observations (
      id TEXT PRIMARY KEY,
      source_id TEXT NOT NULL REFERENCES trend_sources(id) ON DELETE CASCADE,
      source_name TEXT NOT NULL,
      source_url TEXT NOT NULL,
      topic TEXT NOT NULL,
      region TEXT NOT NULL DEFAULT 'US',
      category TEXT NOT NULL DEFAULT 'General',
      metric_name TEXT NOT NULL,
      metric_value REAL,
      metric_unit TEXT,
      data_class TEXT NOT NULL DEFAULT 'Observed',
      methodology TEXT NOT NULL,
      published_at TEXT,
      observed_at TEXT NOT NULL,
      collected_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_trends_collected ON trend_observations(collected_at DESC);

    CREATE TABLE IF NOT EXISTS keyword_collections (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      seed_keyword TEXT NOT NULL,
      terms_json TEXT NOT NULL DEFAULT '[]',
      marketplace TEXT NOT NULL DEFAULT 'all',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS calendar_events (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      event_date TEXT NOT NULL,
      region TEXT NOT NULL DEFAULT 'Global',
      category TEXT NOT NULL DEFAULT 'Seasonal',
      lead_time_days INTEGER NOT NULL DEFAULT 45,
      asset_types_json TEXT NOT NULL DEFAULT '[]',
      source TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      is_custom INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS vector_repairs (
      id TEXT PRIMARY KEY,
      asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      derivative_path TEXT NOT NULL,
      tool_version TEXT NOT NULL,
      changes_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS similarity_embeddings (
      asset_id TEXT PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
      model_id TEXT NOT NULL,
      vector_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS fx_rates (
      base_currency TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      source_url TEXT NOT NULL,
      rate_date TEXT NOT NULL,
      rates_json TEXT NOT NULL,
      fetched_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS vectorcraft_projects (
      id TEXT PRIMARY KEY,
      asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(asset_id, name)
    );

    CREATE TABLE IF NOT EXISTS vectorcraft_project_revisions (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES vectorcraft_projects(id) ON DELETE CASCADE,
      revision_number INTEGER NOT NULL,
      filename TEXT NOT NULL,
      storage_path TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      file_size_bytes INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(project_id, revision_number),
      UNIQUE(project_id, sha256)
    );

    CREATE TABLE IF NOT EXISTS vectorcraft_asset_edits (
      id TEXT PRIMARY KEY,
      source_asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      edited_asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      revision_number INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(source_asset_id, revision_number),
      UNIQUE(source_asset_id, sha256)
    );

    CREATE INDEX IF NOT EXISTS idx_vectorcraft_projects_asset
      ON vectorcraft_projects(asset_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_vectorcraft_asset_edits_source
      ON vectorcraft_asset_edits(source_asset_id, revision_number DESC);

    CREATE TABLE IF NOT EXISTS vectorcraft_action_sets (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      source TEXT NOT NULL,
      actions_json TEXT NOT NULL,
      raw_vcactions TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  // Safe incremental migration for jobs.payload_json
  const jobCols = db.prepare(`PRAGMA table_info(jobs)`).all() as Array<{ name: string }>;
  if (!jobCols.some((c) => c.name === "payload_json")) {
    db.exec(`ALTER TABLE jobs ADD COLUMN payload_json TEXT`);
  }
}

export function logAuditEvent(
  eventType: string,
  entityType: string,
  entityId: string | null,
  details: Record<string, unknown> = {}
): void {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO audit_events (id, event_type, entity_type, entity_id, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, eventType, entityType, entityId, JSON.stringify(details), now);
}
