import path from 'node:path';

export interface InstanceIdentity {
  version: string;
  executablePath: string;
}

export interface ActiveInstance extends InstanceIdentity {
  pid: number;
  startedAt: string;
}

function executableKey(value: string): string {
  const normalized = path.normalize(value);
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

export function parseInstanceIdentity(value: unknown): InstanceIdentity | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.version !== 'string' ||
    !record.version.trim() ||
    typeof record.executablePath !== 'string' ||
    !record.executablePath.trim()
  )
    return null;
  return {
    version: record.version,
    executablePath: path.resolve(record.executablePath),
  };
}

export function parseActiveInstance(value: unknown): ActiveInstance | null {
  const identity = parseInstanceIdentity(value);
  if (!identity || !value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.pid !== 'number' ||
    !Number.isSafeInteger(record.pid) ||
    record.pid <= 0 ||
    typeof record.startedAt !== 'string'
  )
    return null;
  return { ...identity, pid: record.pid, startedAt: record.startedAt };
}

export function isSameRelease(
  primary: InstanceIdentity,
  secondary: InstanceIdentity,
): boolean {
  return (
    primary.version === secondary.version &&
    executableKey(primary.executablePath) ===
      executableKey(secondary.executablePath)
  );
}

export function isProcessRunning(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function isUsableActiveInstance(
  active: ActiveInstance | null,
  current: InstanceIdentity,
): active is ActiveInstance {
  return Boolean(
    active && isProcessRunning(active.pid) && isSameRelease(active, current),
  );
}
