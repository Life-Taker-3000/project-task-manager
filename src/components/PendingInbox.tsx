import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowLeft, Check, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { cn } from 'cn';
import {
  currentVersion,
  defaultMergeDraft,
  isProposalExpired,
  proposalSourceError,
} from '../shared/core';
import type { MergeDraft, Proposal } from '../shared/model';
import type { PageProps } from '../ui/App';

type InboxTab = 'pending' | 'processed';
type DecisionAction = '通过' | '拒绝' | '暂缓' | '修改后通过' | '重新分析';

interface PendingInboxProps {
  open: boolean;
  projectId: string;
  focusId?: string;
  onOpenChange: (open: boolean) => void;
  page: PageProps;
}

function statusLabel(proposal: Proposal, expired: boolean): string {
  return expired ? '已过期' : proposal.status;
}

function statusClass(proposal: Proposal, expired: boolean): string {
  if (expired || proposal.status === '暂缓')
    return 'bg-amber-50 text-amber-700';
  if (proposal.status === '已通过') return 'bg-emerald-50 text-emerald-700';
  if (proposal.status === '已拒绝') return 'bg-muted text-muted-foreground';
  return 'bg-accent text-accent-foreground';
}

export default function PendingInbox({
  open,
  projectId,
  focusId,
  onOpenChange,
  page,
}: PendingInboxProps) {
  const { workspace, run, setDirty } = page;
  const [tab, setTab] = useState<InboxTab>('pending');
  const [selectedId, setSelectedId] = useState<string>();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<MergeDraft>();
  const [acceptanceText, setAcceptanceText] = useState('');
  const [closeConfirm, setCloseConfirm] = useState(false);

  const projectProposals = useMemo(
    () =>
      workspace.proposals
        .filter((proposal) => proposal.projectId === projectId)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [workspace.proposals, projectId],
  );
  const pending = useMemo(
    () =>
      projectProposals.filter((proposal) =>
        ['待审批', '暂缓', '已过期'].includes(proposal.status),
      ),
    [projectProposals, workspace],
  );
  const processed = useMemo(
    () =>
      projectProposals.filter(
        (proposal) => !['待审批', '暂缓', '已过期'].includes(proposal.status),
      ),
    [projectProposals, workspace],
  );
  const visible = tab === 'pending' ? pending : processed;
  const selected = projectProposals.find(
    (proposal) => proposal.id === selectedId,
  );
  const selectedExpired = selected
    ? isProposalExpired(selected, workspace)
    : false;
  const sourceError =
    selected && !['已通过', '已拒绝'].includes(selected.status)
      ? proposalSourceError(selected, workspace)
      : null;
  const sourceTasks = selected
    ? selected.sourceTaskIds
        .map((id) => workspace.tasks.find((task) => task.id === id))
        .filter((task) => Boolean(task))
    : [];

  useEffect(() => {
    if (open && focusId) {
      const proposal = projectProposals.find((item) => item.id === focusId);
      if (proposal) {
        setSelectedId(proposal.id);
        setTab(
          ['待审批', '暂缓', '已过期'].includes(proposal.status)
            ? 'pending'
            : 'processed',
        );
      }
    }
  }, [open, focusId, projectProposals, workspace]);

  useEffect(() => {
    if (!open) {
      setSelectedId(undefined);
      setEditing(false);
      setDraft(undefined);
      setCloseConfirm(false);
    }
  }, [open]);

  const requestOpenChange = (next: boolean): void => {
    if (!next && editing) {
      setCloseConfirm(true);
      return;
    }
    if (!next) setDirty(false);
    onOpenChange(next);
  };

  const beginEdit = (): void => {
    if (!selected) return;
    const sources = workspace.tasks.filter((task) =>
      selected.sourceTaskIds.includes(task.id),
    );
    const next = structuredClone(
      selected.mergeDraft || defaultMergeDraft(sources),
    );
    setDraft(next);
    setAcceptanceText(next.acceptance.join('\n'));
    setEditing(true);
    setDirty(true);
  };

  const cancelEdit = (): void => {
    setEditing(false);
    setDraft(undefined);
    setCloseConfirm(false);
    setDirty(false);
  };

  const updateDraft = (patch: Partial<MergeDraft>): void => {
    setDraft((current) => (current ? { ...current, ...patch } : current));
  };

  const decide = async (action: DecisionAction): Promise<void> => {
    if (!selected) return;
    const mergeDraft =
      action === '修改后通过' && draft
        ? {
            ...draft,
            acceptance: acceptanceText
              .split('\n')
              .map((item) => item.trim())
              .filter(Boolean),
          }
        : undefined;
    const result = await run(
      () =>
        window.desktop.decideProposal(workspace.kind, {
          proposalId: selected.id,
          action,
          mergeDraft,
        }),
      action === '通过' || action === '修改后通过'
        ? selected.type === '误导入整理'
          ? '整理已生效，可随时恢复'
          : '审批已生效'
        : action === '重新分析'
          ? '已刷新建议的来源版本'
          : action === '拒绝'
            ? '建议已结束处理'
            : '建议已暂缓',
    );
    if (result) {
      cancelEdit();
      setSelectedId(undefined);
    }
  };

  const undo = async (): Promise<void> => {
    if (!selected) return;
    const result = await run(
      () => window.desktop.undoApproval(workspace.kind, selected.id),
      selected.type === '误导入整理' ? '任务已恢复' : '审批已撤销',
    );
    if (result) setSelectedId(undefined);
  };

  const toggleListValue = (
    key: 'dependencies' | 'featureModuleIds',
    id: string,
  ): void => {
    if (!draft) return;
    const values = draft[key];
    updateDraft({
      [key]: values.includes(id)
        ? values.filter((value) => value !== id)
        : [...values, id],
    });
  };

  const renderActions = (): ReactNode => {
    if (!selected) return null;
    if (selectedExpired) {
      return (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span className="mr-auto text-xs text-muted-foreground">
            {workspace.kind === 'demo'
              ? '可按当前来源版本重新分析。'
              : '真实 AI 未接入，请结束处理后重新导入任务。'}
          </span>
          <Button variant="outline" onClick={() => void decide('拒绝')}>
            结束处理
          </Button>
          {workspace.kind === 'demo' && selected.isDemo && (
            <Button onClick={() => void decide('重新分析')}>
              <RotateCcw />
              重新分析
            </Button>
          )}
        </div>
      );
    }
    if (selected.status === '已通过') {
      return (
        <Button
          variant="outline"
          className="ml-auto"
          onClick={() => void undo()}
        >
          <RotateCcw />
          {selected.type === '误导入整理' ? '恢复任务' : '撤销应用'}
        </Button>
      );
    }
    if (selected.status === '已拒绝') {
      return (
        <p className="ml-auto text-xs text-muted-foreground">
          该建议已结束处理
        </p>
      );
    }
    if (selected.type === '误导入整理') {
      return (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="ghost" onClick={() => void decide('拒绝')}>
            保留
          </Button>
          <Button
            disabled={Boolean(sourceError)}
            onClick={() => void decide('通过')}
          >
            <Check />
            确认整理
          </Button>
        </div>
      );
    }
    return (
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button variant="ghost" onClick={() => void decide('暂缓')}>
          暂缓
        </Button>
        <Button variant="outline" onClick={() => void decide('拒绝')}>
          拒绝
        </Button>
        {selected.type === '合并' && (
          <Button
            variant="outline"
            disabled={Boolean(sourceError)}
            onClick={beginEdit}
          >
            编辑后通过
          </Button>
        )}
        <Button
          disabled={Boolean(sourceError)}
          onClick={() => void decide('通过')}
        >
          <Check />
          通过
        </Button>
      </div>
    );
  };

  return (
    <Sheet open={open} onOpenChange={requestOpenChange} modal={false}>
      <SheetContent
        id="pending-inbox"
        side="right"
        className="w-full gap-0 p-0 sm:max-w-[560px]"
        aria-label="待处理建议"
      >
        <SheetHeader className="shrink-0 border-b px-5 py-4 pr-14">
          <SheetTitle>待处理</SheetTitle>
          <SheetDescription>处理关联建议与误导入整理。</SheetDescription>
        </SheetHeader>

        <Tabs
          value={tab}
          onValueChange={(value) => setTab(value as InboxTab)}
          className="shrink-0 px-5 pt-4"
        >
          <TabsList className="w-full">
            <TabsTrigger value="pending" className="flex-1">
              待处理 {pending.length}
            </TabsTrigger>
            <TabsTrigger value="processed" className="flex-1">
              已处理 {processed.length}
            </TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {selected ? (
            <div className="space-y-5">
              <Button
                variant="ghost"
                size="sm"
                className="-ml-3 text-muted-foreground"
                disabled={editing}
                onClick={() => setSelectedId(undefined)}
              >
                <ArrowLeft />
                返回列表
              </Button>

              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">
                    {selected.type}
                  </span>
                  <span
                    className={cn(
                      'rounded-md px-2 py-1 text-xs',
                      statusClass(selected, selectedExpired),
                    )}
                  >
                    {statusLabel(selected, selectedExpired)}
                  </span>
                </div>
                <h2 className="text-lg leading-6 font-semibold">
                  {selected.title}
                </h2>
                <div>
                  <h3 className="mb-1 text-xs font-medium text-muted-foreground">
                    理由
                  </h3>
                  <p className="text-sm leading-6 whitespace-pre-wrap">
                    {selected.reason}
                  </p>
                </div>
                <div>
                  <h3 className="mb-1 text-xs font-medium text-muted-foreground">
                    关键差异
                  </h3>
                  <p className="text-sm leading-6 whitespace-pre-wrap">
                    {selected.diff || '无'}
                  </p>
                </div>
              </div>

              {sourceError && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                  {sourceError}
                </div>
              )}

              {selected.type === '误导入整理' &&
                Boolean(selected.cleanup?.protected.length) && (
                  <div className="rounded-lg border bg-muted/30 px-3 py-3">
                    <h3 className="mb-2 text-sm font-medium">已保留</h3>
                    <ul className="space-y-2 text-sm text-muted-foreground">
                      {selected.cleanup?.protected.map((item) => (
                        <li key={item.taskId}>
                          {item.title}：{item.reasons.join('、')}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

              <details className="group rounded-lg border px-3">
                <summary className="cursor-pointer py-3 text-sm font-medium">
                  来源任务与证据
                </summary>
                <div className="space-y-3 border-t py-3">
                  {sourceTasks.length ? (
                    sourceTasks.map(
                      (task) =>
                        task && (
                          <details
                            key={task.id}
                            className="rounded-md bg-muted/40 px-3"
                          >
                            <summary className="cursor-pointer py-2 text-sm">
                              {task.title} · 当前 v{currentVersion(task)}
                            </summary>
                            <p className="border-t py-3 text-sm leading-6 whitespace-pre-wrap">
                              {task.body}
                            </p>
                          </details>
                        ),
                    )
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      来源任务不存在。
                    </p>
                  )}
                  <div>
                    <p className="mb-1 text-xs text-muted-foreground">证据</p>
                    <ul className="list-disc space-y-1 pl-5 text-sm leading-6">
                      {selected.evidence.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </details>

              <details className="rounded-lg border px-3">
                <summary className="cursor-pointer py-3 text-sm font-medium">
                  处理历史
                </summary>
                <div className="space-y-2 border-t py-3 text-sm text-muted-foreground">
                  <p>
                    创建于{' '}
                    {new Date(selected.createdAt).toLocaleString('zh-CN')}
                  </p>
                  <p>
                    更新于{' '}
                    {new Date(selected.updatedAt).toLocaleString('zh-CN')}
                  </p>
                  {workspace.operationLogs
                    .filter((log) => log.targetId === selected.id)
                    .slice()
                    .reverse()
                    .map((log) => (
                      <p key={log.id}>
                        {log.type}：{log.summary}
                      </p>
                    ))}
                </div>
              </details>

              {editing && draft && (
                <div className="space-y-4 rounded-lg border bg-muted/20 p-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-medium">合并草案</h3>
                    <Button variant="ghost" size="sm" onClick={cancelEdit}>
                      取消编辑
                    </Button>
                  </div>
                  <label className="block space-y-1.5">
                    <span className="text-sm font-medium">新任务标题</span>
                    <Input
                      value={draft.title}
                      onChange={(event) =>
                        updateDraft({ title: event.target.value })
                      }
                    />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-sm font-medium">新任务正文</span>
                    <Textarea
                      rows={8}
                      value={draft.body}
                      onChange={(event) =>
                        updateDraft({ body: event.target.value })
                      }
                    />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-sm font-medium">
                      验收项（每行一条）
                    </span>
                    <Textarea
                      rows={5}
                      value={acceptanceText}
                      onChange={(event) =>
                        setAcceptanceText(event.target.value)
                      }
                    />
                  </label>
                  <div className="space-y-2">
                    <p className="text-sm font-medium">前置依赖</p>
                    {workspace.tasks
                      .filter(
                        (task) =>
                          task.projectId === projectId &&
                          !selected.sourceTaskIds.includes(task.id),
                      )
                      .map((task) => (
                        <label
                          key={task.id}
                          className="flex items-center gap-2 text-sm"
                        >
                          <Checkbox
                            checked={draft.dependencies.includes(task.id)}
                            onCheckedChange={() =>
                              toggleListValue('dependencies', task.id)
                            }
                          />
                          {task.title}
                        </label>
                      ))}
                  </div>
                  <div className="space-y-2">
                    <p className="text-sm font-medium">功能模块</p>
                    {workspace.featureModules
                      .filter((module) => module.projectId === projectId)
                      .map((module) => (
                        <label
                          key={module.id}
                          className="flex items-center gap-2 text-sm"
                        >
                          <Checkbox
                            checked={draft.featureModuleIds.includes(module.id)}
                            onCheckedChange={() =>
                              toggleListValue('featureModuleIds', module.id)
                            }
                          />
                          {module.name}
                        </label>
                      ))}
                  </div>
                </div>
              )}
            </div>
          ) : visible.length ? (
            <div className="space-y-2">
              {visible.map((proposal) => {
                const expired = isProposalExpired(proposal, workspace);
                return (
                  <button
                    key={proposal.id}
                    type="button"
                    className="block w-full rounded-lg border bg-card p-4 text-left transition-colors hover:border-primary/40 hover:bg-accent/30"
                    onClick={() => setSelectedId(proposal.id)}
                  >
                    <span className="mb-2 flex items-center gap-2">
                      <span
                        className={cn(
                          'rounded-md px-2 py-1 text-xs',
                          statusClass(proposal, expired),
                        )}
                      >
                        {statusLabel(proposal, expired)}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {proposal.type}
                      </span>
                    </span>
                    <span className="block text-sm font-medium">
                      {proposal.title}
                    </span>
                    <span className="mt-1 block line-clamp-2 text-xs leading-5 text-muted-foreground">
                      {proposal.reason}
                    </span>
                    <span className="mt-2 block line-clamp-2 text-xs leading-5 text-foreground/75">
                      {proposal.diff || '无额外差异'}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="grid h-full min-h-48 place-items-center text-center">
              <div>
                <p className="text-sm font-medium">
                  {tab === 'pending' ? '没有待处理建议' : '还没有处理记录'}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {tab === 'pending'
                    ? '新的分析建议会出现在这里。'
                    : '通过或拒绝后会保留在这里。'}
                </p>
              </div>
            </div>
          )}
        </div>

        {closeConfirm ? (
          <div className="shrink-0 border-t bg-card p-4">
            <p className="mb-3 text-sm">合并草案尚未保存，确定放弃吗？</p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setCloseConfirm(false)}>
                继续编辑
              </Button>
              <Button
                onClick={() => {
                  cancelEdit();
                  onOpenChange(false);
                }}
              >
                放弃修改
              </Button>
            </div>
          </div>
        ) : editing && draft ? (
          <div className="shrink-0 border-t bg-card p-4">
            <Button
              className="w-full"
              disabled={
                !draft.title.trim() ||
                !draft.body.trim() ||
                Boolean(sourceError)
              }
              onClick={() => void decide('修改后通过')}
            >
              <Check />
              保存草案并通过
            </Button>
          </div>
        ) : selected ? (
          <div className="shrink-0 border-t bg-card p-4">{renderActions()}</div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
