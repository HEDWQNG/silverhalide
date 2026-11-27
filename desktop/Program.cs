using System;
using System.Runtime.InteropServices;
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
                Application.Run(new MainForm());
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
