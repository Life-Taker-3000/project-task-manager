import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Descriptions,
  Drawer,
  Form,
  Input,
  List,
  Select,
  Space,
  Tag,
  Typography,
} from 'antd';
import { defaultMergeDraft, proposalSourceError } from '../../shared/core';
import type { MergeDraft } from '../../shared/model';
import type { PageProps } from '../App';

export default function Approvals({
  workspace,
  projectId,
  focus,
  clearFocus,
  run,
  navigate,
}: PageProps) {
  const [allProjects, setAllProjects] = useState(false);
  const [status, setStatus] = useState<string>();
  const [selectedId, setSelectedId] = useState<string>();
  const [form] = Form.useForm();
  useEffect(() => {
    if (focus?.type === 'proposal') {
      setSelectedId(focus.id);
      setAllProjects(true);
      clearFocus();
    }
  }, [focus, clearFocus]);
  const proposals = useMemo(
    () =>
      workspace.proposals
        .filter(
          (proposal) =>
            (allProjects || proposal.projectId === projectId) &&
            (!status || proposal.status === status),
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [workspace.proposals, projectId, allProjects, status],
  );
  const selected = workspace.proposals.find((item) => item.id === selectedId);
  useEffect(() => {
    if (selected?.mergeDraft) form.setFieldsValue(selected.mergeDraft);
    else form.resetFields();
  }, [selected?.id, selected?.updatedAt, form]);
  const sourceError = selected
    ? proposalSourceError(selected, workspace)
    : null;
  const decide = async (
    action: '通过' | '拒绝' | '暂缓' | '修改后通过' | '重新分析',
  ): Promise<void> => {
    if (!selected) return;
    const draft: MergeDraft | undefined =
      action === '修改后通过' ? form.getFieldsValue() : undefined;
    const result = await run(
      () =>
        window.desktop.decideProposal(workspace.kind, {
          proposalId: selected.id,
          action,
          mergeDraft: draft,
        }),
      action === '通过' || action === '修改后通过'
        ? '审批已生效'
        : `建议已${action}`,
    );
    if (result && (action === '通过' || action === '修改后通过'))
      setSelectedId(undefined);
  };
  return (
    <>
      <Card
        title="常驻判断与审批区"
        extra={
          <Checkbox
            checked={allProjects}
            onChange={(event) => setAllProjects(event.target.checked)}
          >
            查看全部项目
          </Checkbox>
        }
      >
        {allProjects && (
          <Alert
            type="warning"
            showIcon
            message="当前显示全部项目建议；审批时仍按建议所属项目校验，不会跨项目合并。"
            style={{ marginBottom: 12 }}
          />
        )}
        <Space style={{ marginBottom: 12 }}>
          <Select
            placeholder="审批状态"
            allowClear
            value={status}
            onChange={setStatus}
            style={{ width: 160 }}
            options={['待审批', '暂缓', '已通过', '已拒绝', '已过期'].map(
              (value) => ({ value, label: value }),
            )}
          />
          <Typography.Text type="secondary">
            审批前正式记录不变。
          </Typography.Text>
        </Space>
        <List
          dataSource={proposals}
          renderItem={(proposal) => {
            const project = workspace.projects.find(
              (item) => item.id === proposal.projectId,
            );
            return (
              <List.Item
                style={{ cursor: 'pointer' }}
                onClick={() => setSelectedId(proposal.id)}
              >
                <List.Item.Meta
                  title={
                    <Space wrap>
                      {proposal.title}
                      <Tag
                        color={
                          proposal.status === '待审批'
                            ? 'orange'
                            : proposal.status === '已通过'
                              ? 'green'
                              : 'default'
                        }
                      >
                        {proposal.status}
                      </Tag>
                      {proposal.isDemo && <Tag color="purple">演示</Tag>}
                    </Space>
                  }
                  description={
                    <Space wrap>
                      <span>{proposal.type}</span>
                      <span>{project?.name}</span>
                      <span>
                        {new Date(proposal.createdAt).toLocaleString('zh-CN')}
                      </span>
                    </Space>
                  }
                />
              </List.Item>
            );
          }}
        />
        {!proposals.length && (
          <Typography.Paragraph type="secondary">
            当前范围没有建议。
          </Typography.Paragraph>
        )}
      </Card>
      <Card title="操作记录" size="small" style={{ marginTop: 16 }}>
        <List
          size="small"
          dataSource={workspace.operationLogs
            .filter((log) => allProjects || log.projectId === projectId)
            .slice()
            .reverse()
            .slice(0, 30)}
          renderItem={(log) => (
            <List.Item>
              <List.Item.Meta
                title={`${log.type}：${log.summary}`}
                description={new Date(log.createdAt).toLocaleString('zh-CN')}
              />
            </List.Item>
          )}
        />
      </Card>
      <Drawer
        title={selected?.title || '建议详情'}
        open={Boolean(selected)}
        width={760}
        onClose={() => setSelectedId(undefined)}
        footer={
          selected && (
            <Space wrap>
              {['待审批', '暂缓'].includes(selected.status) && (
                <>
                  <Button onClick={() => void decide('暂缓')}>暂缓</Button>
                  <Button danger onClick={() => void decide('拒绝')}>
                    拒绝
                  </Button>
                  {workspace.kind === 'demo' && (
                    <Button onClick={() => void decide('重新分析')}>
                      重新分析（演示）
                    </Button>
                  )}
                  <Button
                    type="primary"
                    disabled={Boolean(sourceError)}
                    onClick={() => void decide('通过')}
                  >
                    通过并生效
                  </Button>
                </>
              )}
              {selected.status === '已通过' && (
                <Button
                  danger
                  onClick={() =>
                    run(
                      () =>
                        window.desktop.undoApproval(
                          workspace.kind,
                          selected.id,
                        ),
                      '审批已撤销',
                    )
                  }
                >
                  撤销应用
                </Button>
              )}
            </Space>
          )
        }
      >
        {selected && (
          <Space direction="vertical" size="large" style={{ width: '100%' }}>
            <Space wrap>
              <Tag>{selected.type}</Tag>
              <Tag color={selected.status === '待审批' ? 'orange' : 'default'}>
                {selected.status}
              </Tag>
              {selected.isDemo && <Tag color="purple">演示建议</Tag>}
            </Space>
            {sourceError && (
              <Alert
                type="error"
                showIcon
                message="当前不能应用"
                description={sourceError}
              />
            )}
            <Descriptions size="small" column={1} bordered>
              <Descriptions.Item label="所属项目">
                {
                  workspace.projects.find(
                    (item) => item.id === selected.projectId,
                  )?.name
                }
              </Descriptions.Item>
              <Descriptions.Item label="理由">
                {selected.reason}
              </Descriptions.Item>
              <Descriptions.Item label="证据">
                {selected.evidence.join('；') || '无'}
              </Descriptions.Item>
              <Descriptions.Item label="影响">
                {selected.impact}
              </Descriptions.Item>
              <Descriptions.Item label="变更差异">
                {selected.diff}
              </Descriptions.Item>
              <Descriptions.Item label="来源版本">
                {selected.sourceTaskIds
                  .map(
                    (id) =>
                      `${workspace.tasks.find((task) => task.id === id)?.title || id}：v${selected.sourceVersions[id]}`,
                  )
                  .join('；') || '无任务来源'}
              </Descriptions.Item>
            </Descriptions>
            <Card size="small" title="来源任务">
              {selected.sourceTaskIds.map((id) => {
                const task = workspace.tasks.find((item) => item.id === id);
                return task ? (
                  <div key={id}>
                    <Button
                      type="link"
                      onClick={() => navigate('tasks', { type: 'task', id })}
                    >
                      {task.title}
                    </Button>
                    <Typography.Text type="secondary">
                      {' '}
                      当前 v{task.versions.at(-1)?.version} · {task.status}
                    </Typography.Text>
                  </div>
                ) : (
                  <Alert
                    key={id}
                    type="warning"
                    message={`来源任务 ${id} 不存在`}
                  />
                );
              })}
            </Card>
            {selected.type === '合并' &&
              ['待审批', '暂缓', '已通过'].includes(selected.status) && (
                <Card size="small" title="可编辑合并草案">
                  {!selected.mergeDraft && (
                    <Button
                      onClick={() =>
                        form.setFieldsValue(
                          defaultMergeDraft(
                            workspace.tasks.filter((task) =>
                              selected.sourceTaskIds.includes(task.id),
                            ),
                          ),
                        )
                      }
                    >
                      载入默认草案
                    </Button>
                  )}
                  <Form
                    form={form}
                    layout="vertical"
                    disabled={selected.status === '已通过'}
                  >
                    <Form.Item
                      name="title"
                      label="新任务标题"
                      rules={[{ required: true }]}
                    >
                      <Input />
                    </Form.Item>
                    <Form.Item
                      name="body"
                      label="新任务正文"
                      rules={[{ required: true }]}
                    >
                      <Input.TextArea rows={7} />
                    </Form.Item>
                    <Form.Item name="acceptance" label="保留全部独有验收">
                      <Select mode="tags" />
                    </Form.Item>
                    <Form.Item name="dependencies" label="前置依赖">
                      <Select
                        mode="multiple"
                        options={workspace.tasks
                          .filter(
                            (task) =>
                              task.projectId === selected.projectId &&
                              !selected.sourceTaskIds.includes(task.id),
                          )
                          .map((task) => ({
                            value: task.id,
                            label: task.title,
                          }))}
                      />
                    </Form.Item>
                    <Form.Item name="featureModuleIds" label="功能模块">
                      <Select
                        mode="multiple"
                        options={workspace.featureModules
                          .filter(
                            (module) => module.projectId === selected.projectId,
                          )
                          .map((module) => ({
                            value: module.id,
                            label: module.name,
                          }))}
                      />
                    </Form.Item>
                  </Form>
                  {['待审批', '暂缓'].includes(selected.status) && (
                    <Button
                      disabled={Boolean(sourceError)}
                      onClick={() => void decide('修改后通过')}
                    >
                      保存草案并通过
                    </Button>
                  )}
                </Card>
              )}
          </Space>
        )}
      </Drawer>
    </>
  );
}
