import type {
  AiTool,
  ProjectCollaboration,
  ProjectToolSetup,
  ToolSetupRequest,
} from './model';
import type { ToolSetupConfirmationRecord } from './projectProtocol';

export const PROJECT_RULES_VERSION = 3;

export function initialToolSetup(tool: AiTool): ProjectToolSetup {
  return {
    tool,
    status: '尚未设置',
    rulesVersion: PROJECT_RULES_VERSION,
    evidence: [],
    history: { status: '待检查' },
    analysis: { status: '待检查' },
  };
}

export function initialCollaboration(): ProjectCollaboration {
  return {
    status: '未准备',
    rulesVersion: PROJECT_RULES_VERSION,
    evidence: [],
  };
}

export function toolSetupInstruction(
  request: ToolSetupRequest,
  _files: Array<{ path: string; sha256: string }>,
  _record: ToolSetupConfirmationRecord,
): string {
  return [
    '请激活当前项目的“项目任务管家”协作。',
    `先读取本项目根目录的 \`AGENTS.md\`“项目任务管家”区块；若不存在，读取 \`${request.protocolDirectory}/AGENTS.md\`。再读取 \`${request.protocolDirectory}/index.json\` 核对项目标识。`,
    `参考项目标识 ${request.projectId}、请求标识 ${request.requestId}、规则版本 ${request.rulesVersion}。生成任务书或开始开发前，核对任务身份、版本及已有结果，先检查现有实现，避免重复开发；结束、部分完成或中断时按规则写真实回执。`,
    '请只报告实际读取和核对情况；文件已准备不代表当前会话已加载，复制提示也不代表连接成功。',
  ].join('\n');
}
