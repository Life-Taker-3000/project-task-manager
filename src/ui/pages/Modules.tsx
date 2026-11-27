import { useEffect, useMemo, useState } from 'react';
import {
  Download,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import PageToolbar from '@/components/PageToolbar';
import ResourceEmptyState from '@/components/ResourceEmptyState';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { isTaskValidForExport, makeId, nowIso } from '../../shared/core';
import type { FeatureModule } from '../../shared/model';
import type { PageProps } from '../App';
import ExportDialog from '../tasks/ExportDialog';

interface ModuleEditorProps {
  module?: FeatureModule;
  page: PageProps;
  onClose: () => void;
  onSaved: (id: string) => void;
}

function ModuleEditor({ module, page, onClose, onSaved }: ModuleEditorProps) {
  const [name, setName] = useState(module?.name || '');
  const [description, setDescription] = useState(module?.description || '');
  const [requirementIds, setRequirementIds] = useState(
    module?.requirementIds || [],
  );
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [discard, setDiscard] = useState(false);
  const dirty =
    name !== (module?.name || '') ||
    description !== (module?.description || '') ||
    JSON.stringify(requirementIds) !==
      JSON.stringify(module?.requirementIds || []);

  useEffect(() => {
    page.setDirty(dirty);
    return () => page.setDirty(false);
  }, [dirty, page.setDirty]);

  const requestClose = (): void => {
    if (dirty) setDiscard(true);
    else onClose();
  };
  const save = async (): Promise<void> => {
    if (!name.trim()) {
      setError('请填写模块名称');
      return;
    }
    setSaving(true);
    const timestamp = nowIso();
    const next: FeatureModule = {
      id: module?.id || makeId('module'),
      projectId: page.projectId,
      name: name.trim(),
      description: description.trim(),
      requirementIds,
      createdAt: module?.createdAt || timestamp,
      updatedAt: timestamp,
    };
    const result = await page.run(
      () => window.desktop.saveModule(page.workspace.kind, next),
      module ? '模块修改已保存，等待 AI 核对' : '模块已保存，等待 AI 核对',
    );
    setSaving(false);
    if (result) {
      page.setDirty(false);
      onSaved(next.id);
    }
  };

  return (
    <Sheet open onOpenChange={(open) => !open && requestClose()}>
      <SheetContent className="w-[min(640px,100vw)] gap-0 p-0 sm:max-w-none">
        <SheetHeader className="gap-2 border-b p-6 pr-14">
          <SheetTitle>{module ? '编辑功能模块' : '手动新增模块'}</SheetTitle>
          <SheetDescription>
            {module
              ? '保留模块身份，修改会记录为待核对变更。'
              : '先按已有命名关联；归属不明确时可在 AI 对话中澄清。'}
          </SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-6">
          <label className="block space-y-2">
            <span className="text-sm font-medium">模块名称</span>
            <Input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="使用项目中的模块名称"
              maxLength={300}
            />
          </label>
          <label className="block space-y-2">
            <span className="text-sm font-medium">模块说明</span>
            <Textarea
              className="min-h-[140px] resize-y leading-7"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="这个模块负责什么"
            />
          </label>
          <button
            type="button"
            className="text-sm text-muted-foreground hover:text-foreground"
            onClick={() => setMore((value) => !value)}
          >
            {more ? '收起关联需求' : '关联需求'}
          </button>
          {more && (
            <div className="space-y-3 border-t pt-5">
              {page.workspace.requirements
                .filter((item) => item.projectId === page.projectId)
                .map((requirement) => (
                  <label
                    key={requirement.id}
                    className="flex items-start gap-2 text-sm"
                  >
                    <Checkbox
                      className="mt-0.5"
                      checked={requirementIds.includes(requirement.id)}
                      onCheckedChange={(checked) =>
                        setRequirementIds((ids) =>
                          checked
                            ? [...ids, requirement.id]
                            : ids.filter((id) => id !== requirement.id),
                        )
                      }
                    />
                    <span className="break-words">{requirement.title}</span>
                  </label>
                ))}
              {!page.workspace.requirements.some(
                (item) => item.projectId === page.projectId,
              ) && (
                <p className="text-sm text-muted-foreground">暂无关联需求</p>
              )}
            </div>
          )}
          {error && (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
        </div>
        <SheetFooter className="border-t">
          {discard ? (
            <div className="flex w-full items-center justify-between gap-3">
              <span className="text-sm">放弃未保存的修改？</span>
              <div className="flex gap-2">
                <Button variant="ghost" onClick={() => setDiscard(false)}>
                  继续编辑
                </Button>
                <Button
                  variant="destructive"
                  onClick={() => {
                    page.setDirty(false);
                    onClose();
                  }}
                >
                  放弃
                </Button>
              </div>
            </div>
          ) : (
            <>
              <Button variant="outline" onClick={requestClose}>
                取消
              </Button>
              <Button disabled={saving} onClick={() => void save()}>
                {saving ? '保存中…' : '保存'}
              </Button>
            </>
          )}
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

export default function Modules(page: PageProps) {
  const { workspace, projectId, focus, clearFocus, run } = page;
  const modules = useMemo(
    () =>
      workspace.featureModules.filter((item) => item.projectId === projectId),
    [workspace.featureModules, projectId],
  );
  const requirements = workspace.requirements.filter(
    (item) => item.projectId === projectId,
  );
  const tasks = workspace.tasks.filter(
    (item) => item.projectId === projectId && isTaskValidForExport(item),
  );
  const [selectedId, setSelectedId] = useState<string | undefined>(
    modules[0]?.id,
  );
  const [editor, setEditor] = useState<FeatureModule | 'new'>();
  const [exportOpen, setExportOpen] = useState(false);

  useEffect(() => {
    if (focus?.type === 'module') {
      setSelectedId(focus.id);
      clearFocus();
    }
  }, [focus, clearFocus]);
  useEffect(() => {
    if (!selectedId || !modules.some((item) => item.id === selectedId))
      setSelectedId(modules[0]?.id);
  }, [modules, selectedId]);
  const selected = modules.find((item) => item.id === selectedId);
  const latestSync = workspace.syncRuns
    .filter((item) => item.projectId === projectId)
    .at(-1);
  const latestAnalysis = workspace.analysisRuns
    .filter((item) => item.projectId === projectId)
    .at(-1);
  const empty = !modules.length
    ? !latestSync || latestSync.detail.includes('未执行会话采集')
      ? {
          title: '尚未同步',
          description: '刷新后读取项目对话和功能模块记录。',
          retry: true,
        }
      : latestSync.status === '失败'
        ? { title: '读取失败', description: latestSync.detail, retry: true }
        : latestAnalysis?.status === '失败'
          ? {
              title: '分析失败',
              description: latestAnalysis.error || '可重试整理。',
              retry: true,
            }
          : tasks.length || requirements.length
            ? {
                title: '待整理',
                description: '已有项目资料，刷新后可继续识别功能模块结构。',
                retry: true,
              }
            : {
                title: '暂无内容',
                description: '项目对话中识别到功能模块后会显示在这里。',
                retry: true,
              }
    : undefined;
  const remove = async (): Promise<void> => {
    if (!selected) return;
    const result = await run(
      () => window.desktop.deleteModule(workspace.kind, selected.id),
      '模块已删除，任务和需求保留',
    );
    if (result) setSelectedId(undefined);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageToolbar
        title="功能模块"
        count={modules.length}
        pendingCount={page.pendingCount}
        pendingOpen={page.pendingOpen}
        syncStatus={page.syncStatus}
        onPending={page.togglePending}
        onRefresh={() => void page.sync()}
        actions={
          <>
            {selected && (
              <Button
                variant="ghost"
                size="sm"
                className="h-9 gap-1.5"
                onClick={() => setExportOpen(true)}
              >
                <Download className="size-4" />
                <span className="hidden lg:inline">导出模块任务</span>
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="h-9 gap-1.5">
                  <MoreHorizontal className="size-4" />
                  <span className="hidden lg:inline">更多</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onSelect={() => setEditor('new')}>
                  <Plus />
                  手动新增
                </DropdownMenuItem>
                {selected && (
                  <>
                    <DropdownMenuItem onSelect={() => setEditor(selected)}>
                      <Pencil />
                      编辑或改名
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={() => void remove()}
                    >
                      <Trash2 />
                      删除模块
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />
      {empty ? (
        <ResourceEmptyState
          title={empty.title}
          description={empty.description}
          action={
            empty.retry ? (
              <Button variant="outline" onClick={() => void page.sync()}>
                <RefreshCw className="size-4" />
                刷新
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="flex min-h-0 flex-1 border-t">
          <aside className="flex h-full w-[260px] shrink-0 flex-col border-r bg-sidebar/40 max-[1100px]:w-[220px]">
            <div className="flex h-12 shrink-0 items-center gap-2 px-4">
              <h2 className="text-sm font-medium">功能模块</h2>
              <span className="text-xs tabular-nums text-muted-foreground">
                {modules.length}
              </span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {modules.map((module) => {
                const count = tasks.filter((task) =>
                  task.featureModuleIds.includes(module.id),
                ).length;
                return (
                  <button
                    key={module.id}
                    type="button"
                    aria-current={module.id === selectedId ? 'true' : undefined}
                    className={`w-full border-b px-4 py-4 text-left ${module.id === selectedId ? 'bg-accent' : 'hover:bg-muted'}`}
                    onClick={() => setSelectedId(module.id)}
                  >
                    <span className="block break-words text-sm font-medium">
                      {module.name}
                    </span>
                    <span className="mt-2 block text-xs text-muted-foreground">
                      {module.requirementIds.length} 项需求 · {count} 项任务
                    </span>
                  </button>
                );
              })}
            </div>
          </aside>
          <section className="min-w-0 flex-1 overflow-y-auto">
            {selected && (
              <article className="min-h-full space-y-6 px-5 pt-4 pb-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <h2 className="break-words text-xl font-semibold">
                    {selected.name}
                  </h2>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setEditor(selected)}
                  >
                    <Pencil />
                    编辑
                  </Button>
                </div>
                <p className="whitespace-pre-wrap break-words text-[15px] leading-7">
                  {selected.description || '尚未填写模块说明'}
                </p>
                <section className="space-y-3 border-t pt-5">
                  <h3 className="text-sm font-medium">关联需求</h3>
                  {requirements.filter((requirement) =>
                    selected.requirementIds.includes(requirement.id),
                  ).length ? (
                    <ul className="space-y-2 text-sm">
                      {requirements
                        .filter((requirement) =>
                          selected.requirementIds.includes(requirement.id),
                        )
                        .map((requirement) => (
                          <li key={requirement.id} className="break-words">
                            {requirement.title}
                          </li>
                        ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      暂无关联需求
                    </p>
                  )}
                </section>
                <section className="space-y-3 border-t pt-5">
                  <h3 className="text-sm font-medium">任务</h3>
                  {tasks.filter((task) =>
                    task.featureModuleIds.includes(selected.id),
                  ).length ? (
                    <ul className="divide-y rounded-lg border">
                      {tasks
                        .filter((task) =>
                          task.featureModuleIds.includes(selected.id),
                        )
                        .map((task) => (
                          <li
                            key={task.id}
                            className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
                          >
                            <span className="break-words">{task.title}</span>
                            <span className="shrink-0 text-xs text-muted-foreground">
                              {task.status}
                            </span>
                          </li>
                        ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      暂无关联任务
                    </p>
                  )}
                </section>
              </article>
            )}
          </section>
        </div>
      )}
      {editor && (
        <ModuleEditor
          key={editor === 'new' ? 'new' : editor.id}
          module={editor === 'new' ? undefined : editor}
          page={page}
          onClose={() => setEditor(undefined)}
          onSaved={(id) => {
            setSelectedId(id);
            setEditor(undefined);
          }}
        />
      )}
      {exportOpen && selected && (
        <ExportDialog
          input={{
            projectId,
            scope: { kind: 'module', moduleId: selected.id },
          }}
          onClose={() => setExportOpen(false)}
          page={page}
        />
      )}
    </div>
  );
}
