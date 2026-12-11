using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace Silverhalide.Desktop
{
    /// <summary>前端发来的更新请求（协议见实施草案 §4.2）。</summary>
    internal sealed class UpdateRequest
    {
        internal string Url { get; private set; }
        internal string Sha256 { get; private set; }
        internal string FileName { get; private set; }

        /// <summary>
        /// 解析 <c>chrome.webview.postMessage</c> 传上来的 JSON。
        /// 返回 true 表示消息已受理（request 为 null 且 cancel 为 false 说明不是更新相关消息，应忽略）；
        /// 返回 false 表示是 update 消息但内容不合法，error 为简体中文原因。
        /// </summary>
        internal static bool TryParse(string json, out UpdateRequest request, out bool cancel, out string error)
        {
            request = null;
            cancel = false;
            error = null;

            object raw;
            try
            {
                raw = new JavaScriptSerializer().DeserializeObject(json ?? string.Empty);
            }
            catch (Exception)
            {
                error = "更新消息格式无法解析。";
                return false;
            }

            var map = raw as Dictionary<string, object>;
            if (map == null) return true; // 不是对象，按非更新消息忽略

            string type = ValueAsString(map, "type");
            if (type == "cancel")
            {
                cancel = true;
                return true;
            }
            if (type != "update") return true;

            string url = ValueAsString(map, "url");
            Uri uri;
            if (string.IsNullOrWhiteSpace(url) ||
                !Uri.TryCreate(url, UriKind.Absolute, out uri) ||
                uri.Scheme != Uri.UriSchemeHttps ||
                !IsAllowedDownloadHost(uri.Host))
            {
                error = "更新地址无效，只接受 GitHub 的 https:// 下载地址。";
                return false;
            }

            string sha256 = NormalizeSha256(ValueAsString(map, "sha256"));
            if (sha256 == null)
            {
                error = "安装包校验值无效，无法验证安装包。";
                return false;
            }

            string fileName = SanitizeFileName(ValueAsString(map, "fileName"));
            if (fileName == null)
            {
                error = "安装包文件名无效，只接受 .exe 文件。";
                return false;
            }

            request = new UpdateRequest { Url = uri.AbsoluteUri, Sha256 = sha256, FileName = fileName };
            return true;
        }

        /// <summary>下载地址只允许 GitHub 的域名（Release 资产会重定向到 githubusercontent）。</summary>
        private static bool IsAllowedDownloadHost(string host)
        {
            if (string.IsNullOrEmpty(host)) return false;
            string value = host.ToLowerInvariant();
            return value == "github.com"
                || value == "www.github.com"
                || value.EndsWith(".githubusercontent.com", StringComparison.Ordinal);
        }

        private static string ValueAsString(Dictionary<string, object> map, string key)
        {
            object value;
            return map.TryGetValue(key, out value) ? value as string : null;
        }

        /// <summary>去掉可选的 sha256: 前缀并校验 64 位十六进制；不合法返回 null。</summary>
        private static string NormalizeSha256(string value)
        {
            if (string.IsNullOrWhiteSpace(value)) return null;
            string text = value.Trim();
            if (text.StartsWith("sha256:", StringComparison.OrdinalIgnoreCase))
            {
                text = text.Substring("sha256:".Length).Trim();
            }
            if (text.Length != 64) return null;
            for (int i = 0; i < text.Length; i++)
            {
                char c = text[i];
                bool hex = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
                if (!hex) return null;
            }
            return text.ToLowerInvariant();
        }

        /// <summary>
        /// 只取最后一段并剔除非法字符；结果为空、超长、不是 .exe 或命中 Windows 设备名都返回 null
        /// （草案 §4.1 第 9 条，另加宿主侧纵深防御）。
        /// </summary>
        private static string SanitizeFileName(string value)
        {
            if (string.IsNullOrWhiteSpace(value)) return null;

            string name;
            try
            {
                name = Path.GetFileName(value.Trim());
            }
            catch (ArgumentException)
            {
                return null; // 含路径非法字符
            }

            foreach (char c in Path.GetInvalidFileNameChars())
            {
                name = name.Replace(c.ToString(), string.Empty);
            }
            name = name.Trim().TrimEnd('.', ' ');
            if (name.Length == 0 || name == "." || name == "..") return null;
            if (name.Length > 120) return null;
            if (!name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) return null;

            string stem = Path.GetFileNameWithoutExtension(name).ToUpperInvariant();
            if (stem.Length == 0) return null;
            switch (stem)
            {
                case "CON":
                case "PRN":
                case "AUX":
                case "NUL":
                case "CONIN$":
                case "CONOUT$":
                case "COM1":
                case "COM2":
                case "COM3":
                case "COM4":
                case "COM5":
                case "COM6":
                case "COM7":
                case "COM8":
                case "COM9":
                case "LPT1":
                case "LPT2":
                case "LPT3":
                case "LPT4":
                case "LPT5":
                case "LPT6":
                case "LPT7":
                case "LPT8":
                case "LPT9":
                    return null;
            }
            return name;
        }
    }

    /// <summary>
    /// Windows 宿主侧的更新执行器：下载安装包 → sha256 校验 → 启动安装器 → 退出。
    /// 只负责后台工作；与页面的消息推送和宿主退出由 MainForm 提供的回调完成，
    /// 回调内部会切回 UI 线程，因此本类可以安全地在后台线程运行。
    /// </summary>
    internal sealed class Updater
    {
        /// <summary>下载进度回推的最小字节间隔（Content-Length 缺失时也按它回推 0）。</summary>
        private const long ProgressChunkBytes = 512 * 1024;
        /// <summary>进度心跳间隔：网速再慢也按时回推，避免前端 30 秒无进度误判。</summary>
        private const int ProgressHeartbeatMs = 10_000;
        /// <summary>宿主侧读空闲超时：比前端 30 秒稍长，前端 cancel 丢失时仍能兜底。</summary>
        private const int DownloadIdleTimeoutMs = 35_000;
        private const int BufferSize = 81920;

        private readonly Action<string> _postJson;
        private readonly Action _exitApp;
        private readonly CancellationTokenSource _cancellation = new CancellationTokenSource();

        static Updater()
        {
            // Windows 7 之后的 .NET 4.8 默认通常已含 TLS 1.2，显式打开更稳
            try { ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12; }
            catch (Exception) { /* 老系统不支持时保持默认 */ }
        }

        internal Updater(Action<string> postJson, Action exitApp)
        {
            _postJson = postJson;
            _exitApp = exitApp;
        }

        internal static string UpdateDir { get; } = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Silverhalide", "updates");

        /// <summary>取消当前下载：新的更新请求到来时由 MainForm 调用。</summary>
        internal void Cancel()
        {
            try { _cancellation.Cancel(); }
            catch (ObjectDisposedException) { }
        }

        /// <summary>启动时清理 updates 目录里的旧安装包与残留 .part；删不掉就跳过。</summary>
        internal static void CleanupUpdatesFolder()
        {
            try
            {
                if (!Directory.Exists(UpdateDir)) return;
                foreach (string path in Directory.GetFiles(UpdateDir))
                {
                    try { File.Delete(path); }
                    catch (Exception) { /* 正被安装器占用，跳过 */ }
                }
            }
            catch (Exception)
            {
                // 目录不可读也不影响主流程
            }
        }

        internal static string BuildErrorJson(string kind, string message)
        {
            return Serialize(new { type = "error", kind, message });
        }

        internal async Task RunAsync(UpdateRequest request)
        {
            string partPath = Path.Combine(UpdateDir, request.FileName + ".part");
            string finalPath = Path.Combine(UpdateDir, request.FileName);
            bool moved = false;
            bool installerStarted = false;
            try
            {
                try
                {
                    Directory.CreateDirectory(UpdateDir);
                }
                catch (Exception ex) when (IsDiskError(ex))
                {
                    throw new UpdateFailureException("disk", "无法创建更新目录，请检查磁盘空间或权限。");
                }

                // 清掉上一次的旧包与半截包；正在使用的文件会跳过
                CleanupUpdatesFolder();

                CancellationToken token = _cancellation.Token;
                await DownloadAsync(request, partPath, token);

                // 校验、改名、启动安装器之间都再确认一次取消：前端判超时后可能恰好在这个窄窗口内叫停
                token.ThrowIfCancellationRequested();
                VerifyHash(partPath, request.Sha256);
                token.ThrowIfCancellationRequested();
                MoveIntoPlace(partPath, finalPath);
                moved = true;
                token.ThrowIfCancellationRequested();

                // 先回 installing 再启动安装器：安装器会立刻 taskkill 宿主，先发消息才来得及渲染；
                // 语义按草案 §4.3「回安装中 → 启动安装器」。若启动失败，随后会收到 installer 错误。
                PostJson(Serialize(new { type = "installing" }));
                LaunchInstaller(finalPath);
                installerStarted = true;
                // 给页面一点时间渲染「安装中」，然后立即退出宿主
                await Task.Delay(400);
                _exitApp();
            }
            catch (OperationCanceledException)
            {
                TryDelete(partPath);
                if (moved && !installerStarted) TryDelete(finalPath);
                // 被新的更新请求或前端 cancel 叫停时静默收尾；宿主自身超时则按网络失败回报
                if (!_cancellation.IsCancellationRequested)
                {
                    PostError("network", "下载超时，请重试。");
                }
            }
            catch (UpdateFailureException failure)
            {
                TryDelete(partPath);
                PostError(failure.Kind, failure.Message);
            }
            catch (Exception)
            {
                TryDelete(partPath);
                PostError("unknown", "更新过程中出现未知错误，请重试或打开发布页。");
            }
        }

        /// <summary>流式下载到 .part 文件，返回实际写入字节数（用于最终完整性核对）。</summary>
        private async Task<long> DownloadAsync(UpdateRequest request, string partPath, CancellationToken token)
        {
            using (var client = CreateClient())
            {
                HttpResponseMessage response;
                try
                {
                    response = await client.GetAsync(request.Url,
                        HttpCompletionOption.ResponseHeadersRead, token);
                }
                catch (OperationCanceledException)
                {
                    throw;
                }
                catch (Exception ex) when (IsNetworkError(ex))
                {
                    throw new UpdateFailureException("network", "网络连接失败，无法开始下载安装包。");
                }

                using (response)
                {
                    if (!response.IsSuccessStatusCode)
                    {
                        throw new UpdateFailureException("network",
                            "下载服务器返回 HTTP " + (int)response.StatusCode + "，请稍后重试。");
                    }

                    long? total = response.Content.Headers.ContentLength;
                    Stream input;
                    try
                    {
                        input = await response.Content.ReadAsStreamAsync();
                    }
                    catch (OperationCanceledException)
                    {
                        throw;
                    }
                    catch (Exception ex) when (IsNetworkError(ex))
                    {
                        throw new UpdateFailureException("network", "网络连接中断，安装包下载未完成。");
                    }

                    try
                    {
                        FileStream output = null;
                        try
                        {
                            output = OpenPartFile(partPath);

                            byte[] buffer = new byte[BufferSize];
                            long written = 0;
                            long lastReportedBytes = 0;
                            long lastReportedAtMs = 0;
                            int lastPercent = -1;
                            Stopwatch clock = Stopwatch.StartNew();

                            while (true)
                            {
                                // 单次读取的空闲超时：长时间没有新字节就中止，不完全依赖前端 cancel 送达
                                int read;
                                using (var readCts = CancellationTokenSource.CreateLinkedTokenSource(token))
                                {
                                    readCts.CancelAfter(DownloadIdleTimeoutMs);
                                    try
                                    {
                                        read = await input.ReadAsync(buffer, 0, buffer.Length, readCts.Token);
                                    }
                                    catch (OperationCanceledException)
                                    {
                                        if (token.IsCancellationRequested) throw;
                                        throw new UpdateFailureException("network", "下载长时间没有进度，已中止，请重试。");
                                    }
                                    catch (Exception ex) when (IsNetworkError(ex))
                                    {
                                        throw new UpdateFailureException("network", "网络连接中断，安装包下载未完成。");
                                    }
                                }

                                if (read <= 0) break;

                                try
                                {
                                    await output.WriteAsync(buffer, 0, read, token);
                                }
                                catch (OperationCanceledException)
                                {
                                    throw;
                                }
                                catch (Exception ex) when (IsDiskError(ex))
                                {
                                    throw new UpdateFailureException("disk", "写入安装包失败，请检查磁盘空间后重试。");
                                }

                                written += read;
                                ReportProgress(total, written, ref lastPercent, ref lastReportedBytes,
                                    ref lastReportedAtMs, clock.ElapsedMilliseconds);
                            }

                            try
                            {
                                await output.FlushAsync(token);
                            }
                            catch (OperationCanceledException)
                            {
                                throw;
                            }
                            catch (Exception ex) when (IsDiskError(ex))
                            {
                                throw new UpdateFailureException("disk", "写入安装包失败，请检查磁盘空间后重试。");
                            }

                            if (total.HasValue && total.Value > 0 && written != total.Value)
                            {
                                throw new UpdateFailureException("network", "安装包下载不完整，请重试。");
                            }

                            PostProgress(100);
                            return written;
                        }
                        finally
                        {
                            if (output != null)
                            {
                                try { output.Dispose(); }
                                catch (Exception) { /* 失败路径不因关闭句柄再报错 */ }
                            }
                        }
                    }
                    finally
                    {
                        try { input.Dispose(); }
                        catch (Exception) { }
                    }
                }
            }
        }

        /// <summary>
        /// 创建 .part 文件。重试场景下上一次下载可能尚未完全释放文件，
        /// 短暂等待（最长约 2 秒）再判磁盘失败。
        /// </summary>
        private static FileStream OpenPartFile(string partPath)
        {
            const int maxAttempts = 20;
            for (int attempt = 0; ; attempt++)
            {
                try
                {
                    return new FileStream(partPath, FileMode.Create, FileAccess.Write,
                        FileShare.None, BufferSize, FileOptions.Asynchronous);
                }
                catch (Exception ex) when (IsDiskError(ex) && attempt < maxAttempts)
                {
                    Thread.Sleep(100);
                }
                catch (Exception ex) when (IsDiskError(ex))
                {
                    throw new UpdateFailureException("disk", "无法写入安装包，请检查磁盘空间后重试。");
                }
            }
        }

        /// <summary>
        /// 按已写字节 / Content-Length 回推进度：变化 ≥1%、每 512KB，或每 10 秒心跳一次。
        /// 心跳保证极慢链路也能持续重置前端的「30 秒无进度」计时。
        /// </summary>
        private void ReportProgress(long? total, long written, ref int lastPercent, ref long lastReportedBytes,
            ref long lastReportedAtMs, long nowMs)
        {
            bool heartbeatDue = nowMs - lastReportedAtMs >= ProgressHeartbeatMs;
            if (total.HasValue && total.Value > 0)
            {
                int percent = (int)Math.Min(100.0,
                    Math.Floor(written * 100.0 / total.Value));
                if (percent != lastPercent || written - lastReportedBytes >= ProgressChunkBytes || heartbeatDue)
                {
                    lastPercent = percent;
                    lastReportedBytes = written;
                    lastReportedAtMs = nowMs;
                    PostProgress(percent);
                }
                return;
            }

            // 拿不到 Content-Length 时定期回推 0，让前端重置「30 秒无进度」计时
            if (written - lastReportedBytes >= ProgressChunkBytes || heartbeatDue)
            {
                lastReportedBytes = written;
                lastReportedAtMs = nowMs;
                PostProgress(0);
            }
        }

        private static void VerifyHash(string partPath, string expectedSha256)
        {
            string actual;
            try
            {
                using (var sha = SHA256.Create())
                using (var stream = File.OpenRead(partPath))
                {
                    actual = ToHex(sha.ComputeHash(stream));
                }
            }
            catch (Exception ex) when (IsDiskError(ex))
            {
                throw new UpdateFailureException("disk", "读取安装包失败，请检查磁盘空间后重试。");
            }

            if (!string.Equals(actual, expectedSha256, StringComparison.OrdinalIgnoreCase))
            {
                throw new UpdateFailureException("hash", "安装包校验失败，文件可能已损坏。");
            }
        }

        private static void MoveIntoPlace(string partPath, string finalPath)
        {
            try
            {
                if (File.Exists(finalPath)) File.Delete(finalPath);
                File.Move(partPath, finalPath);
            }
            catch (Exception ex) when (IsDiskError(ex))
            {
                throw new UpdateFailureException("disk", "无法保存安装包，请检查磁盘空间后重试。");
            }
        }

        /// <summary>启动安装器（/S，不带 /D，沿用注册表里的安装目录）；启动失败宿主不退出。</summary>
        private void LaunchInstaller(string installerPath)
        {
            try
            {
                var startInfo = new ProcessStartInfo(installerPath)
                {
                    Arguments = "/S",
                    UseShellExecute = true,
                    WorkingDirectory = UpdateDir,
                };
                Process.Start(startInfo);
            }
            catch (Exception)
            {
                throw new UpdateFailureException("installer", "无法启动安装程序，请打开发布页手动安装。");
            }
        }

        private static HttpClient CreateClient()
        {
            var client = new HttpClient { Timeout = TimeSpan.FromMinutes(10) };
            client.DefaultRequestHeaders.UserAgent.ParseAdd(
                "Silverhalide-Updater/" + AppInfo.AppVersion);
            return client;
        }

        private static string ToHex(byte[] bytes)
        {
            var sb = new StringBuilder(bytes.Length * 2);
            foreach (byte b in bytes) sb.Append(b.ToString("x2"));
            return sb.ToString();
        }

        private void PostProgress(int percent)
        {
            PostJson(Serialize(new { type = "progress", percent }));
        }

        private void PostError(string kind, string message)
        {
            PostJson(Serialize(new { type = "error", kind, message }));
        }

        private void PostJson(string json)
        {
            try { _postJson(json); }
            catch (Exception) { /* 页面已关闭时忽略 */ }
        }

        private static void TryDelete(string path)
        {
            if (string.IsNullOrEmpty(path)) return;
            try
            {
                if (File.Exists(path)) File.Delete(path);
            }
            catch (Exception)
            {
                // 删除失败不影响错误回报
            }
        }

        private static string Serialize(object value)
        {
            return new JavaScriptSerializer().Serialize(value);
        }

        private static bool IsNetworkError(Exception ex)
        {
            return ex is HttpRequestException
                || ex is IOException
                || ex is System.Net.Sockets.SocketException
                || ex is WebException;
        }

        private static bool IsDiskError(Exception ex)
        {
            return ex is IOException || ex is UnauthorizedAccessException;
        }
    }

    /// <summary>带失败类别（network / hash / disk / installer）的内部异常。</summary>
    internal sealed class UpdateFailureException : Exception
    {
        internal string Kind { get; private set; }

        internal UpdateFailureException(string kind, string message)
            : base(message)
        {
            Kind = kind;
        }
    }
}
