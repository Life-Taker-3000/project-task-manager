import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import PageToolbar from '@/components/PageToolbar';
import ConfirmDialog from '@/components/ConfirmDialog';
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
import { makeId, nowIso } from '../../shared/core';
import {
  requirementStatuses,
  type Requirement,
  type RequirementStatus,
} from '../../shared/model';
import type { PageProps } from '../App';

interface EditorState {
  mode: 'new' | 'edit' | 'prompt';
  requirement?: Requirement;
}

function discussionPrompt(requirement?: Requirement): string {
  const context = requirement
    ? `已有需求：\n标题：${requirement.title}\n说明：${requirement.description}\n范围：${requirement.scope || '未填写'}\n验收：${requirement.acceptance.join('；') || '未填写'}`
    : '目前还没有正式需求记录。';
  return `请帮我完善项目需求。\n\n${context}\n\n先检查项目中已有约定和相似记录；只有影响执行的歧义才提问，每次最多两个问题。确认后给出需求说明、范围和可验证的验收标准。`;
}

function editableValues(requirement?: Requirement) {
  return JSON.stringify(
    requirement
      ? {
          title: requirement.title,
          description: requirement.description,
          status: requirement.status,
          scope: requirement.scope,
          acceptance: requirement.acceptance,
          pendingItems: requirement.pendingItems,
          featureModuleIds: requirement.featureModuleIds,
        }
      : {},
  );
}

interface RequirementEditorProps {
  state: EditorState;
  page: PageProps;
  onClose: () => void;
  onSaved: (id: string) => void;
}

function RequirementEditor({
  state,
  page,
  onClose,
  onSaved,
}: RequirementEditorProps) {
  const existing = state.requirement;
  const [draft, setDraft] = useState<Requirement>(() =>
    existing
      ? structuredClone(existing)
      : {
          id: makeId('req'),
          projectId: page.projectId,
          title: '',
          description: '',
          status: '草稿',
          scope: '',
          acceptance: [],
          pendingItems: [],
          featureModuleIds: [],
          taskIds: [],
          clarificationAnswers: [],
          createdAt: nowIso(),
          updatedAt: nowIso(),
        },
  );
  const [more, setMore] = useState(false);
  const [acceptance, setAcceptance] = useState(draft.acceptance.join('\n'));
  const [pendingItems, setPendingItems] = useState(
    draft.pendingItems.join('\n'),
  );
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const initial = useMemo(
    () =>
      existing
        ? editableValues(existing)
        : JSON.stringify({
            title: '',
            description: '',
            status: '草稿',
            scope: '',
            acceptance: [],
            pendingItems: [],
            featureModuleIds: [],
          }),
    [existing],
  );
  const dirty =
    state.mode !== 'prompt' &&
    editableValues({
      ...draft,
      acceptance: acceptance
        .split('\n')
        .map((item) => item.trim())
        .filter(Boolean),
      pendingItems: pendingItems
        .split('\n')
        .map((item) => item.trim())
        .filter(Boolean),
    }) !== initial;

  useEffect(() => {
    page.setDirty(dirty);
    return () => page.setDirty(false);
  }, [dirty, page.setDirty]);

  const requestClose = (): void => {
    if (dirty) setConfirmDiscard(true);
    else onClose();
  };

  const save = async (): Promise<void> => {
    if (!draft.title.trim()) {
      setError('请填写需求标题');
      return;
    }
    setSaving(true);
    setError('');
    const next: Requirement = {
      ...draft,
      title: draft.title.trim(),
      description: draft.description.trim(),
      acceptance: acceptance
        .split('\n')
        .map((item) => item.trim())
        .filter(Boolean),
      pendingItems: pendingItems
        .split('\n')
        .map((item) => item.trim())
        .filter(Boolean),
      updatedAt: nowIso(),
    };
    const result = await page.run(
      () => window.desktop.saveRequirement(page.workspace.kind, next),
      existing ? '需求已保存' : '需求已创建',
    );
    setSaving(false);
    if (result) {
      page.setDirty(false);
      onSaved(next.id);
    }
  };

  const copyPrompt = async (): Promise<void> => {
    const result = await page.run(() =>
      window.desktop.copyText(discussionPrompt(existing)),
    );
    if (result) {
      setCopied(true);
      setError('');
    }
  };

  const prompt = state.mode === 'prompt';
  return (
    <>
      <Sheet open onOpenChange={(open) => !open && requestClose()}>
        <SheetContent className="w-[min(720px,100vw)] gap-0 p-0 sm:max-w-none">
          <SheetHeader className="gap-2 border-b p-6 pr-14">
            <SheetTitle>
              {prompt ? '讨论提示' : existing ? '编辑需求' : '手动新增需求'}
            </SheetTitle>
            <SheetDescription>
              {prompt
                ? '复制后粘贴到当前 AI 对话，不会自动跳转。'
                : existing
                  ? '保存后更新当前需求。'
                  : '建议先在 AI 对话中完善需求，再保存正式记录。'}
            </SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-6">
            {prompt ? (
              <Textarea
                className="min-h-[300px] resize-y font-sans leading-7"
                readOnly
                value={discussionPrompt(existing)}
                aria-label="讨论提示正文"
              />
            ) : (
              <>
                <label className="block space-y-2">
                  <span className="text-sm font-medium">需求标题</span>
                  <Input
                    value={draft.title}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        title: event.target.value,
                      }))
                    }
                    placeholder="一句话说明要解决什么"
                    maxLength={500}
                  />
                </label>
                <label className="block space-y-2">
                  <span className="text-sm font-medium">需求说明</span>
                  <Textarea
                    className="min-h-[180px] resize-y leading-7"
                    value={draft.description}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        description: event.target.value,
                      }))
                    }
                    placeholder="描述使用场景和期望结果"
                  />
                </label>
                <button
                  type="button"
                  className="text-sm text-muted-foreground hover:text-foreground"
                  onClick={() => setMore((value) => !value)}
                >
                  {more ? '收起更多字段' : '更多字段'}
                </button>
                {more && (
                  <div className="space-y-5 border-t pt-5">
                    <label className="block space-y-2">
                      <span className="text-sm font-medium">状态</span>
                      <select
                        className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                        value={draft.status}
                        onChange={(event) =>
                          setDraft((current) => ({
                            ...current,
                            status: event.target.value as RequirementStatus,
                          }))
                        }
                      >
                        {requirementStatuses.map((status) => (
                          <option key={status} value={status}>
                            {status}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block space-y-2">
                      <span className="text-sm font-medium">范围</span>
                      <Textarea
                        className="min-h-20 resize-y"
                        value={draft.scope}
                        onChange={(event) =>
                          setDraft((current) => ({
                            ...current,
                            scope: event.target.value,
                          }))
                        }
                      />
                    </label>
                    <label className="block space-y-2">
                      <span className="text-sm font-medium">
                        验收标准（每行一条）
                      </span>
                      <Textarea
                        className="min-h-24 resize-y"
                        value={acceptance}
                        onChange={(event) => setAcceptance(event.target.value)}
                      />
                    </label>
                    <label className="block space-y-2">
                      <span className="text-sm font-medium">
                        待确认事项（每行一条）
                      </span>
                      <Textarea
                        className="min-h-20 resize-y"
                        value={pendingItems}
                        onChange={(event) =>
                          setPendingItems(event.target.value)
                        }
                      />
                    </label>
                    <div className="space-y-2">
                      <span className="text-sm font-medium">关联功能模块</span>
                      {page.workspace.featureModules
                        .filter((module) => module.projectId === page.projectId)
                        .map((module) => (
                          <label
                            key={module.id}
                            className="flex items-center gap-2 text-sm"
                          >
                            <Checkbox
                              checked={draft.featureModuleIds.includes(
                                module.id,
                              )}
                              onCheckedChange={(checked) =>
                                setDraft((current) => ({
                                  ...current,
                                  featureModuleIds: checked
                                    ? [...current.featureModuleIds, module.id]
                                    : current.featureModuleIds.filter(
                                        (id) => id !== module.id,
                                      ),
                                }))
                              }
                            />
                            {module.name}
                          </label>
                        ))}
                    </div>
                  </div>
                )}
              </>
            )}
            {error && (
              <p className="text-sm text-destructive" role="alert">
                {error}
              </p>
            )}
          </div>
          <SheetFooter className="border-t">
            {confirmDiscard ? (
              <div className="flex w-full items-center justify-between gap-3">
                <span className="text-sm">放弃未保存的内容？</span>
                <div className="flex gap-2">
                  <Button
                    variant="ghost"
                    onClick={() => setConfirmDiscard(false)}
                  >
                    继续编辑
                  </Button>
                  <Button
                    variant="destructive"
                    onClick={() => {
                      page.setDirty(false);
                      setConfirmDiscard(false);
                      onClose();
                    }}
                  >
                    放弃
                  </Button>
                </div>
              </div>
            ) : prompt ? (
              <>
                <Button variant="outline" onClick={requestClose}>
                  关闭
                </Button>
                <Button onClick={() => void copyPrompt()}>
                  {copied ? <Check /> : <Copy />}
                  {copied ? '已复制' : '复制讨论提示'}
                </Button>
              </>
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
    </>
  );
}

export default function Requirements(page: PageProps) {
  const { workspace, projectId, focus, clearFocus, run } = page;
  const requirements = useMemo(
    () => workspace.requirements.filter((item) => item.projectId === projectId),
    [workspace.requirements, projectId],
  );
  const [selectedId, setSelectedId] = useState<string | undefined>(
    requirements[0]?.id,
  );
  const [editor, setEditor] = useState<EditorState>();
  const [pendingSelection, setPendingSelection] = useState<string>();

  useEffect(() => {
    if (focus?.type === 'requirement') {
      setSelectedId(focus.id);
      clearFocus();
    }
  }, [focus, clearFocus]);
  useEffect(() => {
    if (!selectedId || !requirements.some((item) => item.id === selectedId))
      setSelectedId(requirements[0]?.id);
  }, [requirements, selectedId]);

  const selected = requirements.find((item) => item.id === selectedId);
  const select = (id: string): void => {
    if (id === selectedId) return;
    if (page.dirty) {
      setPendingSelection(id);
      return;
    }
    setSelectedId(id);
  };
  const remove = async (): Promise<void> => {
    if (!selected) return;
    const result = await run(
      () => window.desktop.deleteRequirement(workspace.kind, selected.id),
      '需求已删除，任务记录保留',
    );
    if (result) setSelectedId(undefined);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageToolbar
        title="需求"
        count={requirements.length}
        pendingCount={page.pendingCount}
        pendingOpen={page.pendingOpen}
        syncStatus={page.syncStatus}
        onPending={page.togglePending}
        onRefresh={() => void page.sync()}
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="h-9 gap-1.5">
                <MoreHorizontal className="size-4" />
                <span className="hidden lg:inline">更多</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem onSelect={() => setEditor({ mode: 'new' })}>
                <Plus />
                手动新增
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() =>
                  setEditor({ mode: 'prompt', requirement: selected })
                }
              >
                <Copy />
                复制讨论提示
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />
      {requirements.length ? (
        <div className="flex min-h-0 flex-1 border-t">
          <aside className="flex h-full w-[260px] shrink-0 flex-col border-r bg-sidebar/40 max-[1100px]:w-[220px]">
            <div className="flex h-12 shrink-0 items-center gap-2 px-4">
              <h2 className="text-sm font-medium">需求</h2>
              <span className="text-xs tabular-nums text-muted-foreground">
                {requirements.length}
              </span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {requirements.map((requirement) => (
                <button
                  key={requirement.id}
                  type="button"
                  aria-current={
                    requirement.id === selectedId ? 'true' : undefined
                  }
                  className={`w-full border-b px-4 py-4 text-left ${requirement.id === selectedId ? 'bg-accent' : 'hover:bg-muted'}`}
                  onClick={() => select(requirement.id)}
                >
                  <span className="block break-words text-sm font-medium">
                    {requirement.title}
                  </span>
                  <span className="mt-2 block text-xs text-muted-foreground">
                    {requirement.status} · {requirement.taskIds.length} 项任务
                  </span>
                </button>
              ))}
            </div>
          </aside>
          <section className="min-w-0 flex-1 overflow-y-auto">
            {selected ? (
              <article className="min-h-full space-y-6 px-5 pt-4 pb-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 space-y-2">
                    <h2 className="break-words text-xl font-semibold">
                      {selected.title}
                    </h2>
                    <span className="inline-block rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">
                      {selected.status}
                    </span>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setEditor({ mode: 'prompt', requirement: selected })
                      }
                    >
                      <Copy />
                      <span className="hidden sm:inline">复制讨论提示</span>
                    </Button>
                    <Button
                      size="sm"
                      onClick={() =>
                        setEditor({ mode: 'edit', requirement: selected })
                      }
                    >
                      <Pencil />
                      编辑
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-9"
                          aria-label="更多需求操作"
                        >
                          <MoreHorizontal className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem
                          variant="destructive"
                          onSelect={() => void remove()}
                        >
                          <Trash2 />
                          删除需求
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>
                <section className="space-y-2">
                  <h3 className="text-sm font-medium">需求说明</h3>
                  <p className="whitespace-pre-wrap break-words text-[15px] leading-7">
                    {selected.description || '尚未填写'}
                  </p>
                </section>
                {selected.scope && (
                  <section className="space-y-2 border-t pt-5">
                    <h3 className="text-sm font-medium">范围</h3>
                    <p className="whitespace-pre-wrap break-words leading-7">
                      {selected.scope}
                    </p>
                  </section>
                )}
                {!!selected.acceptance.length && (
                  <section className="space-y-3 border-t pt-5">
                    <h3 className="text-sm font-medium">验收标准</h3>
                    <ol className="list-decimal space-y-2 pl-5 text-sm leading-6">
                      {selected.acceptance.map((item, index) => (
                        <li
                          key={`${index}-${item}`}
                          className="break-words pl-1"
                        >
                          {item}
                        </li>
                      ))}
                    </ol>
                  </section>
                )}
                {!!selected.pendingItems.length && (
                  <details className="group border-t pt-4">
                    <summary className="w-fit cursor-pointer text-sm font-medium">
                      待确认事项
                    </summary>
                    <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                      {selected.pendingItems.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </article>
            ) : (
              <div className="grid h-full place-items-center text-sm text-muted-foreground">
                暂未提取到需求
              </div>
            )}
          </section>
        </div>
      ) : (
        <div className="grid flex-1 place-items-center border-t p-6 text-center">
          <div className="space-y-4">
            <h2 className="text-base font-medium">暂未提取到需求</h2>
            <p className="text-sm text-muted-foreground">
              可先在 AI 对话中描述需求。
            </p>
            <Button variant="outline" onClick={() => void page.sync()}>
              <RefreshCw className="size-4" />
              刷新
            </Button>
          </div>
        </div>
      )}
      {editor && (
        <RequirementEditor
          key={`${editor.mode}:${editor.requirement?.id || 'new'}`}
          state={editor}
          page={page}
          onClose={() => setEditor(undefined)}
          onSaved={(id) => {
            setSelectedId(id);
            setEditor(undefined);
          }}
        />
      )}
      <ConfirmDialog
        open={Boolean(pendingSelection)}
        title="切换需求"
        description="当前编辑尚未保存，继续会丢失未保存内容。"
        confirmText="放弃并切换"
        onOpenChange={(open) => !open && setPendingSelection(undefined)}
        onConfirm={() => {
          if (pendingSelection) setSelectedId(pendingSelection);
          setPendingSelection(undefined);
        }}
      />
    </div>
  );
}
