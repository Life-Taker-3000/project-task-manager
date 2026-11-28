import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import type { app as ElectronApp } from 'electron';
import { workspaceSchema, type Workspace } from '../shared/model';

interface AcceptanceManifest {
  schemaVersion: 1;
  mode: 'blank' | 'fixture';
  workspaceSha256?: string;
}

interface AcceptancePaths {
  root: string;
  profile: string;
  appData: string;
  workspace: string;
  protocols: string;
  exports: string;
  logs: string;
}

function samePath(left: string, right: string): boolean {
  const normalize = (value: string): string =>
    process.platform === 'win32'
      ? path.resolve(value).toLowerCase()
      : path.resolve(value);
  return normalize(left) === normalize(right);
}

function inside(root: string, target: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return (
    relative === '' ||
    (!relative.startsWith(`..${path.sep}`) &&
      relative !== '..' &&
      !path.isAbsolute(relative))
  );
}

function canonicalDirectory(directory: string, root: string): string {
  const actual = realpathSync(directory);
  if (!inside(root, actual)) throw new Error('验收目录解析后越出受控根目录');
  return actual;
}

function emptyCollections(workspace: Workspace): boolean {
  return (
    workspace.projects.length === 0 &&
    workspace.tasks.length === 0 &&
    workspace.conversations.length === 0 &&
    workspace.sourceOccurrences.length === 0 &&
    workspace.requirements.length === 0 &&
    workspace.featureModules.length === 0 &&
    workspace.proposals.length === 0 &&
    workspace.exports.length === 0 &&
    (workspace.protocolRecords?.length || 0) === 0 &&
    (workspace.outbox?.length || 0) === 0 &&
    (workspace.projectChanges?.length || 0) === 0
  );
}

export class AcceptanceIsolation {
  private constructor(
    private readonly manifest: AcceptanceManifest,
    private readonly paths: AcceptancePaths,
    private readonly electronApp: typeof ElectronApp,
  ) {}

  static fromCommandLine(
    argv: string[],
    electronApp: typeof ElectronApp,
  ): AcceptanceIsolation | null {
    const prefix = '--acceptance-dir=';
    const values = argv.filter((value) => value.startsWith(prefix));
    if (!values.length) return null;
    if (values.length !== 1 || !values[0].slice(prefix.length).trim())
      throw new Error('验收目录参数无效');
    const root = path.resolve(values[0].slice(prefix.length).trim());
    const manifestFile = path.join(root, 'acceptance.json');
    let manifest: AcceptanceManifest;
    try {
      manifest = JSON.parse(
        readFileSync(manifestFile, 'utf8'),
      ) as AcceptanceManifest;
    } catch {
      throw new Error('验收根目录缺少有效的 acceptance.json');
    }
    if (
      manifest.schemaVersion !== 1 ||
      (manifest.mode !== 'blank' && manifest.mode !== 'fixture') ||
      (manifest.mode === 'fixture' &&
        (typeof manifest.workspaceSha256 !== 'string' ||
          !/^[a-f0-9]{64}$/.test(manifest.workspaceSha256)))
    )
      throw new Error('验收清单模式或工作区指纹无效');

    const paths: AcceptancePaths = {
      root,
      profile: path.join(root, 'profile'),
      appData: path.join(root, 'appdata'),
      workspace: path.join(root, 'workspace'),
      protocols: path.join(root, 'protocols'),
      exports: path.join(root, 'exports'),
      logs: path.join(root, 'logs'),
    };
    for (const directory of Object.values(paths))
      mkdirSync(directory, { recursive: true });
    const canonicalRoot = realpathSync(root);
    paths.root = canonicalRoot;
    for (const key of [
      'profile',
      'appData',
      'workspace',
      'protocols',
      'exports',
      'logs',
    ] as const)
      paths[key] = canonicalDirectory(paths[key], canonicalRoot);
    electronApp.setPath('userData', paths.profile);
    electronApp.setPath('appData', paths.appData);
    return new AcceptanceIsolation(manifest, paths, electronApp);
  }

  get workspaceDirectory(): string {
    return this.paths.workspace;
  }

  get exportDirectory(): string {
    return this.paths.exports;
  }

  get mode(): 'blank' | 'fixture' {
    return this.manifest.mode;
  }

  assertPaths(): void {
    if (
      !samePath(this.electronApp.getPath('userData'), this.paths.profile) ||
      !samePath(this.electronApp.getPath('appData'), this.paths.appData)
    )
      throw new Error('Electron 实际 profile 或 appData 不是验收预期路径');
    if (
      !inside(this.paths.root, this.paths.profile) ||
      !inside(this.paths.root, this.paths.workspace)
    )
      throw new Error('验收 profile 或工作区越出受控根目录');
    for (const directory of [
      this.paths.profile,
      this.paths.appData,
      this.paths.workspace,
      this.paths.protocols,
      this.paths.exports,
      this.paths.logs,
    ]) {
      if (
        !existsSync(directory) ||
        !samePath(realpathSync(directory), directory)
      )
        throw new Error('验收目录不是预期绝对路径');
    }
  }

  async verifyWorkspaceBeforeStartup(): Promise<void> {
    this.assertPaths();
    const file = path.join(this.paths.workspace, 'real-workspace.json');
    if (this.manifest.mode === 'fixture') {
      if (!existsSync(file)) throw new Error('验收夹具工作区不存在');
      const hash = createHash('sha256')
        .update(readFileSync(file))
        .digest('hex');
      if (hash !== this.manifest.workspaceSha256)
        throw new Error('验收夹具工作区指纹不匹配');
    } else if (existsSync(file)) {
      const parsed = workspaceSchema.parse(
        JSON.parse(readFileSync(file, 'utf8')),
      );
      if (parsed.kind !== 'real' || !emptyCollections(parsed as Workspace))
        throw new Error('验收空白工作区包含非预期项目或任务记录');
    }
    writeFileSync(
      path.join(this.paths.logs, 'isolation-evidence.json'),
      `${JSON.stringify({ ...this.evidence(), verifiedAt: new Date().toISOString() }, null, 2)}\n`,
      'utf8',
    );
  }

  assertWorkspace(workspace: Workspace): void {
    this.assertPaths();
    if (workspace.kind !== 'real') throw new Error('验收工作区类型无效');
    if (this.manifest.mode === 'blank' && !emptyCollections(workspace))
      throw new Error('空白验收模式拒绝项目或任务写入');
    if (
      !inside(
        this.paths.exports,
        path.resolve(workspace.settings.defaultExportDirectory),
      )
    )
      throw new Error('验收导出目录越出受控根目录');
    for (const project of workspace.projects) {
      this.assertProjectPath(project.path);
      const protocolDirectory =
        project.protocolDirectory || '.project-task-manager';
      if (
        path.isAbsolute(protocolDirectory) ||
        !inside(project.path, path.join(project.path, protocolDirectory))
      )
        throw new Error('验收项目协议目录越出受控目录');
    }
  }

  assertProjectPath(projectPath: string): void {
    this.assertPaths();
    const target = path.resolve(projectPath);
    if (
      !inside(this.paths.protocols, target) ||
      samePath(this.paths.protocols, target)
    )
      throw new Error('验收项目路径越出受控协议目录');
  }

  assertExportPath(directory: string): void {
    this.assertPaths();
    if (!inside(this.paths.exports, path.resolve(directory)))
      throw new Error('验收导出路径越出受控目录');
  }

  evidence(): Record<string, string> {
    this.assertPaths();
    return {
      mode: this.manifest.mode,
      root: this.paths.root,
      profile: this.paths.profile,
      appData: this.paths.appData,
      workspace: this.paths.workspace,
      protocols: this.paths.protocols,
      exports: this.paths.exports,
      logs: this.paths.logs,
      startupLog: path.join(this.paths.profile, 'startup.log'),
      startupTiming: path.join(this.paths.profile, 'startup-timing.json'),
      activeInstance: path.join(this.paths.profile, 'active-instance.json'),
    };
  }
}
