import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { app as ElectronApp } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyWorkspace } from '../shared/model';
import { createDemoWorkspace } from './demo';
import { AcceptanceIsolation } from './acceptanceIsolation';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

function fakeApp(): typeof ElectronApp {
  const paths: Record<string, string> = {
    userData: path.join(os.tmpdir(), 'personal-profile'),
    appData: path.join(os.tmpdir(), 'personal-appdata'),
  };
  return {
    setPath: vi.fn((name: string, value: string) => {
      paths[name] = value;
    }),
    getPath: vi.fn((name: string) => paths[name]),
  } as unknown as typeof ElectronApp;
}

async function acceptanceRoot(
  mode: 'blank' | 'fixture',
  workspaceSha256?: string,
): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'project-acceptance-'));
  directories.push(root);
  await writeFile(
    path.join(root, 'acceptance.json'),
    JSON.stringify({ schemaVersion: 1, mode, workspaceSha256 }),
    'utf8',
  );
  return root;
}

describe('验收启动前隔离', () => {
  it('未显式指定验收目录时不改动 Electron 路径', () => {
    const app = fakeApp();
    expect(AcceptanceIsolation.fromCommandLine([], app)).toBeNull();
    expect(app.setPath).not.toHaveBeenCalled();
  });

  it('清单缺失时失败，不先启动或改到个人 profile', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'project-no-manifest-'));
    directories.push(root);
    const app = fakeApp();
    expect(() =>
      AcceptanceIsolation.fromCommandLine([`--acceptance-dir=${root}`], app),
    ).toThrow('acceptance.json');
    expect(app.setPath).not.toHaveBeenCalled();
  });

  it('空白验收在窗口和同步前验证全部受控路径并留脱敏证据', async () => {
    const root = await acceptanceRoot('blank');
    const app = fakeApp();
    const isolation = AcceptanceIsolation.fromCommandLine(
      [`--acceptance-dir=${root}`],
      app,
    );
    expect(isolation).not.toBeNull();
    await isolation!.verifyWorkspaceBeforeStartup();
    isolation!.assertPaths();
    const evidence = JSON.parse(
      await readFile(
        path.join(root, 'logs', 'isolation-evidence.json'),
        'utf8',
      ),
    ) as Record<string, string>;
    expect(evidence.profile).toBe(path.join(root, 'profile'));
    expect(evidence.workspace).toBe(path.join(root, 'workspace'));
    expect(evidence.activeInstance).toBe(
      path.join(root, 'profile', 'active-instance.json'),
    );
    expect(evidence.startupLog).toBe(path.join(root, 'profile', 'startup.log'));
    expect(app.getPath('userData')).toBe(path.join(root, 'profile'));
    expect(app.getPath('appData')).toBe(path.join(root, 'appdata'));
  });

  it('空白工作区包含项目时失败关闭，不生成通过证据', async () => {
    const root = await acceptanceRoot('blank');
    const workspace = emptyWorkspace('real', path.join(root, 'exports'));
    workspace.projects.push(createDemoWorkspace(root).projects[0]);
    await mkdir(path.join(root, 'workspace'), { recursive: true });
    await writeFile(
      path.join(root, 'workspace', 'real-workspace.json'),
      JSON.stringify(workspace),
      'utf8',
    );
    const isolation = AcceptanceIsolation.fromCommandLine(
      [`--acceptance-dir=${root}`],
      fakeApp(),
    );
    await expect(isolation!.verifyWorkspaceBeforeStartup()).rejects.toThrow(
      '非预期项目',
    );
    expect(existsSync(path.join(root, 'logs', 'isolation-evidence.json'))).toBe(
      false,
    );
  });

  it('夹具必须匹配清单指纹， Electron 实际路径漂移也会失败', async () => {
    const root = await acceptanceRoot('fixture');
    const workspace = emptyWorkspace('real', path.join(root, 'exports'));
    const content = `${JSON.stringify(workspace)}\n`;
    await mkdir(path.join(root, 'workspace'), { recursive: true });
    await writeFile(
      path.join(root, 'workspace', 'real-workspace.json'),
      content,
      'utf8',
    );
    const manifest = JSON.parse(
      await readFile(path.join(root, 'acceptance.json'), 'utf8'),
    ) as { workspaceSha256: string };
    manifest.workspaceSha256 = createHash('sha256')
      .update(content)
      .digest('hex');
    await writeFile(
      path.join(root, 'acceptance.json'),
      JSON.stringify(manifest),
      'utf8',
    );
    const app = fakeApp();
    const isolation = AcceptanceIsolation.fromCommandLine(
      [`--acceptance-dir=${root}`],
      app,
    );
    await isolation!.verifyWorkspaceBeforeStartup();
    vi.mocked(app.getPath).mockReturnValue(
      path.join(os.tmpdir(), 'personal-profile'),
    );
    expect(() => isolation!.assertPaths()).toThrow('实际 profile');
  });

  it('拒绝受控目录外的项目协议与导出写入', async () => {
    const root = await acceptanceRoot('blank');
    const isolation = AcceptanceIsolation.fromCommandLine(
      [`--acceptance-dir=${root}`],
      fakeApp(),
    );
    expect(() => isolation!.assertProjectPath(os.tmpdir())).toThrow('协议目录');
    expect(() => isolation!.assertExportPath(os.tmpdir())).toThrow('导出路径');
    const workspace = emptyWorkspace('real', os.tmpdir());
    expect(() => isolation!.assertWorkspace(workspace)).toThrow('导出目录');
  });
});
