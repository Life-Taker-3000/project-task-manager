import type { LegacyPreview } from './model';

export function projectSetupSummary(
  preview: Pick<LegacyPreview, 'boardStatus' | 'counts'>,
) {
  const { boardStatus, counts } = preview;
  if (['corrupted', 'unreadable', 'unsupported'].includes(boardStatus)) {
    return {
      kind: 'import-issue',
      title: '可以添加项目，旧任务暂时无法导入',
      description: '可先添加，稍后在项目设置中重新导入。原记录不会被修改。',
      canImport: false,
    } as const;
  }
  if (counts.tasks || counts.groups) {
    return {
      kind: counts.unmappable || counts.conflict ? 'import-issue' : 'history',
      title: counts.tasks
        ? `发现 ${counts.tasks} 条旧任务`
        : `发现 ${counts.groups} 个历史对话`,
      description:
        counts.unmappable || counts.conflict
          ? '可导入已识别的内容，其他记录保留在原处，稍后可重试。'
          : '可以一起带入这个项目，也可以稍后导入。',
      canImport: true,
    } as const;
  }
  if (counts.unmappable) {
    return {
      kind: 'import-issue',
      title: '可以添加项目，部分旧记录暂时无法导入',
      description: '原记录仍保留，稍后可在项目设置中重试。',
      canImport: false,
    } as const;
  }
  return {
    kind: 'new',
    title: '可以添加项目',
    description: '未发现旧任务记录，无需创建额外文件。',
    canImport: false,
  } as const;
}
