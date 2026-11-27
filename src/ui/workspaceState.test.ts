import { describe, expect, it } from 'vitest';
import { emptyWorkspace, type Project } from '../shared/model';
import {
  getActiveProjects,
  getWorkspaceEntryState,
  resolveCurrentProjectId,
} from './workspaceState';

function project(id: string, accessStatus: Project['accessStatus']): Project {
  return {
    id,
    name: id,
    path: `C:\\projects\\${id}`,
    accessStatus,
    source: 'manual',
    createdAt: '2026-11-27T00:00:00.000Z',
    deployment: {
      projectRegistration: '完成',
      rules: '未接入',
      tools: '未接入',
      firstSync: '未同步',
    },
  };
}

describe('workspace entry state', () => {
  it('加载期间不提前进入空状态或错误状态', () => {
    expect(
      getWorkspaceEntryState({ loading: true, workspace: null, loadError: '' }),
    ).toBe('loading');
    expect(
      getWorkspaceEntryState({
        loading: true,
        workspace: emptyWorkspace('real', ''),
        loadError: '',
      }),
    ).toBe('loading');
  });

  it('读取失败显示错误，不显示首次使用引导', () => {
    expect(
      getWorkspaceEntryState({
        loading: false,
        workspace: null,
        loadError: '工作区不可读',
      }),
    ).toBe('error');
  });

  it('真实工作区没有有效项目时进入无项目首页', () => {
    expect(
      getWorkspaceEntryState({
        loading: false,
        workspace: emptyWorkspace('real', ''),
        loadError: '',
      }),
    ).toBe('empty');

    const workspace = emptyWorkspace('real', '');
    workspace.projects = [project('removed', '已移除')];
    expect(
      getWorkspaceEntryState({
        loading: false,
        workspace,
        loadError: '',
      }),
    ).toBe('empty');
  });

  it('有项目但当前选择缺失时恢复第一个有效项目', () => {
    const workspace = emptyWorkspace('real', '');
    workspace.projects = [
      project('removed', '已移除'),
      project('first', '已登记'),
      project('second', '路径失效'),
    ];
    workspace.currentProjectId = 'missing';

    expect(
      getWorkspaceEntryState({ loading: false, workspace, loadError: '' }),
    ).toBe('project');
    expect(resolveCurrentProjectId(workspace)).toBe('first');
    expect(getActiveProjects(workspace).map((item) => item.id)).toEqual([
      'first',
      'second',
    ]);
  });

  it('当前项目有效时保持原选择', () => {
    const workspace = emptyWorkspace('real', '');
    workspace.projects = [
      project('first', '已登记'),
      project('second', '已登记'),
    ];
    workspace.currentProjectId = 'second';

    expect(resolveCurrentProjectId(workspace)).toBe('second');
  });
});
