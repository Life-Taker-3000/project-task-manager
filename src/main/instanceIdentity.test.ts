import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  isProcessRunning,
  isSameRelease,
  isUsableActiveInstance,
  parseActiveInstance,
  parseInstanceIdentity,
} from './instanceIdentity';

const executablePath = path.resolve('应用', '项目任务管家.exe');

describe('release instance identity', () => {
  it('接受版本和入口路径，拒绝不完整数据', () => {
    expect(
      parseInstanceIdentity({ version: '1.1.0-preview.9', executablePath }),
    ).toEqual({ version: '1.1.0-preview.9', executablePath });
    expect(parseInstanceIdentity({ version: '1.1.0-preview.9' })).toBeNull();
    expect(parseInstanceIdentity(null)).toBeNull();
  });

  it('同版同入口可恢复，同版不同副本和不同版本均拒绝静默接管', () => {
    const primary = { version: '1.1.0-preview.9', executablePath };
    expect(
      isSameRelease(primary, {
        version: '1.1.0-preview.9',
        executablePath: path.resolve('应用', '.', '项目任务管家.exe'),
      }),
    ).toBe(true);
    expect(
      isSameRelease(primary, {
        version: '1.1.0-preview.9',
        executablePath: path.resolve('另一版', '应用', '项目任务管家.exe'),
      }),
    ).toBe(false);
    expect(
      isSameRelease(primary, {
        version: '1.1.0-preview.8',
        executablePath,
      }),
    ).toBe(false);
  });

  it('只接受仍存活且同版同入口的活动实例标记', () => {
    const current = { version: '1.1.0-preview.9', executablePath };
    const active = parseActiveInstance({
      ...current,
      pid: process.pid,
      startedAt: new Date().toISOString(),
    });
    expect(active).not.toBeNull();
    expect(isUsableActiveInstance(active, current)).toBe(true);
    expect(
      isUsableActiveInstance(active, {
        ...current,
        version: '1.1.0-preview.8',
      }),
    ).toBe(false);
    expect(isUsableActiveInstance(null, current)).toBe(false);
    expect(isProcessRunning(process.pid)).toBe(true);
    expect(isProcessRunning(0)).toBe(false);
  });
});
