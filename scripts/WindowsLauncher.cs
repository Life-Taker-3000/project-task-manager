using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        string script = Path.Combine(root, "Start-Project-Task-Manager-Dev.cmd");

        if (!File.Exists(script))
        {
            MessageBox.Show(
                "未找到开发启动脚本 Start-Project-Task-Manager-Dev.cmd。\n请确认项目文件完整。",
                "项目任务管家开发启动器",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
            return;
        }

        string logDirectory = Path.Combine(root, "logs");
        Directory.CreateDirectory(logDirectory);
        string logPath = Path.Combine(logDirectory, "dev-launcher.log");

        try
        {
            ProcessStartInfo startInfo = new ProcessStartInfo
            {
                FileName = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.System),
                    "cmd.exe"),
                Arguments = "/d /c call \"" + script + "\"",
                WorkingDirectory = root,
                UseShellExecute = false,
                CreateNoWindow = false
            };
            File.AppendAllText(
                logPath,
                DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " launcher started" + Environment.NewLine);

            using (Process process = Process.Start(startInfo))
            {
                process.WaitForExit();
                File.AppendAllText(
                    logPath,
                    DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " exit=" + process.ExitCode + Environment.NewLine);
                if (process.ExitCode != 0)
                {
                    MessageBox.Show(
                        "开发启动失败，退出码：" + process.ExitCode + "\n日志：" + logPath,
                        "项目任务管家开发启动器",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error);
                }
            }
        }
        catch (Exception error)
        {
            File.AppendAllText(
                logPath,
                DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " error=" + error + Environment.NewLine);
            MessageBox.Show(
                "启动失败：\n" + error.Message + "\n日志：" + logPath,
                "项目任务管家开发启动器",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
        }
    }
}
