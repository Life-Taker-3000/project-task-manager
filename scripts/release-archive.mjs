import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  copyFile,
  cp,
  lstat,
  mkdir,
  readFile,
  readdir,
  rename,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { extractFile, listPackage } from '@electron/asar';
import JSZip from 'jszip';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDirectory, '..');
const defaultOutputRoot =
  'D:\\Users\\Administrator\\Desktop\\工作\\软件输出\\项目任务管家';
const privatePathMarkers = [
  'D:\\Users\\Administrator',
  'D:/Users/Administrator',
];

function parseArguments(argv) {
  const options = {
    outputRoot: defaultOutputRoot,
    complete: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--complete') options.complete = true;
    else if (argument === '--output-root') {
      index += 1;
      if (!argv[index]) throw new Error('--output-root 缺少目录');
      options.outputRoot = path.resolve(argv[index]);
    } else if (argument === '--package-dir') {
      index += 1;
      if (!argv[index]) throw new Error('--package-dir 缺少目录');
      options.packageDirectory = path.resolve(argv[index]);
    } else if (argument === '--zip') {
      index += 1;
      if (!argv[index]) throw new Error('--zip 缺少文件');
      options.zipPath = path.resolve(argv[index]);
    } else if (argument === '--verification') {
      index += 1;
      if (!argv[index]) throw new Error('--verification 缺少文件');
      options.verificationPath = path.resolve(argv[index]);
    } else if (argument.startsWith('--')) {
      throw new Error(`未知参数：${argument}`);
    } else {
      options.versionDirectory = path.resolve(argument);
    }
  }
  return options;
}

async function exists(target) {
  try {
    await lstat(target);
    return true;
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
}

async function collectFiles(directory, prefix = '') {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries.sort((left, right) =>
    left.name.localeCompare(right.name),
  )) {
    const absolute = path.join(directory, entry.name);
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    const stats = await lstat(absolute);
    if (stats.isSymbolicLink())
      throw new Error(`发布内容不允许符号链接：${relative}`);
    if (stats.isDirectory())
      files.push(...(await collectFiles(absolute, relative)));
    else if (stats.isFile()) files.push(relative);
    else throw new Error(`发布内容包含不支持的文件类型：${relative}`);
  }
  return files.sort();
}

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

function assertCleanRelativePath(relativePath, { insideAsar = false } = {}) {
  const normalized = relativePath.replaceAll('\\', '/').replace(/^\/+/, '');
  const forbidden = [
    /(^|\/)\.git(\/|$)/,
    /(^|\/)\.qoder(\/|$)/,
    /(^|\/)\.project-task-manager(\/|$)/,
    /(^|\/)\.codex-task-manager(\/|$)/,
    /(^|\/)(?:real|demo)-workspace\.json$/i,
    /(^|\/)Start-[^/]*\.cmd$/i,
    /(^|\/)开发启动[^/]*\.exe$/,
    /(^|\/)\.env(?:\.[^/]*)?$/i,
    /(^|\/)(?:acceptance|isolation-evidence|startup-timing|active-instance|workspace-location)\.json$/i,
    /(^|\/)final-entry(?:-evidence\.json|\.png)$/i,
    /\.(?:log|pem|key)$/i,
  ];
  if (!insideAsar) {
    forbidden.push(/^node_modules\//, /(^|\/)logs(\/|$)/);
  } else {
    forbidden.push(
      /^src\//,
      /^scripts\//,
      /^docs\//,
      /^[^/]+\.tsx?$/,
      /^forge\.config\.mts$/,
    );
  }
  if (forbidden.some((pattern) => pattern.test(normalized)))
    throw new Error(`发布内容包含禁止文件：${normalized}`);
}

async function collectApplicationFiles(applicationDirectory) {
  const files = await collectFiles(applicationDirectory);
  for (const file of files) assertCleanRelativePath(file);
  const records = [];
  for (const file of files) {
    const absolute = path.join(applicationDirectory, ...file.split('/'));
    records.push({
      path: `应用/${file}`,
      bytes: (await lstat(absolute)).size,
      sha256: await sha256(absolute),
    });
    await assertNoPrivateMarkers(absolute);
  }
  return records;
}

function includesMarker(buffer, marker) {
  return (
    buffer.includes(Buffer.from(marker, 'utf8')) ||
    buffer.includes(Buffer.from(marker, 'utf16le'))
  );
}

async function assertNoPrivateMarkers(file) {
  const buffer = await readFile(file);
  for (const marker of privatePathMarkers) {
    if (includesMarker(buffer, marker))
      throw new Error(`发布内容包含开发者绝对路径：${path.basename(file)}`);
  }
}

async function inspectAsar(asarPath, expectedVersion) {
  const files = listPackage(asarPath);
  for (const file of files) assertCleanRelativePath(file, { insideAsar: true });
  const metadata = JSON.parse(
    extractFile(asarPath, 'package.json').toString('utf8'),
  );
  if (metadata.version !== expectedVersion)
    throw new Error(`app.asar 版本不一致：${metadata.version}`);
  if (metadata.author !== 'Life-Taker-3000')
    throw new Error('app.asar 公开作者信息不一致');
  await assertNoPrivateMarkers(asarPath);
  return files.length;
}

async function verifyForgeZip(zipPath, applicationRecords, executableName) {
  const zip = await JSZip.loadAsync(await readFile(zipPath));
  const entries = new Map(
    Object.keys(zip.files)
      .filter((name) => !zip.files[name].dir)
      .map((name) => [name.replaceAll('\\', '/'), name]),
  );
  const executableEntry = [...entries.keys()].find(
    (name) => name === executableName || name.endsWith(`/${executableName}`),
  );
  if (!executableEntry) throw new Error('Forge ZIP 缺少应用 EXE');
  const root = executableEntry.slice(0, -executableName.length);
  const expectedNames = new Set(
    applicationRecords.map(
      (record) => `${root}${record.path.slice('应用/'.length)}`,
    ),
  );
  for (const name of entries.keys())
    assertCleanRelativePath(name.slice(root.length));
  if (entries.size !== expectedNames.size)
    throw new Error(
      `Forge ZIP 文件数量不一致：${entries.size}/${expectedNames.size}`,
    );
  for (const name of expectedNames) {
    if (!entries.has(name)) throw new Error(`Forge ZIP 缺少文件：${name}`);
  }
  for (const name of expectedNames) {
    const record = applicationRecords.find(
      (item) => `${root}${item.path.slice('应用/'.length)}` === name,
    );
    if (!record) throw new Error(`Forge ZIP 缺少应用清单记录：${name}`);
    const content = await zip.file(entries.get(name)).async('nodebuffer');
    for (const marker of privatePathMarkers) {
      if (includesMarker(content, marker))
        throw new Error(
          `Forge ZIP 包含开发者绝对路径：${name.slice(root.length)}`,
        );
    }
    const digest = createHash('sha256').update(content).digest('hex');
    if (digest !== record.sha256)
      throw new Error(`Forge ZIP 文件哈希不一致：${name.slice(root.length)}`);
  }
  return entries.size;
}

async function findPackageDirectory(outDirectory, version, productName) {
  const candidates = [
    path.join(outDirectory, version, `${productName}-win32-x64`),
    path.join(outDirectory, `${productName}-win32-x64`),
  ];
  for (const candidate of candidates) {
    if (await exists(path.join(candidate, `${productName}.exe`)))
      return candidate;
  }
  if (!(await exists(outDirectory))) throw new Error('尚未生成 Forge 打包目录');
  const versions = await readdir(outDirectory, { withFileTypes: true });
  for (const entry of versions) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(
      outDirectory,
      entry.name,
      `${productName}-win32-x64`,
    );
    if (await exists(path.join(candidate, `${productName}.exe`)))
      return candidate;
  }
  throw new Error('未找到 Forge 完整应用目录，请先运行 npm run make:zip');
}

function gitSource() {
  try {
    const commit = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: projectRoot,
      encoding: 'utf8',
    }).trim();
    const dirty = Boolean(
      execFileSync('git', ['status', '--porcelain'], {
        cwd: projectRoot,
        encoding: 'utf8',
      }).trim(),
    );
    return { repository: 'github', commit, worktreeDirty: dirty };
  } catch {
    return { repository: 'github', commit: null, worktreeDirty: null };
  }
}

function versionNotes(version) {
  return `# 项目任务管家 ${version}\n\n- 平台：Windows x64 便携版\n- 启动：进入“应用”目录，双击“项目任务管家.exe”。\n- 不需要 Node.js、npm，不会在启动时编译源码或显示开发命令行。\n- 保留完整“应用”目录，不要只复制 EXE。\n- 首次启动显示无项目首页；正式成品不自动生成或展示内置体验项目。\n- 首次启动建立合法空白工作区，不自动导入旧名称目录中的个人历史数据；可在设置中明确接回。
- 新旧版本使用同一用户 profile 时请先退出旧版；跨版本冲突不会自动结束进程。
- 受控验收使用 --acceptance-dir=<根目录>，必须提供 acceptance.json，并先验证 profile、appData、工作区、协议、导出和日志路径。\n- 本目录未提供安装包或全局桌面快捷方式。\n- ZIP 解压到新位置后仍可直接运行其中的 EXE。\n\n源代码回退请使用对应的源码基线；用户数据不随版本回退清空。\n`;
}

function pendingVerification(version) {
  return `# ${version} 验证记录\n\n状态：待最终入口验收。\n\n必须分别确认干净首次使用、显式历史接回、隔离失败保护、真实工作区与项目协议前后哈希、验收材料脱敏、T0—T6 分阶段计时、真实 EXE、冷/热启动、无黑窗、无编译、ZIP 中文空格路径、单实例和跨版本行为。必检项未通过时保持 prepared，不得标记完成。\n`;
}

async function archiveRelease(options) {
  const packageJson = JSON.parse(
    await readFile(path.join(projectRoot, 'package.json'), 'utf8'),
  );
  const version = packageJson.version;
  const productName = packageJson.productName;
  const outDirectory = path.resolve(
    projectRoot,
    process.env.PROJECT_TASK_MANAGER_OUT_DIR || 'out',
  );
  const packageDirectory =
    options.packageDirectory ||
    (await findPackageDirectory(outDirectory, version, productName));
  const zipPath =
    options.zipPath ||
    path.join(
      outDirectory,
      'make',
      'zip',
      'win32',
      'x64',
      `${productName}-win32-x64-${version}.zip`,
    );
  const finalDirectory = path.join(options.outputRoot, version);
  if (await exists(finalDirectory))
    throw new Error(`同版本正式目录已存在，拒绝覆盖：${version}`);
  if (!(await exists(path.join(packageDirectory, 'resources', 'app.asar'))))
    throw new Error('Forge 应用目录缺少 resources/app.asar');
  if (!(await exists(zipPath))) throw new Error(`Forge ZIP 不存在：${zipPath}`);

  await mkdir(options.outputRoot, { recursive: true });
  const stagingDirectory = path.join(
    options.outputRoot,
    `${version}.incoming-${Date.now()}`,
  );
  await mkdir(stagingDirectory);
  const applicationDirectory = path.join(stagingDirectory, '应用');
  const executablePath = path.join(applicationDirectory, `${productName}.exe`);
  const asarPath = path.join(applicationDirectory, 'resources', 'app.asar');
  await cp(packageDirectory, applicationDirectory, { recursive: true });
  const applicationRecords =
    await collectApplicationFiles(applicationDirectory);
  const asarFileCount = await inspectAsar(asarPath, version);
  await assertNoPrivateMarkers(executablePath);
  const zipFileName = `${productName}-win32-x64-${version}.zip`;
  const stagedZipPath = path.join(stagingDirectory, zipFileName);
  await copyFile(zipPath, stagedZipPath);
  const zipFileCount = await verifyForgeZip(
    stagedZipPath,
    applicationRecords,
    `${productName}.exe`,
  );
  const zipHash = await sha256(stagedZipPath);
  await writeFile(
    path.join(stagingDirectory, '版本说明.md'),
    versionNotes(version),
    'utf8',
  );
  await writeFile(
    path.join(stagingDirectory, '验证记录.md'),
    pendingVerification(version),
    'utf8',
  );
  const manifest = {
    schemaVersion: 1,
    product: productName,
    version,
    platform: 'win32',
    arch: 'x64',
    format: 'portable-zip',
    source: gitSource(),
    counts: {
      applicationFiles: applicationRecords.length,
      asarFiles: asarFileCount,
      zipFiles: zipFileCount,
    },
    files: [
      ...applicationRecords,
      {
        path: zipFileName,
        bytes: (await lstat(stagedZipPath)).size,
        sha256: zipHash,
      },
    ],
  };
  await writeFile(
    path.join(stagingDirectory, '校验清单.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  );
  await writeFile(
    path.join(stagingDirectory, 'release-status.json'),
    `${JSON.stringify({ version, status: 'prepared', createdAt: new Date().toISOString() }, null, 2)}\n`,
    'utf8',
  );
  await rename(stagingDirectory, finalDirectory);
  return {
    version,
    directory: finalDirectory,
    zip: path.join(finalDirectory, zipFileName),
    sha256: zipHash,
    status: 'prepared',
  };
}

function verificationMarkdown(version, verification) {
  const checks = Array.isArray(verification.checks) ? verification.checks : [];
  const lines = [
    `# ${version} 验证记录`,
    '',
    `- 验收时间：${verification.completedAt || new Date().toISOString()}`,
    `- 执行环境：${verification.environment || 'Windows'}`,
    `- 最终入口：${verification.executable || '应用/项目任务管家.exe'}`,
    '',
    '| 检查项 | 结果 | 说明 |',
    '| --- | --- | --- |',
  ];
  for (const check of checks) {
    const detail = String(check.detail || '')
      .replaceAll('|', '\\|')
      .replaceAll('\n', ' ');
    lines.push(`| ${check.name} | ${check.status} | ${detail} |`);
  }
  lines.push('', '## 限制', '');
  const limitations = Array.isArray(verification.limitations)
    ? verification.limitations
    : [];
  lines.push(...limitations.map((item) => `- ${item}`));
  if (!limitations.length) lines.push('- 无额外限制。');
  return `${lines.join('\n')}\n`;
}

async function completeRelease(options) {
  if (!options.versionDirectory || !options.verificationPath)
    throw new Error('完成验收需要版本目录和 --verification JSON 文件');
  const statusPath = path.join(options.versionDirectory, 'release-status.json');
  const status = JSON.parse(await readFile(statusPath, 'utf8'));
  if (status.status !== 'prepared')
    throw new Error(`当前目录状态不是 prepared：${status.status}`);
  const verification = JSON.parse(
    await readFile(options.verificationPath, 'utf8'),
  );
  if (verification.version !== status.version)
    throw new Error('验收记录版本与交付目录不一致');
  if (!Array.isArray(verification.checks) || !verification.checks.length)
    throw new Error('验收记录缺少检查项');
  if (verification.checks.some((check) => check.status !== '通过'))
    throw new Error('存在未通过的检查项，不能标记完成');
  await writeFile(
    path.join(options.versionDirectory, '验证记录.md'),
    verificationMarkdown(status.version, verification),
    'utf8',
  );
  const completedAt = new Date().toISOString();
  status.status = 'complete';
  status.completedAt = completedAt;
  await writeFile(statusPath, `${JSON.stringify(status, null, 2)}\n`, 'utf8');
  await writeFile(
    path.join(options.versionDirectory, '.complete.json'),
    `${JSON.stringify({ version: status.version, completedAt, verificationSha256: await sha256(options.verificationPath) }, null, 2)}\n`,
    { encoding: 'utf8', flag: 'wx' },
  );
  return {
    version: status.version,
    directory: options.versionDirectory,
    status: 'complete',
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const options = parseArguments(process.argv.slice(2));
    const result = options.complete
      ? await completeRelease(options)
      : await archiveRelease(options);
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

export {
  assertCleanRelativePath,
  collectApplicationFiles,
  completeRelease,
  verifyForgeZip,
};
