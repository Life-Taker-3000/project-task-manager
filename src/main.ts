import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { appendFile } from 'node:fs/promises';
import path from 'node:path';
import started from 'electron-squirrel-startup';
import { AppService } from './main/service';
import { WorkspaceStore } from './main/store';
import {
  resolveDataDirectory,
  WorkspaceLocationManager,
} from './main/dataDirectory';
import {
  isSameRelease,
  isUsableActiveInstance,
  parseActiveInstance,
  parseInstanceIdentity,
  type InstanceIdentity,
} from './main/instanceIdentity';
import { PRODUCT_NAME } from './shared/product';
import type { DemoScenario, WorkspaceKind } from './shared/model';
import { AcceptanceIsolation } from './main/acceptanceIsolation';
import { StartupTiming, launchTimingOrigin } from './main/startupTiming';
import { performance } from 'node:perf_hooks';

declare const MAIN_WINDOW_WEBPACK_ENTRY: string;
declare const MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY: string;

if (started) app.quit();
app.setName(PRODUCT_NAME);
let acceptance: AcceptanceIsolation | null = null;
let launchOrigin: ReturnType<typeof launchTimingOrigin>;
try {
  acceptance = AcceptanceIsolation.fromCommandLine(process.argv, app);
  acceptance?.assertPaths();
  launchOrigin = launchTimingOrigin(process.argv, Boolean(acceptance));
} catch (error) {
  const reason = error instanceof Error ? error.message : String(error);
  dialog.showErrorBox('项目任务管家验收隔离失败', reason);
  app.exit(1);
  throw error;
}
if (!app.isPackaged && !acceptance) {
  app.commandLine.appendSwitch('remote-debugging-port', '9223');
}

let mainWindow: BrowserWindow | null = null;
let workspaceOperationsReady = false;
const demoEnabled = !app.isPackaged;
const backgroundMode =
  !app.isPackaged &&
  (process.env.PROJECT_TASK_MANAGER_BACKGROUND === '1' ||
    process.argv.includes('--background'));
const instanceIdentity: InstanceIdentity = {
  version: app.getVersion(),
  executablePath: process.execPath,
};
const activeInstanceFile = path.join(
  app.getPath('userData'),
  'active-instance.json',
);
mkdirSync(app.getPath('userData'), { recursive: true });
const startupTiming = new StartupTiming(
  path.join(app.getPath('userData'), 'startup-timing.json'),
  launchOrigin.epochMs,
  launchOrigin.source,
);
if (process.platform === 'win32') {
  app.setAppUserModelId('com.xuzhou.local.projectmanager');
}
const gotLock = app.requestSingleInstanceLock(instanceIdentity);
const configuredDataDirectory =
  acceptance?.workspaceDirectory ||
  (app.isPackaged ? undefined : process.env.PROJECT_TASK_MANAGER_DATA_DIR);
const workspaceLocations = new WorkspaceLocationManager(
  app.getPath('appData'),
  app.getPath('userData'),
  configuredDataDirectory,
);
const store = new WorkspaceStore(
  resolveDataDirectory(
    app.getPath('appData'),
    app.getPath('userData'),
    configuredDataDirectory,
  ),
  acceptance?.exportDirectory || app.getPath('downloads'),
  demoEnabled,
  acceptance ? acceptance.assertWorkspace.bind(acceptance) : undefined,
);
const service = new AppService(store, {
  workspaceLocations,
  acceptance: acceptance || undefined,
  onWorkspaceLoaded: (workspace) => {
    if (workspace.kind === 'real') startupTiming.mark('T5');
  },
});

function writeActiveInstance(): void {
  writeFileSync(
    activeInstanceFile,
    `${JSON.stringify({ ...instanceIdentity, pid: process.pid, startedAt: new Date().toISOString() })}\n`,
    'utf8',
  );
}

function removeActiveInstance(): void {
  try {
    const active = parseActiveInstance(
      JSON.parse(readFileSync(activeInstanceFile, 'utf8')),
    );
    if (active?.pid === process.pid)
      rmSync(activeInstanceFile, { force: true });
  } catch {
    // 旧版或异常退出可能没有标记；锁释放后不应阻止下次启动。
  }
}

function startupLog(message: string): void {
  const line = `[${new Date().toLocaleString('zh-CN')}] [+${performance.now().toFixed(1)}ms] ${message}\n`;
  void appendFile(
    path.join(app.getPath('userData'), 'startup.log'),
    line,
    'utf8',
  ).catch(() => undefined);
}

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
  startupLog('creating main window');
  const icon = app.isPackaged
    ? path.join(process.resourcesPath, 'icon.png')
    : path.join(app.getAppPath(), 'resources', 'icon.png');
  let startupFailed = false;
  const failStartup = (reason: string) => {
    if (startupFailed) return;
    startupFailed = true;
    startupLog(`startup failed: ${reason}`);
    dialog.showErrorBox(
      '项目任务管家启动失败',
      `${reason}\n\n日志：${path.join(app.getPath('userData'), 'startup.log')}`,
    );
    process.exitCode = 1;
    app.quit();
  };
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 700,
    title: PRODUCT_NAME,
    icon,
    backgroundColor: '#f5f6f8',
    show: false,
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
  mainWindow.once('ready-to-show', () => {
    if (backgroundMode) {
      startupLog('main window ready in background mode');
      return;
    }
    mainWindow?.show();
    startupTiming.mark('T2');
    startupLog('main window shown');
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  mainWindow.webContents.on('did-finish-load', () => {
    startupTiming.mark('T3');
    startupLog('renderer loaded');
  });
  mainWindow.webContents.on(
    'did-fail-load',
    (_event, _errorCode, errorDescription, _validatedURL, isMainFrame) => {
      if (isMainFrame) failStartup(errorDescription);
    },
  );
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    startupLog(`render process gone: ${details.reason} ${details.exitCode}`);
    if (!mainWindow?.isDestroyed())
      failStartup(`渲染进程退出：${details.reason}`);
  });
  void mainWindow
    .loadURL(MAIN_WINDOW_WEBPACK_ENTRY)
    .catch((error: unknown) =>
      failStartup(error instanceof Error ? error.message : String(error)),
    );
  mainWindow.on('closed', () => {
    startupLog('main window closed');
    mainWindow = null;
  });
}

function refresh(kind: WorkspaceKind): void {
  if (!workspaceOperationsReady) return;
  if (kind === 'demo' && !demoEnabled) return;
  void service
    .sync(kind, undefined, 'startup')
    .then((result) => {
      if (kind !== 'real') return;
      startupTiming.complete(result.ok ? 'completed' : 'degraded');
      startupLog(`startup sync ${result.ok ? 'completed' : 'degraded'}`);
    })
    .catch(() => {
      if (kind !== 'real') return;
      startupTiming.complete('degraded');
      startupLog('startup sync degraded');
    });
}

function registerIpc(): void {
  ipcMain.handle('app:startupPhase', (_event, report: unknown) => {
    if (
      typeof report !== 'object' ||
      report === null ||
      !('phase' in report) ||
      report.phase !== 'T4' ||
      !('elapsedMs' in report) ||
      typeof report.elapsedMs !== 'number' ||
      !('timeOrigin' in report) ||
      typeof report.timeOrigin !== 'number'
    )
      throw new Error('无效的启动阶段报告');
    startupTiming.markRenderer('T4', report.elapsedMs, report.timeOrigin);
    startupLog('React primary entry ready');
  });
  ipcMain.handle('app:load', (_event, kind: unknown) =>
    service.load(workspaceKind(kind)),
  );
  ipcMain.handle('app:workspaceLocations', () => service.workspaceLocations());
  ipcMain.handle(
    'app:selectWorkspace',
    (_event, directory: unknown, mode: unknown) =>
      service.selectWorkspace(
        typeof directory === 'string' ? directory : '',
        mode === 'blank' ? 'blank' : 'existing',
      ),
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
  ipcMain.handle('app:demoEnabled', () => demoEnabled);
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
  let active: ReturnType<typeof parseActiveInstance> = null;
  try {
    active = parseActiveInstance(
      JSON.parse(readFileSync(activeInstanceFile, 'utf8')),
    );
  } catch {
    active = null;
  }
  if (!isUsableActiveInstance(active, instanceIdentity)) {
    dialog.showErrorBox(
      '项目任务管家无法启动',
      '另一个版本或副本正在运行。请先退出正在使用的版本，再启动此版本。',
    );
  }
  app.quit();
} else {
  writeActiveInstance();
  app.on('will-quit', removeActiveInstance);
  app.on(
    'second-instance',
    (_event, _argv, _workingDirectory, additionalData) => {
      const secondary = parseInstanceIdentity(additionalData);
      if (!secondary || !isSameRelease(instanceIdentity, secondary)) {
        void dialog.showMessageBox({
          type: 'warning',
          title: '项目任务管家',
          message: '另一个版本或副本正在运行',
          detail: '请先退出正在使用的版本，再启动此版本。',
          buttons: ['知道了'],
        });
        return;
      }
      if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        if (!mainWindow.isVisible()) {
          mainWindow.center();
          mainWindow.show();
        }
        mainWindow.focus();
        mainWindow.webContents.send('app:reopened');
      }
      refresh('real');
      refresh('demo');
    },
  );
  app
    .whenReady()
    .then(async () => {
      startupLog(
        `app ready version=${app.getVersion()} executable=${process.execPath}`,
      );
      startupTiming.mark('T1');
      await acceptance?.verifyWorkspaceBeforeStartup();
      acceptance?.assertPaths();
      workspaceOperationsReady = true;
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
    })
    .catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error);
      startupLog(`app ready failed: ${reason}`);
      dialog.showErrorBox('项目任务管家启动失败', reason);
      process.exitCode = 1;
      app.quit();
    });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
