import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { afterEach, describe, expect, it } from 'vitest';
import { StartupTiming, launchTimingOrigin } from './startupTiming';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe('单调启动计时', () => {
  it('T0—T6 使用同一单调原点，渲染阶段按时钟原点对齐且只记首次', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'project-timing-'));
    directories.push(directory);
    const file = path.join(directory, 'startup-timing.json');
    const t0 = 1_700_000_000_000;
    const timing = new StartupTiming(file, t0, 'acceptance-launch');
    timing.mark('T1', 100);
    timing.mark('T2', 200);
    timing.mark('T3', 300);
    timing.markRenderer('T4', 1_200, t0 + 5_000);
    timing.markRenderer('T4', 9_999, t0 + 5_000);
    timing.mark('T5', 6_500);
    timing.complete('completed');
    timing.complete('degraded');

    const snapshot = JSON.parse(await readFile(file, 'utf8')) as ReturnType<
      StartupTiming['snapshot']
    >;
    expect(snapshot.clock).toBe('performance.now');
    expect(snapshot.t0EpochMs).toBe(t0);
    expect(snapshot.t0Source).toBe('acceptance-launch');
    expect(snapshot.stages.map((stage) => stage.phase)).toEqual([
      'T1',
      'T2',
      'T3',
      'T4',
      'T5',
      'T6',
    ]);
    expect(snapshot.stages.find((stage) => stage.phase === 'T4')).toMatchObject(
      {
        elapsedMs: 6_200,
        epochMs: t0 + 6_200,
        source: 'renderer',
      },
    );
    expect(snapshot.t6Outcome).toBe('completed');
  });

  it('外部验收原点只允许显式验收模式，偏差过大时拒绝', () => {
    expect(launchTimingOrigin([], false).source).toBe('process');
    const t0 = performance.timeOrigin - 20;
    expect(launchTimingOrigin([`--startup-t0-epoch-ms=${t0}`], true)).toEqual({
      epochMs: t0,
      source: 'acceptance-launch',
    });
    expect(() =>
      launchTimingOrigin([`--startup-t0-epoch-ms=${t0}`], false),
    ).toThrow('显式验收模式');
    expect(() => launchTimingOrigin(['--startup-t0-epoch-ms=1'], true)).toThrow(
      '计时原点无效',
    );
  });
});
