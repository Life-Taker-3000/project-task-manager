import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertCleanRelativePath,
  collectApplicationFiles,
  verifyForgeZip,
} from './release-archive.mjs';

const directories = [];
afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function fixture() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'release-archive-'));
  directories.push(directory);
  return directory;
}

describe('release archive hygiene', () => {
  it('拒绝工作区、开发入口和源码文件进入成品', () => {
    expect(() => assertCleanRelativePath('real-workspace.json')).toThrow(
      '禁止文件',
    );
    expect(() =>
      assertCleanRelativePath('Start-Project-Task-Manager-Dev.cmd'),
    ).toThrow('禁止文件');
    expect(() =>
      assertCleanRelativePath('src/main.ts', { insideAsar: true }),
    ).toThrow('禁止文件');
    expect(() =>
      assertCleanRelativePath('node_modules/react/index.js', {
        insideAsar: true,
      }),
    ).not.toThrow();
  });

  it('收集应用文件哈希并拒绝目录中的开发依赖树', async () => {
    const directory = await fixture();
    await mkdir(path.join(directory, 'resources'));
    await writeFile(path.join(directory, '项目任务管家.exe'), 'exe');
    await writeFile(path.join(directory, 'resources', 'app.asar'), 'asar');
    const records = await collectApplicationFiles(directory);
    expect(records).toHaveLength(2);
    const executable = records.find(
      (record) => record.path === '应用/项目任务管家.exe',
    );
    expect(executable).toBeDefined();
    expect(executable.sha256).toBe(
      createHash('sha256').update('exe').digest('hex'),
    );
    await mkdir(path.join(directory, 'node_modules'));
    await writeFile(
      path.join(directory, 'node_modules', 'dev-package.js'),
      'dev',
    );
    await expect(collectApplicationFiles(directory)).rejects.toThrow(
      '禁止文件',
    );
  });

  it('核对 Forge ZIP 的完整文件清单和关键文件哈希', async () => {
    const directory = await fixture();
    await mkdir(path.join(directory, 'resources'));
    const contents = {
      '项目任务管家.exe': 'exe',
      'resources/app.asar': 'asar',
      'resources/icon.png': 'png',
    };
    for (const [relative, content] of Object.entries(contents))
      await writeFile(path.join(directory, relative), content);
    const records = await collectApplicationFiles(directory);
    const zip = new JSZip();
    for (const record of records)
      zip.file(
        `项目任务管家-win32-x64/${record.path.slice('应用/'.length)}`,
        contents[record.path.slice('应用/'.length)],
      );
    const zipPath = path.join(directory, 'release.zip');
    await writeFile(zipPath, await zip.generateAsync({ type: 'nodebuffer' }));
    await expect(
      verifyForgeZip(zipPath, records, '项目任务管家.exe'),
    ).resolves.toBe(3);
    zip.file('项目任务管家-win32-x64/项目任务管家.exe', 'changed');
    await writeFile(zipPath, await zip.generateAsync({ type: 'nodebuffer' }));
    await expect(
      verifyForgeZip(zipPath, records, '项目任务管家.exe'),
    ).rejects.toThrow('哈希不一致');
  });

  it('核对根目录 EXE 和 Windows 反斜杠路径的 Forge ZIP', async () => {
    const directory = await fixture();
    await mkdir(path.join(directory, 'resources'));
    const contents = {
      '项目任务管家.exe': 'exe',
      'resources/app.asar': 'asar',
      'resources/icon.png': 'png',
    };
    for (const [relative, content] of Object.entries(contents))
      await writeFile(path.join(directory, relative), content);
    const records = await collectApplicationFiles(directory);
    const zip = new JSZip();
    for (const record of records)
      zip.file(
        record.path.slice('应用/'.length).replaceAll('/', '\\'),
        contents[record.path.slice('应用/'.length)],
      );
    const zipPath = path.join(directory, 'release.zip');
    await writeFile(zipPath, await zip.generateAsync({ type: 'nodebuffer' }));
    await expect(
      verifyForgeZip(zipPath, records, '项目任务管家.exe'),
    ).resolves.toBe(3);
  });
});
