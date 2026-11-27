import { useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  Descriptions,
  Empty,
  Modal,
  Row,
  Space,
  Statistic,
  Tag,
  Typography,
  message,
} from 'antd';
import { FolderOpenOutlined, ReloadOutlined } from '@ant-design/icons';
import type { PageProps } from '../App';
import type {
  LegacyTakeoverResponse,
  ProjectIdentityInspection,
} from '../../shared/model';

export default function Overview({
  workspace,
  projectId,
  navigate,
  run,
  refresh,
}: PageProps) {
  const [takeover, setTakeover] = useState<LegacyTakeoverResponse | null>(null);
  const [identity, setIdentity] = useState<ProjectIdentityInspection>();
  const [identityOpen, setIdentityOpen] = useState(false);
  const [checkingIdentity, setCheckingIdentity] = useState(false);
  const projects = workspace.projects.filter(
    (project) => project.accessStatus !== '已移除',
  );
  if (!projectId)
    return (
      <Card>
        <Empty
          description={
            workspace.kind === 'real'
              ? '还没有真实项目，请点击右上角“添加项目”'
              : '没有可显示的演示项目'
          }
        />
      </Card>
    );
  const project = workspace.projects.find((item) => item.id === projectId)!;
  const tasks = workspace.tasks.filter((item) => item.projectId === projectId);
  const requirements = workspace.requirements.filter(
    (item) => item.projectId === projectId,
  );
  const pending = workspace.proposals.filter(
    (item) => item.projectId === projectId && item.status === '待审批',
  );
  const verified = tasks.filter(
    (item) =>
      item.status === '已完成' &&
      item.verification.status === '已验收' &&
      item.verification.evidence.trim(),
  );
  const runTakeover = async (): Promise<void> => {
    const response = await run(() =>
      window.desktop.takeoverLegacy(workspace.kind, projectId),
    );
    if (!response) return;
    setTakeover(response);
    await refresh();
  };
  const relocate = async (): Promise<void> => {
    const result = await window.desktop.chooseDirectory();
    if (!result.ok || !result.data) {
      if (!result.ok) void message.error(result.error);
      return;
    }
    await run(
      () =>
        window.desktop.updateProject(workspace.kind, projectId, {
          path: result.data!.path,
        }),
      '项目路径已更新',
    );
  };
  const inspectIdentity = async (): Promise<void> => {
    setCheckingIdentity(true);
    setIdentityOpen(true);
    try {
      const result = await window.desktop.inspectProjectIdentity(
        workspace.kind,
        project.path,
      );
      if (!result.ok || !result.data) {
        void message.error(result.error || '暂时无法检查项目关联');
        return;
      }
      setIdentity(result.data);
    } finally {
      setCheckingIdentity(false);
    }
  };
  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      {project.accessStatus === '路径失效' && (
        <Alert
          type="error"
          showIcon
          message="项目路径不可访问"
          description="业务记录仍保留，可重新定位目录；不会删除文件。"
          action={
            <Button
              icon={<FolderOpenOutlined />}
              onClick={() => void relocate()}
            >
              重新定位
            </Button>
          }
        />
      )}
      <Card
        title={project.name}
        extra={
          <Space>
            <Button
              icon={<ReloadOutlined />}
              onClick={() =>
                run(
                  () =>
                    window.desktop.sync(workspace.kind, projectId, 'manual'),
                  '刷新完成',
                )
              }
            >
              刷新项目
            </Button>
            <Button onClick={() => navigate('tasks')}>查看任务</Button>
            <Button
              loading={checkingIdentity}
              onClick={() => void inspectIdentity()}
            >
              检查项目关联
            </Button>
            <Button onClick={() => void runTakeover()}>检查并接管旧安装</Button>
          </Space>
        }
      >
        <Descriptions column={2} size="small" bordered>
          <Descriptions.Item label="实际路径">{project.path}</Descriptions.Item>
          <Descriptions.Item label="接入状态">
            <Tag color={project.accessStatus === '已登记' ? 'green' : 'red'}>
              {project.accessStatus}
            </Tag>
          </Descriptions.Item>
          <Descriptions.Item label="项目登记">
            <Tag color="green">完成</Tag>
          </Descriptions.Item>
          <Descriptions.Item label="规则接入">
            <Tag>未接入</Tag>
          </Descriptions.Item>
          <Descriptions.Item label="工具连接">
            <Tag>未接入</Tag>
          </Descriptions.Item>
          <Descriptions.Item label="首次同步">
            <Tag>{project.deployment.firstSync}</Tag>
          </Descriptions.Item>
        </Descriptions>
      </Card>
      <Row gutter={[16, 16]}>
        <Col span={6}>
          <Card>
            <Statistic title="任务总数" value={tasks.length} />
          </Card>
        </Col>
        <Col span={6}>
          <Card>
            <Statistic title="需求记录" value={requirements.length} />
          </Card>
        </Col>
        <Col span={6}>
          <Card>
            <Statistic title="待审批建议" value={pending.length} />
          </Card>
        </Col>
        <Col span={6}>
          <Card>
            <Statistic title="有证据的已验收任务" value={verified.length} />
          </Card>
        </Col>
      </Row>
      <Card
        title="已登记项目"
        extra={
          <Typography.Text type="secondary">
            移除仅解除登记，不删除业务文件
          </Typography.Text>
        }
      >
        <Space direction="vertical" style={{ width: '100%' }}>
          {projects.map((item) => (
            <Space
              key={item.id}
              style={{
                justifyContent: 'space-between',
                width: '100%',
                padding: '8px 0',
                borderBottom: '1px solid #f0f0f0',
              }}
            >
              <Space direction="vertical" size={0}>
                <Typography.Text strong>{item.name}</Typography.Text>
                <Typography.Text type="secondary">{item.path}</Typography.Text>
              </Space>
              <Space>
                <Tag>{item.accessStatus}</Tag>
              </Space>
            </Space>
          ))}
        </Space>
      </Card>
      <Modal
        title="检查项目关联"
        open={identityOpen}
        onCancel={() => setIdentityOpen(false)}
        footer={<Button onClick={() => setIdentityOpen(false)}>关闭</Button>}
        width={720}
      >
        {checkingIdentity ? (
          <Typography.Text>正在只读检查…</Typography.Text>
        ) : identity ? (
          <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            <Alert
              type={
                ['conflict', 'unreadable'].includes(identity.relation)
                  ? 'warning'
                  : 'success'
              }
              showIcon
              message={identity.message}
              description={
                ['conflict', 'unreadable'].includes(identity.relation)
                  ? '没有足够证据自动修复，原协议文件未修改。当前项目仍可只读查看并导出任务书；确认是搬迁或独立副本后，可通过添加项目重新选择。'
                  : '项目登记、实际目录和协议身份可以对应。'
              }
            />
            <Descriptions size="small" column={1} bordered>
              <Descriptions.Item label="当前目录">
                {identity.resolvedPath}
              </Descriptions.Item>
              {identity.realPath && (
                <Descriptions.Item label="实际目录">
                  {identity.realPath}
                </Descriptions.Item>
              )}
              <Descriptions.Item label="软件登记">
                {project.id}
              </Descriptions.Item>
              {identity.protocols.map((source) => (
                <Descriptions.Item
                  key={source.indexPath}
                  label={source.directoryName}
                >
                  {source.status === 'valid'
                    ? source.projectId
                    : source.message || source.status}
                </Descriptions.Item>
              ))}
            </Descriptions>
          </Space>
        ) : null}
      </Modal>
      <Modal
        title="旧安装接管结果"
        open={Boolean(takeover)}
        onCancel={() => setTakeover(null)}
        footer={
          <Space>
            <Button onClick={() => setTakeover(null)}>关闭</Button>
            <Button
              type="primary"
              onClick={() => {
                setTakeover(null);
                navigate('tasks');
              }}
            >
              查看分组与任务
            </Button>
          </Space>
        }
        width={760}
      >
        {takeover && (
          <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            <Alert
              type={takeover.result.conflicts.length ? 'warning' : 'success'}
              showIcon
              message={`识别 ${takeover.preview.counts.groups} 个分组、${takeover.preview.counts.tasks} 条来源任务`}
              description={`实际新增 ${takeover.result.importedTasks} 条任务、${takeover.result.importedGroups} 个分组；已有 ${takeover.result.alreadyImportedTasks} 条；复制状态更新 ${takeover.result.updatedCopyStates} 条；冲突 ${takeover.result.conflicts.length} 条；无法映射 ${takeover.result.unmappableCount} 条。`}
            />
            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="会话 / 空分组">
                {takeover.preview.counts.sessionGroups} /{' '}
                {takeover.preview.counts.emptyGroups}
              </Descriptions.Item>
              <Descriptions.Item label="手动 / 待核实分组">
                {takeover.preview.counts.manualGroups} /{' '}
                {takeover.preview.counts.pendingSourceGroups}
              </Descriptions.Item>
              <Descriptions.Item label="分组改名">
                {takeover.result.renamedGroups} 个
              </Descriptions.Item>
              <Descriptions.Item label="接管旧合成任务">
                {takeover.result.adoptedLegacyTasks} 条
              </Descriptions.Item>
              <Descriptions.Item label="保留旧复制时间">
                {takeover.result.preservedCopiedCount} 条
              </Descriptions.Item>
              <Descriptions.Item label="保留旧创建时间 / 编号">
                {takeover.result.preservedCreationTimeCount} /{' '}
                {takeover.result.preservedNumberCount} 条
              </Descriptions.Item>
            </Descriptions>
            {takeover.result.conflicts.length > 0 && (
              <Alert
                type="error"
                showIcon
                message={`${takeover.result.conflicts.length} 条冲突未覆盖`}
                description={takeover.result.conflicts
                  .map((conflict) => `${conflict.title}：${conflict.reason}`)
                  .join('；')}
              />
            )}
            {takeover.result.warnings.length > 0 && (
              <Alert
                type="warning"
                showIcon
                message={`${takeover.result.warnings.length} 条提示`}
                description={
                  <div style={{ maxHeight: 200, overflow: 'auto' }}>
                    {takeover.result.warnings.map((warning, index) => (
                      <Typography.Paragraph
                        key={`${index}-${warning}`}
                        style={{ marginBottom: 4 }}
                      >
                        {warning}
                      </Typography.Paragraph>
                    ))}
                  </div>
                }
              />
            )}
          </Space>
        )}
      </Modal>
    </Space>
  );
}
