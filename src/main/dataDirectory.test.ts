import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  discoverLegacyWorkspaceDirectories,
  resolveDataDirectory,
  WorkspaceLocationManager,
} from './dataDirectory';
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

describe('explicit workspace location policy', () => {
  it('uses a fresh current directory without importing historical data', async () => {
    const root = await fixture();
    const preferred = path.join(root, PRODUCT_NAME);
    await workspace(path.join(root, '序舟 AI项目管理'), 'real-workspace.json');
    expect(resolveDataDirectory(root, preferred)).toBe(preferred);
    expect(discoverLegacyWorkspaceDirectories(root)).toHaveLength(1);
  });

  it('continues using an explicitly selected historical workspace', async () => {
    const root = await fixture();
    const preferred = path.join(root, PRODUCT_NAME);
    const legacy = path.join(root, '序舟 AI项目管理');
    await workspace(legacy, 'real-workspace.json');
    await mkdir(preferred, { recursive: true });
    await writeFile(
      path.join(preferred, 'workspace-location.json'),
      JSON.stringify({ schemaVersion: 1, directory: legacy }),
    );
    expect(resolveDataDirectory(root, preferred)).toBe(legacy);
  });

  it('prefers an explicit diagnostic directory over a saved selection', async () => {
    const root = await fixture();
    const preferred = path.join(root, PRODUCT_NAME);
    const selected = path.join(root, 'selected');
    const configured = path.join(root, 'isolated');
    await mkdir(preferred, { recursive: true });
    await writeFile(
      path.join(preferred, 'workspace-location.json'),
      JSON.stringify({ schemaVersion: 1, directory: selected }),
    );
    expect(resolveDataDirectory(root, preferred, configured)).toBe(configured);
  });

  it('ignores malformed saved selections without loading legacy data', async () => {
    const root = await fixture();
    const preferred = path.join(root, PRODUCT_NAME);
    await mkdir(preferred, { recursive: true });
    await writeFile(
      path.join(preferred, 'workspace-location.json'),
      JSON.stringify({ schemaVersion: 1, directory: 'relative-path' }),
    );
    expect(resolveDataDirectory(root, preferred)).toBe(preferred);
  });

  it('detects historical workspaces by filename without reading their contents', async () => {
    const root = await fixture();
    const legacy = path.join(root, 'xuzhou-ai-project-manager');
    await workspace(legacy, 'real-workspace.json');
    await workspace(path.join(root, 'demo-only'), 'demo-workspace.json');
    expect(discoverLegacyWorkspaceDirectories(root)).toEqual([
      { path: legacy, label: 'xuzhou-ai-project-manager', kind: 'legacy' },
    ]);
  });

  it('records a blank selection in the current profile, not the selected directory', async () => {
    const root = await fixture();
    const preferred = path.join(root, PRODUCT_NAME);
    const blank = path.join(root, 'new blank workspace');
    const manager = new WorkspaceLocationManager(root, preferred);
    expect(await manager.select(blank, 'blank')).toBe(blank);
    await manager.recordSelection(blank);
    expect(resolveDataDirectory(root, preferred)).toBe(blank);
    expect(
      JSON.parse(
        await readFile(path.join(preferred, 'workspace-location.json'), 'utf8'),
      ).directory,
    ).toBe(blank);
  });

  it('refuses to turn an existing workspace into a blank selection', async () => {
    const root = await fixture();
    const target = path.join(root, 'existing');
    await workspace(target, 'real-workspace.json');
    const manager = new WorkspaceLocationManager(
      root,
      path.join(root, PRODUCT_NAME),
    );
    await expect(manager.select(target, 'blank')).rejects.toThrow('已有工作区');
  });

  it('disables workspace switching in explicit diagnostic mode', async () => {
    const root = await fixture();
    const profile = path.join(root, 'isolated');
    const manager = new WorkspaceLocationManager(
      root,
      path.join(root, PRODUCT_NAME),
      profile,
    );
    expect(manager.list()).toEqual({
      currentDirectory: profile,
      selectionAllowed: false,
      legacy: [],
    });
    await expect(manager.select(profile, 'blank')).rejects.toThrow('不允许');
  });
});
