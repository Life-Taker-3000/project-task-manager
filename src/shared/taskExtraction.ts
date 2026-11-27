import { markdownHeadings, splitTaskMarkdown } from './core';

export interface ExtractedTaskSpec {
  key: string;
  title: string;
  body: string;
  acceptance: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function textValue(
  record: Record<string, unknown>,
  keys: string[],
): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

function jsonSpecs(markdown: string): ExtractedTaskSpec[] {
  const specs: ExtractedTaskSpec[] = [];
  for (const match of markdown.matchAll(/```json\s*([\s\S]*?)```/gi)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(match[1]);
    } catch {
      continue;
    }
    const records = Array.isArray(parsed)
      ? parsed
      : isRecord(parsed) && Array.isArray(parsed.tasks)
        ? parsed.tasks
        : [parsed];
    records.forEach((value, index) => {
      if (!isRecord(value)) return;
      const title = textValue(value, ['title', 'name']);
      const body = textValue(value, ['body', 'content', 'description']);
      if (!title || !body) return;
      const acceptance = Array.isArray(value.acceptance)
        ? value.acceptance.filter(
            (item): item is string =>
              typeof item === 'string' && Boolean(item.trim()),
          )
        : [];
      specs.push({
        key: `json-${textValue(value, ['id', 'taskId']) || index}`,
        title: title.slice(0, 200),
        body,
        acceptance,
      });
    });
  }
  return specs;
}

const internalHeadings = new Set([
  '任务正文',
  '任务内容',
  '验收标准',
  '验收证据',
  '前置依赖',
  '关联需求',
  '关联功能模块',
  '技术要求',
  '交付要求',
]);

function isTaskHeading(title: string): boolean {
  return (
    /^(?:任务|子任务)\s*(?:\d+|[：:-]|$)/i.test(title) ||
    /^T\d+\b/i.test(title) ||
    /^Task\s*\d+\b/i.test(title)
  );
}

function hasTaskStructure(markdown: string): boolean {
  return (
    /(?:任务编号|任务\s*ID|taskId|exportBatchId)\s*[:：]/i.test(markdown) ||
    markdownHeadings(markdown).some(
      (heading) => heading.level === 2 && internalHeadings.has(heading.title),
    )
  );
}

function withoutCodeFences(markdown: string): string {
  return markdown.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, '');
}

function hasSubstantiveContent(markdown: string): boolean {
  const prose = withoutCodeFences(markdown)
    .replace(/^#{1,6}\s+.*$/gm, '')
    .replace(/<[^>]+>/g, '')
    .replace(/[*_`>\-\s]/g, '');
  return Boolean(prose);
}

function makeSpec(key: string, title: string, body: string): ExtractedTaskSpec {
  return {
    key,
    title: title.trim().slice(0, 200) || '未命名任务',
    body: body.trim(),
    acceptance: [],
  };
}

function headingSpecs(markdown: string): ExtractedTaskSpec[] {
  const headings = markdownHeadings(markdown);
  const topLevel = headings.filter((heading) => heading.level === 1);
  if (topLevel.length > 1) {
    const specs = topLevel.flatMap((heading, index) => {
      const end = topLevel[index + 1]?.index ?? markdown.length;
      const body = markdown.slice(heading.index, end).trim();
      const explicit =
        isTaskHeading(heading.title) ||
        markdownHeadings(body).some(
          (child) => child.level === 2 && internalHeadings.has(child.title),
        );
      return explicit && hasSubstantiveContent(body)
        ? [makeSpec(`markdown-${index}`, heading.title, body)]
        : [];
    });
    if (specs.length > 1) return specs;
  }
  if (topLevel.length === 1) {
    const heading = topLevel[0];
    if (isTaskHeading(heading.title) || hasTaskStructure(markdown)) {
      return hasSubstantiveContent(markdown)
        ? [makeSpec('markdown-0', heading.title, markdown)]
        : [];
    }
  }

  const taskHeadings = headings.filter(
    (heading) => heading.level === 2 && isTaskHeading(heading.title),
  );
  if (taskHeadings.length) {
    return taskHeadings.flatMap((heading, index) => {
      const end = taskHeadings[index + 1]?.index ?? markdown.length;
      const body = markdown.slice(heading.index, end).trim();
      return hasSubstantiveContent(body)
        ? [makeSpec(`markdown-${index}`, heading.title, body)]
        : [];
    });
  }

  const labeledTask = markdown.match(
    /^(?:#{1,6}\s*)?(?:任务|子任务)\s*\d+\s*[:：]\s*(.+)$/im,
  );
  if (labeledTask && hasSubstantiveContent(markdown))
    return [makeSpec('markdown-0', labeledTask[1], markdown)];

  if (hasTaskStructure(markdown) && hasSubstantiveContent(markdown)) {
    const title =
      markdown.match(/^(?:任务标题|标题)\s*[:：]\s*(.+)$/im)?.[1] ||
      headings[0]?.title ||
      '结构化任务';
    return [makeSpec('markdown-0', title, markdown)];
  }
  return [];
}

function separatedSpecs(markdown: string): ExtractedTaskSpec[] {
  const parts = markdown
    .split(/^\s*(?:---|===)\s*$/gm)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 2) return [];
  const specs = parts.flatMap((part, index) => {
    const headings = markdownHeadings(part);
    const title = headings[0]?.title;
    if (!title || (!isTaskHeading(title) && !hasTaskStructure(part))) return [];
    return hasSubstantiveContent(part)
      ? [makeSpec(`markdown-${index}`, title, part)]
      : [];
  });
  return specs.length === parts.length ? specs : [];
}

export function extractFormalTaskSpecs(markdown: string): ExtractedTaskSpec[] {
  const text = markdown.replace(/\r\n/g, '\n').trim();
  if (!text) return [];
  const structured = jsonSpecs(text);
  if (structured.length) return structured;
  const headings = headingSpecs(text);
  if (headings.length) return headings;
  const separated = separatedSpecs(text);
  if (separated.length) return separated;
  const legacy = splitTaskMarkdown(text);
  if (legacy.length > 1 && legacy.every((item) => isTaskHeading(item.title)))
    return legacy.map((item, index) =>
      makeSpec(
        `markdown-${index}`,
        item.title,
        `## ${item.title}\n${item.body}`,
      ),
    );
  return [];
}
