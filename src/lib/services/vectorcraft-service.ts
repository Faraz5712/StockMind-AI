import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getDb, logAuditEvent } from "../db";
import { getMaxUploadBytes, sanitizeFilename, validateUploadedFile } from "../file-validation";
import {
  computeSha256,
  deleteAssetFiles,
  getStorageRoot,
  storeOriginalAndDerivatives,
} from "../storage";
import type { AssetRecord } from "../types";
import { getAssetById } from "./asset-service";

export class VectorCraftServiceError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = "VectorCraftServiceError";
  }
}

export interface VectorCraftAssetEdit {
  id: string;
  sourceAssetId: string;
  revisionNumber: number;
  sha256: string;
  createdAt: string;
  asset: AssetRecord;
}

export interface VectorCraftProject {
  id: string;
  assetId: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  latestRevision: {
    id: string;
    revisionNumber: number;
    filename: string;
    sha256: string;
    fileSizeBytes: number;
    createdAt: string;
  } | null;
}

export interface SavedVectorCraftProject {
  project: VectorCraftProject;
  revision: NonNullable<VectorCraftProject["latestRevision"]>;
  duplicate: boolean;
}

export function listVectorCraftAssetEdits(sourceAssetId: string): VectorCraftAssetEdit[] {
  const rows = getDb()
    .prepare(
      `SELECT id, source_asset_id, edited_asset_id, revision_number, sha256, created_at
       FROM vectorcraft_asset_edits
       WHERE source_asset_id = ?
       ORDER BY revision_number DESC`
    )
    .all(sourceAssetId) as Array<Record<string, unknown>>;

  return rows.flatMap((row) => {
    const asset = getAssetById(String(row.edited_asset_id));
    if (!asset) return [];
    return [{
      id: String(row.id),
      sourceAssetId: String(row.source_asset_id),
      revisionNumber: Number(row.revision_number),
      sha256: String(row.sha256),
      createdAt: String(row.created_at),
      asset,
    }];
  });
}

export async function saveVectorCraftArtwork(
  sourceAssetId: string,
  filename: string,
  bytes: Buffer
): Promise<{ asset: AssetRecord; revisionNumber: number; duplicate: boolean; unchanged: boolean }> {
  const source = getAssetById(sourceAssetId);
  if (!source) throw new VectorCraftServiceError("Source asset not found.", 404);

  const validation = validateUploadedFile(filename, bytes);
  if (!validation.valid) {
    throw new VectorCraftServiceError(
      validation.error || "Unsupported or unsafe artwork export.",
      400
    );
  }

  const sha256 = computeSha256(bytes);
  if (sha256 === source.sha256) {
    return { asset: source, revisionNumber: 0, duplicate: true, unchanged: true };
  }

  const db = getDb();
  const currentRevision = db
    .prepare(
      `SELECT e.id, e.revision_number, e.edited_asset_id
       FROM vectorcraft_asset_edits e
       WHERE e.source_asset_id = ? AND e.sha256 = ?`
    )
    .get(sourceAssetId, sha256) as
    | { id: string; revision_number: number; edited_asset_id: string }
    | undefined;
  if (currentRevision) {
    const existing = getAssetById(currentRevision.edited_asset_id);
    if (!existing) {
      throw new VectorCraftServiceError("The matching saved edit is no longer available.", 409);
    }
    return {
      asset: existing,
      revisionNumber: Number(currentRevision.revision_number),
      duplicate: true,
      unchanged: false,
    };
  }

  const existingAsset = db
    .prepare(`SELECT id FROM assets WHERE sha256 = ? ORDER BY created_at ASC LIMIT 1`)
    .get(sha256) as { id: string } | undefined;
  const editedAssetId = existingAsset?.id || crypto.randomUUID();
  const now = new Date().toISOString();
  let stored: Awaited<ReturnType<typeof storeOriginalAndDerivatives>> | null = null;

  if (!existingAsset) {
    stored = await storeOriginalAndDerivatives(
      editedAssetId,
      validation.sanitizedFilename,
      validation.detectedMime,
      bytes
    );
  }

  try {
    db.exec("BEGIN IMMEDIATE");
    const racedRevision = db
      .prepare(
        `SELECT id, revision_number, edited_asset_id
         FROM vectorcraft_asset_edits
         WHERE source_asset_id = ? AND sha256 = ?`
      )
      .get(sourceAssetId, sha256) as
      | { id: string; revision_number: number; edited_asset_id: string }
      | undefined;

    if (racedRevision) {
      db.exec("ROLLBACK");
      if (stored) deleteAssetFiles(stored.originalPath, stored.previewPath, stored.thumbnailPath);
      const asset = getAssetById(racedRevision.edited_asset_id);
      if (!asset) {
        throw new VectorCraftServiceError("The matching saved edit is no longer available.", 409);
      }
      return {
        asset,
        revisionNumber: Number(racedRevision.revision_number),
        duplicate: true,
        unchanged: false,
      };
    }

    if (!existingAsset && stored) {
      db.prepare(
        `INSERT INTO assets (
          id, user_id, original_filename, sanitized_filename, extension, detected_mime,
          asset_kind, file_size_bytes, width, height, megapixels, aspect_ratio, color_space,
          has_alpha, sha256, dhash, original_path, preview_path, thumbnail_path, status,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'uploaded', ?, ?)`
      ).run(
        editedAssetId,
        source.userId,
        filename,
        validation.sanitizedFilename,
        validation.extension,
        validation.detectedMime,
        validation.assetKind,
        bytes.length,
        stored.width,
        stored.height,
        stored.megapixels,
        stored.aspectRatio,
        stored.colorSpace,
        stored.hasAlpha === null ? null : stored.hasAlpha ? 1 : 0,
        sha256,
        stored.dhash,
        stored.originalPath,
        stored.previewPath,
        stored.thumbnailPath,
        now,
        now
      );
    }

    const numberRow = db
      .prepare(
        `SELECT COALESCE(MAX(revision_number), 0) + 1 AS next_number
         FROM vectorcraft_asset_edits WHERE source_asset_id = ?`
      )
      .get(sourceAssetId) as { next_number: number };
    const revisionNumber = Number(numberRow.next_number);
    const editId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO vectorcraft_asset_edits
        (id, source_asset_id, edited_asset_id, revision_number, sha256, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(editId, sourceAssetId, editedAssetId, revisionNumber, sha256, now);
    db.exec("COMMIT");

    logAuditEvent("vectorcraft_artwork_saved", "asset", editedAssetId, {
      sourceAssetId,
      revisionNumber,
      filename: validation.sanitizedFilename,
      sha256,
      bytes: bytes.length,
    });

    const asset = getAssetById(editedAssetId);
    if (!asset) throw new Error("Saved artwork could not be loaded.");
    return { asset, revisionNumber, duplicate: Boolean(existingAsset), unchanged: false };
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // The transaction may already have been rolled back.
    }
    if (stored) deleteAssetFiles(stored.originalPath, stored.previewPath, stored.thumbnailPath);
    throw error;
  }
}

export function listVectorCraftProjects(assetId: string): VectorCraftProject[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, asset_id, name, created_at, updated_at
       FROM vectorcraft_projects
       WHERE asset_id = ?
       ORDER BY updated_at DESC`
    )
    .all(assetId) as Array<Record<string, unknown>>;

  return rows.map((row) => {
    const latest = db
      .prepare(
        `SELECT id, revision_number, filename, sha256, file_size_bytes, created_at
         FROM vectorcraft_project_revisions
         WHERE project_id = ?
         ORDER BY revision_number DESC LIMIT 1`
      )
      .get(String(row.id)) as Record<string, unknown> | undefined;

    return {
      id: String(row.id),
      assetId: String(row.asset_id),
      name: String(row.name),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      latestRevision: latest
        ? {
            id: String(latest.id),
            revisionNumber: Number(latest.revision_number),
            filename: String(latest.filename),
            sha256: String(latest.sha256),
            fileSizeBytes: Number(latest.file_size_bytes),
            createdAt: String(latest.created_at),
          }
        : null,
    };
  });
}

export function saveVectorCraftProject(
  assetId: string,
  filename: string,
  projectName: string,
  bytes: Buffer,
  requestedProjectId?: string
): SavedVectorCraftProject {
  if (!getAssetById(assetId)) throw new VectorCraftServiceError("Source asset not found.", 404);
  if (bytes.length === 0) {
    throw new VectorCraftServiceError("The VectorCraft project file is empty.", 400);
  }
  if (bytes.length > getMaxUploadBytes()) {
    throw new VectorCraftServiceError(
      `Project exceeds the maximum allowed size of ${Math.round(getMaxUploadBytes() / 1048576)} MB.`,
      413
    );
  }
  if (path.extname(filename).toLowerCase() !== ".vectorcraft") {
    throw new VectorCraftServiceError("Only native .vectorcraft project files can be saved here.", 400);
  }

  const safeFilename = sanitizeFilename(filename);
  const safeName = sanitizeFilename(projectName.trim() || safeFilename.replace(/\.vectorcraft$/i, ""))
    .replace(/\.vectorcraft$/i, "")
    .slice(0, 120);
  if (!safeName) throw new VectorCraftServiceError("Project name is required.", 400);

  const db = getDb();
  let project = requestedProjectId
    ? (db
        .prepare(`SELECT id, asset_id, name, created_at, updated_at FROM vectorcraft_projects WHERE id = ?`)
        .get(requestedProjectId) as Record<string, unknown> | undefined)
    : (db
        .prepare(
          `SELECT id, asset_id, name, created_at, updated_at
           FROM vectorcraft_projects WHERE asset_id = ? AND name = ?`
        )
        .get(assetId, safeName) as Record<string, unknown> | undefined);

  if (project && String(project.asset_id) !== assetId) {
    throw new VectorCraftServiceError("Project does not belong to this source asset.", 404);
  }

  let projectId = project ? String(project.id) : crypto.randomUUID();
  const sha256 = computeSha256(bytes);
  const duplicate = db
    .prepare(
      `SELECT id, revision_number, filename, sha256, file_size_bytes, created_at
       FROM vectorcraft_project_revisions
       WHERE project_id = ? AND sha256 = ?`
    )
    .get(projectId, sha256) as Record<string, unknown> | undefined;

  if (duplicate) {
    const currentProject = project || {
      id: projectId,
      asset_id: assetId,
      name: safeName,
      created_at: new Date().toISOString(),
      updated_at: String(duplicate.created_at),
    };
    return {
      project: {
        id: projectId,
        assetId,
        name: String(currentProject.name),
        createdAt: String(currentProject.created_at),
        updatedAt: String(currentProject.updated_at),
        latestRevision: {
          id: String(duplicate.id),
          revisionNumber: Number(duplicate.revision_number),
          filename: String(duplicate.filename),
          sha256: String(duplicate.sha256),
          fileSizeBytes: Number(duplicate.file_size_bytes),
          createdAt: String(duplicate.created_at),
        },
      },
      revision: {
        id: String(duplicate.id),
        revisionNumber: Number(duplicate.revision_number),
        filename: String(duplicate.filename),
        sha256: String(duplicate.sha256),
        fileSizeBytes: Number(duplicate.file_size_bytes),
        createdAt: String(duplicate.created_at),
      },
      duplicate: true,
    };
  }

  const revisionId = crypto.randomUUID();
  const now = new Date().toISOString();
  const projectDir = path.join(getStorageRoot(), "vectorcraft", "projects");
  fs.mkdirSync(projectDir, { recursive: true });
  const storagePath = path.join(projectDir, `${revisionId}_${safeFilename}`);
  fs.writeFileSync(storagePath, bytes, { flag: "wx" });

  try {
    db.exec("BEGIN IMMEDIATE");
    if (!project) {
      project = db
        .prepare(
          `SELECT id, asset_id, name, created_at, updated_at
           FROM vectorcraft_projects WHERE asset_id = ? AND name = ?`
        )
        .get(assetId, safeName) as Record<string, unknown> | undefined;
      if (project) projectId = String(project.id);
    }

    const racedDuplicate = db
      .prepare(
        `SELECT id, revision_number, filename, sha256, file_size_bytes, created_at
         FROM vectorcraft_project_revisions WHERE project_id = ? AND sha256 = ?`
      )
      .get(projectId, sha256) as Record<string, unknown> | undefined;
    if (racedDuplicate) {
      db.exec("ROLLBACK");
      fs.rmSync(storagePath, { force: true });
      const currentProject = project || {
        id: projectId,
        asset_id: assetId,
        name: safeName,
        created_at: now,
        updated_at: String(racedDuplicate.created_at),
      };
      const revision = {
        id: String(racedDuplicate.id),
        revisionNumber: Number(racedDuplicate.revision_number),
        filename: String(racedDuplicate.filename),
        sha256: String(racedDuplicate.sha256),
        fileSizeBytes: Number(racedDuplicate.file_size_bytes),
        createdAt: String(racedDuplicate.created_at),
      };
      return {
        project: {
          id: projectId,
          assetId,
          name: String(currentProject.name),
          createdAt: String(currentProject.created_at),
          updatedAt: String(currentProject.updated_at),
          latestRevision: revision,
        },
        revision,
        duplicate: true,
      };
    }

    if (!project) {
      db.prepare(
        `INSERT INTO vectorcraft_projects (id, asset_id, name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      ).run(projectId, assetId, safeName, now, now);
    }

    const numberRow = db
      .prepare(
        `SELECT COALESCE(MAX(revision_number), 0) + 1 AS next_number
         FROM vectorcraft_project_revisions WHERE project_id = ?`
      )
      .get(projectId) as { next_number: number };
    const revisionNumber = Number(numberRow.next_number);
    db.prepare(
      `INSERT INTO vectorcraft_project_revisions
        (id, project_id, revision_number, filename, storage_path, sha256, file_size_bytes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(revisionId, projectId, revisionNumber, safeFilename, storagePath, sha256, bytes.length, now);
    db.prepare(`UPDATE vectorcraft_projects SET updated_at = ? WHERE id = ?`).run(now, projectId);
    db.exec("COMMIT");

    logAuditEvent("vectorcraft_project_saved", "vectorcraft_project", projectId, {
      assetId,
      revisionNumber,
      sha256,
      bytes: bytes.length,
    });

    const revision = {
      id: revisionId,
      revisionNumber,
      filename: safeFilename,
      sha256,
      fileSizeBytes: bytes.length,
      createdAt: now,
    };
    return {
      project: {
        id: projectId,
        assetId,
        name: safeName,
        createdAt: String(project?.created_at || now),
        updatedAt: now,
        latestRevision: revision,
      },
      revision,
      duplicate: false,
    };
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // The transaction may already have been rolled back.
    }
    fs.rmSync(storagePath, { force: true });
    throw error;
  }
}

export function getVectorCraftProjectRevision(
  assetId: string,
  projectId: string,
  revisionId: string
): { filename: string; storagePath: string; fileSizeBytes: number } | null {
  const row = getDb()
    .prepare(
      `SELECT r.filename, r.storage_path, r.file_size_bytes
       FROM vectorcraft_project_revisions r
       JOIN vectorcraft_projects p ON p.id = r.project_id
       WHERE p.asset_id = ? AND p.id = ? AND r.id = ?`
    )
    .get(assetId, projectId, revisionId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    filename: String(row.filename),
    storagePath: String(row.storage_path),
    fileSizeBytes: Number(row.file_size_bytes),
  };
}

export interface VectorCraftActionSetRecord {
  id: string;
  name: string;
  source: string;
  actions: Array<{ name: string; stepCount: number }>;
  rawVcactions: string;
  createdAt: string;
  updatedAt: string;
}

export function listVectorCraftActionSets(): VectorCraftActionSetRecord[] {
  const rows = getDb()
    .prepare(
      `SELECT id, name, source, actions_json, raw_vcactions, created_at, updated_at
       FROM vectorcraft_action_sets
       ORDER BY updated_at DESC`
    )
    .all() as Array<Record<string, unknown>>;

  return rows.map((row) => {
    let actions: Array<{ name: string; stepCount: number }> = [];
    try {
      const parsed = JSON.parse(String(row.actions_json || "[]"));
      if (Array.isArray(parsed)) actions = parsed;
    } catch {
      actions = [];
    }
    return {
      id: String(row.id),
      name: String(row.name),
      source: String(row.source),
      actions,
      rawVcactions: String(row.raw_vcactions),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  });
}

export function saveVectorCraftActionSet({
  name,
  source,
  actions,
  rawVcactions,
}: {
  name: string;
  source: "editor_sync" | "uploaded_vcactions";
  actions: Array<{ name: string; stepCount: number }>;
  rawVcactions: string;
}): VectorCraftActionSetRecord {
  const trimmedName = name.trim().slice(0, 120);
  if (!trimmedName) {
    throw new VectorCraftServiceError("Action set name cannot be empty.", 400);
  }
  if (Buffer.byteLength(rawVcactions, "utf8") > 8 * 1024 * 1024) {
    throw new VectorCraftServiceError("Action set exceeds VectorCraft's 8 MiB limit.", 413);
  }

  const db = getDb();
  const now = new Date().toISOString();
  const existing = db
    .prepare(`SELECT id, created_at FROM vectorcraft_action_sets WHERE name = ?`)
    .get(trimmedName) as { id: string; created_at: string } | undefined;

  const id = existing?.id || crypto.randomUUID();
  const createdAt = existing?.created_at || now;
  const actionsJson = JSON.stringify(actions);

  if (existing) {
    db.prepare(
      `UPDATE vectorcraft_action_sets
       SET source = ?, actions_json = ?, raw_vcactions = ?, updated_at = ?
       WHERE id = ?`
    ).run(source, actionsJson, rawVcactions, now, id);
  } else {
    db.prepare(
      `INSERT INTO vectorcraft_action_sets (id, name, source, actions_json, raw_vcactions, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, trimmedName, source, actionsJson, rawVcactions, createdAt, now);
  }

  logAuditEvent("vectorcraft_action_set_saved", "vectorcraft_action_set", id, {
    name: trimmedName,
    source,
    actionCount: actions.length,
  });

  return {
    id,
    name: trimmedName,
    source,
    actions,
    rawVcactions,
    createdAt,
    updatedAt: now,
  };
}

export function deleteVectorCraftActionSet(id: string): boolean {
  const res = getDb()
    .prepare(`DELETE FROM vectorcraft_action_sets WHERE id = ?`)
    .run(id);
  if (res.changes > 0) {
    logAuditEvent("vectorcraft_action_set_deleted", "vectorcraft_action_set", id, {});
    return true;
  }
  return false;
}

export function deleteVectorCraftAction(
  id: string,
  actionName: string
): VectorCraftActionSetRecord | null | undefined {
  const row = getDb()
    .prepare(
      `SELECT id, name, source, actions_json, raw_vcactions, created_at
       FROM vectorcraft_action_sets WHERE id = ?`
    )
    .get(id) as Record<string, unknown> | undefined;
  if (!row) return undefined;

  let rawSet: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(String(row.raw_vcactions));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("not an action-set object");
    }
    rawSet = parsed as Record<string, unknown>;
  } catch {
    throw new VectorCraftServiceError(
      "Individual action deletion requires a JSON .vcactions action set.",
      400
    );
  }
  if (!Array.isArray(rawSet.actions)) {
    throw new VectorCraftServiceError(
      "Individual action deletion requires a JSON .vcactions action set.",
      400
    );
  }

  const actions = rawSet.actions.filter(
    (action) =>
      !action ||
      typeof action !== "object" ||
      (action as Record<string, unknown>).name !== actionName
  );
  if (actions.length === rawSet.actions.length) return undefined;

  if (actions.length === 0) {
    deleteVectorCraftActionSet(id);
    logAuditEvent("vectorcraft_action_deleted", "vectorcraft_action", id, { actionName });
    return null;
  }

  rawSet.actions = actions;
  const rawVcactions = JSON.stringify(rawSet);
  const parsedActions = actions.map((action) => {
    const entry = action as Record<string, unknown>;
    const steps = Array.isArray(entry.steps)
      ? entry.steps.length
      : Array.isArray(entry.commands)
        ? entry.commands.length
        : typeof entry.stepCount === "number"
          ? entry.stepCount
          : 0;
    return {
      name: typeof entry.name === "string" ? entry.name : "",
      stepCount: steps,
    };
  });
  const updatedAt = new Date().toISOString();
  getDb()
    .prepare(
      `UPDATE vectorcraft_action_sets
       SET actions_json = ?, raw_vcactions = ?, updated_at = ?
       WHERE id = ?`
    )
    .run(JSON.stringify(parsedActions), rawVcactions, updatedAt, id);
  logAuditEvent("vectorcraft_action_deleted", "vectorcraft_action", id, { actionName });

  return {
    id: String(row.id),
    name: String(row.name),
    source: String(row.source),
    actions: parsedActions,
    rawVcactions,
    createdAt: String(row.created_at),
    updatedAt,
  };
}
