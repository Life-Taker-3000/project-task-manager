import { describe, expect, it } from 'vitest';
import type { ToolSetupRequest } from './model';
import type { ToolSetupConfirmationRecord } from './projectProtocol';
import { toolSetupInstruction } from './toolSetup';

const request: ToolSetupRequest = {
  requestId: 'setup-request-1',
  projectId: 'project-1',
  tool: 'Codex',
  rulesVersion: 3,
  projectPath: 'C:\\projects\\example',
  projectPathIdentity: 'a'.repeat(64),
  protocolDirectory: '.project-task-manager',
  instruction: '',
};

const record: ToolSetupConfirmationRecord = {
  protocol: 'project-task-manager',
  version: 1,
  id: 'setup-confirmation-1',
  projectId: request.projectId,
  sourceTool: request.tool,
  createdAt: '2026-11-27T00:00:00.000Z',
  contentVersion: 1,
  status: '已提交',
  kind: 'tool-setup-confirmation',
  tool: request.tool,
  requestId: request.requestId,
  rulesVersion: request.rulesVersion,
  projectPathIdentity: request.projectPathIdentity,
  files: [],
  checks: [],
  summary: '待填写实际检查结果',
  content: '待填写实际读取、配置和未验证能力',
};

describe('toolSetupInstruction', () => {
  it('只生成指向项目规则和索引的短协作提示', () => {
    const instruction = toolSetupInstruction(
      request,
      [{ path: 'AGENTS.md', sha256: 'b'.repeat(64) }],
      record,
    );

    expect(instruction.length).toBeLessThan(500);
    expect(instruction).toContain('`AGENTS.md`');
    expect(instruction).toContain('`.project-task-manager/AGENTS.md`');
    expect(instruction).toContain('`.project-task-manager/index.json`');
    expect(instruction).toContain(request.projectId);
    expect(instruction).toContain(request.requestId);
    expect(instruction).toContain(String(request.rulesVersion));
    expect(instruction).toContain('避免重复开发');
    expect(instruction).toContain('复制提示也不代表连接成功');
    expect(instruction).not.toContain('```json');
    expect(instruction).not.toContain('sha256');
    expect(instruction).not.toContain('待填写');
  });
});
