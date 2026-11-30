using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace Silverhalide.Desktop
{
    internal static class Program
    {
        /// <summary>单实例互斥体名（Local\ 前缀=当前用户会话，不跨用户冲突）</summary>
        private const string MutexName = @"Local\Silverhalide.Desktop.SingleInstance";

        [STAThread]
        private static void Main()
        {
            // 任何未捕获异常都落到可见的提示框与 error.log，避免进程静默退出（用户感知为“闪退”）
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
            Application.ThreadException += (s, e) => CrashReporter.Show(null, e.Exception);
            AppDomain.CurrentDomain.UnhandledException +=
                (s, e) => CrashReporter.Show(null, e.ExceptionObject as Exception);

            bool createdNew;
            using (var mutex = new Mutex(true, MutexName, out createdNew))
            {
                if (!createdNew)
                {
                    // 已有实例：把它的窗口拉到前台后退出
                    ActivateExistingInstance();
                    return;
                }

                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                try
                {
                    Application.Run(new MainForm());
                }
                catch (Exception ex)
                {
                    CrashReporter.Show(null, ex);
                }
                GC.KeepAlive(mutex);
            }
        }

        private static void ActivateExistingInstance()
        {
            IntPtr handle = NativeMethods.FindWindow(null, MainForm.WindowTitle);
            if (handle == IntPtr.Zero) return;

            if (NativeMethods.IsIconic(handle))
            {
                NativeMethods.ShowWindow(handle, NativeMethods.SW_RESTORE);
            }
            NativeMethods.SetForegroundWindow(handle);
        }
    }

    /// <summary>
    /// 兜底崩溃报告：写 %LOCALAPPDATA%\Silverhalide\error.log 并弹窗，
    /// 让远程用户能把真实错误信息反馈回来，而不是只看到“闪退”。
    /// </summary>
    internal static class CrashReporter
    {
        internal static string LogPath { get; } = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Silverhalide", "error.log");

        internal static void Show(IWin32Window owner, Exception ex)
        {
            string detail = ex == null ? "未知错误" : ex.ToString();
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(LogPath));
                File.AppendAllText(LogPath,
                    $"[{DateTime.Now:yyyy-MM-dd HH:mm:ss}] {detail}\r\n\r\n", Encoding.UTF8);
            }
            catch (Exception)
            {
                // 日志写不进去也不能让错误提示本身失败
            }

            MessageBox.Show(owner,
                "程序遇到问题：\r\n\r\n" + (ex == null ? "" : ex.Message) +
                "\r\n\r\n详细信息已写入：\r\n" + LogPath,
                MainForm.WindowTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    internal static class NativeMethods
    {
        internal const int SW_RESTORE = 9;

        [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        internal static extern IntPtr FindWindow(string className, string windowName);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        internal static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        internal static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        internal static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    }
}
