import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  FolderCog,
  Layers3,
  ListTodo,
  LoaderCircle,
  MessagesSquare,
  PanelLeftOpen,
  Settings2,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import ConfirmDialog from '@/components/ConfirmDialog';
import PendingInbox from '@/components/PendingInbox';
import ProductLogo from '@/components/ProductLogo';
import ProjectSwitcher from '@/components/ProjectSwitcher';
import ResizableSidebar from '@/components/ResizableSidebar';
import PageToolbar from '@/components/PageToolbar';
import type { ApiResult, Workspace, WorkspaceKind } from '../shared/model';
import ProjectWizard from './ProjectWizard';
import UsageTour from './UsageTour';
import {
  getActiveProjects,
  getWorkspaceEntryState,
  resolveCurrentProjectId,
} from './workspaceState';
import Tasks from './pages/Tasks';
import Requirements from './pages/Requirements';
import Modules from './pages/Modules';
import ProjectInfo from './pages/ProjectInfo';
import Settings from './pages/Settings';

export type PageKey =
  | 'tasks'
  | 'requirements'
  | 'modules'
  | 'projectInfo'
  | 'settings';

export type ProjectInfoTab = 'records' | 'progress' | 'tools' | 'settings';

export interface FocusTarget {
  type: 'task' | 'requirement' | 'module' | 'conversation' | 'proposal';
  id: string;
}

export interface PageProps {
  workspace: Workspace;
  projectId: string;
  focus?: FocusTarget;
  clearFocus: () => void;
  refresh: () => Promise<void>;
  sync: () => Promise<void>;
  run: <T>(
    operation: () => Promise<ApiResult<T>>,
    success?: string,
  ) => Promise<T | undefined>;
  navigate: (page: PageKey, focus?: FocusTarget) => void;
  dirty: boolean;
  setDirty: (dirty: boolean) => void;
  switchWorkspace?: (kind: WorkspaceKind) => void;
  openPending?: (proposalId?: string) => void;
  pendingCount: number;
  pendingOpen: boolean;
  projectInfoTab: ProjectInfoTab;
  setProjectInfoTab: (tab: ProjectInfoTab) => void;
  syncStatus?: string;
  togglePending: () => void;
  startTour: () => void;
}

const primaryNavigation: { key: PageKey; label: string; icon: LucideIcon }[] = [
  { key: 'tasks', label: '对话与任务', icon: MessagesSquare },
  { key: 'requirements', label: '需求', icon: ListTodo },
  { key: 'modules', label: '功能模块', icon: Layers3 },
];

function unwrap<T>(result: ApiResult<T>): T {
  if (!result.ok || result.data === undefined)
    throw new Error(result.error || '操作失败');
  return result.data;
}

interface Confirmation {
  title: string;
  description: string;
  confirmText: string;
  action: () => void | Promise<void>;
}

export default function App() {
  const [kind, setKind] = useState<WorkspaceKind>('real');
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [demoEnabled, setDemoEnabled] = useState(false);
  const [page, setPage] = useState<PageKey>('tasks');
  const [focus, setFocus] = useState<FocusTarget | undefined>();
  const [dirty, setDirty] = useState(false);
  const [projectWizardOpen, setProjectWizardOpen] = useState(false);
  const [projectPanelOpen, setProjectPanelOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const [tourStep, setTourStep] = useState(0);
  const [directoryPickerOpen, setDirectoryPickerOpen] = useState(false);
  const [projectInfoTab, setProjectInfoTab] =
    useState<ProjectInfoTab>('records');
  const [syncStatus, setSyncStatus] = useState<string>();
  const [pendingOpen, setPendingOpen] = useState(false);
  const [pendingFocusId, setPendingFocusId] = useState<string>();
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [notice, setNotice] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);

  const loadRequest = useRef(0);
  const startupEntryReported = useRef(false);
  const load = useCallback(
    async (targetKind = kind) => {
      const request = ++loadRequest.current;
      let timedOut = false;
      setLoading(true);
      setLoadError('');
      const timer = window.setTimeout(() => {
        if (request !== loadRequest.current) return;
        timedOut = true;
        setLoadError('本地工作区读取超时，请重试或查看启动日志。');
        setLoading(false);
      }, 15_000);
      try {
        const result = await window.desktop.load(targetKind);
        if (request !== loadRequest.current || timedOut) return;
        setWorkspace(unwrap(result));
        setLoadError('');
      } catch (error) {
        if (request !== loadRequest.current || timedOut) return;
        setLoadError(error instanceof Error ? error.message : String(error));
      } finally {
        window.clearTimeout(timer);
        if (request === loadRequest.current) setLoading(false);
      }
    },
    [kind],
  );

  useEffect(() => {
    let active = true;
    void window.desktop
      .demoEnabled()
      .then((enabled) => {
        if (active) setDemoEnabled(enabled);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(
    () =>
      window.desktop.onWorkspaceChanged((event) => {
        if (event.kind !== kind) return;
        setWorkspace(event.workspace);
        if (event.status) setSyncStatus(event.status);
      }),
    [kind],
  );

  useEffect(
    () =>
      window.desktop.onReopened(() => {
        void load();
      }),
    [load],
  );

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const run = useCallback(
    async <T,>(
      operation: () => Promise<ApiResult<T>>,
      success?: string,
    ): Promise<T | undefined> => {
      setBusy(true);
      try {
        const result = await operation();
        const data = unwrap(result);
        if (data && typeof data === 'object' && 'schemaVersion' in data)
          setWorkspace(data as unknown as Workspace);
        if (success) setNotice({ tone: 'success', text: success });
        return data;
      } catch (error) {
        setNotice({
          tone: 'error',
          text: error instanceof Error ? error.message : String(error),
        });
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const refresh = async (): Promise<void> => {
    if (!project || busy) return;
    if (project.accessStatus === '路径失效') {
      setSyncStatus('路径失效');
      return;
    }
    setSyncStatus('同步中');
    const result = await run(() =>
      window.desktop.sync(kind, project.id, 'manual'),
    );
    if (!result) {
      setSyncStatus('失败');
      return;
    }
    const latest = result.syncRuns
      .filter((item) => item.projectId === project.id)
      .at(-1);
    setSyncStatus(
      latest?.status === '部分成功'
        ? '部分完成'
        : latest?.status === '失败'
          ? '失败'
          : '已更新',
    );
  };

  const requestContextChange = (action: () => void | Promise<void>): void => {
    if (!dirty) {
      void action();
      return;
    }
    setConfirmation({
      title: '当前编辑尚未保存',
      description: '继续会丢失未保存内容。',
      confirmText: '放弃并继续',
      action,
    });
  };

  const navigate = (next: PageKey, target?: FocusTarget): void => {
    if (next === page && !target) return;
    requestContextChange(() => {
      setDirty(false);
      setPage(next);
      setFocus(target);
    });
  };

  const changeKind = (next: WorkspaceKind): void => {
    if (next === kind) return;
    requestContextChange(() => {
      setDirty(false);
      setFocus(undefined);
      setPendingOpen(false);
      setPendingFocusId(undefined);
      setProjectInfoTab('records');
      setProjectPanelOpen(false);
      setPage('tasks');
      setKind(next);
      setWorkspace(null);
    });
  };

  const selectBuiltInProject = (projectId: string): void => {
    if (!demoEnabled) return;
    setProjectPanelOpen(false);
    if (kind === 'demo') {
      changeProject(projectId);
      return;
    }
    requestContextChange(() => {
      void (async () => {
        const demo = await run(() => window.desktop.load('demo'));
        if (!demo) return;
        setKind('demo');
        setPage('tasks');
        setFocus(undefined);
        setPendingOpen(false);
        setPendingFocusId(undefined);
        setSyncStatus(undefined);
        await run(() => window.desktop.selectProject('demo', projectId));
      })();
    });
  };

  const changeProject = (projectId: string): void => {
    setProjectPanelOpen(false);
    if (projectId === workspace?.currentProjectId) return;
    requestContextChange(() => {
      void (async () => {
        const result = await run(() =>
          window.desktop.selectProject(kind, projectId),
        );
        if (!result) return;
        setDirty(false);
        setFocus(undefined);
        setPendingOpen(false);
        setPendingFocusId(undefined);
        setSyncStatus(undefined);
      })();
    });
  };

  const activeProjects = useMemo(
    () => getActiveProjects(workspace),
    [workspace],
  );
  const resolvedProjectId = resolveCurrentProjectId(workspace);
  const project = workspace?.projects.find(
    (item) => item.id === resolvedProjectId,
  );
  const entryState = getWorkspaceEntryState({
    loading,
    workspace,
    loadError,
  });
  const previousWizardOpen = useRef(false);

  const closeTour = useCallback((completed: boolean) => {
    setTourOpen(false);
    try {
      localStorage.setItem(
        'project-task-manager:usage-tour',
        completed ? 'completed' : 'skipped',
      );
    } catch {
      // 引导状态不参与工作区数据，存储失败不影响业务操作。
    }
    if (completed) {
      setNotice({
        tone: 'success',
        text: '开发结果写回后，刷新即可查看',
      });
    }
  }, []);

  const startTour = (): void => {
    requestContextChange(() => {
      setDirty(false);
      setPage('tasks');
      setTourStep(project ? 2 : 0);
      if (!project) setProjectPanelOpen(true);
      setTourOpen(true);
    });
  };

  useEffect(() => {
    if (!workspace || !resolvedProjectId) return;
    if (resolvedProjectId === workspace.currentProjectId) return;
    void window.desktop
      .selectProject(kind, resolvedProjectId)
      .then((result) => {
        if (result.ok && result.data) setWorkspace(result.data);
        else if (!result.ok) {
          setLoadError(result.error || '无法恢复当前项目，请重试。');
        }
      })
      .catch((error: unknown) => {
        setLoadError(error instanceof Error ? error.message : String(error));
      });
  }, [kind, resolvedProjectId, workspace]);

  useEffect(() => {
    if (tourOpen && tourStep === 0 && projectWizardOpen) setTourStep(1);
    if (previousWizardOpen.current && !projectWizardOpen && tourOpen) {
      if (project) {
        setTourStep(2);
        setPage('tasks');
      } else {
        setTourOpen(false);
      }
    }
    previousWizardOpen.current = projectWizardOpen;
  }, [project, projectWizardOpen, tourOpen, tourStep]);

  useEffect(() => {
    if (!tourOpen || directoryPickerOpen || tourStep !== 3) return;
    const target = document.querySelector<HTMLElement>(
      '[data-tour-target="refresh"]',
    );
    const advance = () => setTourStep(4);
    target?.addEventListener('click', advance);
    return () => target?.removeEventListener('click', advance);
  }, [directoryPickerOpen, tourOpen, tourStep]);

  useEffect(() => {
    if (!tourOpen || directoryPickerOpen || tourStep !== 4) return;
    const target = document
      .querySelector<HTMLElement>('[data-tour-target="export-area"]')
      ?.querySelector<HTMLButtonElement>('button:not([disabled])');
    const finish = () => closeTour(true);
    target?.addEventListener('click', finish);
    return () => target?.removeEventListener('click', finish);
  }, [closeTour, directoryPickerOpen, tourOpen, tourStep]);

  useEffect(() => {
    if (
      !tourOpen ||
      directoryPickerOpen ||
      (tourStep === 1 && projectWizardOpen)
    )
      return;
    const targets = [
      'add-project',
      'project-directory',
      'tasks-area',
      'refresh',
      'export-area',
    ];
    const timer = window.setTimeout(() => {
      if (document.querySelector(`[data-tour-target="${targets[tourStep]}"]`))
        return;
      setTourOpen(false);
      setNotice({
        tone: 'error',
        text: '当前窗口无法显示该操作入口，请调整窗口后从设置重新开始操作引导。',
      });
    }, 900);
    return () => window.clearTimeout(timer);
  }, [directoryPickerOpen, projectWizardOpen, tourOpen, tourStep]);

  const pendingCount =
    workspace?.proposals.filter(
      (proposal) =>
        proposal.projectId === project?.id &&
        ['待审批', '暂缓', '已过期'].includes(proposal.status),
    ).length || 0;

  useEffect(() => {
    if (!workspace || startupEntryReported.current) return;
    const frame = window.requestAnimationFrame(() => {
      const entry = document.querySelector<HTMLButtonElement>(
        '[data-startup-entry]',
      );
      if (!entry || entry.disabled) return;
      startupEntryReported.current = true;
      void window.desktop
        .reportStartupPhase({
          phase: 'T4',
          elapsedMs: performance.now(),
          timeOrigin: performance.timeOrigin,
        })
        .catch(() => undefined);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [workspace]);

  if (entryState === 'loading' && !workspace)
    return (
      <div className="grid h-full place-items-center bg-background text-sm text-muted-foreground">
        <span className="flex items-center gap-2">
          <LoaderCircle className="size-4 animate-spin" />
          正在打开本地工作区
        </span>
      </div>
    );

  if (!workspace || entryState === 'error')
    return (
      <div className="grid h-full place-items-center bg-background p-6">
        <div className="max-w-[440px] space-y-4 text-center" role="alert">
          <AlertCircle className="mx-auto size-6 text-destructive" />
          <h1 className="text-xl font-semibold">工作区加载失败</h1>
          <p className="text-sm break-words text-muted-foreground">
            {loadError}
          </p>
          <Button onClick={() => void load()}>重试</Button>
        </div>
      </div>
    );

  const pageProps: PageProps = {
    workspace,
    projectId: project?.id || '',
    focus,
    clearFocus: () => setFocus(undefined),
    refresh: () => load(),
    sync: refresh,
    run,
    navigate,
    dirty,
    setDirty,
    switchWorkspace: changeKind,
    openPending: (proposalId) => {
      setPendingFocusId(proposalId);
      setPendingOpen(true);
    },
    pendingCount,
    pendingOpen,
    projectInfoTab,
    setProjectInfoTab,
    syncStatus,
    togglePending: () => {
      setPendingFocusId(undefined);
      setPendingOpen((open) => !open);
    },
    startTour,
  };

  const toolbarInPage = [
    'tasks',
    'requirements',
    'modules',
    'projectInfo',
  ].includes(page);
  const legacyPage = !toolbarInPage;
  const pageTitles: Record<PageKey, string> = {
    tasks: '对话与任务',
    requirements: '需求',
    modules: '功能模块',
    projectInfo: '项目信息',
    settings: '设置与诊断',
  };

  return (
    <div className="flex h-full min-h-0 overflow-hidden" aria-busy={busy}>
      <aside className="flex w-[204px] shrink-0 flex-col border-r border-sidebar-border bg-sidebar">
        <div className="flex h-14 items-center border-b px-1">
          <Button
            variant="ghost"
            data-startup-entry
            className="h-10 min-w-0 flex-1 justify-start gap-1 px-2"
            aria-label={projectPanelOpen ? '收起项目面板' : '展开项目面板'}
            aria-expanded={projectPanelOpen}
            onClick={() => setProjectPanelOpen((open) => !open)}
          >
            <PanelLeftOpen className="size-4 shrink-0" />
            <span className="truncate text-sm font-medium">
              {project?.name || '添加项目'}
            </span>
            <ChevronRight
              className={`size-3.5 shrink-0 transition-transform ${projectPanelOpen ? 'rotate-90' : ''}`}
            />
          </Button>
        </div>

        {project && (
          <nav className="flex-1 px-3 pt-3" aria-label="主导航">
            <div className="mb-2 px-3 text-[11px] font-medium tracking-wide text-muted-foreground">
              工作空间
            </div>
            <div className="space-y-1">
              {primaryNavigation.map((item) => {
                const Icon = item.icon;
                return (
                  <Button
                    key={item.key}
                    variant={page === item.key ? 'secondary' : 'ghost'}
                    className={`h-10 w-full justify-start px-3 ${page === item.key ? 'font-medium text-foreground' : 'text-muted-foreground'}`}
                    aria-current={page === item.key ? 'page' : undefined}
                    onClick={() => navigate(item.key)}
                  >
                    <Icon className="size-4" />
                    {item.label}
                  </Button>
                );
              })}
            </div>
          </nav>
        )}
        {!project && <div className="flex-1" />}

        <div className="space-y-1 border-t border-sidebar-border p-3">
          {kind === 'demo' && (
            <Button
              variant="outline"
              className="h-10 w-full justify-start px-3"
              onClick={() => changeKind('real')}
            >
              <FolderCog className="size-4" />
              返回真实项目
            </Button>
          )}
          {project && (
            <Button
              variant={page === 'projectInfo' ? 'secondary' : 'ghost'}
              className="h-10 w-full justify-start px-3 text-muted-foreground"
              aria-current={page === 'projectInfo' ? 'page' : undefined}
              onClick={() => navigate('projectInfo')}
            >
              <FolderCog className="size-4" />
              项目信息
            </Button>
          )}
          <Button
            variant={page === 'settings' ? 'secondary' : 'ghost'}
            className="h-10 w-full justify-start px-3 text-muted-foreground"
            aria-current={page === 'settings' ? 'page' : undefined}
            onClick={() => navigate('settings')}
          >
            <Settings2 className="size-4" />
            设置与诊断
          </Button>
        </div>
      </aside>

      <ResizableSidebar
        id="projects"
        open={projectPanelOpen}
        defaultWidth={280}
        minWidth={220}
        maxWidth={360}
        contentMinWidth={520}
        label="调整项目面板宽度"
        sidebar={
          <ProjectSwitcher
            open={projectPanelOpen}
            projects={activeProjects}
            currentProjectId={workspace.currentProjectId}
            onOpenChange={setProjectPanelOpen}
            onSelect={(projectId) => void changeProject(projectId)}
            onSelectBuiltIn={selectBuiltInProject}
            showBuiltIn={kind === 'real' && demoEnabled}
            onAdd={() => setProjectWizardOpen(true)}
          />
        }
      >
        <div className="flex h-full min-w-0 flex-1 flex-col">
          {!toolbarInPage && project && (
            <PageToolbar
              title={pageTitles[page]}
              pendingCount={pendingCount}
              pendingOpen={pendingOpen}
              syncStatus={syncStatus}
              onPending={pageProps.togglePending}
              onRefresh={() => void refresh()}
              refreshDisabled={!project}
            />
          )}
          <main className="min-h-0 flex-1 overflow-hidden">
            {loadError && (
              <div
                className="flex items-center gap-2 border-b border-destructive/20 bg-destructive/5 px-6 py-2 text-sm text-destructive"
                role="alert"
              >
                <AlertCircle className="size-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{loadError}</span>
                <Button variant="ghost" size="sm" onClick={() => void load()}>
                  重试
                </Button>
              </div>
            )}
            {!project ? (
              page === 'settings' ? (
                <div className="xz-legacy h-full overflow-auto p-6">
                  <Settings {...pageProps} />
                </div>
              ) : (
                <div className="flex h-full items-center justify-center overflow-y-auto p-6 sm:p-10">
                  <div className="w-full max-w-xl space-y-6 text-center">
                    <ProductLogo className="mx-auto block size-12" />
                    <div className="space-y-2">
                      <h1 className="text-3xl font-semibold">从一个项目开始</h1>
                      <p className="text-sm leading-6 text-muted-foreground">
                        把 AI 对话里的任务整理起来，交给开发工具继续做。
                      </p>
                    </div>
                    <Button size="lg" className="h-11 px-6" onClick={startTour}>
                      开始使用
                    </Button>
                  </div>
                </div>
              )
            ) : (
              <div
                key={`${kind}:${project.id}:${page}`}
                className={
                  legacyPage ? 'xz-legacy h-full overflow-auto p-6' : 'h-full'
                }
              >
                {page === 'tasks' && <Tasks {...pageProps} />}
                {page === 'requirements' && <Requirements {...pageProps} />}
                {page === 'modules' && <Modules {...pageProps} />}
                {page === 'projectInfo' && (
                  <ProjectInfo
                    {...pageProps}
                    project={project}
                    tab={projectInfoTab}
                    setTab={setProjectInfoTab}
                    onWorkspace={setWorkspace}
                  />
                )}
                {page === 'settings' && <Settings {...pageProps} />}
              </div>
            )}
          </main>
        </div>
      </ResizableSidebar>
      {project && (
        <PendingInbox
          key={`${kind}:${project.id}`}
          open={pendingOpen}
          projectId={project.id}
          focusId={pendingFocusId}
          onOpenChange={(open) => {
            setPendingOpen(open);
            if (!open) setPendingFocusId(undefined);
          }}
          page={pageProps}
        />
      )}
      <ProjectWizard
        open={projectWizardOpen}
        onClose={() => setProjectWizardOpen(false)}
        kind={kind}
        onWorkspaceChange={setWorkspace}
        onDirectoryPickerChange={setDirectoryPickerOpen}
        onDone={() => {
          void load();
        }}
      />
      <UsageTour
        key={projectWizardOpen ? 'project-dialog' : 'workspace'}
        open={tourOpen}
        paused={directoryPickerOpen}
        inDialog={projectWizardOpen}
        current={tourStep}
        onChange={setTourStep}
        onClose={closeTour}
      />
      <ConfirmDialog
        open={Boolean(confirmation)}
        title={confirmation?.title || ''}
        description={confirmation?.description || ''}
        confirmText={confirmation?.confirmText || '继续'}
        onOpenChange={(open) => {
          if (!open) setConfirmation(null);
        }}
        onConfirm={() => {
          const action = confirmation?.action;
          setConfirmation(null);
          void action?.();
        }}
      />
      {notice && (
        <div
          className={`fixed bottom-5 left-1/2 z-[1300] flex max-w-[calc(100vw-32px)] -translate-x-1/2 items-center gap-2 rounded-lg border bg-card px-4 py-3 text-sm shadow-lg ${notice.tone === 'error' ? 'text-destructive' : 'text-foreground'}`}
          role={notice.tone === 'error' ? 'alert' : 'status'}
        >
          {notice.tone === 'error' ? (
            <AlertCircle className="size-4 shrink-0" />
          ) : (
            <CheckCircle2 className="size-4 shrink-0 text-primary" />
          )}
          <span>{notice.text}</span>
        </div>
      )}
    </div>
  );
}
