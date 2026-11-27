# 项目任务管家

把 AI 开发对话整理成可追踪的任务、需求和开发回执，并支持选择后导出给开发工具。当前为 Windows 本地 Electron 桌面应用。

## 主要功能

- 只读采集本机 Codex 官方 `sessions/**/*.jsonl` 会话。
- 管理项目、需求、功能模块、任务和开发进度。
- 选择任务导出 Markdown，关联开发回执与导出批次。
- 检查项目身份，区分项目搬迁与独立副本，避免重复添加和重复导出。
- 真实工作区与演示工作区隔离，演示内容不会冒充真实结果。

## 使用说明

1. 启动应用，点击 **“开始使用”**。
2. 在左侧点击 **“添加项目”**，选择项目文件夹并确认名称。
3. 完成开发讨论后，点击 **“刷新”** 更新任务和开发结果。
4. 进入 **“对话与任务”**，勾选需要交给开发工具的任务，再点击导出。
5. 需要重新查看引导时，进入 **“设置与诊断 → 帮助 → 操作引导”**。

数据默认保存在本机，不上传云端。AI 整理依赖本机已安装并登录的 Qoder CLI；未接通或失败时会明确提示。Claude Code、Cursor 等工具的适配器尚未接通。

## 本地运行

Windows 可直接双击 `项目任务管家.exe`。启动器使用项目标准图标，会检查 Node.js 和 npm，缺少依赖时自动安装；`Start-Project-Task-Manager.cmd` 保留供排查启动问题。需要重新编译启动器时运行 `npm run launcher:build`。

也可以手动执行以下命令，建议使用 Node.js 22 或更高版本：

```bash
npm ci
npm start
```

## 校验与打包

```bash
npm test
npm run typecheck
npm run lint
npm run package
```

`npm run package` 生成未安装的应用目录。Windows 安装包可使用 `npm run make`；当前中文路径下 Squirrel 安装包构建可能失败。

## 目录说明

- `src/main`：Electron 主进程、本地数据、项目文件和会话采集。
- `src/ui`：React 界面与页面。
- `src/shared`：共享模型、任务身份和项目协议。
- `resources`：应用图标。
- `scripts`：图标生成脚本。

## 许可证

MIT License，详见 [LICENSE](LICENSE)。
