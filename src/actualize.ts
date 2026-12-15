import { v4 as uuidv4 } from 'uuid';
import path from 'node:path';
import { readJsonFile, writeJsonAtomic } from './json-store.js';
import { runProjectValidation } from './project-validate.js';
import {
  deleteEntry,
  getProjectDir,
  initializeProjectStorage,
  loadEntries,
  readArchitecture,
  readModule,
  writeEntry,
  writeModule,
} from './storage.js';
import type {
  ActualizeCappedList,
  ActualizeOrphanRecap,
  ActualizePathItem,
  ActualizeRecap,
  ActualizeRequest,
  ActualizeResult,
  ActualizeReviewEntry,
  ActualizeReviewItem,
  Entry,
  ModuleDetails,
  ProjectValidationResult,
} from './types.js';

export const ACTUALIZE_INSTRUCTION =
  'For each path, check the workspace (MCP cannot read it). Return exists and sizeBytes. Do not send file contents.';

export const DEFAULT_ACTUALIZE_LIMIT = 25;
export const MAX_ACTUALIZE_LIMIT = 50;
export const ACTUALIZE_RECAP_CAP = 20;
export const ACTUALIZE_REVIEW_ENTRIES_CAP = 5;

interface PathIndexEntry {
  path: string;
  modules: Set<string>;
  entries: ActualizeReviewEntry[];
}

interface Fingerprint {
  sizeBytes?: number;
  checkedAt: string;
}

interface ActualizeSidecar {
  runId: string;
  checked: string[];
  fingerprints: Record<string, Fingerprint>;
  recap: SidecarRecap;
}

interface SidecarRecap {
  missingPaths: string[];
  strippedPaths: string[];
  orphanEntries: ActualizeOrphanRecap[];
  modulesAllFilesMissing: string[];
  sizeChangedPaths: string[];
  sizeUpdatedPaths: string[];
}

function emptySidecarRecap(): SidecarRecap {
  return {
    missingPaths: [],
    strippedPaths: [],
    orphanEntries: [],
    modulesAllFilesMissing: [],
    sizeChangedPaths: [],
    sizeUpdatedPaths: [],
  };
}

function getActualizeFile(projectId: string): string {
  return path.join(getProjectDir(projectId), 'actualize.json');
}

export function normalizeCatalogPath(raw: string): string | null {
  const trimmed = raw.replaceAll('\\', '/').trim();
  if (!trimmed) {
    return null;
  }
  if (trimmed.startsWith('/') || /^[a-zA-Z]:/.test(trimmed)) {
    return null;
  }
  const parts = trimmed.split('/');
  if (parts.some((part) => part === '..')) {
    return null;
  }
  const normalized = parts.filter((part) => part && part !== '.').join('/');
  return normalized || null;
}

export function clampActualizeLimit(limit?: number): number {
  if (limit === undefined || !Number.isFinite(limit)) {
    return DEFAULT_ACTUALIZE_LIMIT;
  }
  const n = Math.floor(limit);
  if (n < 1) {
    return DEFAULT_ACTUALIZE_LIMIT;
  }
  return Math.min(n, MAX_ACTUALIZE_LIMIT);
}

function capStrings(values: string[], cap = ACTUALIZE_RECAP_CAP): ActualizeCappedList {
  const unique = [...new Set(values)];
  return {
    items: unique.slice(0, cap),
    more: Math.max(0, unique.length - cap),
  };
}

function pushUnique(list: string[], value: string): void {
  if (!list.includes(value)) {
    list.push(value);
  }
}

function shouldDeleteOrphan(entry: Entry): boolean {
  if (entry.refs?.entryIds?.length) {
    return false;
  }
  return Array.isArray(entry.refs?.files) && entry.refs.files.length === 0;
}

async function readSidecar(projectId: string): Promise<ActualizeSidecar | null> {
  try {
    return await readJsonFile<ActualizeSidecar>(getActualizeFile(projectId));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

async function writeSidecar(projectId: string, state: ActualizeSidecar): Promise<void> {
  await initializeProjectStorage(projectId);
  await writeJsonAtomic(getActualizeFile(projectId), state);
}

async function loadModules(projectId: string): Promise<ModuleDetails[]> {
  const architecture = await readArchitecture(projectId);
  if (!architecture) {
    return [];
  }
  const modules: ModuleDetails[] = [];
  for (const mod of architecture.modules) {
    const details = await readModule(projectId, mod.id);
    if (details) {
      modules.push(details);
    }
  }
  return modules;
}

function buildPathIndex(entries: Entry[], modules: ModuleDetails[]): PathIndexEntry[] {
  const map = new Map<string, PathIndexEntry>();

  const ensure = (raw: string): PathIndexEntry | null => {
    const normalized = normalizeCatalogPath(raw);
    if (!normalized) {
      return null;
    }
    let item = map.get(normalized);
    if (!item) {
      item = { path: normalized, modules: new Set(), entries: [] };
      map.set(normalized, item);
    }
    return item;
  };

  for (const entry of entries) {
    for (const file of entry.refs?.files ?? []) {
      const item = ensure(file);
      if (!item) {
        continue;
      }
      if (entry.refs?.moduleName) {
        item.modules.add(entry.refs.moduleName);
      }
      if (!item.entries.some((row) => row.id === entry.id)) {
        item.entries.push({
          id: entry.id,
          kind: entry.kind,
          title: entry.title,
          moduleName: entry.refs?.moduleName,
        });
      }
    }
  }

  for (const module of modules) {
    for (const file of module.files ?? []) {
      const item = ensure(file);
      if (!item) {
        continue;
      }
      item.modules.add(module.name);
    }
  }

  return [...map.values()].sort((a, b) => a.path.localeCompare(b.path));
}

function toPageItems(index: PathIndexEntry[]): ActualizePathItem[] {
  return index.map((item) => ({
    path: item.path,
    modules: [...item.modules].sort(),
    entryCount: item.entries.length,
  }));
}

function newSidecar(): ActualizeSidecar {
  return {
    runId: uuidv4(),
    checked: [],
    fingerprints: {},
    recap: emptySidecarRecap(),
  };
}

function resolveSidecar(
  existing: ActualizeSidecar | null,
  request: ActualizeRequest
): ActualizeSidecar {
  if (request.reset || !existing) {
    const next = newSidecar();
    if (existing) {
      next.fingerprints = existing.fingerprints;
    }
    return next;
  }
  return existing;
}

function buildReviewItems(index: PathIndexEntry[], paths: string[]): ActualizeReviewItem[] {
  const wanted = new Set(paths);
  const items: ActualizeReviewItem[] = [];
  for (const item of index) {
    if (!wanted.has(item.path)) {
      continue;
    }
    items.push({
      path: item.path,
      entryCount: item.entries.length,
      entries: item.entries.slice(0, ACTUALIZE_REVIEW_ENTRIES_CAP),
    });
  }
  return items;
}

function buildRecap(
  recap: SidecarRecap,
  reviewItems: ActualizeReviewItem[],
  checkedCount: number
): ActualizeRecap {
  const orphanCap = recap.orphanEntries.slice(0, ACTUALIZE_RECAP_CAP);
  const stats = {
    checked: checkedCount,
    missingStripped: recap.strippedPaths.length,
    orphansDeleted: recap.orphanEntries.length,
    reviewCount: recap.sizeChangedPaths.length,
  };

  const summaryParts = [
    `Checked ${stats.checked} path${stats.checked === 1 ? '' : 's'}.`,
  ];
  if (stats.missingStripped > 0) {
    summaryParts.push(
      `${stats.missingStripped} missing — stripped from catalog${
        stats.orphansDeleted > 0 ? `, ${stats.orphansDeleted} orphan entries deleted` : ''
      }.`
    );
  } else {
    summaryParts.push('No missing catalog paths.');
  }
  if (stats.reviewCount > 0) {
    summaryParts.push(
      `${stats.reviewCount} file${stats.reviewCount === 1 ? '' : 's'} changed size — review those entries.`
    );
  }
  if (recap.modulesAllFilesMissing.length > 0) {
    summaryParts.push(
      `Modules ${recap.modulesAllFilesMissing.slice(0, 5).join(', ')} still have no files on disk.`
    );
  }

  return {
    wrong: {
      missingPaths: capStrings(recap.missingPaths),
      orphanEntries: orphanCap,
      orphanEntriesMore: Math.max(0, recap.orphanEntries.length - orphanCap.length),
      modulesAllFilesMissing: capStrings(recap.modulesAllFilesMissing),
      sizeChangedPaths: capStrings(recap.sizeChangedPaths),
    },
    fixed: {
      strippedPaths: capStrings(recap.strippedPaths),
      orphanEntries: orphanCap,
      orphanEntriesMore: Math.max(0, recap.orphanEntries.length - orphanCap.length),
    },
    open: {
      review: reviewItems.slice(0, ACTUALIZE_RECAP_CAP),
      reviewMore: Math.max(0, reviewItems.length - ACTUALIZE_RECAP_CAP),
      modulesAllFilesMissing: capStrings(recap.modulesAllFilesMissing),
    },
    stats: {
      checked: stats.checked,
      missingStripped: stats.missingStripped,
      orphansDeleted: stats.orphansDeleted,
      reviewCount: stats.reviewCount,
    },
    summary: summaryParts.join(' '),
  };
}

function applyMissingPaths(
  entries: Entry[],
  modules: ModuleDetails[],
  missing: string[],
  now: string
): { orphans: ActualizeOrphanRecap[]; modulesAllFilesMissing: string[] } {
  const missingSet = new Set(missing);
  const touchedModules = new Set<string>();

  for (const entry of entries) {
    const files = entry.refs?.files;
    if (!files?.length) {
      continue;
    }
    const next = files.filter((file) => {
      const normalized = normalizeCatalogPath(file);
      return !normalized || !missingSet.has(normalized);
    });
    if (next.length !== files.length) {
      entry.refs = { ...entry.refs, files: next };
      entry.updatedAt = now;
    }
  }

  for (const module of modules) {
    const files = module.files;
    if (!files?.length) {
      continue;
    }
    const next = files.filter((file) => {
      const normalized = normalizeCatalogPath(file);
      return !normalized || !missingSet.has(normalized);
    });
    if (next.length !== files.length) {
      module.files = next;
      module.updatedAt = now;
      touchedModules.add(module.name);
    }
  }

  const orphans: ActualizeOrphanRecap[] = [];
  for (const entry of entries) {
    if (!shouldDeleteOrphan(entry)) {
      continue;
    }
    orphans.push({ id: entry.id, kind: entry.kind, title: entry.title });
  }

  const modulesAllFilesMissing = modules
    .filter((module) => touchedModules.has(module.name) && (module.files?.length ?? 0) === 0)
    .map((module) => module.name);

  return { orphans, modulesAllFilesMissing };
}

async function persistCatalog(
  projectId: string,
  originalEntries: Map<string, Entry>,
  originalModules: Map<string, ModuleDetails>,
  entries: Entry[],
  modules: ModuleDetails[],
  orphanIds: string[]
): Promise<void> {
  for (const entry of entries) {
    if (orphanIds.includes(entry.id)) {
      continue;
    }
    const original = originalEntries.get(entry.id);
    if (!original || JSON.stringify(original) !== JSON.stringify(entry)) {
      await writeEntry(projectId, entry);
    }
  }
  for (const id of orphanIds) {
    await deleteEntry(projectId, id);
  }
  for (const module of modules) {
    const original = originalModules.get(module.moduleId);
    if (!original || JSON.stringify(original) !== JSON.stringify(module)) {
      await writeModule(projectId, module);
    }
  }
}

export async function runActualize(
  projectId: string,
  request: ActualizeRequest = {}
): Promise<ActualizeResult> {
  const dryRun = request.dryRun ?? false;
  const limit = clampActualizeLimit(request.limit);
  const existing = await readSidecar(projectId);
  const sidecar = resolveSidecar(existing, request);
  const checked = new Set(sidecar.checked);

  const loadCatalog = async () => {
    const entries = await loadEntries(projectId);
    const modules = await loadModules(projectId);
    return { entries, modules, index: buildPathIndex(entries, modules) };
  };

  let { entries, modules, index } = await loadCatalog();
  const remainingOf = (idx: PathIndexEntry[]) => idx.filter((item) => !checked.has(item.path));

  const finishPage = (
    status: ActualizeResult['status'],
    summary: string,
    extra: Partial<ActualizeResult> = {}
  ): ActualizeResult => {
    const remaining = remainingOf(index);
    const includePage = status === 'check';
    const items = includePage ? toPageItems(remaining.slice(0, limit)) : undefined;
    const consumedInIndex = index.filter((item) => checked.has(item.path)).length;
    return {
      projectId,
      runId: sidecar.runId,
      status,
      instruction: includePage ? ACTUALIZE_INSTRUCTION : undefined,
      items,
      offset: consumedInIndex,
      total: index.length,
      hasMore: remaining.length > (includePage ? limit : 0),
      dryRun,
      summary,
      ...extra,
    };
  };

  if (!request.results?.length) {
    const remaining = remainingOf(index);
    if (remaining.length === 0 && checked.size > 0) {
      const recap = buildRecap(
        sidecar.recap,
        buildReviewItems(index, sidecar.recap.sizeChangedPaths),
        sidecar.checked.length
      );
      if (!dryRun) {
        await writeSidecar(projectId, sidecar);
      }
      return {
        projectId,
        runId: sidecar.runId,
        status: 'done',
        offset: checked.size,
        total: index.length,
        hasMore: false,
        dryRun,
        recap,
        summary: recap.summary,
      };
    }
    if (!dryRun) {
      await writeSidecar(projectId, sidecar);
    }
    return finishPage(
      'check',
      remaining.length === 0
        ? 'No catalog file paths to check.'
        : `Check ${Math.min(limit, remaining.length)} of ${remaining.length} remaining catalog paths in the workspace.`
    );
  }

  const page = remainingOf(index).slice(0, limit);
  const pagePaths = new Set(page.map((item) => item.path));

  const missing: string[] = [];
  const reviewPaths: string[] = [];
  const now = new Date().toISOString();

  for (const row of request.results) {
    const normalized = normalizeCatalogPath(row.path);
    if (!normalized || !pagePaths.has(normalized)) {
      continue;
    }
    checked.add(normalized);
    if (!row.exists) {
      missing.push(normalized);
      continue;
    }
    const previous = sidecar.fingerprints[normalized];
    if (
      previous &&
      row.sizeBytes !== undefined &&
      previous.sizeBytes !== undefined &&
      previous.sizeBytes !== row.sizeBytes
    ) {
      reviewPaths.push(normalized);
      pushUnique(sidecar.recap.sizeChangedPaths, normalized);
    } else {
      pushUnique(sidecar.recap.sizeUpdatedPaths, normalized);
    }
    sidecar.fingerprints[normalized] = {
      sizeBytes: row.sizeBytes,
      checkedAt: now,
    };
  }

  sidecar.checked = [...checked];

  const originalEntries = new Map(entries.map((entry) => [entry.id, structuredClone(entry)]));
  const originalModules = new Map(modules.map((module) => [module.moduleId, structuredClone(module)]));

  let orphans: ActualizeOrphanRecap[] = [];
  let modulesAllFilesMissing: string[] = [];
  if (missing.length > 0) {
    for (const miss of missing) {
      pushUnique(sidecar.recap.missingPaths, miss);
      pushUnique(sidecar.recap.strippedPaths, miss);
    }
    const applied = applyMissingPaths(entries, modules, missing, now);
    orphans = applied.orphans;
    modulesAllFilesMissing = applied.modulesAllFilesMissing;
    for (const orphan of orphans) {
      if (!sidecar.recap.orphanEntries.some((row) => row.id === orphan.id)) {
        sidecar.recap.orphanEntries.push(orphan);
      }
    }
    for (const name of modulesAllFilesMissing) {
      pushUnique(sidecar.recap.modulesAllFilesMissing, name);
    }
  }

  if (!dryRun) {
    if (missing.length > 0) {
      await persistCatalog(
        projectId,
        originalEntries,
        originalModules,
        entries,
        modules,
        orphans.map((row) => row.id)
      );
      ({ entries, modules, index } = await loadCatalog());
    }
    await writeSidecar(projectId, sidecar);
  }

  const review = buildReviewItems(
    dryRun ? index : buildPathIndex(entries, modules),
    sidecar.recap.sizeChangedPaths
  );
  const applied = {
    missingStripped: missing.length,
    orphansDeleted: orphans.length,
    reviewCount: reviewPaths.length,
  };

  let validation: ProjectValidationResult | undefined;
  if (!dryRun) {
    validation = await runProjectValidation(projectId);
  }

  if (validation && !validation.valid) {
    return finishPage('validate-failed', validation.summary, {
      applied,
      review,
      modulesAllFilesMissing,
      validation,
    });
  }

  const remaining = remainingOf(index);
  if (remaining.length === 0) {
    const recap = buildRecap(sidecar.recap, review, sidecar.checked.length);
    return {
      projectId,
      runId: sidecar.runId,
      status: 'done',
      offset: checked.size,
      total: index.length,
      hasMore: false,
      dryRun,
      applied,
      review,
      modulesAllFilesMissing,
      validation,
      recap,
      summary: recap.summary,
    };
  }

  return finishPage(
    'check',
    `Applied ${applied.missingStripped} missing path${applied.missingStripped === 1 ? '' : 's'}. Check the next ${Math.min(limit, remaining.length)} catalog paths.`,
    {
      applied,
      review,
      modulesAllFilesMissing,
      validation,
    }
  );
}
