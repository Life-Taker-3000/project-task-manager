export interface AdapterCapabilities {
  rules: boolean;
  taskReturn: boolean;
  sessionDiscovery: boolean;
  historyImport: boolean;
  activeAnalysis: boolean;
}

export function adapterCatalog(): Array<{
  name: string;
  status: string;
  detail: string;
  capabilities: AdapterCapabilities;
}> {
  const none = {
    rules: false,
    taskReturn: false,
    sessionDiscovery: false,
    historyImport: false,
    activeAnalysis: false,
  };
  return [
    {
      name: 'Codex',
      status: '未接入',
      detail: '保留官方 CLI / App Server 接入位置；本版未读取账号或凭据。',
      capabilities: none,
    },
    {
      name: 'Claude Code',
      status: '未接入',
      detail: '保留会话发现与历史导入适配器。',
      capabilities: none,
    },
    {
      name: 'Cursor',
      status: '未接入',
      detail: '尚未验证真实连接能力。',
      capabilities: none,
    },
    {
      name: 'Qoder',
      status: '未接入',
      detail: '尚未验证真实连接能力。',
      capabilities: none,
    },
    {
      name: '对话 MCP',
      status: '未接入',
      detail: '尚未配置对话 MCP 服务。',
      capabilities: none,
    },
  ];
}
