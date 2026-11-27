import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveDataDirectory } from './dataDirectory';
import { PRODUCT_NAME } from '../shared/product';

const directories: string[] = [];

async function fixture(): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'project-brand-'));
  directories.push(directory);
  return directory;
}

async function workspace(directory: string, file: string): Promise<void> {
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, file), '{}', 'utf8');
}

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) =>
      rm(directory, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 100,
      }),
    ),
  );
});

describe('product rename data compatibility', () => {
  it('uses the new directory for a fresh installation', async () => {
    const root = await fixture();
    const preferred = path.join(root, PRODUCT_NAME);
    expect(resolveDataDirectory(root, preferred)).toBe(preferred);
  });

  it('continues using existing real workspace data after renaming', async () => {
    const root = await fixture();
    const legacy = path.join(root, '序舟 AI项目管理');
    await workspace(legacy, 'real-workspace.json');
    expect(resolveDataDirectory(root, path.join(root, PRODUCT_NAME))).toBe(
      legacy,
    );
  });

  it('prefers existing new data without overwriting it with legacy data', async () => {
    const root = await fixture();
    const preferred = path.join(root, PRODUCT_NAME);
    await workspace(preferred, 'real-workspace.json');
    await workspace(path.join(root, '序舟 AI项目管理'), 'real-workspace.json');
    expect(resolveDataDirectory(root, preferred)).toBe(preferred);
  });

  it('uses an explicit data directory without falling back to legacy data', async () => {
    const root = await fixture();
    const legacy = path.join(root, '序舟 AI项目管理');
    const configured = path.join(root, 'isolated');
    await workspace(legacy, 'real-workspace.json');
    expect(
      resolveDataDirectory(root, path.join(root, PRODUCT_NAME), configured),
    ).toBe(configured);
  });

  it('recognizes historical demo-only workspaces and development identities', async () => {
    const root = await fixture();
    const legacy = path.join(root, 'xuzhou-ai-project-manager');
    await workspace(legacy, 'demo-workspace.json');
    expect(resolveDataDirectory(root, path.join(root, PRODUCT_NAME))).toBe(
      legacy,
    );
  });
});
