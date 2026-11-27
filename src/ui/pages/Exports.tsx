import { useEffect, useState } from 'react';
import {
  Button,
  Card,
  Empty,
  Input,
  List,
  Space,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import { ExportOutlined, FolderOpenOutlined } from '@ant-design/icons';
import type { PageProps } from '../App';

export default function Exports({
  workspace,
  projectId,
  run,
  refresh,
  navigate,
}: PageProps) {
  const [directory, setDirectory] = useState(
    workspace.settings.defaultExportDirectory,
  );
  const [handbook, setHandbook] = useState('');
  const records = workspace.exports
    .filter((item) => item.projectId === projectId)
    .slice()
    .reverse();
  const project = workspace.projects.find((item) => item.id === projectId);

  useEffect(() => {
    if (projectId)
      void window.desktop
        .handbookPreview(workspace.kind, projectId)
        .then((result) => {
          if (result.ok && result.data) setHandbook(result.data);
        });
  }, [
    projectId,
    workspace.kind,
    workspace.tasks.length,
    workspace.requirements.length,
    workspace.featureModules.length,
  ]);

  const chooseDirectory = async (): Promise<void> => {
    const result = await window.desktop.chooseDirectory();
    if (!result.ok) {
      void message.error(result.error);
      return;
    }
    if (result.data) setDirectory(result.data.path);
  };

  return (
    <Tabs
      items={[
        {
          key: 'records',
          label: '导出记录',
          children: (
            <Card title="导出记录">
              <List
                size="small"
                dataSource={records}
                locale={{
                  emptyText: (
                    <Empty
                      image={Empty.PRESENTED_IMAGE_SIMPLE}
                      description="尚无导出记录"
                    >
                      <Button onClick={() => navigate('tasks')}>
                        去导出任务书
                      </Button>
                    </Empty>
                  ),
                }}
                renderItem={(record) => (
                  <List.Item>
                    <List.Item.Meta
                      title={
                        <Space>
                          <span className="break-all">
                            {record.fileName || record.filePath}
                          </span>
                          {record.batchId && <Tag>批次 {record.batchId}</Tag>}
                          {!record.filePath && <Tag>历史快照</Tag>}
                        </Space>
                      }
                      description={
                        <div className="space-y-1">
                          <div>
                            {new Date(record.createdAt).toLocaleString('zh-CN')}{' '}
                            · {record.taskIds.length} 个任务
                          </div>
                          <div className="break-words text-xs">
                            {Object.entries(record.versions)
                              .map(
                                ([id, version]) =>
                                  `${record.snapshots?.find((snapshot) => snapshot.taskId === id)?.title || id} v${version}`,
                              )
                              .join('；')}
                          </div>
                        </div>
                      }
                    />
                    <Space wrap>
                      <Button
                        type="link"
                        disabled={!record.content}
                        title={
                          !record.content ? '旧记录没有正文快照' : undefined
                        }
                        onClick={async () => {
                          const restored = await run(
                            () =>
                              window.desktop.restoreExport(
                                workspace.kind,
                                record.id,
                              ),
                            '已恢复原批次文件',
                          );
                          if (restored) await refresh();
                        }}
                      >
                        重新下载
                      </Button>
                      <Button
                        type="link"
                        disabled={!record.filePath}
                        onClick={() =>
                          run(() =>
                            window.desktop.openExportFolder(
                              workspace.kind,
                              record.id,
                            ),
                          )
                        }
                      >
                        打开文件夹
                      </Button>
                      <Button
                        type="link"
                        disabled={!record.filePath}
                        onClick={() =>
                          run(() => window.desktop.openPath(record.filePath))
                        }
                      >
                        打开文件
                      </Button>
                    </Space>
                  </List.Item>
                )}
              />
            </Card>
          ),
        },
        {
          key: 'handbook',
          label: '项目手册',
          children: (
            <Card
              title={`${project?.name || ''} · 项目手册`}
              extra={
                <Space>
                  <Button
                    onClick={() =>
                      void window.desktop
                        .handbookPreview(workspace.kind, projectId)
                        .then((result) => {
                          if (result.ok && result.data)
                            setHandbook(result.data);
                          else void message.error(result.error);
                        })
                    }
                  >
                    重新预览
                  </Button>
                  <Button
                    type="primary"
                    icon={<ExportOutlined />}
                    onClick={() =>
                      run(
                        () =>
                          window.desktop.exportHandbook(
                            workspace.kind,
                            projectId,
                            directory || undefined,
                          ),
                        '项目手册已导出',
                      )
                    }
                  >
                    导出 Markdown
                  </Button>
                </Space>
              }
            >
              <Space.Compact style={{ width: '100%', marginBottom: 12 }}>
                <Input
                  value={directory}
                  onChange={(event) => setDirectory(event.target.value)}
                  placeholder="系统下载目录或全局目录"
                  addonAfter={
                    <Button
                      icon={<FolderOpenOutlined />}
                      onClick={() => void chooseDirectory()}
                    >
                      选择目录
                    </Button>
                  }
                />
              </Space.Compact>
              <Input.TextArea value={handbook} readOnly rows={28} />
              <Typography.Paragraph
                type="secondary"
                style={{ marginTop: 8, marginBottom: 0 }}
              >
                同名文件自动编号，不覆盖已有文件。
              </Typography.Paragraph>
            </Card>
          ),
        },
      ]}
    />
  );
}
