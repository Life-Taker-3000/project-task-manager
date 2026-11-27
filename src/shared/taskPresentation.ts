import type { Task } from './model';

function inlineText(value: string): string {
  return value
    .replace(/!\[[^\]]*]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/^\s*(?:#{1,6}|>|[-*+]|\d+[.)])\s+/g, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function truncateTitle(value: string): string {
  const characters = Array.from(value);
  if (characters.length <= 48) return value;
  const prefix = characters.slice(0, 47).join('');
  const punctuation = [...prefix.matchAll(/[。！？；!?;]/g)].at(-1);
  if (punctuation && (punctuation.index ?? 0) >= 12) {
    return prefix.slice(0, (punctuation.index ?? 0) + 1);
  }
  return `${prefix.replace(/[\s，,、；;：:]+$/u, '')}…`;
}

function bodySummary(body: string): string {
  let inFence = false;
  for (const line of body.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (/^(?:`{3,}|~{3,})/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence || !trimmed) continue;
    if (/^#{1,6}\s+/.test(trimmed)) continue;
    if (
      /^(?:[-*+]\s+)?(?:\*\*)?(?:任务编号|任务 ID|taskId|exportBatchId)(?:\*\*)?\s*[:：]/i.test(
        trimmed,
      )
    )
      continue;
    const text = inlineText(trimmed);
    if (!text || /^(?:file:\/\/\/)?[a-z]:[\\/]/i.test(text)) continue;
    if (/^<[^>]+>$/.test(text)) continue;
    return text;
  }
  return '';
}

export function taskDisplayTitle(task: Task): string {
  const title = inlineText(task.title);
  const body = inlineText(task.body);
  const genericTitle = /^(?:未命名任务|任务书?|任务\s*\d+)$/i.test(title);
  if (title && title !== body && !genericTitle) return truncateTitle(title);
  return truncateTitle(bodySummary(task.body) || title || '未命名任务');
}
