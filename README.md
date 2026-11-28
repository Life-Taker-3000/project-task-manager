# 项目任务管家

把 AI 开发对话整理成可追踪的任务、需求和开发回执，并支持选择后导出给开发工具。当前为 Windows 本地 Electron 桌面应用。

## 主要功能

- 只读采集本机 Codex 官方 `sessions/**/*.jsonl` 会话。
- 管理项目、需求、功能模块、任务和开发进度。
- 选择任务导出 Markdown，关联开发回执与导出批次。
- 检查项目身份，区分项目搬迁与独立副本，避免重复添加和重复导出。
- 真实工作区与演示工作区隔离，演示内容不会冒充真实结果。

## 下载与使用（普通用户）

正式版本请从 [Releases](https://github.com/Life-Taker-3000/project-task-manager/releases) 下载 Windows 便携 ZIP，文件名类似 `项目任务管家-win32-x64-版本号.zip`。

1. 把 ZIP 解压到一个可写目录，建议使用不含特殊字符的普通文件夹。
2. 保留解压后的完整目录，不要只复制其中的 EXE。
3. 双击完整目录中的 `项目任务管家.exe`。
4. 便携版不需要安装 Node.js、npm，也不会在启动时编译源码。

> GitHub Code 页面或源码 ZIP 提供的是源码，不是可直接使用的成品。根目录的 `开发启动项目任务管家.exe` 和 `Start-Project-Task-Manager-Dev.cmd` 仅供开发者从源码启动，普通用户不要使用。

预览版发布情况与可下载附件以 [Releases](https://github.com/Life-Taker-3000/project-task-manager/releases) 页面实际内容为准。

### 操作说明

1. 启动应用，点击 **“开始使用”**。
2. 在左侧点击 **“添加项目”**，选择项目文件夹并确认名称。
3. 完成开发讨论后，点击 **“刷新”** 更新任务和开发结果。
4. 进入 **“对话与任务”**，选择需要交给开发工具的任务，再点击导出。
5. 需要重新查看引导时，进入 **“设置与诊断 → 帮助 → 操作引导”**。

数据默认保存在本机，不上传云端。新环境只建立合法空白工作区，不会自动加载旧名称目录中的个人历史数据；确需接回时，在“设置与诊断”中明确选择历史工作区或已有工作区，原项目身份、任务和回执保持不变。AI 整理依赖本机已安装并登录的 Qoder CLI；未接通或失败时会明确提示。Claude Code、Cursor 等工具的适配器尚未接通。

## 源码开发

### 环境要求

- Windows 10/11 x64。
- Node.js **22.13.0 或更高版本**；本轮实际验证版本为 Node.js 24.22.1。
- npm 随 Node.js 安装。
- 首次安装依赖需要网络，后续开发启动不需要普通用户安装任何系统级程序。

```bash
npm ci
npm run start:dev
```

`start:dev` 会检查 Node 版本和 5187 开发端口，显示编译阶段，并把 stdout、stderr 与退出码写入 `logs/dev-start-*.log`。等待超过 3 分钟仍未就绪时会提示“仍在编译或启动”，不会自动结束进程。

也可以运行不带诊断包装的 Forge 原始命令：

```bash
npm start
```

源码根目录还保留两个明确标注的开发入口：

- `开发启动项目任务管家.exe`：带标准图标的 Windows 包装器，调用开发 CMD。
- `Start-Project-Task-Manager-Dev.cmd`：供命令行排查使用。

重新编译开发包装器：

```bash
npm run launcher:build
```

开发包装器日志位于 `logs/dev-launcher.log`，详细 Forge 日志位于 `logs/dev-start-*.log`。应用主进程会在本机用户数据目录写入 `startup.log`，用于记录窗口创建、界面加载和启动失败原因。

### 图标

权威 SVG 源文件位于 `resources/logo.svg`，不依赖仓库外目录。需要重建并校验透明 PNG、多尺寸 ICO 时运行：

```bash
npm run icons:generate
```

`resources/icon.svg`、`resources/icon.png`、`resources/icon.ico` 是纳入版本管理的应用资源；`node_modules`、`.webpack`、`.qoder`、`out`、`logs` 和本地工作区数据不纳入版本管理。

## 校验与打包

```bash
npm test
npm run typecheck
npm run lint
npm run make:zip
```

- `npm run package`：生成未安装的应用目录。
- `npm run make:zip`：只生成 Windows 便携 ZIP，是普通用户推荐产物。
- `npm run make`：运行全部 Maker；Squirrel 安装包在当前中文路径下仍可能因 `rcedit.exe` 无法加载 `Setup.exe` 而失败，不影响单独生成 ZIP。

ZIP 默认输出到 `out/make/zip/win32/x64/`。发布前需核对版本、来源提交、附件名、SHA-256、归档内容及隐私范围；源码 ZIP 与 Release 便携 ZIP 不能混用。

### 独立版本交付

正式交付固定输出到：

```text
D:\Users\Administrator\Desktop\工作\软件输出\项目任务管家\<版本号>\
```

每个版本独立保存完整 `应用` 目录、对应 ZIP、版本说明、验证记录和校验清单。同版本目录已存在时拒绝覆盖；内容变化必须递增版本，不借用或改写其他版本入口。

```bash
npm run release:archive
npm run release:complete -- "<版本目录>" --verification "<验收 JSON 文件>"
```

`release:archive` 复用 Forge ZIP，先检查清洁范围、版本和文件哈希，再以 `prepared` 状态建立版本目录。必须从该目录的真实 EXE 完成冷／热启动、零项目、ZIP 中文含空格副本、单实例与跨版本验收后，才能执行 `release:complete`。无法写入固定目录时直接报错，不静默改道。

Windows 验收不能只设置 `APPDATA`／`LOCALAPPDATA`：Electron 可能继续使用系统 Known Folder。受控验收使用 `--acceptance-dir=<根目录>`，根目录必须包含 `acceptance.json`；应用会在窗口和同步前验证 profile、appData、工作区、协议、导出和日志的实际绝对路径。普通测量可使用 `npm run acceptance:runtime -- --executable=<EXE> --report=<JSON> --protected-workspace=<real-workspace.json>`，脚本只保存真实数据的哈希元数据，不复制个人正文。正式成品忽略开发后台和数据目录环境变量，不自动生成体验项目。

长期检查项与回执格式见仓库外项目文档 `docs/项目任务管家发布检查清单与开发回执模板.md`。

## 目录说明

- `src/main`：Electron 主进程、本地数据、项目文件和会话采集。
- `src/ui`：React 界面与页面。
- `src/shared`：共享模型、任务身份和项目协议。
- `resources`：应用图标与权威 Logo 源文件。
- `scripts`：开发启动诊断、启动器构建、图标生成、无调试器运行时验收和清洁归档脚本。

## 许可证

MIT License，详见 [LICENSE](LICENSE)。
