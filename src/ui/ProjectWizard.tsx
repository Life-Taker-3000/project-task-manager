import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, FolderOpen, LoaderCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { projectSetupSummary } from '../shared/projectSetup';
import {
  aiTools,
  type AiTool,
  type LegacyPreview,
  type Project,
  type ProjectIdentityInspection,
  type Workspace,
  type WorkspaceKind,
} from '../shared/model';

interface Props {
  open: boolean;
  onClose: () => void;
  onDone: () => void;
  onWorkspaceChange: (workspace: Workspace) => void;
  onDirectoryPickerChange?: (open: boolean) => void;
  kind: WorkspaceKind;
}

const readLabels: Record<LegacyPreview['boardStatus'], string> = {
  missing: '没有旧记录',
  'no-tasks': '没有旧任务',
  unsupported: '旧记录格式暂不支持',
  corrupted: '旧记录内容损坏',
  unreadable: '暂时无法读取旧记录',
  parsed: '已读取旧记录',
};

export default function ProjectWizard({
  open,
  onClose,
  onDone,
  onWorkspaceChange,
  onDirectoryPickerChange,
  kind,
}: Props) {
  const [step, setStep] = useState(0);
  const [directory, setDirectory] = useState('');
  const [name, setName] = useState('');
  const [importLegacy, setImportLegacy] = useState(false);
  const [tools, setTools] = useState<AiTool[]>([]);
  const [preview, setPreview] = useState<LegacyPreview | null>(null);
  const [identity, setIdentity] = useState<ProjectIdentityInspection>();
  const [identityChoice, setIdentityChoice] = useState<'move' | 'copy'>();
  const [resultCopy, setResultCopy] = useState('');
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [created, setCreated] = useState<Project | null>(null);
  const [setupError, setSetupError] = useState<string>();
  const [error, setError] = useState('');
  const checkVersion = useRef(0);

  useEffect(() => {
    checkVersion.current += 1;
    if (open) {
      setStep(0);
      setDirectory('');
      setName('');
      setPreview(null);
      setIdentity(undefined);
      setIdentityChoice(undefined);
      setResultCopy('');
      setCreated(null);
      setImportLegacy(false);
      setTools([]);
      setSetupError(undefined);
      setChecking(false);
      setError('');
    }
  }, [open]);

  const close = (): void => {
    if (saving) return;
    checkVersion.current += 1;
    onClose();
  };

  const choose = async (): Promise<void> => {
    setError('');
    onDirectoryPickerChange?.(true);
    try {
      const result = await window.desktop.chooseDirectory();
      if (!result.ok) {
        setError(result.error || '无法选择文件夹，请重试。');
        return;
      }
      if (!result.data) return;
      setDirectory(result.data.path);
      setName(
        result.data.path.split(/[\\/]/).filter(Boolean).at(-1) || '新项目',
      );
      setPreview(null);
      setIdentity(undefined);
      setIdentityChoice(undefined);
    } finally {
      onDirectoryPickerChange?.(false);
    }
  };

  const check = async (): Promise<void> => {
    if (!directory) return;
    const version = ++checkVersion.current;
    setChecking(true);
    setError('');
    try {
      const inspected = await window.desktop.inspectProjectIdentity(
        kind,
        directory,
      );
      if (version !== checkVersion.current) return;
      if (!inspected.ok || !inspected.data)
        throw new Error(inspected.error || '暂时无法检查，请重试。');
      const nextIdentity = inspected.data;
      setIdentity(nextIdentity);
      if (
        nextIdentity.project &&
        ['same-path', 'identity-elsewhere', 'conflict'].includes(
          nextIdentity.relation,
        )
      )
        setName(nextIdentity.project.name);
      if (
        nextIdentity.accessible &&
        ['new', 'removed', 'protocol-only'].includes(nextIdentity.relation)
      ) {
        const legacy = await window.desktop.previewLegacy(directory);
        if (version !== checkVersion.current) return;
        if (!legacy.ok || !legacy.data)
          throw new Error(legacy.error || '暂时无法检查旧记录，请重试。');
        setPreview(legacy.data);
      } else {
        setPreview(null);
      }
      setImportLegacy(false);
      setStep(1);
    } catch (caught) {
      if (version === checkVersion.current)
        setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      if (version === checkVersion.current) setChecking(false);
    }
  };

  const confirm = async (): Promise<void> => {
    if (!identity || saving) return;
    setSaving(true);
    setError('');
    try {
      if (identity.relation === 'identity-elsewhere') {
        if (!identityChoice || !identity.project)
          throw new Error('请选择这是原项目的新位置还是独立副本');
        const result = await window.desktop.resolveProjectIdentity(kind, {
          name: name.trim(),
          path: directory,
          projectId: identity.project.id,
          choice: identityChoice,
          tools,
        });
        if (!result.ok || !result.data)
          throw new Error(result.error || '处理失败，请重试。');
        setCreated(result.data.project);
        setSetupError(result.data.setupError);
        setResultCopy(result.data.message);
        setStep(2);
        onWorkspaceChange(result.data.workspace);
        onDone();
        return;
      }
      const result = await window.desktop.addProject(kind, {
        name: name.trim(),
        path: directory,
        importLegacy:
          Boolean(preview) &&
          importLegacy &&
          projectSetupSummary(preview!).canImport,
        tools,
      });
      if (!result.ok || !result.data)
        throw new Error(result.error || '添加失败，请重试。');
      const data = result.data;
      setCreated(data.project);
      setSetupError(data.setupError);
      setResultCopy(data.message);
      setStep(2);
      onWorkspaceChange(data.workspace);
      onDone();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSaving(false);
    }
  };

  const openExisting = async (): Promise<void> => {
    if (!identity?.project) return;
    const result = await window.desktop.selectProject(
      kind,
      identity.project.id,
    );
    if (!result.ok || !result.data) {
      setError(result.error || '暂时无法打开项目');
      return;
    }
    onWorkspaceChange(result.data);
    onDone();
    close();
  };

  const summary = preview ? projectSetupSummary(preview) : undefined;
  const result = created?.legacyInstallation?.importResult;
  const importedSummary =
    result && (result.importedTasks > 0 || result.importedGroups > 0)
      ? `已导入 ${result.importedTasks} 项旧任务、${result.importedGroups} 个对话`
      : '';
  const deploymentIssue =
    Boolean(setupError) || created?.collaboration?.status === '需要修复';
  const resultMessage = deploymentIssue
    ? `${resultCopy || '项目已添加。'}协作规则未部署完成，部分自动协作能力暂不可用；可进入项目后在“工具与分析”重试。`
    : resultCopy ||
      (result && (result.conflicts.length > 0 || result.unmappableCount > 0)
        ? '项目已添加，部分旧记录尚未导入；可进入项目后在项目设置中重试。'
        : created?.collaboration?.status === '基础准备完成'
          ? `协作文件已准备。${importedSummary}`
          : importedSummary);

  const identityBlocked = Boolean(
    identity && ['conflict', 'unreadable'].includes(identity.relation),
  );
  const primaryLabel =
    identity?.relation === 'same-path'
      ? '打开项目'
      : identity?.relation === 'removed'
        ? '恢复项目'
        : identity?.relation === 'protocol-only'
          ? '接回项目'
          : identity?.relation === 'identity-elsewhere'
            ? identityChoice === 'copy'
              ? '创建独立副本'
              : '更新项目位置'
            : '添加项目';

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent
        className="flex max-h-[calc(100dvh-32px)] w-[calc(100vw-32px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[600px]"
        showCloseButton={!saving}
      >
        <DialogHeader className="shrink-0 border-b p-5 pr-12">
          <DialogTitle>{step === 2 ? '完成' : '添加项目'}</DialogTitle>
          <DialogDescription className="sr-only">
            选择项目文件夹，确认后添加；有旧任务时可一并导入。
          </DialogDescription>
          {step < 2 && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span className={step === 0 ? 'font-medium text-foreground' : ''}>
                1 选择项目
              </span>
              <span aria-hidden>／</span>
              <span className={step === 1 ? 'font-medium text-foreground' : ''}>
                2 确认添加
              </span>
            </div>
          )}
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-5">
          {step === 0 && (
            <>
              <div className="space-y-2">
                <label
                  className="text-sm font-medium"
                  htmlFor="project-directory"
                >
                  项目文件夹
                </label>
                <div className="flex gap-2">
                  <Input
                    id="project-directory"
                    value={directory}
                    readOnly
                    placeholder="选择你的项目文件夹"
                    title={directory}
                  />
                  <Button
                    variant="outline"
                    disabled={checking}
                    data-tour-target="project-directory"
                    onClick={() => void choose()}
                  >
                    <FolderOpen />
                    选择
                  </Button>
                </div>
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium" htmlFor="project-name">
                  项目名称
                </label>
                <Input
                  id="project-name"
                  value={name}
                  disabled={
                    checking ||
                    Boolean(
                      identity &&
                      ['same-path', 'identity-elsewhere', 'conflict'].includes(
                        identity.relation,
                      ),
                    )
                  }
                  onChange={(event) => setName(event.target.value)}
                  maxLength={100}
                />
              </div>
            </>
          )}
          {step === 1 && identity && (
            <>
              <div
                className={`flex items-start gap-3 rounded-lg p-4 ${['conflict', 'unreadable'].includes(identity.relation) ? 'bg-amber-50 text-amber-900' : 'bg-accent text-accent-foreground'}`}
              >
                {['conflict', 'unreadable'].includes(identity.relation) ? (
                  <AlertCircle className="mt-0.5 size-5 shrink-0" />
                ) : (
                  <Check className="mt-0.5 size-5 shrink-0" />
                )}
                <div className="space-y-1">
                  <h3 className="text-sm font-medium">
                    {identity.relation === 'same-path'
                      ? '这个项目已添加'
                      : identity.relation === 'removed'
                        ? '可以恢复原项目'
                        : identity.relation === 'protocol-only'
                          ? '可以接回原项目'
                          : identity.relation === 'identity-elsewhere'
                            ? '需要确认项目位置'
                            : identity.relation === 'conflict'
                              ? '项目关联信息不一致'
                              : '目录暂时不可访问'}
                  </h3>
                  <p className="text-sm leading-6">{identity.message}</p>
                </div>
              </div>
              <div className="space-y-1">
                <p className="break-words text-base font-medium">{name}</p>
                <p className="break-all text-xs leading-5 text-muted-foreground">
                  {directory}
                </p>
              </div>
              {identity.relation === 'identity-elsewhere' && (
                <div className="space-y-3">
                  <h3 className="text-sm font-medium">
                    这是原项目的新位置，还是一个独立的新项目？
                  </h3>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Button
                      variant={
                        identityChoice === 'move' ? 'default' : 'outline'
                      }
                      className="h-auto justify-start px-3 py-3 text-left"
                      onClick={() => setIdentityChoice('move')}
                    >
                      原项目的新位置
                    </Button>
                    <Button
                      variant={
                        identityChoice === 'copy' ? 'default' : 'outline'
                      }
                      className="h-auto justify-start px-3 py-2 text-left"
                      onClick={() => setIdentityChoice('copy')}
                    >
                      独立的新项目
                    </Button>
                  </div>
                  <p className="text-xs leading-5 text-muted-foreground">
                    {identityChoice === 'copy'
                      ? '副本使用新身份和新的记录起点，不继承原项目任务与完成回执。'
                      : '沿用原项目和任务身份，保留历史记录与交付快照。'}
                  </p>
                </div>
              )}
              {['conflict', 'unreadable', 'identity-elsewhere'].includes(
                identity.relation,
              ) && (
                <details className="rounded-lg border px-3 py-2 text-xs text-muted-foreground">
                  <summary className="cursor-pointer py-1">
                    检查项目关联
                  </summary>
                  <div className="space-y-2 pt-3 leading-6">
                    <p className="break-all">
                      当前目录：{identity.resolvedPath}
                    </p>
                    {identity.realPath && (
                      <p className="break-all">实际目录：{identity.realPath}</p>
                    )}
                    {identity.project && (
                      <p className="break-all">
                        软件登记：{identity.project.id} ·{' '}
                        {identity.project.path}
                      </p>
                    )}
                    {identity.protocols.map((source) => (
                      <p key={source.indexPath} className="break-all">
                        {source.directoryName}：
                        {source.status === 'valid'
                          ? source.projectId
                          : source.message || source.status}
                      </p>
                    ))}
                  </div>
                </details>
              )}
              {preview && summary && (
                <>
                  <div
                    className={`flex items-start gap-3 rounded-lg p-4 ${summary.kind === 'import-issue' ? 'bg-amber-50 text-amber-900' : 'bg-accent text-accent-foreground'}`}
                  >
                    {summary.kind === 'import-issue' ? (
                      <AlertCircle className="mt-0.5 size-5 shrink-0" />
                    ) : (
                      <Check className="mt-0.5 size-5 shrink-0" />
                    )}
                    <div className="space-y-1">
                      <h3 className="text-sm font-medium">{summary.title}</h3>
                      <p className="text-sm leading-6">{summary.description}</p>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <p className="break-words text-base font-medium">{name}</p>
                    <p className="break-all text-xs leading-5 text-muted-foreground">
                      {directory}
                    </p>
                  </div>
                  {summary.canImport && (
                    <div className="space-y-2">
                      <label className="flex cursor-pointer items-center gap-2 text-sm">
                        <Checkbox
                          checked={importLegacy}
                          onCheckedChange={(checked) =>
                            setImportLegacy(checked === true)
                          }
                        />
                        导入旧任务和对话
                      </label>
                      <p className="text-xs leading-5 text-muted-foreground">
                        接入前的任务仅保留为历史，不计入待开发、进度或默认导出。
                      </p>
                    </div>
                  )}
                  <div className="space-y-3">
                    <div>
                      <h3 className="text-sm font-medium">常用 AI 工具</h3>
                      <p className="mt-1 text-xs text-muted-foreground">
                        可多选；添加后自动部署所选工具的项目规则。
                      </p>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {aiTools.map((tool) => (
                        <label
                          key={tool}
                          className="flex cursor-pointer items-center gap-2 rounded-lg border p-3 text-sm"
                        >
                          <Checkbox
                            checked={tools.includes(tool)}
                            onCheckedChange={(checked) =>
                              setTools((current) =>
                                checked === true
                                  ? [...current, tool]
                                  : current.filter((item) => item !== tool),
                              )
                            }
                          />
                          {tool}
                        </label>
                      ))}
                    </div>
                  </div>
                  {(preview.counts.unmappable > 0 ||
                    preview.counts.conflict > 0) && (
                    <p className="text-sm text-amber-800">
                      {preview.counts.unmappable + preview.counts.conflict}{' '}
                      条旧记录暂时无法导入，原记录仍保留。
                    </p>
                  )}
                  {preview.boardStatus !== 'missing' && (
                    <details className="rounded-lg border px-3 py-2 text-xs text-muted-foreground">
                      <summary className="cursor-pointer py-1">
                        查看检查详情
                      </summary>
                      <div className="space-y-3 pt-3 leading-6">
                        <p>{readLabels[preview.boardStatus]}</p>
                        {preview.groups.length > 0 && (
                          <ul>
                            {preview.groups.map((group) => (
                              <li
                                key={group.id}
                                className="flex justify-between gap-4"
                              >
                                <span className="break-words">
                                  {group.name}
                                </span>
                                <span className="shrink-0">
                                  {group.tasks.length} 项任务
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                        {preview.counts.tasks > 0 && (
                          <p>
                            旧复制标记：{preview.preservation.copiedState}
                            ；创建时间：{preview.preservation.creationTime}
                            ；原编号：{preview.preservation.displayNumber}
                            ；任务内容：{preview.preservation.body}。
                          </p>
                        )}
                        {preview.warnings.length > 0 && (
                          <ul className="space-y-1 break-words">
                            {preview.warnings.map((warning, index) => (
                              <li key={index}>{warning}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </details>
                  )}
                </>
              )}
            </>
          )}
          {step === 2 && (
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                {deploymentIssue ? (
                  <AlertCircle className="size-5 shrink-0 text-amber-700" />
                ) : (
                  <Check className="size-5 shrink-0 text-primary" />
                )}
                <p className="break-words font-medium">
                  {created?.name || name}
                </p>
              </div>
              <p className="break-words text-sm text-muted-foreground">
                {resultMessage}
              </p>
            </div>
          )}
          {error && (
            <p role="alert" className="break-words text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center justify-between gap-3 border-t bg-muted/30 p-4">
          {step === 2 ? (
            <Button className="ml-auto" onClick={close}>
              进入项目
            </Button>
          ) : (
            <>
              <Button
                variant="ghost"
                disabled={saving || checking}
                onClick={() => {
                  if (step === 1) {
                    setStep(0);
                    setError('');
                  } else close();
                }}
              >
                {step === 1 ? '上一步' : '取消'}
              </Button>
              <Button
                disabled={
                  checking ||
                  saving ||
                  !directory ||
                  (!identityBlocked &&
                    (!name.trim() ||
                      (identity?.relation === 'identity-elsewhere' &&
                        !identityChoice)))
                }
                onClick={() => {
                  if (step === 0) void check();
                  else if (identityBlocked) {
                    if (identity?.project) void openExisting();
                    else setStep(0);
                  } else void confirm();
                }}
              >
                {(checking || saving) && (
                  <LoaderCircle className="size-4 animate-spin" />
                )}
                {checking
                  ? '检查中'
                  : saving
                    ? '处理中'
                    : step === 0
                      ? '下一步'
                      : identityBlocked
                        ? identity?.project
                          ? '查看现有项目'
                          : '重新选择'
                        : primaryLabel}
              </Button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
