import { createHash } from 'node:crypto';
import type {
  Conversation,
  Project,
  ProjectRecordingStart,
  RecordingSourceBaseline,
  Task,
} from '../shared/model';

function timestamp(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function baselineFor(
  recordingStart: ProjectRecordingStart | undefined,
  sourceTool: Conversation['sourceTool'],
  sourceConversationId: string,
): RecordingSourceBaseline['conversations'][number] | undefined {
  return recordingStart?.sources
    .find((source) => source.sourceTool === sourceTool)
    ?.conversations.find(
      (conversation) =>
        conversation.sourceConversationId === sourceConversationId,
    );
}

export function isMessageAfterRecordingStart(
  project: Project,
  conversation: Conversation,
  message: NonNullable<Conversation['sourceMessages']>[number],
): boolean {
  const recordingStart = project.recordingStart;
  if (!recordingStart) return true;
  const startedAt = timestamp(recordingStart.startedAt);
  if (startedAt === undefined) return false;
  const baseline = baselineFor(
    recordingStart,
    conversation.sourceTool,
    conversation.sourceConversationId,
  );
  if (baseline?.messageIds.includes(message.id)) return false;
  const messageAt = timestamp(message.createdAt);
  if (messageAt !== undefined) return messageAt > startedAt;
  if (baseline) {
    const messages = conversation.sourceMessages || [];
    const messageIndex = messages.findIndex((item) => item.id === message.id);
    const lastKnownIndex = messages.reduce(
      (last, item, index) =>
        baseline.messageIds.includes(item.id) ? index : last,
      -1,
    );
    return messageIndex > lastKnownIndex && messageIndex >= 0;
  }
  const conversationAt = timestamp(conversation.sourceCreatedAt);
  return conversationAt !== undefined && conversationAt > startedAt;
}

export function isTimestampAfterRecordingStart(
  project: Project,
  value: string | undefined,
): boolean {
  if (!project.recordingStart) return true;
  const startedAt = timestamp(project.recordingStart.startedAt);
  const sourceAt = timestamp(value);
  return (
    startedAt !== undefined && sourceAt !== undefined && sourceAt > startedAt
  );
}

export function isSourceRecordBeforeRecordingStart(
  project: Project,
  conversation: Conversation,
  sourceRecordId: string,
): boolean {
  if (!project.recordingStart) return false;
  const messageId = sourceRecordId.split('#')[0];
  return Boolean(
    baselineFor(
      project.recordingStart,
      conversation.sourceTool,
      conversation.sourceConversationId,
    )?.messageIds.includes(messageId),
  );
}

export function isTaskAfterRecordingStart(
  project: Project,
  conversation: Conversation,
  task: Pick<Task, 'sourceMessageId' | 'sourceRecordId' | 'createdAt'>,
): boolean {
  if (!project.recordingStart || conversation.sourceType === 'manual')
    return true;
  const messageId =
    task.sourceMessageId || task.sourceRecordId?.split('#')[0] || '';
  const message = conversation.sourceMessages?.find(
    (item) => item.id === messageId,
  );
  if (message)
    return isMessageAfterRecordingStart(project, conversation, message);
  const baseline = baselineFor(
    project.recordingStart,
    conversation.sourceTool,
    conversation.sourceConversationId,
  );
  if (messageId && baseline?.messageIds.includes(messageId)) return false;
  const startedAt = timestamp(project.recordingStart.startedAt);
  const taskAt = timestamp(task.createdAt);
  if (startedAt !== undefined && taskAt !== undefined)
    return taskAt > startedAt;
  const conversationAt = timestamp(conversation.sourceCreatedAt);
  return startedAt !== undefined && conversationAt !== undefined
    ? conversationAt > startedAt
    : false;
}

function conversationFingerprint(
  messageIds: string[],
  messageTimes: Array<string | undefined>,
): string {
  return createHash('sha256')
    .update(JSON.stringify({ messageIds, messageTimes }))
    .digest('hex');
}

export function mergeRecordingBaseline(
  project: Project,
  conversations: Conversation[],
  updatedAt: string,
): void {
  if (!project.recordingStart) return;
  for (const conversation of conversations) {
    if (conversation.projectId !== project.id) continue;
    let source = project.recordingStart.sources.find(
      (item) => item.sourceTool === conversation.sourceTool,
    );
    if (!source) {
      source = {
        sourceTool: conversation.sourceTool,
        capturedAt: updatedAt,
        updatedAt,
        conversations: [],
      };
      project.recordingStart.sources.push(source);
    }
    source.updatedAt = updatedAt;
    let baseline = source.conversations.find(
      (item) => item.sourceConversationId === conversation.sourceConversationId,
    );
    if (!baseline) {
      baseline = {
        sourceConversationId: conversation.sourceConversationId,
        sourceCreatedAt: conversation.sourceCreatedAt,
        messageIds: [],
        fingerprint: '',
      };
      source.conversations.push(baseline);
    }
    if (!baseline.sourceCreatedAt && conversation.sourceCreatedAt)
      baseline.sourceCreatedAt = conversation.sourceCreatedAt;
    const messages = conversation.sourceMessages || [];
    const knownIds = new Set(baseline.messageIds);
    const messageTimes = new Map<string, string | undefined>();
    for (const message of messages) {
      if (!knownIds.has(message.id)) {
        knownIds.add(message.id);
        baseline.messageIds.push(message.id);
      }
      if (message.createdAt) messageTimes.set(message.id, message.createdAt);
    }
    const lastMessage = messages.at(-1);
    if (lastMessage) {
      baseline.lastMessageId = lastMessage.id;
      baseline.lastMessageAt = lastMessage.createdAt;
    }
    baseline.fingerprint = conversationFingerprint(
      baseline.messageIds,
      baseline.messageIds.map((id) => messageTimes.get(id)),
    );
  }
}
