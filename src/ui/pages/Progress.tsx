import {
  Button,
  Card,
  Col,
  Descriptions,
  Empty,
  List,
  Progress as AntProgress,
  Row,
  Space,
  Tag,
  Typography,
} from 'antd';
import type { PageProps } from '../App';
import { isTaskValidForExport } from '../../shared/core';

export default function Progress({
  workspace,
  projectId,
  navigate,
  openPending,
}: PageProps) {
  const modules = workspace.featureModules.filter(
    (item) => item.projectId === projectId,
  );
  const tasks = workspace.tasks.filter(
    (item) => item.projectId === projectId && isTaskValidForExport(item),
  );
  const activeTaskIds = new Set(tasks.map((item) => item.id));
  const requirements = workspace.requirements.filter(
    (item) => item.projectId === projectId,
  );
  const proposals = workspace.proposals.filter(
    (item) =>
      item.projectId === projectId &&
      ['待审批', '暂缓', '已过期'].includes(item.status),
  );
  const noTaskRequirements = requirements.filter(
    (item) => !item.taskIds.some((taskId) => activeTaskIds.has(taskId)),
  );
  const unassignedTasks = tasks.filter((item) => !item.featureModuleIds.length);
  const blocked = tasks.filter((item) => item.status === '受阻');
  const noEvidence = tasks.filter(
    (item) =>
      item.status === '已完成' &&
      (item.verification.status !== '已验收' ||
        !item.verification.evidence.trim()),
  );
  const verified = tasks.filter(
    (item) =>
      item.status === '已完成' &&
      item.verification.status === '已验收' &&
      item.verification.evidence.trim(),
  );
  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Typography.Text type="secondary">
        进度按执行状态和验收证据展示；复制与导出不计入完成。
      </Typography.Text>
      <Row gutter={[16, 16]} align="stretch">
        <Col xs={24} lg={8} style={{ display: 'flex', minWidth: 0 }}>
          <Card title="执行状态" style={{ flex: 1, minWidth: 0 }}>
            {tasks.length ? (
              <AntProgress
                percent={Math.round(
                  (tasks.filter((task) => task.status === '已完成').length /
                    tasks.length) *
                    100,
                )}
                format={() =>
                  `${tasks.filter((task) => task.status === '已完成').length} / ${tasks.length} 已完成`
                }
              />
            ) : (
              <Typography.Text type="secondary">暂无任务</Typography.Text>
            )}
          </Card>
        </Col>
        <Col xs={24} lg={8} style={{ display: 'flex', minWidth: 0 }}>
          <Card title="验收证据" style={{ flex: 1, minWidth: 0 }}>
            <Statish
              label="有证据的已验收"
              value={verified.length}
              total={tasks.length}
            />
          </Card>
        </Col>
        <Col xs={24} lg={8} style={{ display: 'flex', minWidth: 0 }}>
          <Card title="待审批关联" style={{ flex: 1, minWidth: 0 }}>
            <Statish
              label="尚未计入正式进度"
              value={proposals.length}
              total={proposals.length}
            />
          </Card>
        </Col>
      </Row>
      {modules.map((module) => {
        const moduleTasks = tasks.filter((task) =>
          task.featureModuleIds.includes(module.id),
        );
        const moduleRequirements = requirements.filter((requirement) =>
          module.requirementIds.includes(requirement.id),
        );
        return (
          <Card
            key={module.id}
            title={module.name}
            extra={
              <Button
                onClick={() =>
                  navigate('modules', { type: 'module', id: module.id })
                }
              >
                打开模块
              </Button>
            }
          >
            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="功能预期">
                {module.description || '未填写'}
              </Descriptions.Item>
              <Descriptions.Item label="关联需求">
                {moduleRequirements.map((requirement) => (
                  <Button
                    key={requirement.id}
                    type="link"
                    onClick={() =>
                      navigate('requirements', {
                        type: 'requirement',
                        id: requirement.id,
                      })
                    }
                  >
                    {requirement.title}
                  </Button>
                ))}
              </Descriptions.Item>
              <Descriptions.Item label="任务状态" span={2}>
                <Space wrap>
                  {[
                    '待执行',
                    '执行中',
                    '待验收',
                    '已完成',
                    '受阻',
                    '已取消',
                    '被替代',
                  ].map((status) => (
                    <Tag key={status}>
                      {status}{' '}
                      {
                        moduleTasks.filter((task) => task.status === status)
                          .length
                      }
                    </Tag>
                  ))}
                </Space>
              </Descriptions.Item>
            </Descriptions>
            <List
              size="small"
              header="任务与验收证据"
              dataSource={moduleTasks}
              renderItem={(task) => (
                <List.Item>
                  <List.Item.Meta
                    title={
                      <Space>
                        {task.title}
                        <Tag>{task.status}</Tag>
                        <Tag
                          color={
                            task.verification.status === '已验收' &&
                            task.verification.evidence
                              ? 'green'
                              : 'orange'
                          }
                        >
                          {task.verification.status === '已验收' &&
                          task.verification.evidence
                            ? '已验收'
                            : '待核实'}
                        </Tag>
                      </Space>
                    }
                    description={task.verification.evidence || '没有验证依据'}
                  />
                  <Button
                    type="link"
                    onClick={() =>
                      navigate('tasks', { type: 'task', id: task.id })
                    }
                  >
                    任务详情
                  </Button>
                </List.Item>
              )}
            />
          </Card>
        );
      })}
      {!modules.length && (
        <Card>
          <Empty description="暂无功能模块" />
        </Card>
      )}
      <Card title="需要定位的缺口">
        <List
          dataSource={[
            {
              title: '无任务需求',
              items: noTaskRequirements,
              type: 'requirement' as const,
            },
            {
              title: '未归属模块的任务',
              items: unassignedTasks,
              type: 'task' as const,
            },
            { title: '受阻任务', items: blocked, type: 'task' as const },
            {
              title: '已完成但缺证据',
              items: noEvidence,
              type: 'task' as const,
            },
          ]}
          renderItem={(group) => (
            <List.Item>
              <List.Item.Meta
                title={group.title}
                description={
                  group.items.length
                    ? group.items.map((item) => (
                        <Button
                          key={item.id}
                          type="link"
                          onClick={() =>
                            navigate(
                              group.type === 'requirement'
                                ? 'requirements'
                                : 'tasks',
                              { type: group.type, id: item.id },
                            )
                          }
                        >
                          {item.title}
                        </Button>
                      ))
                    : '无'
                }
              />
            </List.Item>
          )}
        />
        <Button type="link" onClick={() => openPending?.()}>
          查看 {proposals.length} 条待审批建议
        </Button>
      </Card>
    </Space>
  );
}

function Statish({
  label,
  value,
  total,
}: {
  label: string;
  value: number;
  total: number;
}) {
  return (
    <Space direction="vertical">
      <Typography.Title level={2} style={{ margin: 0 }}>
        {value}
      </Typography.Title>
      <Typography.Text type="secondary">
        {label} / 共 {total} 条任务
      </Typography.Text>
    </Space>
  );
}
