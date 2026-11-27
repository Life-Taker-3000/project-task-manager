import type { Project, Workspace } from '../shared/model';

export type WorkspaceEntryState = 'loading' | 'error' | 'empty' | 'project';

export function getActiveProjects(workspace: Workspace | null): Project[] {
  return (
    workspace?.projects.filter(
      (project) => project.accessStatus !== '已移除',
    ) ?? []
  );
}

export function resolveCurrentProjectId(
  workspace: Workspace | null,
): string | undefined {
  const projects = getActiveProjects(workspace);
  return (
    projects.find((project) => project.id === workspace?.currentProjectId)
      ?.id ?? projects[0]?.id
  );
}

export function getWorkspaceEntryState({
  loading,
  workspace,
  loadError,
}: {
  loading: boolean;
  workspace: Workspace | null;
  loadError: string;
}): WorkspaceEntryState {
  if (loading) return 'loading';
  if (!workspace) return loadError ? 'error' : 'empty';
  if (!getActiveProjects(workspace).length) return 'empty';
  return 'project';
}
