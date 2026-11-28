import { contextBridge, ipcRenderer } from 'electron';
import type {
  AddProjectInput,
  AiTool,
  DemoScenario,
  DesktopApi,
  ExportPlanRequest,
  ExportTasksInput,
  FeatureModule,
  ImportTasksInput,
  ProposalDecisionInput,
  ProjectIdentityResolutionInput,
  Requirement,
  Settings,
  StartAnalysisInput,
  Task,
  Workspace,
  WorkspaceKind,
  WorkspaceChangeEvent,
  StartupPhaseReport,
} from './shared/model';
import type { Project } from './shared/model';

const api: DesktopApi = {
  appVersion: () => ipcRenderer.invoke('app:appVersion'),
  demoEnabled: () => ipcRenderer.invoke('app:demoEnabled'),
  reportStartupPhase: (report: StartupPhaseReport) =>
    ipcRenderer.invoke('app:startupPhase', report),
  onReopened: (callback: () => void) => {
    const listener = (): void => callback();
    ipcRenderer.on('app:reopened', listener);
    return () => ipcRenderer.removeListener('app:reopened', listener);
  },
  load: (kind: WorkspaceKind) => ipcRenderer.invoke('app:load', kind),
  workspaceLocations: () => ipcRenderer.invoke('app:workspaceLocations'),
  selectWorkspace: (directory: string, mode: 'existing' | 'blank') =>
    ipcRenderer.invoke('app:selectWorkspace', directory, mode),
  addProject: (kind: WorkspaceKind, input: AddProjectInput) =>
    ipcRenderer.invoke('app:addProject', kind, input),
  inspectProjectIdentity: (kind: WorkspaceKind, path: string) =>
    ipcRenderer.invoke('app:inspectProjectIdentity', kind, path),
  resolveProjectIdentity: (
    kind: WorkspaceKind,
    input: ProjectIdentityResolutionInput,
  ) => ipcRenderer.invoke('app:resolveProjectIdentity', kind, input),
  prepareToolSetup: (kind: WorkspaceKind, projectId: string, tool: AiTool) =>
    ipcRenderer.invoke('app:prepareToolSetup', kind, projectId, tool),
  checkToolSetup: (kind: WorkspaceKind, projectId: string, tool: AiTool) =>
    ipcRenderer.invoke('app:checkToolSetup', kind, projectId, tool),
  removeTool: (kind: WorkspaceKind, projectId: string, tool: AiTool) =>
    ipcRenderer.invoke('app:removeTool', kind, projectId, tool),
  updateProject: (
    kind: WorkspaceKind,
    projectId: string,
    patch: Partial<Pick<Project, 'name' | 'path'>>,
  ) => ipcRenderer.invoke('app:updateProject', kind, projectId, patch),
  removeProject: (
    kind: WorkspaceKind,
    projectId: string,
    projectName: string,
  ) => ipcRenderer.invoke('app:removeProject', kind, projectId, projectName),
  selectProject: (kind: WorkspaceKind, projectId?: string) =>
    ipcRenderer.invoke('app:selectProject', kind, projectId),
  previewLegacy: (path: string) =>
    ipcRenderer.invoke('app:previewLegacy', path),
  takeoverLegacy: (kind: WorkspaceKind, projectId: string) =>
    ipcRenderer.invoke('app:takeoverLegacy', kind, projectId),
  chooseDirectory: () => ipcRenderer.invoke('app:chooseDirectory'),
  chooseMarkdown: () => ipcRenderer.invoke('app:chooseMarkdown'),
  importTasks: (kind: WorkspaceKind, input: ImportTasksInput) =>
    ipcRenderer.invoke('app:importTasks', kind, input),
  updateTask: (kind: WorkspaceKind, taskId: string, patch: Partial<Task>) =>
    ipcRenderer.invoke('app:updateTask', kind, taskId, patch),
  copyTask: (kind: WorkspaceKind, taskId: string) =>
    ipcRenderer.invoke('app:copyTask', kind, taskId),
  copyText: (text: string) => ipcRenderer.invoke('app:copyText', text),
  saveRequirement: (kind: WorkspaceKind, requirement: Requirement) =>
    ipcRenderer.invoke('app:saveRequirement', kind, requirement),
  deleteRequirement: (kind: WorkspaceKind, requirementId: string) =>
    ipcRenderer.invoke('app:deleteRequirement', kind, requirementId),
  saveModule: (kind: WorkspaceKind, module: FeatureModule) =>
    ipcRenderer.invoke('app:saveModule', kind, module),
  deleteModule: (kind: WorkspaceKind, moduleId: string) =>
    ipcRenderer.invoke('app:deleteModule', kind, moduleId),
  previewImportCleanup: (kind: WorkspaceKind, projectId: string) =>
    ipcRenderer.invoke('app:previewImportCleanup', kind, projectId),
  decideProposal: (kind: WorkspaceKind, input: ProposalDecisionInput) =>
    ipcRenderer.invoke('app:decideProposal', kind, input),
  undoApproval: (kind: WorkspaceKind, proposalId: string) =>
    ipcRenderer.invoke('app:undoApproval', kind, proposalId),
  startAnalysis: (kind: WorkspaceKind, input: StartAnalysisInput) =>
    ipcRenderer.invoke('app:startAnalysis', kind, input),
  cancelAnalysis: (kind: WorkspaceKind, runId: string) =>
    ipcRenderer.invoke('app:cancelAnalysis', kind, runId),
  sync: (
    kind: WorkspaceKind,
    projectId?: string,
    mode?: 'startup' | 'manual' | 'demo',
  ) => ipcRenderer.invoke('app:sync', kind, projectId, mode),
  exportTasks: (kind: WorkspaceKind, input: ExportTasksInput) =>
    ipcRenderer.invoke('app:exportTasks', kind, input),
  exportPlan: (kind: WorkspaceKind, input: ExportPlanRequest) =>
    ipcRenderer.invoke('app:exportPlan', kind, input),
  syncExportCollaboration: (kind: WorkspaceKind, recordId?: string) =>
    ipcRenderer.invoke('app:syncExportCollaboration', kind, recordId),
  restoreExport: (kind: WorkspaceKind, recordId: string, directory?: string) =>
    ipcRenderer.invoke('app:restoreExport', kind, recordId, directory),
  openExportFolder: (kind: WorkspaceKind, recordId: string) =>
    ipcRenderer.invoke('app:openExportFolder', kind, recordId),
  exportHandbook: (
    kind: WorkspaceKind,
    projectId: string,
    directory?: string,
  ) => ipcRenderer.invoke('app:exportHandbook', kind, projectId, directory),
  handbookPreview: (kind: WorkspaceKind, projectId: string) =>
    ipcRenderer.invoke('app:handbookPreview', kind, projectId),
  installProjectRules: (kind: WorkspaceKind, projectId: string) =>
    ipcRenderer.invoke('app:installProjectRules', kind, projectId),
  onWorkspaceChanged: (callback: (event: WorkspaceChangeEvent) => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      value: WorkspaceChangeEvent,
    ): void => callback(value);
    ipcRenderer.on('app:workspaceChanged', listener);
    return () => ipcRenderer.removeListener('app:workspaceChanged', listener);
  },
  saveSettings: (kind: WorkspaceKind, settings: Settings) =>
    ipcRenderer.invoke('app:saveSettings', kind, settings),
  resetDemo: () => ipcRenderer.invoke('app:resetDemo'),
  demoScenario: (kind: WorkspaceKind, scenario: DemoScenario) =>
    ipcRenderer.invoke('app:demoScenario', kind, scenario),
  openPath: (path: string) => ipcRenderer.invoke('app:openPath', path),
  saveAsPath: (defaultName: string, directory: string) =>
    ipcRenderer.invoke('app:saveAsPath', defaultName, directory),
};

contextBridge.exposeInMainWorld('desktop', api);

export type DesktopWorkspace = Workspace;
