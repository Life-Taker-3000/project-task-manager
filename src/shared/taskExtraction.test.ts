import { describe, expect, it } from 'vitest';
import { extractFormalTaskSpecs } from './taskExtraction';

describe('正式任务书确定性识别', () => {
  it('普通聊天和仅含关键词的讨论不成为任务', () => {
    expect(extractFormalTaskSpecs('请帮我看看这个项目还有什么问题')).toEqual(
      [],
    );
    expect(
      extractFormalTaskSpecs('我们需要做一个登录功能，还要考虑任务依赖'),
    ).toEqual([]);
  });

  it('纯代码和代码块里的标题不成为任务', () => {
    expect(
      extractFormalTaskSpecs('```tsx\n## 任务 01\nconst value = 1;\n```'),
    ).toEqual([]);
    expect(
      extractFormalTaskSpecs('# 任务\n```ts\nconst value = 1;\n```'),
    ).toEqual([]);
  });

  it('单份任务书保留完整正文、代码块和三级子任务', () => {
    const markdown = [
      '# 登录模块',
      '',
      '## 任务正文',
      '实现登录流程。',
      '',
      '```ts',
      '## 不是任务标题',
      'const token = true;',
      '```',
      '',
      '### 子任务 1：校验输入',
      '保留这一层级。',
      '',
      '## 验收标准',
      '1. 登录成功。',
    ].join('\n');
    const specs = extractFormalTaskSpecs(markdown);
    expect(specs).toHaveLength(1);
    expect(specs[0].title).toBe('登录模块');
    expect(specs[0].body).toBe(markdown);
    expect(specs[0].body).toContain('### 子任务 1：校验输入');
    expect(specs[0].body).toContain('## 不是任务标题');
  });

  it('多个正式任务按真实标题拆分，不按句子或代码块拆分', () => {
    const markdown = [
      '# 项目任务书',
      '',
      '## 任务 01：建立数据模型',
      '创建表。',
      '',
      '### 子任务：字段',
      '保留字段说明。',
      '',
      '## 任务 02：接入页面',
      '创建页面。',
      '',
      '```ts',
      '## 代码里的标题',
      'export const page = true;',
      '```',
    ].join('\n');
    const specs = extractFormalTaskSpecs(markdown);
    expect(specs.map((spec) => spec.title)).toEqual([
      '任务 01：建立数据模型',
      '任务 02：接入页面',
    ]);
    expect(specs[0].body).toContain('### 子任务：字段');
    expect(specs[0].body).not.toContain('创建页面');
    expect(specs[1].body).toContain('## 代码里的标题');
  });

  it('结构化 JSON 任务记录优先并保留验收项', () => {
    const markdown = [
      '这是结构化任务记录：',
      '```json',
      JSON.stringify([
        {
          id: 'login',
          title: '登录任务',
          body: '实现登录。',
          acceptance: ['可以登录', '失败有提示'],
        },
      ]),
      '```',
    ].join('\n');
    expect(extractFormalTaskSpecs(markdown)).toEqual([
      {
        key: 'json-login',
        title: '登录任务',
        body: '实现登录。',
        acceptance: ['可以登录', '失败有提示'],
      },
    ]);
  });

  it('明确的任务书元数据可识别为单任务', () => {
    const markdown = [
      '任务编号：LOGIN-001',
      '任务标题：修复登录',
      '任务正文：保留登录失败原因。',
    ].join('\n');
    expect(extractFormalTaskSpecs(markdown)).toEqual([
      {
        key: 'markdown-0',
        title: '修复登录',
        body: markdown,
        acceptance: [],
      },
    ]);
  });
});
