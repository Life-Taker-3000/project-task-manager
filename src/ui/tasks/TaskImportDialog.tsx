import { useEffect, useMemo, useState } from 'react';
import { FileUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import {
  makeId,
  normalizeForDuplicate,
  splitTaskMarkdown,
} from '../../shared/core';
import { sourceTools, type SourceTool } from '../../shared/model';
import type { PageProps } from '../App';

interface Props {
  open: boolean;
  conversationId?: string;
  page: PageProps;
  onClose: () => void;
}

export default function TaskImportDialog({
  open,
  conversationId,
  page,
  onClose,
}: Props) {
  const [markdown, setMarkdown] = useState('');
  const [sourceRecordId, setSourceRecordId] = useState('');
  const [targetConversationId, setTargetConversationId] = useState<
    string | undefined
  >(conversationId);
  const [newTitle, setNewTitle] = useState('');
  const [sourceTool, setSourceTool] = useState<SourceTool>('手动导入');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const conversations = page.workspace.conversations.filter(
    (item) => item.projectId === page.projectId,
  );
  const chunks = useMemo(() => splitTaskMarkdown(markdown), [markdown]);

  useEffect(() => {
    if (!open) return;
    setMarkdown('');
    setSourceRecordId(`manual-${makeId('source')}`);
    setTargetConversationId(conversationId);
    setNewTitle('');
    setSourceTool('手动导入');
    setError('');
  }, [open, conversationId]);

  const loadFile = async (): Promise<void> => {
    setError('');
    const result = await window.desktop.chooseMarkdown();
    if (!result.ok) {
      setError(result.error || '文件读取失败');
      return;
    }
    if (result.data) {
      setMarkdown(result.data.content);
      setSourceRecordId(result.data.path);
    }
  };

  const save = async (): Promise<void> => {
    setSaving(true);
    setError('');
    const result = await page.run(() =>
      window.desktop.importTasks(page.workspace.kind, {
        projectId: page.projectId,
        conversationId: targetConversationId,
        conversationTitle: newTitle,
        sourceTool,
        sourceRecordId,
        markdown,
      }),
    );
    setSaving(false);
    if (result) onClose();
  };

  const canSave =
    chunks.length > 0 &&
    Boolean(sourceRecordId.trim()) &&
    Boolean(targetConversationId || newTitle.trim());

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent
        className="flex max-h-[calc(100dvh-32px)] w-[calc(100vw-32px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[720px]"
        showCloseButton={!saving}
      >
        <DialogHeader className="shrink-0 border-b px-6 py-5 pr-12">
          <DialogTitle>导入任务书</DialogTitle>
          <DialogDescription>
            按标题拆分任务，并保留来源记录。
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-1.5 text-sm">
              <span className="font-medium">来源工具</span>
              <Select
                value={sourceTool}
                onValueChange={(value) => setSourceTool(value as SourceTool)}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {sourceTools.map((tool) => (
                    <SelectItem key={tool} value={tool}>
                      {tool}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            <label className="space-y-1.5 text-sm">
              <span className="font-medium">保存到对话</span>
              <Select
                value={targetConversationId || '__new__'}
                onValueChange={(value) =>
                  setTargetConversationId(
                    value === '__new__' ? undefined : value,
                  )
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__new__">新建来源对话</SelectItem>
                  {conversations.map((conversation) => (
                    <SelectItem key={conversation.id} value={conversation.id}>
                      {conversation.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
          </div>

          {!targetConversationId && (
            <label className="space-y-1.5 text-sm">
              <span className="font-medium">新对话标题</span>
              <Input
                value={newTitle}
                onChange={(event) => setNewTitle(event.target.value)}
                placeholder="例如：登录模块讨论"
              />
            </label>
          )}

          <div className="flex items-center justify-between gap-3">
            <span className="text-sm text-muted-foreground">
              支持二级标题或分隔线拆分
            </span>
            <Button variant="outline" size="sm" onClick={() => void loadFile()}>
              <FileUp />
              选择文件
            </Button>
          </div>

          <Textarea
            value={markdown}
            onChange={(event) => setMarkdown(event.target.value)}
            className="min-h-[220px] resize-y font-mono text-sm leading-6"
            placeholder="粘贴 Markdown 任务书"
            aria-label="任务书 Markdown"
          />

          {markdown && chunks.length > 0 && (
            <div className="rounded-lg border bg-muted/30 p-3">
              <div className="mb-2 text-sm font-medium">
                拆分预览 · {chunks.length} 项
              </div>
              <div className="max-h-[160px] space-y-2 overflow-y-auto">
                {chunks.map((chunk, index) => {
                  const duplicate = page.workspace.tasks.find(
                    (task) =>
                      task.projectId === page.projectId &&
                      normalizeForDuplicate(task.body) ===
                        normalizeForDuplicate(chunk.body),
                  );
                  return (
                    <div key={`${index}-${chunk.title}`} className="text-sm">
                      <div className="font-medium">
                        {index + 1}. {chunk.title}
                      </div>
                      <div className="line-clamp-2 break-words text-xs leading-5 text-muted-foreground">
                        {chunk.body}
                      </div>
                      {duplicate && (
                        <div className="text-xs text-destructive">
                          疑似重复：{duplicate.title}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <details className="text-sm">
            <summary className="w-fit cursor-pointer text-muted-foreground">
              来源记录设置
            </summary>
            <label className="mt-3 block space-y-1.5">
              <span className="font-medium">来源记录标识</span>
              <Input
                value={sourceRecordId}
                onChange={(event) => setSourceRecordId(event.target.value)}
              />
            </label>
          </details>

          {error && (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
        </div>

        <DialogFooter className="mx-0 mb-0 shrink-0 rounded-none">
          <Button variant="outline" disabled={saving} onClick={onClose}>
            取消
          </Button>
          <Button disabled={!canSave || saving} onClick={() => void save()}>
            {saving ? '保存中' : `保存 ${chunks.length} 项任务`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
