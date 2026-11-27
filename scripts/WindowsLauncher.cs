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
        string script = Path.Combine(root, "Start-Project-Task-Manager.cmd");

        if (!File.Exists(script))
        {
            MessageBox.Show(
                "未找到启动脚本 Start-Project-Task-Manager.cmd。\n请确认项目文件完整。",
                "项目任务管家",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
            return;
        }

        try
        {
            Process.Start(new ProcessStartInfo
            {
                FileName = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.System),
                    "cmd.exe"),
                Arguments = "/d /c call \"" + script + "\"",
                WorkingDirectory = root,
                UseShellExecute = false,
                CreateNoWindow = false
            });
        }
        catch (Exception error)
        {
            MessageBox.Show(
                "启动失败：\n" + error.Message,
                "项目任务管家",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
        }
    }
}
