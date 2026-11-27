import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { previewLegacy } from '../main/adapters';
import { projectSetupSummary } from './projectSetup';

const directories: string[] = [];
async function preview(board?: unknown, corrupt = false) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'project-setup-'));
  directories.push(directory);
  if (board !== undefined) {
    const target = path.join(directory, '.codex-task-manager', '.local');
    await mkdir(target, { recursive: true });
    await writeFile(
      path.join(target, 'board.json'),
      corrupt ? '{broken' : JSON.stringify(board),
      'utf8',
    );
  }
  return previewLegacy(directory);
}
afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe('添加项目的用户结论', () => {
  it('首次使用没有旧文件是正常添加，不呈现无法保留警告', async () => {
    const result = projectSetupSummary(await preview());
    expect(result.kind).toBe('new');
    expect(result.canImport).toBe(false);
    expect(result.title).toBe('可以添加项目');
  });
  it('空旧工作区不虚报有任务可导入', async () => {
    expect(
      projectSetupSummary(await preview({ version: 1, modules: [] })).kind,
    ).toBe('new');
  });
  it('有空历史对话仍允许保留来源，不误当作没有旧记录', async () => {
    const result = projectSetupSummary(
      await preview({
        version: 1,
        modules: [
          { id: 'empty', name: '历史对话', kind: 'session', tasks: [] },
        ],
      }),
    );
    expect(result.kind).toBe('history');
    expect(result.canImport).toBe(true);
  });
  it('旧文件损坏不阻止添加项目，但不能声称旧记录可导入', async () => {
    const result = projectSetupSummary(await preview({}, true));
    expect(result.kind).toBe('import-issue');
    expect(result.canImport).toBe(false);
    expect(result.title).toContain('可以添加项目');
  });
});
