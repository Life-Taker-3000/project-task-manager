import { existsSync } from 'node:fs';
import path from 'node:path';

const workspaceFiles = ['real-workspace.json', 'demo-workspace.json'];

function hasWorkspace(directory: string): boolean {
  return workspaceFiles.some((file) => existsSync(path.join(directory, file)));
}

export function resolveDataDirectory(
  appDataDirectory: string,
  preferredDirectory: string,
  configuredDirectory?: string,
): string {
  if (configuredDirectory?.trim())
    return path.resolve(configuredDirectory.trim());
  if (hasWorkspace(preferredDirectory)) return preferredDirectory;

  // Historical storage identities are compatibility paths, not display names.
  const legacyNames = ['序舟 AI项目管理', 'xuzhou-ai-project-manager'];
  for (const name of legacyNames) {
    const candidate = path.join(appDataDirectory, name);
    if (hasWorkspace(candidate)) return candidate;
  }
  return preferredDirectory;
}
