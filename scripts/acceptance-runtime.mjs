import { spawn, execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const delay = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

function parseArguments(argv) {
  const options = {
    executable: path.resolve('out/项目任务管家-win32-x64/项目任务管家.exe'),
    report: path.resolve('out/runtime-acceptance/report.json'),
    samples: 3,
    protectedWorkspace: null,
    previousExecutable: null,
  };
  for (const argument of argv) {
    if (argument.startsWith('--executable='))
      options.executable = path.resolve(argument.slice('--executable='.length));
    else if (argument.startsWith('--report='))
      options.report = path.resolve(argument.slice('--report='.length));
    else if (argument.startsWith('--protected-workspace='))
      options.protectedWorkspace = path.resolve(
        argument.slice('--protected-workspace='.length),
      );
    else if (argument.startsWith('--samples='))
      options.samples = Number(argument.slice('--samples='.length));
    else if (argument.startsWith('--previous-executable='))
      options.previousExecutable = path.resolve(
        argument.slice('--previous-executable='.length),
      );
    else throw new Error(`未知参数：${argument}`);
  }
  if (
    !Number.isInteger(options.samples) ||
    options.samples < 1 ||
    options.samples > 5
  )
    throw new Error('--samples 必须是 1—5 的整数');
  if (!existsSync(options.executable)) throw new Error('验收 EXE 不存在');
  if (options.previousExecutable && !existsSync(options.previousExecutable))
    throw new Error('旧版验收 EXE 不存在');
  return options;
}

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function collectHashes(target, prefix, records) {
  if (!existsSync(target)) return;
  const stats = statSync(target);
  if (stats.isDirectory()) {
    for (const name of readdirSync(target).sort())
      collectHashes(path.join(target, name), `${prefix}/${name}`, records);
  } else if (stats.isFile()) {
    records.push(`${prefix}:${stats.size}:${sha256(target)}`);
  }
}

function protectedSnapshot(workspaceFile) {
  if (!workspaceFile) return null;
  const workspace = JSON.parse(readFileSync(workspaceFile, 'utf8'));
  if (!Array.isArray(workspace.projects))
    throw new Error('受保护工作区结构无效');
  const records = [`workspace:${sha256(workspaceFile)}`];
  const managedPaths = [
    'AGENTS.md',
    '.qoder/skills/project-task-manager/SKILL.md',
    '.qoder/skills/project-task-manager/scripts/write-receipt.cjs',
    '.agents/skills/project-task-manager/SKILL.md',
    '.claude/rules/project-task-manager.md',
    '.cursor/rules/project-task-manager.mdc',
  ];
  for (const [index, project] of workspace.projects.entries()) {
    if (!project || typeof project.path !== 'string') continue;
    for (const directory of ['.project-task-manager', '.codex-task-manager'])
      collectHashes(
        path.join(project.path, directory),
        `project-${index}/${directory}`,
        records,
      );
    for (const relative of managedPaths)
      collectHashes(
        path.join(project.path, relative),
        `project-${index}/${relative}`,
        records,
      );
  }
  return {
    projectCount: workspace.projects.length,
    fileCount: records.length,
    aggregateSha256: createHash('sha256')
      .update(records.sort().join('\n'))
      .digest('hex'),
  };
}

function blankWorkspace(exportDirectory) {
  return {
    schemaVersion: 1,
    kind: 'real',
    projects: [],
    conversations: [],
    tasks: [],
    sourceOccurrences: [],
    requirements: [],
    featureModules: [],
    proposals: [],
    operationLogs: [],
    analysisRuns: [],
    syncRuns: [],
    exports: [],
    settings: { defaultExportDirectory: exportDirectory },
    projectChanges: [],
    outbox: [],
    protocolRecords: [],
    protocolIssues: [],
    analysisCaches: {},
    sourceExclusions: [],
  };
}

function writeJson(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function prepareAcceptance(root, workspace) {
  for (const directory of [
    'profile',
    'appdata',
    'workspace',
    'protocols',
    'exports',
    'logs',
  ])
    mkdirSync(path.join(root, directory), { recursive: true });
  if (workspace)
    writeJson(path.join(root, 'workspace', 'real-workspace.json'), workspace);
  writeJson(path.join(root, 'acceptance.json'), {
    schemaVersion: 1,
    mode: 'blank',
  });
}

function elapsedMap(snapshot) {
  return Object.fromEntries(
    snapshot.stages.map((stage) => [stage.phase, stage.elapsedMs]),
  );
}

function summarize(samples) {
  const keys = [
    'T1',
    'T2',
    'T3',
    'T4',
    'T5',
    'T6',
    'connected',
    'entry',
    'screenshot',
    'screenshotDuration',
    'timingRead',
  ];
  const result = {};
  for (const key of keys) {
    const values = samples
      .map((sample) => sample[key])
      .filter((value) => Number.isFinite(value))
      .sort((left, right) => left - right);
    if (!values.length) continue;
    const middle = Math.floor(values.length / 2);
    const median =
      values.length % 2
        ? values[middle]
        : (values[middle - 1] + values[middle]) / 2;
    result[key] = {
      medianMs: median,
      minMs: values[0],
      maxMs: values.at(-1),
      samples: values.length,
    };
  }
  return result;
}

const observeScript = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Drawing
$processId = [int]$env:ACCEPTANCE_PID
$startedAt = [long]$env:ACCEPTANCE_STARTED_AT
$expectedEntry = $env:ACCEPTANCE_ENTRY
$deadline = [DateTime]::UtcNow.AddSeconds(35)
$connectedAt = $null
$entryAt = $null
$window = $null
$entryName = $null
while ([DateTime]::UtcNow -lt $deadline) {
  $process = Get-Process -Id $processId -ErrorAction SilentlyContinue
  if ($null -eq $process) { throw '验收进程在界面就绪前退出' }
  if ($process.MainWindowHandle -ne [IntPtr]::Zero) {
    if ($null -eq $connectedAt) { $connectedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }
    $window = [System.Windows.Automation.AutomationElement]::FromHandle($process.MainWindowHandle)
    $elements = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
    foreach ($element in $elements) {
      $name = $element.Current.Name
      $isEnabled = $element.Current.IsEnabled
      $isExpected = if ($expectedEntry -eq '开始使用') {
        $name -eq '开始使用' -and $element.Current.ControlType.ProgrammaticName -eq 'ControlType.Button'
      } else {
        $name -eq $expectedEntry
      }
      if ($isExpected -and $isEnabled) {
        $entryAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        $entryName = $name
        break
      }
    }
    if ($null -ne $entryAt) { break }
  }
  Start-Sleep -Milliseconds 100
}
if ($null -eq $entryAt) { throw '未观测到可操作的验收入口' }
$screenshot = $env:ACCEPTANCE_SCREENSHOT
if ($screenshot) {
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public struct AcceptanceRect { public int Left; public int Top; public int Right; public int Bottom; }
public static class AcceptanceNativeWindow {
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr handle, out AcceptanceRect rect);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr handle, IntPtr dc, uint flags);
}
"@
  $captureStartedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $rect = New-Object AcceptanceRect
  if (-not [AcceptanceNativeWindow]::GetWindowRect($process.MainWindowHandle, [ref]$rect)) { throw '无法读取验收窗口边界' }
  $width = $rect.Right - $rect.Left
  $height = $rect.Bottom - $rect.Top
  $bitmap = New-Object System.Drawing.Bitmap($width, $height)
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $dc = $graphics.GetHdc()
  if (-not [AcceptanceNativeWindow]::PrintWindow($process.MainWindowHandle, $dc, 2)) { throw '无法捕获验收窗口' }
  $graphics.ReleaseHdc($dc)
  $bitmap.Save($screenshot, [System.Drawing.Imaging.ImageFormat]::Png)
  $graphics.Dispose()
  $bitmap.Dispose()
  $captureFinishedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
} else {
  $captureStartedAt = $entryAt
  $captureFinishedAt = $entryAt
}
[ordered]@{
  connectedAfterMs = $connectedAt - $startedAt
  entryAfterMs = $entryAt - $startedAt
  screenshotAfterEntryMs = $captureFinishedAt - $entryAt
  screenshotMs = $captureFinishedAt - $captureStartedAt
  windowTitle = $window.Current.Name
  entryName = $entryName
} | ConvertTo-Json -Compress
`;

const waitForWindowScript = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$processId = [int]$env:ACCEPTANCE_PID
$deadline = [DateTime]::UtcNow.AddSeconds(15)
while ([DateTime]::UtcNow -lt $deadline) {
  $process = Get-Process -Id $processId -ErrorAction SilentlyContinue
  if ($null -eq $process) { throw '失败关闭进程在窗口出现前退出' }
  if ($process.MainWindowHandle -ne [IntPtr]::Zero) {
    Add-Type -AssemblyName UIAutomationClient
    Add-Type -AssemblyName UIAutomationTypes
    $window = [System.Windows.Automation.AutomationElement]::FromHandle($process.MainWindowHandle)
    $elements = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
    $text = @($elements | ForEach-Object { $_.Current.Name } | Where-Object { $_ })
    [ordered]@{ title = $process.MainWindowTitle; text = $text } | ConvertTo-Json -Compress
    exit 0
  }
  Start-Sleep -Milliseconds 100
}
throw '未观测到失败关闭窗口'
`;

const closeScript = String.raw`
$ErrorActionPreference = 'Stop'
$processId = [int]$env:ACCEPTANCE_PID
for ($attempt = 1; $attempt -le 2; $attempt += 1) {
  $process = Get-Process -Id $processId -ErrorAction SilentlyContinue
  if ($null -eq $process) { exit 0 }
  $process.Refresh()
  if ($process.HasExited) { exit 0 }
  if ($process.CloseMainWindow()) {
    if ($process.WaitForExit(10000)) { exit 0 }
  }
  Start-Sleep -Milliseconds 500
}
throw '验收窗口未在两次正常关闭请求后退出，未强制结束进程'
`;

async function powershell(script, environment) {
  const result = await execFileAsync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      script,
    ],
    {
      env: { ...process.env, ...environment },
      windowsHide: true,
      maxBuffer: 1024 * 1024,
    },
  );
  return result.stdout.trim();
}

async function waitForWindow(child) {
  return JSON.parse(
    await powershell(waitForWindowScript, {
      ACCEPTANCE_PID: String(child.pid),
    }),
  );
}

async function waitForExit(child, timeoutMs = 10_000) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await Promise.race([
    new Promise((resolve) => child.once('exit', resolve)),
    delay(timeoutMs).then(() => {
      throw new Error('进程未在限定时间内正常退出，未强制结束进程');
    }),
  ]);
}

async function visibleWindowCount(executable) {
  const script = String.raw`
$ErrorActionPreference = 'Stop'
$executable = $env:ACCEPTANCE_EXECUTABLE
@(Get-Process | Where-Object { $_.Path -eq $executable -and $_.MainWindowHandle -ne [IntPtr]::Zero }).Count
`;
  return Number(
    await powershell(script, { ACCEPTANCE_EXECUTABLE: executable }),
  );
}

async function closeProcess(child) {
  await powershell(closeScript, { ACCEPTANCE_PID: String(child.pid) });
  if (child.exitCode === null && child.signalCode === null) {
    await Promise.race([
      new Promise((resolve) => child.once('exit', resolve)),
      delay(5000).then(() => {
        throw new Error('进程退出事件未到达，未强制结束进程');
      }),
    ]);
  }
}

async function observeProcess(child, startedAt, expectedEntry, screenshot) {
  const raw = await powershell(observeScript, {
    ACCEPTANCE_PID: String(child.pid),
    ACCEPTANCE_STARTED_AT: String(startedAt),
    ACCEPTANCE_ENTRY: expectedEntry,
    ACCEPTANCE_SCREENSHOT: screenshot || '',
  });
  return JSON.parse(raw);
}

async function waitForTiming(file, timeoutMs = 35_000) {
  const started = performance.now();
  const deadline = started + timeoutMs;
  while (performance.now() < deadline) {
    if (existsSync(file)) {
      const snapshot = JSON.parse(readFileSync(file, 'utf8'));
      if (snapshot.stages?.length === 6 && snapshot.t6Outcome) {
        return { snapshot, timingReadAfterMs: performance.now() - started };
      }
    }
    await delay(100);
  }
  throw new Error('启动计时未在限定时间内记录完整 T1—T6');
}

async function launch(executable, args) {
  const startedAt = Date.now();
  const child = spawn(executable, args, {
    windowsHide: false,
    stdio: 'ignore',
  });
  return { child, startedAt };
}

async function runSample({
  executable,
  root,
  acceptance,
  expectedEntry,
  screenshot,
  t0Argument = false,
}) {
  prepareAcceptance(root, null);
  const args = [`--user-data-dir=${path.join(root, 'profile')}`];
  if (acceptance) {
    args.push(`--acceptance-dir=${root}`);
    if (t0Argument) args.push(`--startup-t0-epoch-ms=PLACEHOLDER`);
  }
  const startedAt = Date.now();
  const actualArgs = args.map((value) =>
    value === '--startup-t0-epoch-ms=PLACEHOLDER'
      ? `--startup-t0-epoch-ms=${startedAt}`
      : value,
  );
  const child = spawn(executable, actualArgs, {
    windowsHide: false,
    stdio: 'ignore',
  });
  let observation;
  let timing;
  try {
    observation = await observeProcess(
      child,
      startedAt,
      expectedEntry,
      screenshot,
    );
    const timingFile = path.join(root, 'profile', 'startup-timing.json');
    timing = await waitForTiming(timingFile);
  } finally {
    await closeProcess(child);
  }
  const workspaceDirectory = acceptance
    ? path.join(root, 'workspace')
    : path.join(root, 'profile');
  const workspace = JSON.parse(
    readFileSync(path.join(workspaceDirectory, 'real-workspace.json'), 'utf8'),
  );
  if (workspace.projects.length !== 0 || workspace.tasks.length !== 0)
    throw new Error('干净首次使用出现了非预期项目或任务');
  return {
    ...elapsedMap(timing.snapshot),
    connected: observation.connectedAfterMs,
    entry: observation.entryAfterMs,
    screenshot: observation.screenshotAfterEntryMs,
    screenshotDuration: observation.screenshotMs,
    timingRead: timing.timingReadAfterMs,
    t0Source: timing.snapshot.t0Source,
    t6Outcome: timing.snapshot.t6Outcome,
    windowTitle: observation.windowTitle,
    entryName: observation.entryName,
  };
}

async function runReconnect({ executable, root }) {
  prepareAcceptance(root, null);
  const protocolRoot = path.join(root, 'protocols', '验收虚构项目');
  mkdirSync(protocolRoot, { recursive: true });
  const fixture = blankWorkspace(path.join(root, 'exports'));
  fixture.projects.push({
    id: 'acceptance-fixture-project',
    name: '验收虚构项目',
    path: protocolRoot,
    accessStatus: '已登记',
    source: 'manual',
    createdAt: '2026-11-28T00:00:00.000Z',
    protocolDirectory: '.project-task-manager',
    deployment: {
      projectRegistration: '完成',
      rules: '未接入',
      tools: '未接入',
      firstSync: '未同步',
    },
  });
  const workspaceFile = path.join(root, 'workspace', 'real-workspace.json');
  writeJson(workspaceFile, fixture);
  const profile = path.join(root, 'profile');
  writeJson(path.join(profile, 'workspace-location.json'), {
    schemaVersion: 1,
    directory: path.join(root, 'workspace'),
  });
  const startedAt = Date.now();
  const child = spawn(executable, [`--user-data-dir=${profile}`], {
    windowsHide: false,
    stdio: 'ignore',
  });
  let observation;
  let timing;
  try {
    observation = await observeProcess(child, startedAt, '展开项目面板', null);
    timing = await waitForTiming(path.join(profile, 'startup-timing.json'));
  } finally {
    await closeProcess(child);
  }
  const after = JSON.parse(readFileSync(workspaceFile, 'utf8'));
  if (
    after.projects[0]?.id !== fixture.projects[0].id ||
    after.tasks.length !== 0
  )
    throw new Error('显式接回未保留夹具身份或产生了任务');
  return {
    status: '通过',
    projectIdentityPreserved: true,
    taskCount: after.tasks.length,
    entryAfterMs: observation.entryAfterMs,
    t6Outcome: timing.snapshot.t6Outcome,
  };
}

async function runFailClosed({ executable, root }) {
  prepareAcceptance(root, blankWorkspace(path.join(root, 'exports')));
  const file = path.join(root, 'workspace', 'real-workspace.json');
  const invalid = blankWorkspace(path.join(root, 'exports'));
  invalid.projects.push({
    id: 'must-not-load',
    name: '不得加载',
    path: path.resolve(root, '..', 'outside'),
    accessStatus: '已登记',
    source: 'manual',
    createdAt: '2026-11-28T00:00:00.000Z',
    deployment: {
      projectRegistration: '完成',
      rules: '未接入',
      tools: '未接入',
      firstSync: '未同步',
    },
  });
  writeJson(file, invalid);
  const { child } = await launch(executable, [`--acceptance-dir=${root}`]);
  let windowDetails = null;
  try {
    windowDetails = await waitForWindow(child);
  } finally {
    await closeProcess(child);
  }
  if (
    !readFileSync(path.join(root, 'profile', 'startup.log'), 'utf8').includes(
      'app ready failed:',
    )
  )
    throw new Error('失败关闭场景未记录启动前拒绝原因');
  if (existsSync(path.join(root, 'logs', 'isolation-evidence.json')))
    throw new Error('失败关闭场景错误地写入了隔离成功证据');
  const timingFile = path.join(root, 'profile', 'startup-timing.json');
  if (
    existsSync(timingFile) &&
    JSON.parse(readFileSync(timingFile, 'utf8')).stages.some(
      (stage) => stage.phase !== 'T1',
    )
  )
    throw new Error('失败关闭场景错误地进入窗口启动阶段');
  return {
    status: '通过',
    exitCode: child.exitCode,
    window: windowDetails,
    successEvidenceAbsent: true,
    failureLogged: true,
  };
}

async function runSingleInstance({ executable, previousExecutable, root }) {
  prepareAcceptance(root, null);
  const args = [`--user-data-dir=${path.join(root, 'profile')}`];
  const { child: first } = await launch(executable, args);
  let sameReleaseExitCode = null;
  let crossVersion = null;
  try {
    console.error('[acceptance] single-instance: waiting for first startup');
    await waitForTiming(path.join(root, 'profile', 'startup-timing.json'));
    if ((await visibleWindowCount(executable)) !== 1)
      throw new Error('首个实例启动后可见窗口数不是 1');
    console.error('[acceptance] single-instance: launching same release');
    const { child: second } = await launch(executable, args);
    try {
      await waitForExit(second);
      sameReleaseExitCode = second.exitCode;
    } finally {
      await closeProcess(second);
    }
    if (first.exitCode !== null || first.signalCode !== null)
      throw new Error('同版本第二次启动异常关闭了首个实例');
    const sameReleaseWindows = await visibleWindowCount(executable);
    if (sameReleaseWindows !== 1)
      throw new Error(`同版本重复启动后可见窗口数为 ${sameReleaseWindows}`);
    if (previousExecutable) {
      console.error('[acceptance] single-instance: launching previous release');
      const { child: previous } = await launch(previousExecutable, args);
      let windowDetails = null;
      try {
        windowDetails = await waitForWindow(previous);
      } finally {
        await closeProcess(previous);
      }
      if (
        !windowDetails?.text?.some((text) =>
          text.includes('另一个版本或副本正在运行'),
        )
      )
        throw new Error(
          `跨版本启动未出现明确的旧版运行中提示：${JSON.stringify(windowDetails)}`,
        );
      if (first.exitCode !== null || first.signalCode !== null)
        throw new Error('旧版冲突提示异常关闭了当前版本实例');
      const currentWindows = await visibleWindowCount(executable);
      if (currentWindows !== 1)
        throw new Error(`跨版本提示后当前版本可见窗口数为 ${currentWindows}`);
      crossVersion = {
        status: '通过',
        previousExecutable,
        previousExitCode: previous.exitCode,
        previousWindow: windowDetails,
        currentVersionRemainedRunning: true,
        visibleCurrentWindows: currentWindows,
      };
    }
  } finally {
    console.error('[acceptance] single-instance: closing first instance');
    await closeProcess(first);
  }
  return {
    status: '通过',
    sameReleaseExitCode,
    sameReleaseVisibleWindows: 1,
    currentVersionClosedNormally: true,
    crossVersion,
  };
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  mkdirSync(path.dirname(options.report), { recursive: true });
  const before = protectedSnapshot(options.protectedWorkspace);
  const normalRoot = path.join(path.dirname(options.report), 'normal-profile');
  const normalSamples = [];
  for (let index = 0; index < options.samples; index += 1) {
    normalSamples.push(
      await runSample({
        executable: options.executable,
        root: normalRoot,
        acceptance: false,
        expectedEntry: '开始使用',
        screenshot:
          index === 0
            ? path.join(path.dirname(options.report), 'normal-first-use.png')
            : null,
      }),
    );
  }
  const acceptanceRoot = path.join(
    path.dirname(options.report),
    'acceptance-root',
  );
  const acceptanceSamples = [];
  for (let index = 0; index < options.samples; index += 1) {
    acceptanceSamples.push(
      await runSample({
        executable: options.executable,
        root: acceptanceRoot,
        acceptance: true,
        expectedEntry: '开始使用',
        screenshot:
          index === 0
            ? path.join(path.dirname(options.report), 'acceptance-blank.png')
            : null,
        t0Argument: true,
      }),
    );
  }
  const reconnect = await runReconnect({
    executable: options.executable,
    root: path.join(path.dirname(options.report), 'reconnect-root'),
  });
  const failClosed = await runFailClosed({
    executable: options.executable,
    root: path.join(path.dirname(options.report), 'fail-closed-root'),
  });
  const singleInstance = await runSingleInstance({
    executable: options.executable,
    previousExecutable: options.previousExecutable,
    root: path.join(path.dirname(options.report), 'single-instance-root'),
  });
  const after = protectedSnapshot(options.protectedWorkspace);
  const protectedUnchanged =
    before === null || JSON.stringify(before) === JSON.stringify(after);
  if (!protectedUnchanged)
    throw new Error('受保护真实工作区或项目协议哈希发生变化');
  const report = {
    schemaVersion: 1,
    completedAt: new Date().toISOString(),
    executable: options.executable,
    protectedData: {
      checked: before !== null,
      unchanged: protectedUnchanged,
      before,
      after,
    },
    normal: { samples: normalSamples, summary: summarize(normalSamples) },
    acceptance: {
      samples: acceptanceSamples,
      summary: summarize(acceptanceSamples),
    },
    reconnect,
    failClosed,
    singleInstance,
    limitations: [
      '未重启电脑；普通启动使用显式空白 profile，主体验结论不等同于用户日常已有工作区。',
    ],
    status: 'passed',
  };
  writeJson(options.report, report);
  console.log(
    JSON.stringify(
      { report: options.report, status: report.status, protectedUnchanged },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
});
