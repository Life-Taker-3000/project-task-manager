import { existsSync, readFileSync } from 'node:fs';
import { mkdir, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { WorkspaceLocation, WorkspaceLocations } from '../shared/model';

const legacyNames = ['序舟 AI项目管理', 'xuzhou-ai-project-manager'];
const workspaceFiles = ['real-workspace.json', 'demo-workspace.json'];

function selectedDirectory(preferredDirectory: string): string | null {
  try {
    const value: unknown = JSON.parse(
      readFileSync(
        path.join(preferredDirectory, 'workspace-location.json'),
        'utf8',
      ),
    );
    if (
      typeof value === 'object' &&
      value !== null &&
      'schemaVersion' in value &&
      value.schemaVersion === 1 &&
      'directory' in value &&
      typeof value.directory === 'string' &&
      path.isAbsolute(value.directory)
    )
      return path.resolve(value.directory);
  } catch {
    return null;
  }
  return null;
}

export function resolveDataDirectory(
  _appDataDirectory: string,
  preferredDirectory: string,
  configuredDirectory?: string,
): string {
  if (configuredDirectory?.trim())
    return path.resolve(configuredDirectory.trim());
  return (
    selectedDirectory(preferredDirectory) || path.resolve(preferredDirectory)
  );
}

export function discoverLegacyWorkspaceDirectories(
  appDataDirectory: string,
): WorkspaceLocation[] {
  return legacyNames.flatMap((name) => {
    const directory = path.join(appDataDirectory, name);
    return existsSync(path.join(directory, 'real-workspace.json'))
      ? [{ path: directory, label: name, kind: 'legacy' as const }]
      : [];
  });
}

export class WorkspaceLocationManager {
  readonly selectionAllowed: boolean;

  constructor(
    private readonly appDataDirectory: string,
    private readonly preferredDirectory: string,
    private readonly configuredDirectory?: string,
  ) {
    this.selectionAllowed = !configuredDirectory?.trim();
  }

  list(): WorkspaceLocations {
    return {
      currentDirectory: resolveDataDirectory(
        this.appDataDirectory,
        this.preferredDirectory,
        this.configuredDirectory,
      ),
      selectionAllowed: this.selectionAllowed,
      legacy: this.selectionAllowed
        ? discoverLegacyWorkspaceDirectories(this.appDataDirectory)
        : [],
    };
  }

  async select(directory: string, mode: 'existing' | 'blank'): Promise<string> {
    if (!this.selectionAllowed) throw new Error('当前验收模式不允许切换工作区');
    const target = path.resolve(directory);
    const realWorkspace = path.join(target, 'real-workspace.json');
    if (mode === 'existing') {
      if (!(await stat(realWorkspace)).isFile())
        throw new Error('所选目录没有 real-workspace.json');
    } else {
      for (const file of workspaceFiles) {
        if (existsSync(path.join(target, file)))
          throw new Error('所选目录已有工作区，请选择新的空白目录');
      }
      await mkdir(target, { recursive: true });
    }
    return target;
  }

  async recordSelection(directory: string): Promise<void> {
    if (!this.selectionAllowed) throw new Error('当前验收模式不允许切换工作区');
    const target = path.resolve(directory);
    await mkdir(this.preferredDirectory, { recursive: true });
    const temporary = path.join(
      this.preferredDirectory,
      `workspace-location.${process.pid}.tmp`,
    );
    const file = path.join(this.preferredDirectory, 'workspace-location.json');
    await writeFile(
      temporary,
      `${JSON.stringify({ schemaVersion: 1, directory: target }, null, 2)}\n`,
      'utf8',
    );
    await rename(temporary, file);
  }
}
