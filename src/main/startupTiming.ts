import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

export type StartupPhase = 'T1' | 'T2' | 'T3' | 'T4' | 'T5' | 'T6';

export interface StartupPhaseRecord {
  phase: StartupPhase;
  elapsedMs: number;
  epochMs: number;
  source: 'main' | 'renderer';
}

export interface StartupTimingSnapshot {
  schemaVersion: 1;
  clock: 'performance.now';
  t0EpochMs: number;
  t0Source: 'process' | 'acceptance-launch';
  stages: StartupPhaseRecord[];
  t6Outcome?: 'completed' | 'degraded';
}

export function launchTimingOrigin(
  argv: string[],
  acceptance: boolean,
): { epochMs: number; source: 'process' | 'acceptance-launch' } {
  const prefix = '--startup-t0-epoch-ms=';
  const values = argv.filter((value) => value.startsWith(prefix));
  if (!values.length)
    return { epochMs: performance.timeOrigin, source: 'process' };
  if (!acceptance || values.length !== 1)
    throw new Error('启动计时参数只允许在显式验收模式使用');
  const epochMs = Number(values[0].slice(prefix.length));
  if (
    !Number.isFinite(epochMs) ||
    epochMs <= 0 ||
    Math.abs(epochMs - performance.timeOrigin) > 60_000
  )
    throw new Error('验收启动计时原点无效');
  return { epochMs, source: 'acceptance-launch' };
}

export class StartupTiming {
  private readonly stages = new Map<StartupPhase, StartupPhaseRecord>();
  private t6Outcome?: 'completed' | 'degraded';

  constructor(
    private readonly file: string,
    private readonly t0EpochMs = performance.timeOrigin,
    private readonly t0Source: 'process' | 'acceptance-launch' = 'process',
  ) {
    if (!Number.isFinite(t0EpochMs) || t0EpochMs <= 0)
      throw new Error('启动计时原点无效');
    mkdirSync(path.dirname(file), { recursive: true });
    this.persist();
  }

  mark(phase: StartupPhase, elapsedMs = performance.now()): void {
    if (this.stages.has(phase) || !Number.isFinite(elapsedMs) || elapsedMs < 0)
      return;
    this.stages.set(phase, {
      phase,
      elapsedMs,
      epochMs: this.t0EpochMs + elapsedMs,
      source: 'main',
    });
    this.persist();
  }

  markRenderer(
    phase: 'T4',
    elapsedMs: number,
    rendererTimeOrigin: number,
  ): void {
    if (
      !Number.isFinite(elapsedMs) ||
      elapsedMs < 0 ||
      !Number.isFinite(rendererTimeOrigin) ||
      rendererTimeOrigin <= 0
    )
      throw new Error('渲染进程计时锚点无效');
    if (this.stages.has(phase)) return;
    const epochMs = rendererTimeOrigin + elapsedMs;
    this.mark(phase, epochMs - this.t0EpochMs);
    const record = this.stages.get(phase);
    if (record) record.source = 'renderer';
    this.persist();
  }

  complete(outcome: 'completed' | 'degraded'): void {
    if (this.t6Outcome) return;
    this.mark('T6');
    this.t6Outcome = outcome;
    this.persist();
  }

  snapshot(): StartupTimingSnapshot {
    return {
      schemaVersion: 1,
      clock: 'performance.now',
      t0EpochMs: this.t0EpochMs,
      t0Source: this.t0Source,
      stages: [...this.stages.values()].sort((left, right) =>
        left.phase.localeCompare(right.phase),
      ),
      t6Outcome: this.t6Outcome,
    };
  }

  private persist(): void {
    const temporary = `${this.file}.${process.pid}.tmp`;
    writeFileSync(
      temporary,
      `${JSON.stringify(this.snapshot(), null, 2)}\n`,
      'utf8',
    );
    renameSync(temporary, this.file);
  }
}
