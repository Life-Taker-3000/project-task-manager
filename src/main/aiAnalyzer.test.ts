import { describe, expect, it } from 'vitest';
import {
  AnalysisCancelledError,
  AnalysisExecutionError,
  analysisInputFingerprint,
  runIncrementalAnalysis,
  validateAnalysisOutput,
  type AnalysisInput,
} from './aiAnalyzer';

const input: AnalysisInput = {
  projectId: 'project-1',
  projectName: '测试项目',
  sourceSignature: 'source-v3',
  sources: [
    {
      ref: { kind: 'conversation', id: 'conversation-1', version: 'v3' },
      title: '需求讨论',
      content: '需要登录和找回密码。',
    },
  ],
  requirements: [
    {
      id: 'requirement-1',
      title: '账号',
      description: '账号功能',
      scope: '登录',
      acceptance: ['登录成功'],
    },
  ],
  modules: [
    {
      id: 'module-1',
      name: '账号',
      aliases: ['登录模块'],
      description: '账号相关',
    },
  ],
  tasks: [
    {
      id: 'task-1',
      title: '登录',
      body: '实现登录',
      acceptance: ['可登录'],
      dependencies: [],
      requirementIds: ['requirement-1'],
      featureModuleIds: ['module-1'],
    },
  ],
};

const validOutput = {
  protocolVersion: 1,
  projectId: 'project-1',
  sourceSignature: 'source-v3',
  items: [
    {
      kind: 'module',
      action: 'alias',
      moduleId: 'module-1',
      name: '账号',
      aliases: ['认证'],
      description: '账号和认证',
      requirementIds: ['requirement-1'],
      confidence: 0.9,
      sourceRefs: [
        { kind: 'conversation', id: 'conversation-1', version: 'v3' },
      ],
    },
  ],
};

describe('incremental AI analyzer', () => {
  it('accepts a valid structured result', () => {
    expect(validateAnalysisOutput(validOutput, input)).toEqual(validOutput);
  });

  it('rejects a result for another project or source version', () => {
    expect(() =>
      validateAnalysisOutput({ ...validOutput, projectId: 'other' }, input),
    ).toThrow(AnalysisExecutionError);
    expect(() =>
      validateAnalysisOutput({ ...validOutput, sourceSignature: 'old' }, input),
    ).toThrow(/版本不匹配/);
  });

  it('rejects fabricated source references', () => {
    const output = structuredClone(validOutput);
    output.items[0].sourceRefs[0].id = 'invented';
    expect(() => validateAnalysisOutput(output, input)).toThrow(/未提供的来源/);
  });

  it('rejects unknown relationship identifiers', () => {
    const output = structuredClone(validOutput);
    output.items[0].requirementIds = ['missing'];
    expect(() => validateAnalysisOutput(output, input)).toThrow(/未知需求关联/);
    output.items[0].requirementIds = ['requirement-1'];
    output.items[0].moduleId = 'missing';
    expect(() => validateAnalysisOutput(output, input)).toThrow(
      /不存在的功能模块/,
    );
  });

  it('rejects executable operations instead of treating model text as commands', () => {
    expect(() =>
      validateAnalysisOutput(
        {
          ...validOutput,
          items: [{ kind: 'command', action: 'execute', command: 'rm -rf .' }],
        },
        input,
      ),
    ).toThrow(AnalysisExecutionError);
  });

  it('changes the fingerprint when relevant code context changes', () => {
    const baseline = analysisInputFingerprint(input);
    expect(analysisInputFingerprint(input)).toBe(baseline);
    expect(
      analysisInputFingerprint({
        ...input,
        sources: [
          {
            ...input.sources[0],
            content: `${input.sources[0].content}\n代码约定已变化`,
          },
        ],
      }),
    ).not.toBe(baseline);
    expect(baseline).toMatch(/^[a-f0-9]{64}$/);
  });

  it('reports a missing CLI without claiming analysis success', async () => {
    await expect(
      runIncrementalAnalysis(input, {
        cwd: process.cwd(),
        executablePath: `${process.cwd()}/missing-qodercli.exe`,
      }),
    ).rejects.toMatchObject({ code: 'not-installed' });
  });

  it('honors cancellation before starting the CLI', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      runIncrementalAnalysis(input, {
        cwd: process.cwd(),
        signal: controller.signal,
      }),
    ).rejects.toBeInstanceOf(AnalysisCancelledError);
  });
});
