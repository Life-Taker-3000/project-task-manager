import { describe, expect, it } from 'vitest';
import { createDemoWorkspace } from '../main/demo';
import { taskDisplayTitle } from './taskPresentation';

function fixture() {
  const task = structuredClone(createDemoWorkspace('C:\\Downloads').tasks[0]);
  return task;
}

describe('任务列表短标题', () => {
  it('标题等于整段正文时使用首个有效句子并按标点截断', () => {
    const task = fixture();
    task.body = `# 任务书\n\n请先完成项目登记，再处理来源对话识别。${'后续说明'.repeat(30)}`;
    task.title = task.body;
    const original = task.body;
    expect(taskDisplayTitle(task)).toBe(
      '请先完成项目登记，再处理来源对话识别。',
    );
    expect(Array.from(taskDisplayTitle(task)).length).toBeLessThanOrEqual(48);
    expect(task.body).toBe(original);
  });

  it('明确短标题保留原意并清理展示用 Markdown 包装', () => {
    const task = fixture();
    task.title = '**接入** [真实对话名称](https://example.com)';
    task.body = '完整正文';
    expect(taskDisplayTitle(task)).toBe('接入 真实对话名称');
  });

  it('代码块和空行不抢占正文摘要', () => {
    const task = fixture();
    task.title = task.body =
      '```ts\nconst title = "代码标题";\n```\n\n实现来源识别。';
    expect(taskDisplayTitle(task)).toBe('实现来源识别。');
  });

  it('超长无标点标题最多显示 48 个可见字符', () => {
    const task = fixture();
    task.title = '任'.repeat(60);
    task.body = '正文';
    expect(Array.from(taskDisplayTitle(task))).toHaveLength(48);
    expect(taskDisplayTitle(task).endsWith('…')).toBe(true);
  });
});
