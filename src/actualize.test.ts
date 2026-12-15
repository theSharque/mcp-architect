import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { describe, it } from 'node:test';
import { runActualize } from './actualize.js';
import {
  getProjectDir,
  initializeProjectStorage,
  readEntry,
  readModule,
  writeArchitecture,
  writeEntry,
  writeModule,
} from './storage.js';
import type { Entry, ModuleDetails, ProjectArchitecture } from './types.js';

const now = '2026-01-01T00:00:00.000Z';

async function seedProject(
  projectId: string,
  files: { gone: string; stay: string },
  options: { extraGlossary?: boolean } = {}
): Promise<void> {
  await initializeProjectStorage(projectId);
  const arch: ProjectArchitecture = {
    projectId,
    description: 'test',
    modules: [
      {
        id: 'm1',
        name: 'core',
        description: 'core',
        createdAt: now,
        updatedAt: now,
      },
    ],
    dataFlow: { core: { dependsOn: [], providesTo: [] } },
    createdAt: now,
    updatedAt: now,
  };
  await writeArchitecture(projectId, arch);
  const module: ModuleDetails = {
    moduleId: 'm1',
    name: 'core',
    description: 'core',
    inputs: 'in',
    outputs: 'out',
    files: [files.gone, files.stay],
    createdAt: now,
    updatedAt: now,
  };
  await writeModule(projectId, module);
  const glossary: Entry = {
    id: 'e-gone',
    kind: 'glossary',
    title: 'Old term',
    summary: 'gone',
    refs: { moduleName: 'core', files: [files.gone] },
    createdAt: now,
    updatedAt: now,
  };
  const endpoint: Entry = {
    id: 'e-stay',
    kind: 'http-endpoint',
    title: 'GET /ok',
    summary: 'ok',
    refs: { moduleName: 'core', files: [files.stay] },
    createdAt: now,
    updatedAt: now,
  };
  const entity: Entry = {
    id: 'e-entity',
    kind: 'entity',
    title: 'Thing',
    summary: 'thing',
    refs: { moduleName: 'core', files: [files.stay] },
    createdAt: now,
    updatedAt: now,
  };
  await writeEntry(projectId, glossary);
  await writeEntry(projectId, endpoint);
  await writeEntry(projectId, entity);
  if (options.extraGlossary) {
    await writeEntry(projectId, {
      id: 'e-domain',
      kind: 'glossary',
      title: 'Keep domain',
      summary: 'keep',
      refs: { moduleName: 'core', files: [files.stay] },
      createdAt: now,
      updatedAt: now,
    });
  }
}

describe('runActualize', () => {
  it('pages unique paths and ignores extra report paths', async () => {
    const projectId = `test-actualize-page-${Date.now()}`;
    await seedProject(projectId, { gone: 'src/gone.ts', stay: 'src/stay.ts' }, { extraGlossary: true });
    try {
      const first = await runActualize(projectId, { limit: 1 });
      assert.equal(first.status, 'check');
      assert.equal(first.items?.length, 1);
      assert.equal(first.hasMore, true);
      assert.ok(first.instruction?.includes('workspace'));

      const reported = first.items?.[0]?.path;
      assert.ok(reported);
      await runActualize(projectId, {
        runId: first.runId,
        limit: 1,
        results: [
          { path: reported, exists: true, sizeBytes: 10 },
          { path: '../etc/passwd', exists: false },
          { path: 'not-on-page.ts', exists: false },
        ],
      });
      const gone = await readEntry(projectId, 'e-gone');
      assert.ok(gone);
      assert.deepEqual(gone.refs?.files, ['src/gone.ts']);
      const next = await runActualize(projectId, { runId: first.runId, limit: 1 });
      assert.equal(next.items?.[0]?.path !== reported, true);
    } finally {
      await rm(getProjectDir(projectId), { recursive: true, force: true });
    }
  });

  it('strips missing files and deletes orphan entries', async () => {
    const projectId = `test-actualize-miss-${Date.now()}`;
    await seedProject(projectId, { gone: 'src/gone.ts', stay: 'src/stay.ts' }, { extraGlossary: true });
    try {
      const page = await runActualize(projectId, { limit: 50 });
      assert.ok(page.items?.some((item) => item.path === 'src/gone.ts'));
      assert.ok(page.items?.some((item) => item.path === 'src/stay.ts'));

      const result = await runActualize(projectId, {
        runId: page.runId,
        limit: 50,
        results: [
          { path: 'src/gone.ts', exists: false },
          { path: 'src/stay.ts', exists: true, sizeBytes: 42 },
        ],
      });
      assert.equal(result.applied?.missingStripped, 1);
      assert.equal(result.applied?.orphansDeleted, 1);
      assert.equal(await readEntry(projectId, 'e-gone'), null);
      const stay = await readEntry(projectId, 'e-stay');
      assert.deepEqual(stay?.refs?.files, ['src/stay.ts']);
      const module = await readModule(projectId, 'm1');
      assert.deepEqual(module?.files, ['src/stay.ts']);
    } finally {
      await rm(getProjectDir(projectId), { recursive: true, force: true });
    }
  });

  it('does not delete modules when every listed file is missing', async () => {
    const projectId = `test-actualize-mod-${Date.now()}`;
    await seedProject(projectId, { gone: 'src/gone.ts', stay: 'src/stay.ts' }, { extraGlossary: true });
    try {
      const page = await runActualize(projectId, { limit: 50 });
      const result = await runActualize(projectId, {
        runId: page.runId,
        limit: 50,
        results: [
          { path: 'src/gone.ts', exists: false },
          { path: 'src/stay.ts', exists: false },
        ],
      });
      assert.ok(result.modulesAllFilesMissing?.includes('core'));
      const module = await readModule(projectId, 'm1');
      assert.ok(module);
      assert.deepEqual(module.files, []);
    } finally {
      await rm(getProjectDir(projectId), { recursive: true, force: true });
    }
  });

  it('dryRun does not write catalog changes', async () => {
    const projectId = `test-actualize-dry-${Date.now()}`;
    await seedProject(projectId, { gone: 'src/gone.ts', stay: 'src/stay.ts' }, { extraGlossary: true });
    try {
      await runActualize(projectId, { limit: 50 });
      await runActualize(projectId, {
        limit: 50,
        dryRun: true,
        results: [
          { path: 'src/gone.ts', exists: false },
          { path: 'src/stay.ts', exists: true, sizeBytes: 1 },
        ],
      });
      const gone = await readEntry(projectId, 'e-gone');
      assert.ok(gone);
      assert.deepEqual(gone.refs?.files, ['src/gone.ts']);
    } finally {
      await rm(getProjectDir(projectId), { recursive: true, force: true });
    }
  });

  it('size change is review-only and does not rewrite entries', async () => {
    const projectId = `test-actualize-size-${Date.now()}`;
    await seedProject(projectId, { gone: 'src/a.ts', stay: 'src/b.ts' }, { extraGlossary: true });
    try {
      const start = await runActualize(projectId, { limit: 50 });
      await runActualize(projectId, {
        runId: start.runId,
        limit: 50,
        results: [
          { path: 'src/a.ts', exists: true, sizeBytes: 10 },
          { path: 'src/b.ts', exists: true, sizeBytes: 10 },
        ],
      });
      const again = await runActualize(projectId, { reset: true, limit: 50 });
      const result = await runActualize(projectId, {
        runId: again.runId,
        limit: 50,
        results: [
          { path: 'src/a.ts', exists: true, sizeBytes: 99 },
          { path: 'src/b.ts', exists: true, sizeBytes: 10 },
        ],
      });
      assert.equal(result.status, 'done');
      assert.ok(result.review?.some((item) => item.path === 'src/a.ts'));
      const entry = await readEntry(projectId, 'e-gone');
      assert.equal(entry?.summary, 'gone');
      assert.ok(result.recap?.wrong.sizeChangedPaths.items.includes('src/a.ts'));
    } finally {
      await rm(getProjectDir(projectId), { recursive: true, force: true });
    }
  });

  it('resume after validate fail skips the consumed page', async () => {
    const projectId = `test-actualize-resume-${Date.now()}`;
    await seedProject(projectId, { gone: 'src/gone.ts', stay: 'src/stay.ts' });
    try {
      const first = await runActualize(projectId, { limit: 1 });
      assert.equal(first.items?.[0]?.path, 'src/gone.ts');
      const reported = await runActualize(projectId, {
        runId: first.runId,
        limit: 1,
        results: [{ path: 'src/gone.ts', exists: false }],
      });
      assert.equal(reported.status, 'validate-failed');
      assert.equal(reported.items, undefined);
      assert.equal(await readEntry(projectId, 'e-gone'), null);

      const resume = await runActualize(projectId, { runId: first.runId, limit: 1 });
      assert.equal(resume.status, 'check');
      assert.equal(resume.items?.[0]?.path, 'src/stay.ts');
    } finally {
      await rm(getProjectDir(projectId), { recursive: true, force: true });
    }
  });

  it('done recap names what was wrong vs fixed', async () => {
    const projectId = `test-actualize-recap-${Date.now()}`;
    await seedProject(projectId, { gone: 'src/gone.ts', stay: 'src/stay.ts' }, { extraGlossary: true });
    try {
      await runActualize(projectId, { limit: 50 });
      const result = await runActualize(projectId, {
        limit: 50,
        results: [
          { path: 'src/gone.ts', exists: false },
          { path: 'src/stay.ts', exists: true, sizeBytes: 8 },
        ],
      });
      assert.equal(result.status, 'done');
      assert.ok(result.recap?.wrong.missingPaths.items.includes('src/gone.ts'));
      assert.ok(result.recap?.fixed.strippedPaths.items.includes('src/gone.ts'));
      assert.ok(result.recap?.fixed.orphanEntries.some((row) => row.id === 'e-gone'));
      assert.ok(result.recap?.summary.includes('stripped'));
    } finally {
      await rm(getProjectDir(projectId), { recursive: true, force: true });
    }
  });
});
