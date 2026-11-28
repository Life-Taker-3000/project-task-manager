import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  WORKSPACE_SCHEMA_VERSION,
  workspaceSchema,
  type Workspace,
  type WorkspaceKind,
} from '../shared/model';
import { createDemoWorkspace, migratePresetWorkspace } from './demo';

export class WorkspaceStore {
  private readonly workspaces = new Map<WorkspaceKind, Workspace>();
  private mutationQueue: Promise<unknown> = Promise.resolve();

  constructor(
    private directory: string,
    private readonly defaultExportDirectory: string,
    private readonly allowDemo = true,
    private readonly beforeWrite?: (workspace: Workspace) => void,
  ) {}

  get currentDirectory(): string {
    return this.directory;
  }

  private assertDemoEnabled(kind: WorkspaceKind): void {
    if (kind === 'demo' && !this.allowDemo)
      throw new Error('正式成品不包含内置体验项目');
  }

  private fileFor(kind: WorkspaceKind): string {
    return path.join(
      this.directory,
      kind === 'demo' ? 'demo-workspace.json' : 'real-workspace.json',
    );
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const task = this.mutationQueue.catch(() => undefined).then(operation);
    this.mutationQueue = task;
    return task;
  }

  async load(kind: WorkspaceKind): Promise<Workspace> {
    return this.enqueue(() => this.read(kind));
  }

  private async read(kind: WorkspaceKind): Promise<Workspace> {
    this.assertDemoEnabled(kind);
    const cached = this.workspaces.get(kind);
    if (cached) return structuredClone(cached);
    await mkdir(this.directory, { recursive: true });
    const file = this.fileFor(kind);
    let workspace: Workspace;
    try {
      const raw = await readFile(file, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      const validated = workspaceSchema.parse(parsed);
      if (validated.schemaVersion !== WORKSPACE_SCHEMA_VERSION)
        throw new Error(`不支持的数据版本：${validated.schemaVersion}`);
      workspace = parsed as Workspace;
      workspace.projectChanges ??= [];
      workspace.outbox ??= [];
      workspace.protocolRecords ??= [];
      workspace.protocolIssues ??= [];
      workspace.analysisCaches ??= {};
      workspace.sourceExclusions ??= [];
      if (kind === 'demo' && migratePresetWorkspace(workspace)) {
        await this.write(kind, workspace);
        return structuredClone(workspace);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        workspace =
          kind === 'demo'
            ? createDemoWorkspace(this.defaultExportDirectory)
            : {
                schemaVersion: WORKSPACE_SCHEMA_VERSION,
                kind,
                projects: [],
                conversations: [],
                tasks: [],
                sourceOccurrences: [],
                requirements: [],
                featureModules: [],
                proposals: [],
                operationLogs: [],
                analysisRuns: [],
                syncRuns: [],
                exports: [],
                settings: {
                  defaultExportDirectory: this.defaultExportDirectory,
                },
                projectChanges: [],
                outbox: [],
                protocolRecords: [],
                protocolIssues: [],
                analysisCaches: {},
                sourceExclusions: [],
              };
        await this.write(kind, workspace);
        return structuredClone(workspace);
      }
      const backup = `${file}.corrupt-${Date.now()}`;
      try {
        await copyFile(file, backup);
      } catch {
        /* 原文件可能不存在 */
      }
      throw new Error(
        `工作区加载失败，原文件已保留为 ${path.basename(backup)}：${(error as Error).message}`,
      );
    }
    this.workspaces.set(kind, workspace);
    return structuredClone(workspace);
  }

  private async write(
    kind: WorkspaceKind,
    workspace: Workspace,
  ): Promise<void> {
    this.beforeWrite?.(workspace);
    await mkdir(this.directory, { recursive: true });
    const file = this.fileFor(kind);
    const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(
      temporary,
      `${JSON.stringify(workspace, null, 2)}\n`,
      'utf8',
    );
    await rename(temporary, file);
    this.workspaces.set(kind, structuredClone(workspace));
  }

  async backup(kind: WorkspaceKind): Promise<string> {
    await this.load(kind);
    const source = this.fileFor(kind);
    const backup = `${source}.identity-backup-${Date.now()}`;
    await copyFile(source, backup);
    return backup;
  }

  async save(kind: WorkspaceKind, workspace: Workspace): Promise<void> {
    await this.enqueue(() => this.write(kind, workspace));
  }

  async rebind(
    directory: string,
    kind: WorkspaceKind = 'real',
  ): Promise<Workspace> {
    return this.enqueue(async () => {
      const candidate = new WorkspaceStore(
        path.resolve(directory),
        this.defaultExportDirectory,
        this.allowDemo,
        this.beforeWrite,
      );
      const workspace = await candidate.load(kind);
      this.directory = candidate.currentDirectory;
      this.workspaces.clear();
      this.workspaces.set(kind, structuredClone(workspace));
      return structuredClone(workspace);
    });
  }

  async update(
    kind: WorkspaceKind,
    mutator: (workspace: Workspace) => void | Promise<void>,
  ): Promise<Workspace> {
    return this.enqueue(async () => {
      const workspace = await this.read(kind);
      await mutator(workspace);
      await this.write(kind, workspace);
      return structuredClone(workspace);
    });
  }

  async resetDemo(): Promise<Workspace> {
    this.assertDemoEnabled('demo');
    const workspace = createDemoWorkspace(this.defaultExportDirectory);
    await this.save('demo', workspace);
    return structuredClone(workspace);
  }
}
