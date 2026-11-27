import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  LEGACY_PROTOCOL_DIRECTORY,
  PROJECT_PROTOCOL_DIRECTORY,
  type TaskSpecRecord,
} from '../shared/projectProtocol';
import { ProjectFileStore } from './projectFiles';

const directories: string[] = [];
const record: TaskSpecRecord = {
  protocol: 'project-task-manager',
  version: 1,
  id: 'spec_a',
  projectId: 'project_a',
  sourceTool: '手动导入',
  createdAt: '2026-01-01T00:00:00.000Z',
  contentVersion: 1,
  status: '已提交',
  kind: 'task-spec',
  taskId: 'task_a',
  title: '任务甲',
  content: '正文😀\n'.repeat(30_000),
};

afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function project(): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-files-'));
  directories.push(directory);
  return directory;
}

describe('项目协议文件', () => {
  it('独立 Markdown + 索引原子写入且同内容幂等', async () => {
    const root = await project();
    const store = new ProjectFileStore();
    const first = await store.writeRecord(root, 'project_a', record);
    const firstRaw = await readFile(first, 'utf8');
    const indexRaw = await readFile(
      path.join(root, PROJECT_PROTOCOL_DIRECTORY, 'index.json'),
      'utf8',
    );
    expect((await store.read(root, 'project_a')).records).toHaveLength(1);
    expect((await store.read(root, 'project_a')).issues).toEqual([]);
    await store.writeRecord(root, 'project_a', record);
    expect(await readFile(first, 'utf8')).toBe(firstRaw);
    expect(
      await readFile(
        path.join(root, PROJECT_PROTOCOL_DIRECTORY, 'index.json'),
        'utf8',
      ),
    ).toBe(indexRaw);
    expect(
      (await readdir(path.dirname(first))).filter((name) =>
        name.endsWith('.tmp'),
      ),
    ).toEqual([]);
    await expect(
      store.writeRecord(root, 'project_a', { ...record, content: '不同内容' }),
    ).rejects.toMatchObject({ code: 'corrupt' });
  });

  it('项目隔离，拒绝用其他项目覆盖索引', async () => {
    const root = await project();
    const store = new ProjectFileStore();
    await store.writeRecord(root, 'project_a', record);
    const read = await store.read(root, 'project_b');
    expect(read.records).toEqual([]);
    expect(
      read.issues.some((issue) => issue.code === 'invalid-reference'),
    ).toBe(true);
    await expect(
      store.writeRecord(root, 'project_b', record),
    ).rejects.toMatchObject({ code: 'invalid-reference' });
  });

  it('优先新目录，兼容有协议标记的旧目录', async () => {
    const root = await project();
    const store = new ProjectFileStore();
    await mkdir(path.join(root, PROJECT_PROTOCOL_DIRECTORY));
    await mkdir(path.join(root, LEGACY_PROTOCOL_DIRECTORY));
    expect((await store.resolveDirectory(root)).directoryName).toBe(
      PROJECT_PROTOCOL_DIRECTORY,
    );

    const legacyOnly = await project();
    await mkdir(path.join(legacyOnly, LEGACY_PROTOCOL_DIRECTORY));
    await writeFile(
      path.join(legacyOnly, LEGACY_PROTOCOL_DIRECTORY, 'index.json'),
      JSON.stringify({
        protocol: 'project-task-manager',
        schemaVersion: 1,
        projectId: 'project_a',
        updatedAt: new Date().toISOString(),
        records: [],
      }),
    );
    expect((await store.resolveDirectory(legacyOnly)).directoryName).toBe(
      LEGACY_PROTOCOL_DIRECTORY,
    );
  });

  it('不会把无协议标记的旧安装目录用于写入', async () => {
    const root = await project();
    const legacy = path.join(root, LEGACY_PROTOCOL_DIRECTORY);
    await mkdir(legacy);
    await writeFile(path.join(legacy, 'settings.json'), '{"keep":true}');
    const store = new ProjectFileStore();
    expect((await store.resolveDirectory(root)).directoryName).toBe(
      PROJECT_PROTOCOL_DIRECTORY,
    );
    await store.writeRecord(root, 'project_a', record);
    expect(await readFile(path.join(legacy, 'settings.json'), 'utf8')).toBe(
      '{"keep":true}',
    );
    await expect(
      store.writeRecord(root, 'project_a', record, LEGACY_PROTOCOL_DIRECTORY),
    ).rejects.toThrow('拒绝写入旧安装数据');
  });

  it('索引提交失败留下半写入，同版本重试修复且不重复', async () => {
    class HalfWriteStore extends ProjectFileStore {
      fail = true;
      override async commitIndex(
        filePath: string,
        index: unknown,
      ): Promise<void> {
        if (this.fail) {
          this.fail = false;
          // The base implementation is intentionally bypassed once.
          const { writeFile } = await import('node:fs/promises');
          await writeFile(`${filePath}.failed`, 'injected');
          throw new Error('injected index failure');
        }
        return super.commitIndex(
          filePath,
          index as Parameters<ProjectFileStore['commitIndex']>[1],
        );
      }
    }
    const root = await project();
    const store = new HalfWriteStore();
    await expect(store.writeRecord(root, 'project_a', record)).rejects.toThrow(
      'injected',
    );
    const partial = await store.read(root, 'project_a');
    expect(partial.records).toHaveLength(1);
    expect(partial.records[0].indexed).toBe(false);
    expect(partial.issues.some((issue) => issue.code === 'partial')).toBe(true);
    await store.writeRecord(root, 'project_a', record, undefined, {
      retries: 1,
      retryDelayMs: 0,
    });
    const repaired = await store.read(root, 'project_a');
    expect(repaired.records).toHaveLength(1);
    expect(repaired.records[0].indexed).toBe(true);
    expect(repaired.issues).toEqual([]);
    expect(
      (await readdir(path.join(root, PROJECT_PROTOCOL_DIRECTORY))).filter(
        (name) => name.endsWith('.md'),
      ),
    ).toHaveLength(1);
  });

  it('支持有限重试，不无限重写', async () => {
    class AlwaysFailStore extends ProjectFileStore {
      attempts = 0;
      override async commitIndex(): Promise<void> {
        this.attempts += 1;
        throw new Error('disk unavailable');
      }
    }
    const store = new AlwaysFailStore();
    await expect(
      store.writeRecord(await project(), 'project_a', record, undefined, {
        retries: 2,
        retryDelayMs: 0,
      }),
    ).rejects.toThrow('disk unavailable');
    expect(store.attempts).toBe(3);
  });
});
