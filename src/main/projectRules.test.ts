import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseProjectRecordMarkdown } from '../shared/projectProtocol';
import { installProjectRules } from './projectRules';

const directories: string[] = [];
const taskIdentity = {
  taskVersion: 1,
  contentFingerprint: 'a'.repeat(64),
};

function runScript(
  scriptPath: string,
  cwd: string,
  input: string,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath], {
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(stderr || `Receipt writer exited with ${code}`));
    });
    child.stdin.end(input);
  });
}

async function projectDirectory(): Promise<string> {
  const directory = await mkdtemp(
    path.join(tmpdir(), 'project-task-manager-rules-'),
  );
  directories.push(directory);
  return directory;
}

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) =>
      rm(directory, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 100,
      }),
    ),
  );
});

describe('project rules installation', () => {
  it('preserves existing AGENTS.md and installs one managed block', async () => {
    const directory = await projectDirectory();
    const agentsPath = path.join(directory, 'AGENTS.md');
    await writeFile(agentsPath, '# 我的项目\n\n始终使用中文。\n', 'utf8');
    const first = await installProjectRules(directory, 'project-1', undefined, [
      'Qoder',
    ]);
    const firstContent = await readFile(agentsPath, 'utf8');
    expect(firstContent).toContain('# 我的项目\n\n始终使用中文。');
    expect(
      firstContent.match(/project-task-manager:rules:start/g),
    ).toHaveLength(1);
    expect(first.writerCreated).toBe(true);

    const second = await installProjectRules(
      directory,
      'project-1',
      undefined,
      ['Qoder'],
    );
    expect(second.agentsUpdated).toBe(false);
    expect(second.skillCreated).toBe(false);
    expect(
      (await readFile(agentsPath, 'utf8')).match(
        /project-task-manager:rules:start/g,
      ),
    ).toHaveLength(1);
  });

  it('uses an existing compatible legacy protocol directory', async () => {
    const directory = await projectDirectory();
    await mkdir(path.join(directory, '.codex-task-manager'));
    await installProjectRules(directory, 'project-1', '.codex-task-manager', [
      'Qoder',
    ]);
    const agents = await readFile(path.join(directory, 'AGENTS.md'), 'utf8');
    const skill = await readFile(
      path.join(directory, '.qoder/skills/project-task-manager/SKILL.md'),
      'utf8',
    );
    expect(agents).toContain('`.codex-task-manager/index.json`');
    expect(skill).toContain('`.codex-task-manager/index.json`');
  });

  it('does not overwrite an unrelated existing skill file', async () => {
    const directory = await projectDirectory();
    const skillPath = path.join(
      directory,
      '.qoder/skills/project-task-manager/SKILL.md',
    );
    await mkdir(path.dirname(skillPath), { recursive: true });
    await writeFile(skillPath, '用户自己的 Skill\n', 'utf8');
    const result = await installProjectRules(
      directory,
      'project-1',
      undefined,
      ['Qoder'],
    );
    expect(await readFile(skillPath, 'utf8')).toBe('用户自己的 Skill\n');
    expect(result.warnings.join('\n')).toContain('已保留现有文件');
  });

  it('writes a valid receipt and reuses the same receipt id idempotently', async () => {
    const directory = await projectDirectory();
    const installed = await installProjectRules(directory, 'project-1');
    const input = {
      id: 'receipt-1',
      taskId: 'task-1',
      ...taskIdentity,
      exportBatchId: 'batch-1',
      outcome: '部分完成',
      summary: '已完成接口',
      content: '测试通过；剩余界面开发。',
      sourceTool: 'Codex',
    };
    const first = await runScript(
      installed.writerPath,
      directory,
      JSON.stringify(input),
    );
    const second = await runScript(
      installed.writerPath,
      directory,
      JSON.stringify(input),
    );
    expect(JSON.parse(first.stdout)).toMatchObject({ ok: true, reused: false });
    expect(JSON.parse(second.stdout)).toMatchObject({ ok: true, reused: true });
    const index = JSON.parse(
      await readFile(
        path.join(directory, '.project-task-manager/index.json'),
        'utf8',
      ),
    );
    expect(index.records).toHaveLength(1);
    const markdown = await readFile(
      path.join(directory, '.project-task-manager', index.records[0].fileName),
      'utf8',
    );
    expect(parseProjectRecordMarkdown(markdown).record).toMatchObject({
      id: 'receipt-1',
      projectId: 'project-1',
      kind: 'development-receipt',
      taskId: 'task-1',
      exportBatchId: 'batch-1',
      outcome: '部分完成',
      sourceTool: 'Codex',
    });
  });

  it('serializes concurrent receipt writes without losing index entries', async () => {
    const directory = await projectDirectory();
    const installed = await installProjectRules(directory, 'project-1');
    const makeInput = (id: string) =>
      JSON.stringify({
        id,
        taskId: `task-${id}`,
        ...taskIdentity,
        exportBatchId: 'batch-1',
        outcome: '中断',
        summary: '已做一部分',
        content: '剩余部分需要继续。',
      });
    await Promise.all([
      runScript(installed.writerPath, directory, makeInput('receipt-a')),
      runScript(installed.writerPath, directory, makeInput('receipt-b')),
    ]);
    const index = JSON.parse(
      await readFile(
        path.join(directory, '.project-task-manager/index.json'),
        'utf8',
      ),
    );
    expect(
      index.records.map((entry: { id: string }) => entry.id).sort(),
    ).toEqual(['receipt-a', 'receipt-b']);
  });

  it('rejects invalid receipt input without creating a record', async () => {
    const directory = await projectDirectory();
    const installed = await installProjectRules(directory, 'project-1');
    await expect(
      runScript(
        installed.writerPath,
        directory,
        JSON.stringify({
          taskId: 'task-1',
          ...taskIdentity,
          exportBatchId: 'batch-1',
          outcome: '完成',
          summary: '',
          content: '无',
        }),
      ),
    ).rejects.toThrow();
    const index = JSON.parse(
      await readFile(
        path.join(directory, '.project-task-manager/index.json'),
        'utf8',
      ),
    );
    expect(index.records).toEqual([]);
  });

  it('支持无软件批次的直接交付回执和执行开始结束记录', async () => {
    const directory = await projectDirectory();
    const installed = await installProjectRules(directory, 'project-1');
    const base = { taskId: 'task-1', ...taskIdentity };
    await runScript(
      installed.writerPath,
      directory,
      JSON.stringify({
        id: 'start-1',
        kind: 'execution-record',
        ...base,
        phase: '开始',
        summary: '开始执行',
        content: '先核对同版完成证据。',
      }),
    );
    await runScript(
      installed.writerPath,
      directory,
      JSON.stringify({
        id: 'end-1',
        kind: 'execution-record',
        ...base,
        phase: '结束',
        previousExecutionRecordId: 'start-1',
        outcome: '部分完成',
        summary: '完成一半',
        content: '继续剩余范围。',
      }),
    );
    await runScript(
      installed.writerPath,
      directory,
      JSON.stringify({
        id: 'receipt-direct',
        kind: 'development-receipt',
        ...base,
        deliveryMethod: 'direct-file',
        outcome: '部分完成',
        summary: '直接交付',
        content: '剩余界面未完成。',
      }),
    );
    const index = JSON.parse(
      await readFile(
        path.join(directory, '.project-task-manager/index.json'),
        'utf8',
      ),
    );
    expect(index.records).toHaveLength(3);
    expect(index.records).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'end-1',
          phase: '结束',
          previousExecutionRecordId: 'start-1',
        }),
        expect.objectContaining({
          id: 'receipt-direct',
          contentFingerprint: taskIdentity.contentFingerprint,
        }),
      ]),
    );
    await expect(
      runScript(
        installed.writerPath,
        directory,
        JSON.stringify({
          ...base,
          outcome: '完成',
          summary: '缺少指纹仍不允许',
          content: '无效',
          contentFingerprint: undefined,
        }),
      ),
    ).rejects.toThrow();
    await expect(
      runScript(
        installed.writerPath,
        directory,
        JSON.stringify({
          ...base,
          id: 'missing-phase',
          kind: 'execution-record',
          summary: '缺少阶段',
          content: '无效',
        }),
      ),
    ).rejects.toThrow('phase 无效');
    await expect(
      runScript(
        installed.writerPath,
        directory,
        JSON.stringify({
          ...base,
          id: 'bad-delivery',
          deliveryMethod: 'unknown',
          outcome: '完成',
          summary: '无效交付方式',
          content: '无效',
        }),
      ),
    ).rejects.toThrow('deliveryMethod 无效');
    await expect(
      runScript(
        installed.writerPath,
        directory,
        JSON.stringify({
          ...base,
          id: 'execution-batch',
          kind: 'execution-record',
          phase: '开始',
          exportBatchId: 'batch-1',
          summary: '执行记录不得伪造批次',
          content: '无效',
        }),
      ),
    ).rejects.toThrow('执行记录不能声明软件导出批次');
    await expect(
      runScript(
        installed.writerPath,
        directory,
        JSON.stringify({
          ...base,
          id: 'execution-delivery',
          kind: 'execution-record',
          phase: '开始',
          deliveryMethod: 'direct-file',
          summary: '执行记录不得伪造交付',
          content: '无效',
        }),
      ),
    ).rejects.toThrow('执行记录不能声明交付方式');
    await expect(
      runScript(
        installed.writerPath,
        directory,
        JSON.stringify({
          ...base,
          id: 'execution-receipt-link',
          kind: 'execution-record',
          phase: '结束',
          outcome: '完成',
          executionRecordId: 'receipt-direct',
          summary: '执行记录不得伪造回执关联',
          content: '无效',
        }),
      ),
    ).rejects.toThrow('执行记录不能声明回执关联');
    const unchanged = JSON.parse(
      await readFile(
        path.join(directory, '.project-task-manager/index.json'),
        'utf8',
      ),
    );
    expect(unchanged.records).toHaveLength(3);
  });
});
