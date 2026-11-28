import { spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync } from 'node:fs';
import { createConnection } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);
const logDirectory = path.join(projectRoot, 'logs');
const startedAt = new Date();
const stamp =
  [
    startedAt.getFullYear(),
    String(startedAt.getMonth() + 1).padStart(2, '0'),
    String(startedAt.getDate()).padStart(2, '0'),
  ].join('-') +
  '-' +
  [
    String(startedAt.getHours()).padStart(2, '0'),
    String(startedAt.getMinutes()).padStart(2, '0'),
    String(startedAt.getSeconds()).padStart(2, '0'),
  ].join('');
const logPath = path.join(logDirectory, `dev-start-${stamp}.log`);
mkdirSync(logDirectory, { recursive: true });
const logStream = createWriteStream(logPath, { flags: 'a' });
const childEnv = { ...process.env };
delete childEnv.PROJECT_TASK_MANAGER_BACKGROUND;
let electronStarted = false;

function report(message) {
  const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  const line = `[${time}] ${message}`;
  console.log(line);
  logStream.write(`${line}\n`);
}

function reportOutput(buffer) {
  const text = stripVTControlCharacters(buffer).trim();
  if (!text) return;
  for (const line of text.split(/\r?\n/)) {
    report(line);
    if (/Checking your system/i.test(line)) report('阶段：检查开发环境');
    if (/Loading configuration/i.test(line))
      report('阶段：加载 Electron Forge 配置');
    if (/Preparing native dependencies/i.test(line))
      report('阶段：准备原生依赖');
    if (/Compiling main process code/i.test(line)) report('阶段：编译主进程');
    if (/Launching dev servers for renderer process code/i.test(line)) {
      report('阶段：编译界面并启动开发服务器');
    }
    if (/App running/i.test(line)) report('阶段：Electron 应用已启动');
    if (/\[Main Process\].*(building|compiled)/i.test(line)) {
      report('阶段：主进程编译中或已完成');
    }
    if (/\[Preload \(web\)\].*compiled/i.test(line)) {
      report('阶段：预加载脚本编译完成');
    }
    if (/\[Renderer \(web\)\].*compiled/i.test(line)) {
      report('阶段：界面编译完成');
    }
    if (/DevTools listening/i.test(line)) {
      electronStarted = true;
      report('阶段：Electron 已启动');
    }
  }
}

function commandForPlatform(command, args) {
  if (process.platform !== 'win32') return { command, args };
  return {
    command: process.env.ComSpec || 'cmd.exe',
    args: ['/d', '/s', '/c', `call ${command} ${args.join(' ')}`],
  };
}

function run(command, args) {
  return new Promise((resolve) => {
    report(`执行：${command} ${args.join(' ')}`);
    const launch = commandForPlatform(command, args);
    let child;
    try {
      child = spawn(launch.command, launch.args, {
        cwd: projectRoot,
        env: childEnv,
        stdio: ['inherit', 'pipe', 'pipe'],
        windowsHide: false,
      });
    } catch (error) {
      report(`无法启动子进程：${error.message}`);
      resolve({ code: 1, signal: null, stdout: '', stderr: '' });
      return;
    }
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      reportOutput(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
      reportOutput(chunk);
    });
    child.on('error', (error) => {
      report(`无法启动子进程：${error.message}`);
    });
    child.on('close', (code, signal) => {
      resolve({ code, signal, stdout, stderr });
    });
  });
}

function isPortInUse(port) {
  return new Promise((resolve) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    const finish = (inUse) => {
      socket.destroy();
      resolve(inUse);
    };
    socket.setTimeout(500);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function main() {
  report(`开发启动诊断已开始，日志：${logPath}`);
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 13)) {
    throw new Error(`当前 Node.js ${process.versions.node} 不满足 >=22.13.0`);
  }
  report(`Node.js ${process.versions.node}，最低要求 >=22.13.0`);
  if (process.env.PROJECT_TASK_MANAGER_BACKGROUND === '1') {
    report(
      '已移除继承的 PROJECT_TASK_MANAGER_BACKGROUND=1，避免开发窗口隐藏；后台模式请直接使用 npm start -- --background。',
    );
  }

  if (await isPortInUse(5187)) {
    throw new Error(
      '开发端口 5187 已被占用；请先确认是否已有开发实例，未自动切换端口。',
    );
  }

  const forgeCommand = path.join(
    projectRoot,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'electron-forge.cmd' : 'electron-forge',
  );
  if (!existsSync(forgeCommand)) {
    report('未发现 Electron Forge，开始安装锁定依赖。');
    const install = await run(
      process.platform === 'win32' ? 'npm.cmd' : 'npm',
      ['ci'],
    );
    if (install.code !== 0) {
      throw new Error(`依赖安装失败，退出码 ${install.code ?? 'unknown'}`);
    }
    report('阶段：依赖安装完成');
  }

  report('阶段：启动 Electron Forge 开发流程');
  const app = run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['start']);
  let appResult = null;
  void app.then((result) => {
    appResult = result;
  });

  const deadline = Date.now() + 180_000;
  let ready = false;
  while ((!ready || !electronStarted) && !appResult && Date.now() < deadline) {
    ready = await isPortInUse(5187);
    if (!ready) await delay(500);
  }

  if (ready && electronStarted) {
    report('开发服务器 5187 与 Electron 已就绪；窗口可能仍在加载。');
  } else if (ready) {
    report('开发服务器 5187 已就绪；Electron 尚未启动。');
  } else if (!appResult) {
    report('已等待 3 分钟，应用仍在编译或启动；不会自动结束进程。');
    report(`请查看日志：${logPath}`);
  }

  const result = await app;
  if ((!ready || !electronStarted) && result.code !== 0) {
    throw new Error(
      `开发启动失败，退出码 ${result.code ?? result.signal ?? 'unknown'}`,
    );
  }
  report(
    `开发进程已退出，退出码 ${result.code ?? 'unknown'}，信号 ${result.signal ?? 'none'}`,
  );
  report(`日志：${logPath}`);
  if (result.code !== 0) process.exitCode = result.code;
}

main()
  .catch((error) => {
    report(`启动失败：${error.message}`);
    report(`日志：${logPath}`);
    process.exitCode = 1;
  })
  .finally(() => {
    logStream.end();
  });
