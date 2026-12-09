import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pullRequestSnapshotSchema } from '@pr-studio/contracts';
import { inspectWorkspace, scoutWorkspace } from './workspace-scout.js';

describe('linked workspace scout', () => {
  let root: string;
  let original: string;
  const git = (...args: string[]) => execFileSync('git', [
    '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Test Runner', '-c', 'user.email=test@example.invalid',
    '-C', root, ...args,
  ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-studio-scout-test-'));
    git('init');
    git('remote', 'add', 'origin', 'https://github.com/acme/app.git');
    fs.mkdirSync(path.join(root, 'src'));
    fs.writeFileSync(path.join(root, 'src/BillingService.cs'), 'class BillingService {} // original\n');
    fs.writeFileSync(path.join(root, '.env.ts'), 'BillingService PRIVATE_MARKER\n');
    git('add', '.'); git('commit', '-m', 'Initial fixture');
    original = git('rev-parse', 'HEAD');
    fs.writeFileSync(path.join(root, 'src/BillingService.cs'), 'class BillingService {} // changed\n');
    git('add', '.'); git('commit', '-m', 'New fixture revision');
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
  const snapshot = (headSha: string) => pullRequestSnapshotSchema.parse({
    snapshotId: 'snap', owner: 'acme', repo: 'app', number: 1, title: 'Billing', body: '',
    state: 'OPEN', draft: false, author: 'alice', baseRef: 'main', baseSha: 'base', mergeBaseSha: 'base',
    headRef: 'feature', headSha, url: 'https://github.com/acme/app/pull/1',
    createdAt: '', updatedAt: '', fetchedAt: '', additions: 0, deletions: 0, changedFilesCount: 0, files: [],
  });
  it('searches the immutable PR revision, excludes secret files and preserves the checkout', async () => {
    const status = git('status', '--porcelain');
    const result = await scoutWorkspace(root, snapshot(original), 'Find references to `BillingService`', ['src/BillingService.cs']);
    expect(result.text).toContain('Matches PR head');
    expect(result.text).toContain('original');
    expect(result.text).not.toContain('// changed');
    expect(result.text).not.toContain('PRIVATE_MARKER');
    expect(result.attachedPaths).toEqual(['src/BillingService.cs']);
    expect(git('status', '--porcelain')).toBe(status);
  });
  it('labels fallback evidence and rejects a checkout for another repository', async () => {
    const result = await scoutWorkspace(root, snapshot('a'.repeat(40)), 'Find `BillingService`', ['src/BillingService.cs']);
    expect(result.text).toContain('local HEAD evidence');
    expect(result.text).toContain('// changed');
    await expect(inspectWorkspace(root, 'acme', 'other')).rejects.toMatchObject({ code: 'WORKSPACE_REPO_MISMATCH' });
  });

  it('finds schema evidence for a plain-English DB question using identifiers in pinned diffs', async () => {
    const file = 'src/Import.cs';
    fs.mkdirSync(path.join(root, 'DbMigrations'));
    fs.writeFileSync(path.join(root, 'DbMigrations/001.sql'),
      `${'[IsActive] [bit] NOT NULL,\n'.repeat(5)}[CreationYearMiles] [money] NULL\n[CreationYearKm] [money] NOT NULL\n`);
    fs.writeFileSync(path.join(root, 'src/BillingService.cs'), 'class BillingService { decimal CreationYearMiles; }\r\n');
    fs.writeFileSync(path.join(root, 'src/Import.cs'), '// unrelated\n');
    fs.writeFileSync(path.join(root, 'src/Noise.cs'), 'class Noise { int Miles; int Store; }\n');
    git('add', '.'); git('commit', '-m', 'Add persistence fixture');
    const updated = pullRequestSnapshotSchema.parse({
      ...snapshot(git('rev-parse', 'HEAD')),
      changedFilesCount: 1,
      files: [{
        path: file, previousPath: null, status: 'modified', additions: 1, deletions: 0, changes: 1, blobSha: 'blob',
        viewed: false, viewedRevisionMatch: false,
        patch: '@@ -1 +1,3 @@\n // unrelated\n+Assert.Equal(vehicle.CreationYearMiles, vehicle.CreationYearKm);\n+Assert.Equal(true, vehicle.IsActive);',
        hasPatch: true, isTruncatedPatch: false, reviewableLines: { left: [], right: [], hunks: [] },
      }],
    });
    const result = await scoutWorkspace(root, updated, '[Step: Miles-aware detection] Do we store miles and kilometers in the DB?', [file]);
    expect(result.matchesPrHead).toBe(true);
    expect(result.attachedPaths).toContain('DbMigrations/001.sql');
    expect(result.attachedPaths).toContain('src/BillingService.cs');
    expect(result.attachedPaths).not.toContain('src/Noise.cs');
    expect(result.text).toContain('`DbMigrations/001.sql:6` [CreationYearMiles] [money] NULL');
    expect(result.text).toContain('`DbMigrations/001.sql:7` [CreationYearKm] [money] NOT NULL');
  });
});
