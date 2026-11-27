import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  emptyWorkspace,
  type Project,
  type ProjectToolSetup,
} from '../../shared/model';
import Tools from './Tools';

function renderTools(status: ProjectToolSetup['status']): string {
  const workspace = emptyWorkspace('real', '');
  const project: Project = {
    id: 'project-1',
    name: '示例项目',
    path: 'C:\\projects\\example',
    accessStatus: '已登记',
    source: 'manual',
    createdAt: '2026-11-27T00:00:00.000Z',
    protocolDirectory: '.project-task-manager',
    collaboration: {
      status: '基础准备完成',
      rulesVersion: 3,
      evidence: [],
    },
    toolSetups: [
      {
        tool: 'Codex',
        status,
        rulesVersion: 3,
        evidence: [],
        error:
          status === '待工具确认'
            ? '尚未找到本次接入确认记录'
            : status === '需要修复'
              ? '受管文件已变化'
              : undefined,
        history: { status: '没有历史对话' },
        analysis: { status: '待检查' },
      },
    ],
    deployment: {
      projectRegistration: '完成',
      rules: '已接入',
      tools: '未接入',
      firstSync: '成功',
    },
  };
  workspace.projects = [project];
  workspace.currentProjectId = project.id;
  return renderToStaticMarkup(
    <Tools
      workspace={workspace}
      project={project}
      run={async () => undefined}
      onWorkspace={() => undefined}
    />,
  );
}

describe('Tools', () => {
  it('默认只提供协作提示和统一刷新，诊断默认折叠', () => {
    const markup = renderTools('待工具确认');

    expect(markup).toContain('复制协作提示');
    expect(markup).toContain('刷新');
    expect(markup).toContain('<details');
    expect(markup).toContain('诊断详情</summary>');
    expect(markup).not.toContain('检查设置');
    expect(markup).not.toContain('复制接入指令');
    expect(markup).not.toContain('已连接');
    expect(markup).not.toContain('role="alert"');
    expect(markup).toContain('基础协作文件：');
    expect(markup).toContain('对话读取：');
    expect(markup).toContain('开发回执：');
    expect(markup).toContain('主动分析：');
  });

  it('仅在确认记录需要修复时显示修复操作', () => {
    expect(renderTools('尚未设置')).not.toContain('修复协作文件');
    expect(renderTools('待工具确认')).not.toContain('修复协作文件');
    const markup = renderTools('需要修复');
    expect(markup).toContain('修复协作文件');
    expect(markup).toContain('受管文件已变化');
  });
});
