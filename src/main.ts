import { app, BrowserWindow, ipcMain } from 'electron';
import path from 'node:path';
import started from 'electron-squirrel-startup';
import { AppService } from './main/service';
import { WorkspaceStore } from './main/store';
import { resolveDataDirectory } from './main/dataDirectory';
import { PRODUCT_NAME } from './shared/product';
import type { DemoScenario, WorkspaceKind } from './shared/model';

declare const MAIN_WINDOW_WEBPACK_ENTRY: string;
declare const MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY: string;

if (started) app.quit();
if (!app.isPackaged) {
  app.commandLine.appendSwitch('remote-debugging-port', '9223');
}

let mainWindow: BrowserWindow | null = null;
const backgroundMode =
  process.env.PROJECT_TASK_MANAGER_BACKGROUND === '1' ||
  process.argv.includes('--background');
app.setName(PRODUCT_NAME);
if (process.platform === 'win32') {
  app.setAppUserModelId('com.xuzhou.local.projectmanager');
}
const gotLock = app.requestSingleInstanceLock();
const store = new WorkspaceStore(
  resolveDataDirectory(
    app.getPath('appData'),
    app.getPath('userData'),
    process.env.PROJECT_TASK_MANAGER_DATA_DIR,
  ),
  app.getPath('downloads'),
);
const service = new AppService(store);

function workspaceKind(value: unknown): WorkspaceKind {
  if (value !== 'real' && value !== 'demo') throw new Error('无效工作区');
  return value;
}

function demoScenario(value: unknown): DemoScenario {
  if (
    value !== 'history-refresh' &&
    value !== 'incremental-task' &&
    value !== 'tool-confirmation'
  )
    throw new Error('无效演示场景');
  return value;
}

function createWindow(): void {
  const icon = app.isPackaged
    ? path.join(process.resourcesPath, 'icon.png')
    : path.join(app.getAppPath(), 'resources', 'icon.png');
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 700,
    title: PRODUCT_NAME,
    icon,
    backgroundColor: '#f5f6f8',
    show: !backgroundMode,
    paintWhenInitiallyHidden: true,
    webPreferences: {
      preload: MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      backgroundThrottling: false,
    },
  });
  if (backgroundMode) mainWindow.setPosition(-32_000, -32_000, false);
  mainWindow.setMenuBarVisibility(false);
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  void mainWindow.loadURL(MAIN_WINDOW_WEBPACK_ENTRY);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function refresh(kind: WorkspaceKind): void {
  void service.sync(kind, undefined, 'startup').catch(() => undefined);
}

function registerIpc(): void {
  ipcMain.handle('app:load', (_event, kind: unknown) =>
    service.load(workspaceKind(kind)),
  );
  ipcMain.handle('app:addProject', (_event, kind: unknown, input: unknown) =>
    service.addProject(
      workspaceKind(kind),
      input as Parameters<AppService['addProject']>[1],
    ),
  );
  ipcMain.handle(
    'app:inspectProjectIdentity',
    (_event, kind: unknown, path: unknown) =>
      service.inspectProjectIdentity(workspaceKind(kind), String(path || '')),
  );
  ipcMain.handle(
    'app:resolveProjectIdentity',
    (_event, kind: unknown, input: unknown) =>
      service.resolveProjectIdentity(
        workspaceKind(kind),
        input as Parameters<AppService['resolveProjectIdentity']>[1],
      ),
  );
  ipcMain.handle(
    'app:prepareToolSetup',
    (
      _event,
      kind: unknown,
      projectId: string,
      tool: Parameters<AppService['prepareToolSetup']>[2],
    ) => service.prepareToolSetup(workspaceKind(kind), projectId, tool),
  );
  ipcMain.handle(
    'app:checkToolSetup',
    (
      _event,
      kind: unknown,
      projectId: string,
      tool: Parameters<AppService['checkToolSetup']>[2],
    ) => service.checkToolSetup(workspaceKind(kind), projectId, tool),
  );
  ipcMain.handle(
    'app:removeTool',
    (
      _event,
      kind: unknown,
      projectId: string,
      tool: Parameters<AppService['removeTool']>[2],
    ) => service.removeTool(workspaceKind(kind), projectId, tool),
  );
  ipcMain.handle(
    'app:updateProject',
    (_event, kind: unknown, id: string, patch: unknown) =>
      service.updateProject(
        workspaceKind(kind),
        id,
        patch as Parameters<AppService['updateProject']>[2],
      ),
  );
  ipcMain.handle(
    'app:removeProject',
    (_event, kind: unknown, id: string, projectName: unknown) =>
      service.removeProject(workspaceKind(kind), id, String(projectName || '')),
  );
  ipcMain.handle('app:selectProject', (_event, kind: unknown, id?: string) =>
    service.selectProject(workspaceKind(kind), id),
  );
  ipcMain.handle('app:previewLegacy', (_event, target: string) =>
    service.previewLegacy(target),
  );
  ipcMain.handle(
    'app:takeoverLegacy',
    (_event, kind: unknown, projectId: string) =>
      service.takeoverLegacy(workspaceKind(kind), projectId),
  );
  ipcMain.handle('app:chooseDirectory', () => service.chooseDirectory());
  ipcMain.handle('app:chooseMarkdown', () => service.chooseMarkdown());
  ipcMain.handle('app:importTasks', (_event, kind: unknown, input: unknown) =>
    service.importTasks(
      workspaceKind(kind),
      input as Parameters<AppService['importTasks']>[1],
    ),
  );
  ipcMain.handle(
    'app:updateTask',
    (_event, kind: unknown, id: string, patch: unknown) =>
      service.updateTask(
        workspaceKind(kind),
        id,
        patch as Parameters<AppService['updateTask']>[2],
      ),
  );
  ipcMain.handle('app:copyTask', (_event, kind: unknown, id: string) =>
    service.copyTask(workspaceKind(kind), id),
  );
  ipcMain.handle('app:copyText', (_event, text: unknown) =>
    service.copyText(typeof text === 'string' ? text : ''),
  );
  ipcMain.handle(
    'app:saveRequirement',
    (_event, kind: unknown, requirement: unknown) =>
      service.saveRequirement(
        workspaceKind(kind),
        requirement as Parameters<AppService['saveRequirement']>[1],
      ),
  );
  ipcMain.handle('app:deleteRequirement', (_event, kind: unknown, id: string) =>
    service.deleteRequirement(workspaceKind(kind), id),
  );
  ipcMain.handle('app:saveModule', (_event, kind: unknown, module: unknown) =>
    service.saveModule(
      workspaceKind(kind),
      module as Parameters<AppService['saveModule']>[1],
    ),
  );
  ipcMain.handle('app:deleteModule', (_event, kind: unknown, id: string) =>
    service.deleteModule(workspaceKind(kind), id),
  );
  ipcMain.handle(
    'app:previewImportCleanup',
    (_event, kind: unknown, projectId: string) =>
      service.previewImportCleanup(workspaceKind(kind), projectId),
  );
  ipcMain.handle(
    'app:decideProposal',
    (_event, kind: unknown, input: unknown) =>
      service.decideProposal(
        workspaceKind(kind),
        input as Parameters<AppService['decideProposal']>[1],
      ),
  );
  ipcMain.handle('app:undoApproval', (_event, kind: unknown, id: string) =>
    service.undoApproval(workspaceKind(kind), id),
  );
  ipcMain.handle('app:startAnalysis', (_event, kind: unknown, input: unknown) =>
    service.startAnalysis(
      workspaceKind(kind),
      input as Parameters<AppService['startAnalysis']>[1],
    ),
  );
  ipcMain.handle('app:cancelAnalysis', (_event, kind: unknown, id: string) =>
    service.cancelAnalysis(workspaceKind(kind), id),
  );
  ipcMain.handle(
    'app:sync',
    (
      _event,
      kind: unknown,
      id?: string,
      mode?: 'startup' | 'manual' | 'demo',
    ) => service.sync(workspaceKind(kind), id, mode),
  );
  ipcMain.handle('app:exportTasks', (_event, kind: unknown, input: unknown) =>
    service.exportTasks(
      workspaceKind(kind),
      input as Parameters<AppService['exportTasks']>[1],
    ),
  );
  ipcMain.handle('app:exportPlan', (_event, kind: unknown, input: unknown) =>
    service.exportPlan(
      workspaceKind(kind),
      input as Parameters<AppService['exportPlan']>[1],
    ),
  );
  ipcMain.handle(
    'app:syncExportCollaboration',
    (_event, kind: unknown, recordId?: string) =>
      service.syncExportCollaboration(workspaceKind(kind), recordId),
  );
  ipcMain.handle(
    'app:restoreExport',
    (_event, kind: unknown, id: string, directory?: string) =>
      service.restoreExport(workspaceKind(kind), id, directory),
  );
  ipcMain.handle('app:openExportFolder', (_event, kind: unknown, id: string) =>
    service.openExportFolder(workspaceKind(kind), id),
  );
  ipcMain.handle(
    'app:exportHandbook',
    (_event, kind: unknown, id: string, directory?: string) =>
      service.exportHandbook(workspaceKind(kind), id, directory),
  );
  ipcMain.handle('app:handbookPreview', (_event, kind: unknown, id: string) =>
    service.handbookPreview(workspaceKind(kind), id),
  );
  ipcMain.handle(
    'app:saveSettings',
    (_event, kind: unknown, settings: unknown) =>
      service.saveSettings(
        workspaceKind(kind),
        settings as Parameters<AppService['saveSettings']>[1],
      ),
  );
  ipcMain.handle(
    'app:installProjectRules',
    (_event, kind: unknown, projectId: string) =>
      service.installRules(workspaceKind(kind), projectId),
  );
  ipcMain.handle('app:resetDemo', () => service.resetDemo());
  ipcMain.handle('app:appVersion', () => app.getVersion());
  ipcMain.handle(
    'app:demoScenario',
    (_event, kind: unknown, scenario: unknown) =>
      service.demoScenario(workspaceKind(kind), demoScenario(scenario)),
  );
  ipcMain.handle('app:openPath', (_event, target: string) =>
    service.openPath(target),
  );
  ipcMain.handle('app:saveAsPath', (_event, name: string, directory: string) =>
    service.saveAsPath(name, directory),
  );
}

if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      if (!backgroundMode) mainWindow.focus();
      mainWindow.webContents.send('app:reopened');
    }
    refresh('real');
    refresh('demo');
  });
  app.whenReady().then(() => {
    registerIpc();
    service.onWorkspaceChanged((event) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed())
          window.webContents.send('app:workspaceChanged', event);
      }
    });
    createWindow();
    refresh('real');
    refresh('demo');
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
        refresh('real');
        refresh('demo');
      }
    });
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
