using System;
using System.Drawing;
using System.IO;
using System.Text;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Silverhalide.Desktop
{
    /// <summary>
    /// 主窗口：用 WebView2 承载纯前端产物 dist/。
    ///
    /// 关键点：不另起 HTTP 服务，改用虚拟主机名映射（app.local → dist 目录）。
    /// 该映射给出的 https:// 源属于安全上下文，File System Access API
    /// （showDirectoryPicker）与 blob 下载均可正常工作，与浏览器行为一致。
    /// </summary>
    internal sealed class MainForm : Form
    {
        internal const string WindowTitle = "Silverhalide · 创意胶片边框";
        private const string VirtualHost = "app.local";
        private const string StartUrl = "https://" + VirtualHost + "/index.html";

        private readonly WebView2 _webView;
        private CoreWebView2DownloadOperation _smokeDownload;
        private CoreWebView2 _core;
        private Updater _activeUpdater;

        internal MainForm()
        {
            Text = WindowTitle;
            StartPosition = FormStartPosition.CenterScreen;
            MinimumSize = new Size(960, 640);
            ClientSize = new Size(1280, 860);
            BackColor = Color.FromArgb(20, 20, 20);

            string iconPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "Silverhalide.ico");
            if (File.Exists(iconPath))
            {
                try { Icon = new Icon(iconPath); } catch (ArgumentException) { /* 图标损坏则用默认 */ }
            }

            _webView = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(20, 20, 20) };
            Controls.Add(_webView);

            Load += async (s, e) =>
            {
                try
                {
                    await InitializeWebViewAsync();
                }
                catch (Exception ex)
                {
                    ReportStartupFailure(ex);
                }
            };
        }

        /// <summary>启动失败时给出可操作提示：缺 WebView2 就引导安装，其余错误写日志并展示。</summary>
        private void ReportStartupFailure(Exception ex)
        {
            if (IsWebView2Missing())
            {
                DialogResult choice = MessageBox.Show(this,
                    "未检测到 Microsoft Edge WebView2 运行时，程序无法显示界面。\r\n\r\n" +
                    "请安装 WebView2 运行时后重试（免费，约 2 MB）。\r\n" +
                    "是否现在打开下载页面？",
                    WindowTitle, MessageBoxButtons.YesNo, MessageBoxIcon.Warning);
                if (choice == DialogResult.Yes)
                {
                    OpenExternal("https://go.microsoft.com/fwlink/p/?LinkId=2124703");
                }
            }
            else
            {
                CrashReporter.Show(this, ex);
            }
            Close();
        }

        private static bool IsWebView2Missing()
        {
            try
            {
                CoreWebView2Environment.GetAvailableBrowserVersionString();
                return false;
            }
            catch (Exception)
            {
                return true;
            }
        }

        private static string DistFolder => Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "dist");

        private static string UserDataFolder => Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Silverhalide", "WebView2");

        private async System.Threading.Tasks.Task InitializeWebViewAsync()
        {
            if (!File.Exists(Path.Combine(DistFolder, "index.html")))
            {
                MessageBox.Show(this, "未找到 dist/index.html，请先执行 npm run build。", WindowTitle,
                    MessageBoxButtons.OK, MessageBoxIcon.Error);
                Close();
                return;
            }

            var options = new CoreWebView2EnvironmentOptions
            {
                // 关闭与纯本地应用无关的能力
                AdditionalBrowserArguments = "--disable-features=msWebOOUI,msPdfOOUI --no-first-run",
            };

            CoreWebView2Environment environment = await CoreWebView2Environment.CreateAsync(
                null, UserDataFolder, options);

            await _webView.EnsureCoreWebView2Async(environment);
            CoreWebView2 core = _webView.CoreWebView2;
            _core = core;

            // 启动时清理 updates 目录里的旧安装包与残留 .part；删不掉就跳过
            Updater.CleanupUpdatesFolder();

            // JS → C# 消息通道：目前只有更新请求（草案 §4.2）
            core.WebMessageReceived += OnWebMessageReceived;

            core.SetVirtualHostNameToFolderMapping(
                VirtualHost, DistFolder, CoreWebView2HostResourceAccessKind.Allow);

            core.Settings.AreDevToolsEnabled = true;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsSwipeNavigationEnabled = false;
            core.Settings.IsPasswordAutosaveEnabled = false;
            core.Settings.IsGeneralAutofillEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;

            // 外链交给系统浏览器，避免在本窗口内跑偏
            core.NewWindowRequested += (s, e) =>
            {
                e.Handled = true;
                if (IsInternal(e.Uri)) core.Navigate(e.Uri);
                else OpenExternal(e.Uri);
            };
            core.NavigationStarting += (s, e) =>
            {
                if (string.IsNullOrEmpty(e.Uri)) return;
                if (!IsInternal(e.Uri) && !e.Uri.StartsWith("about:"))
                {
                    e.Cancel = true;
                    OpenExternal(e.Uri);
                }
            };

            // 下载：正常走 WebView2 默认下载（落「下载」目录并显示下载栏，与 Chrome 一致）
            // 冒烟模式下改为静默落到指定文件，并记录 DownloadOperation 供脚本等待完成
            string smokeOut = Environment.GetEnvironmentVariable("SILVERHALIDE_SMOKE_OUT");
            bool smoke = Environment.GetEnvironmentVariable("SILVERHALIDE_SMOKE") == "1";
            core.DownloadStarting += (s, e) =>
            {
                if (!smoke || string.IsNullOrEmpty(smokeOut)) return;
                e.ResultFilePath = Path.Combine(Path.GetDirectoryName(smokeOut), "silverhalide-smoke-download.txt");
                _smokeDownload = e.DownloadOperation;
            };

            if (smoke)
            {
                core.NavigationCompleted += async (s, e) => await RunSmokeAsync(core, e, smokeOut);
            }

            core.Navigate(StartUrl);
        }

        /// <summary>处理页面发来的 JSON 消息：只接受内部源，目前有 update 与 cancel 两种。</summary>
        private void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            if (!IsInternal(e.Source)) return;

            UpdateRequest request;
            bool cancel;
            string error;
            try
            {
                if (!UpdateRequest.TryParse(e.WebMessageAsJson, out request, out cancel, out error))
                {
                    if (!string.IsNullOrEmpty(error))
                    {
                        PostToPage(Updater.BuildErrorJson("unknown", error));
                    }
                    return;
                }
            }
            catch (Exception)
            {
                return; // 取不到消息内容时忽略，不影响页面
            }

            // 前端判下载超时后主动叫停：避免界面已报失败但宿主仍继续下载并安装
            if (cancel)
            {
                if (_activeUpdater != null) _activeUpdater.Cancel();
                return;
            }

            if (request == null) return; // 非更新消息

            // 新请求取代仍在进行的旧下载（例如前端 30 秒无进度后重试）
            if (_activeUpdater != null) _activeUpdater.Cancel();
            var updater = new Updater(PostToPage, ExitAfterUpdate);
            _activeUpdater = updater;

            System.Threading.Tasks.Task.Run(async () =>
            {
                try
                {
                    await updater.RunAsync(request);
                }
                finally
                {
                    PostToUi(() =>
                    {
                        if (ReferenceEquals(_activeUpdater, updater)) _activeUpdater = null;
                    });
                }
            });
        }

        /// <summary>把 JSON 消息回推给页面；从后台线程调用时会切回 UI 线程。</summary>
        private void PostToPage(string json)
        {
            PostToUi(() =>
            {
                if (_core == null) return;
                try { _core.PostWebMessageAsJson(json); }
                catch (Exception) { /* 页面已卸载 */ }
            });
        }

        /// <summary>校验通过、安装器已启动后退出宿主。</summary>
        private void ExitAfterUpdate()
        {
            PostToUi(() =>
            {
                Close();
                Application.Exit();
            });
        }

        private void PostToUi(Action action)
        {
            if (IsDisposed) return;
            try
            {
                BeginInvoke(new Action(() =>
                {
                    try { action(); }
                    catch (Exception) { }
                }));
            }
            catch (InvalidOperationException) { /* 窗口句柄已销毁 */ }
        }

        private static bool IsInternal(string uri) =>
            !string.IsNullOrEmpty(uri) &&
            uri.StartsWith("https://" + VirtualHost + "/", StringComparison.OrdinalIgnoreCase);

        private static void OpenExternal(string uri)
        {
            try
            {
                System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(uri)
                {
                    UseShellExecute = true,
                });
            }
            catch (Exception)
            {
                // 无默认处理程序时静默忽略，不影响主流程
            }
        }

        /// <summary>冒烟自检：页面加载完成后核对标题/根节点/FS Access，并触发一次下载，然后退出。</summary>
        private async System.Threading.Tasks.Task RunSmokeAsync(CoreWebView2 core,
            CoreWebView2NavigationCompletedEventArgs e, string smokeOut)
        {
            var result = new StringBuilder();
            int exitCode = 0;
            try
            {
                if (!e.IsSuccess) throw new InvalidOperationException("导航失败：" + e.WebErrorStatus);

                string probe = await core.ExecuteScriptAsync(
                    "(() => {" +
                    " const title = document.title;" +
                    " const rootChildren = (document.getElementById('root') || {children: []}).children.length;" +
                    " const fileSystemAccess = typeof window.showDirectoryPicker === 'function';" +
                    " return title + '\\u0001' + rootChildren + '\\u0001' + fileSystemAccess;" +
                    "})()");

                // ExecuteScriptAsync 返回的是 JSON 字符串字面量，去掉首尾引号并还原转义
                string payload = DecodeScriptString(probe);
                string[] parts = payload.Split('\u0001');
                result.Append("{\"title\":\"").Append(parts[0].Replace("\"", "'"))
                      .Append("\",\"rootChildren\":").Append(parts[1])
                      .Append(",\"fileSystemAccess\":").Append(parts[2]);

                if (!string.IsNullOrEmpty(smokeOut))
                {
                    string downloadPath = Path.Combine(Path.GetDirectoryName(smokeOut), "silverhalide-smoke-download.txt");
                    await core.ExecuteScriptAsync(
                        "(() => { const a = document.createElement('a');" +
                        " a.href = URL.createObjectURL(new Blob(['silverhalide-smoke'], {type:'text/plain'}));" +
                        " a.download = 'silverhalide-smoke.txt'; document.body.appendChild(a);" +
                        " a.click(); a.remove(); return 'clicked' })()");

                    // 等下载真正完成（State=Completed 且文件存在），而不是只等文件出现
                    for (int i = 0; i < 50; i++)
                    {
                        var op = _smokeDownload;
                        if (op != null &&
                            op.State == CoreWebView2DownloadState.Completed &&
                            File.Exists(downloadPath) &&
                            new FileInfo(downloadPath).Length > 0)
                        {
                            break;
                        }
                        if (op != null && op.State == CoreWebView2DownloadState.Interrupted) break;
                        await System.Threading.Tasks.Task.Delay(100);
                    }

                    long size = File.Exists(downloadPath) ? new FileInfo(downloadPath).Length : 0;
                    result.Append(",\"download\":").Append(size > 0 ? "true" : "false")
                          .Append(",\"downloadBytes\":").Append(size);
                }

                result.Append('}');
            }
            catch (Exception ex)
            {
                result.Clear();
                result.Append("{\"error\":\"").Append(ex.Message.Replace("\"", "'")).Append("\"}");
                exitCode = 1;
            }

            if (!string.IsNullOrEmpty(smokeOut))
            {
                File.WriteAllText(smokeOut, result.ToString(), new UTF8Encoding(false));
            }
            Console.WriteLine("[smoke] " + result);

            BeginInvoke(new Action(() =>
            {
                Close();
                Environment.ExitCode = exitCode;
                Application.Exit();
            }));
        }

        /// <summary>把 ExecuteScriptAsync 的 JSON 字符串字面量还原为原始文本（仅处理引号与常见转义）。</summary>
        private static string DecodeScriptString(string json)
        {
            if (string.IsNullOrEmpty(json) || json.Length < 2) return string.Empty;
            string body = json.Substring(1, json.Length - 2); // 去掉首尾引号
            var sb = new StringBuilder(body.Length);
            for (int i = 0; i < body.Length; i++)
            {
                char c = body[i];
                if (c != '\\' || i + 1 >= body.Length)
                {
                    sb.Append(c);
                    continue;
                }
                char next = body[++i];
                switch (next)
                {
                    case 'n': sb.Append('\n'); break;
                    case 'r': sb.Append('\r'); break;
                    case 't': sb.Append('\t'); break;
                    case 'b': sb.Append('\b'); break;
                    case 'f': sb.Append('\f'); break;
                    case 'u':
                        if (i + 4 < body.Length &&
                            int.TryParse(body.Substring(i + 1, 4),
                                System.Globalization.NumberStyles.HexNumber, null, out int code))
                        {
                            sb.Append((char)code);
                            i += 4;
                        }
                        break;
                    default: sb.Append(next); break; // \" \\ \/ 等直接取字符
                }
            }
            return sb.ToString();
        }
    }
}
