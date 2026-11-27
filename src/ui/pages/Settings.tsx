import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Input,
  Space,
  Typography,
  message,
} from 'antd';
import { FolderOpenOutlined } from '@ant-design/icons';
import ProductLogo from '@/components/ProductLogo';
import type { PageProps } from '../App';

export default function Settings({
  workspace,
  run,
  setDirty,
  startTour,
}: PageProps) {
  const [directory, setDirectory] = useState(
    workspace.settings.defaultExportDirectory,
  );
  const [version, setVersion] = useState('');
  useEffect(() => {
    void window.desktop.appVersion().then(setVersion);
  }, []);
  useEffect(
    () => setDirectory(workspace.settings.defaultExportDirectory),
    [workspace.settings.defaultExportDirectory],
  );
  const choose = async (): Promise<void> => {
    const result = await window.desktop.chooseDirectory();
    if (!result.ok) {
      void message.error(result.error);
      return;
    }
    if (result.data) {
      setDirectory(result.data.path);
      setDirty(true);
    }
  };
  const save = async (): Promise<void> => {
    const result = await run(
      () =>
        window.desktop.saveSettings(workspace.kind, {
          defaultExportDirectory: directory,
        }),
      '默认导出目录已保存',
    );
    if (result) setDirty(false);
  };
  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Card title="全局目录设置">
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <Typography.Text>
            任务书和项目手册默认保存位置。单次导出仍可另选目录。
          </Typography.Text>
          <Space.Compact style={{ width: '100%' }}>
            <Input
              value={directory}
              onChange={(event) => {
                setDirectory(event.target.value);
                setDirty(true);
              }}
            />
            <Button icon={<FolderOpenOutlined />} onClick={() => void choose()}>
              选择目录
            </Button>
            <Button type="primary" onClick={() => void save()}>
              保存
            </Button>
          </Space.Compact>
        </Space>
      </Card>
      <Card title="存储与诊断">
        <Descriptions column={1} size="small" bordered>
          <Descriptions.Item label="保存方式">
            主进程管理的版本化 JSON，串行原子写入；加载失败时保留损坏原文件。
          </Descriptions.Item>
          <Descriptions.Item label="当前项目记录">
            {workspace.projects.length} 个项目 · {workspace.tasks.length} 项任务
          </Descriptions.Item>
        </Descriptions>
      </Card>
      <Card title="版本">
        <Space align="center">
          <ProductLogo className="size-7" />
          <Typography.Text>项目任务管家 {version || '读取中'}</Typography.Text>
        </Space>
      </Card>
      <Card title="帮助">
        <Space direction="vertical" size="middle">
          <Typography.Text>
            再次查看添加项目、刷新与导出的操作位置。
          </Typography.Text>
          <Button onClick={startTour}>操作引导</Button>
        </Space>
      </Card>
      <Card title="能力边界">
        <Alert
          type="info"
          showIcon
          message="本地项目协作"
          description="支持项目登记、来源对话读取、任务整理、稳定任务书、开发回执恢复和文件导出。工具执行与验收由用户判断；未验证的能力不会显示为成功。"
        />
      </Card>
      <Card title="键盘与安全">
        <Typography.Text>
          按钮和表单支持 Tab 切换、Enter 提交；窗口内禁止任意网页跳转，渲染层无
          Node 文件系统权限，只暴露限定 IPC 接口。
        </Typography.Text>
      </Card>
    </Space>
  );
}
