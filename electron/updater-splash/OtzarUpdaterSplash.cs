using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Markup;
using System.Windows.Threading;
using System.Xml;

[assembly: AssemblyTitle("Otzar Sefarim Updater")]
[assembly: AssemblyProduct("Otzar Sefarim")]
[assembly: AssemblyVersion("1.0.0.0")]

namespace OtzarUpdaterSplash
{
    public class PreInstallFileInfo
    {
        public string relPath { get; set; }
        public long size { get; set; }
        public long mtimeMs { get; set; }
    }

    public class SplashConfig
    {
        public string targetVersion { get; set; }
        public bool darkMode { get; set; }
        public string themePreset { get; set; }
        public int serverPort { get; set; }
        public int oldProcessId { get; set; }
        public string installDir { get; set; }
        public int preInstallFileCount { get; set; }
        public long preInstallTotalBytes { get; set; }
        public List<PreInstallFileInfo> preInstallFiles { get; set; }
        public long startedAtUtcMs { get; set; }
        public string statusFilePath { get; set; }
        public string handoffFilePath { get; set; }
        public string configFilePath { get; set; }
        public Dictionary<string, string> strings { get; set; }
    }

    public class StatusPayload
    {
        public string phase { get; set; }
        public double percent { get; set; }
        public string message { get; set; }
        public string stepLabel { get; set; }
        public int serverPort { get; set; }
        public long updatedAtUtcMs { get; set; }
    }

    internal sealed class SharedProgressState
    {
        public readonly object SyncRoot = new object();
        public double TargetPercent = 8.0;
        public string StatusMessage = "";
        public string StepLabel = "";
        public bool Completed = false;
        public DateTime CompletedAtUtc = DateTime.MinValue;
        public bool ShouldStop = false;
    }

    public static class Program
    {
        [STAThread]
        public static int Main(string[] args)
        {
            string configPath = ParseConfigArg(args);
            SplashConfig config = LoadConfig(configPath);
            if (config == null)
            {
                config = new SplashConfig();
            }
            if (string.IsNullOrEmpty(config.configFilePath) && !string.IsNullOrEmpty(configPath))
            {
                config.configFilePath = configPath;
            }
            if (config.serverPort <= 0)
            {
                config.serverPort = 4747;
            }

            Application app = new Application();
            app.ShutdownMode = ShutdownMode.OnMainWindowClose;

            Window win = BuildWindow(config);
            app.MainWindow = win;

            SharedProgressState state = new SharedProgressState();
            state.StatusMessage = GetStr(config, "extractingMessage", "מכין את תהליך העדכון...");
            state.StepLabel = GetStr(config, "stepBackup", "שלב 1 מתוך 4 · גיבוי וסגירה בטוחה");

            TextBlock statusText = (TextBlock)win.FindName("StatusText");
            TextBlock percentText = (TextBlock)win.FindName("PercentText");
            TextBlock stepLabelText = (TextBlock)win.FindName("StepLabelText");
            Border progressTrack = (Border)win.FindName("ProgressTrack");
            Border progressFill = (Border)win.FindName("ProgressFill");
            Border mainCard = (Border)win.FindName("MainCard");
            Button minimizeBtn = (Button)win.FindName("MinimizeBtn");
            Button closeBtn = (Button)win.FindName("CloseBtn");

            if (mainCard != null)
            {
                mainCard.MouseLeftButtonDown += delegate(object sender, MouseButtonEventArgs e)
                {
                    if (e.ButtonState == MouseButtonState.Pressed)
                    {
                        try { win.DragMove(); } catch { }
                    }
                };
            }

            if (minimizeBtn != null)
            {
                minimizeBtn.Click += delegate
                {
                    win.WindowState = WindowState.Minimized;
                };
            }

            if (closeBtn != null)
            {
                closeBtn.Click += delegate
                {
                    state.ShouldStop = true;
                    win.Close();
                };
            }

            DateTime startUtc = config.startedAtUtcMs > 0
                ? new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddMilliseconds(config.startedAtUtcMs)
                : DateTime.UtcNow;

            Thread worker = new Thread(delegate()
            {
                RunProbeLoop(config, state, startUtc);
            });
            worker.IsBackground = true;
            worker.Start();

            double displayPercent = 4.0;
            bool closingTriggered = false;
            DateTime uiStartUtc = DateTime.UtcNow;

            DispatcherTimer timer = new DispatcherTimer();
            timer.Interval = TimeSpan.FromMilliseconds(33);
            timer.Tick += delegate
            {
                if (closingTriggered)
                {
                    return;
                }

                double target;
                string msg;
                string step;
                bool completed;
                DateTime completedAt;

                lock (state.SyncRoot)
                {
                    target = state.TargetPercent;
                    msg = state.StatusMessage;
                    step = state.StepLabel;
                    completed = state.Completed;
                    completedAt = state.CompletedAtUtc;
                }

                if (target < 0) target = 0;
                if (target > 100) target = 100;

                double diff = target - displayPercent;
                if (Math.Abs(diff) < 0.25)
                {
                    displayPercent = target;
                }
                else
                {
                    displayPercent += diff * 0.20;
                }

                if (statusText != null && !string.IsNullOrEmpty(msg) && statusText.Text != msg)
                {
                    statusText.Text = msg;
                }

                if (stepLabelText != null && stepLabelText.Text != step)
                {
                    stepLabelText.Text = step;
                }

                int roundedPct = (int)Math.Round(displayPercent);
                if (roundedPct < 0) roundedPct = 0;
                if (roundedPct > 100) roundedPct = 100;
                if (percentText != null)
                {
                    string pctLabel = string.Format("{0}%", roundedPct);
                    if (percentText.Text != pctLabel)
                    {
                        percentText.Text = pctLabel;
                    }
                }

                if (progressTrack != null && progressFill != null && progressTrack.ActualWidth > 0)
                {
                    double w = progressTrack.ActualWidth * (displayPercent / 100.0);
                    if (w < 6 && displayPercent > 0) w = 6;
                    if (w > progressTrack.ActualWidth) w = progressTrack.ActualWidth;
                    progressFill.Width = w;
                }

                double totalElapsed = (DateTime.UtcNow - uiStartUtc).TotalSeconds;
                bool doneHoldElapsed = completed && displayPercent >= 99.5 && (DateTime.UtcNow - completedAt).TotalMilliseconds >= 500;
                if (doneHoldElapsed || totalElapsed >= 150.0)
                {
                    closingTriggered = true;
                    state.ShouldStop = true;
                    timer.Stop();
                    CleanupTempFiles(config);
                    try { win.Close(); } catch { }
                }
            };

            win.Closed += delegate
            {
                state.ShouldStop = true;
                timer.Stop();
            };

            timer.Start();
            app.Run(win);
            state.ShouldStop = true;
            return 0;
        }

        private static string ParseConfigArg(string[] args)
        {
            if (args == null || args.Length == 0) return null;
            for (int i = 0; i < args.Length; i++)
            {
                if (string.Equals(args[i], "--config", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length)
                {
                    return args[i + 1];
                }
            }
            return args[0];
        }

        private static SplashConfig LoadConfig(string path)
        {
            if (string.IsNullOrEmpty(path) || !File.Exists(path)) return null;
            try
            {
                string raw = File.ReadAllText(path, Encoding.UTF8);
                JavaScriptSerializer js = new JavaScriptSerializer();
                return js.Deserialize<SplashConfig>(raw);
            }
            catch
            {
                return null;
            }
        }

        private static StatusPayload TryReadStatus(string path)
        {
            if (string.IsNullOrEmpty(path) || !File.Exists(path)) return null;
            try
            {
                using (FileStream fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                using (StreamReader sr = new StreamReader(fs, Encoding.UTF8))
                {
                    string raw = sr.ReadToEnd();
                    if (string.IsNullOrEmpty(raw)) return null;
                    JavaScriptSerializer js = new JavaScriptSerializer();
                    return js.Deserialize<StatusPayload>(raw);
                }
            }
            catch
            {
                return null;
            }
        }

        private static void CleanupTempFiles(SplashConfig config)
        {
            TryDeleteFile(config.statusFilePath);
            TryDeleteFile(config.handoffFilePath);
            TryDeleteFile(config.configFilePath);
        }

        private static void TryDeleteFile(string path)
        {
            if (string.IsNullOrEmpty(path)) return;
            try
            {
                if (File.Exists(path)) File.Delete(path);
            }
            catch
            {
            }
        }

        private static string GetStr(SplashConfig cfg, string key, string fallback)
        {
            if (cfg != null && cfg.strings != null)
            {
                string val;
                if (cfg.strings.TryGetValue(key, out val) && !string.IsNullOrEmpty(val))
                {
                    return val;
                }
            }
            return fallback;
        }

        private static void RunProbeLoop(SplashConfig config, SharedProgressState state, DateTime installStartUtc)
        {
            double bestPercent = 8.0;
            bool oldExited = config.oldProcessId <= 0;
            int activePort = config.serverPort > 0 ? config.serverPort : 4747;
            DateTime tcpFirstSeenUtc = DateTime.MinValue;
            DateTime lastProgressAdvanceUtc = DateTime.UtcNow;
            long expectedBytes = config.preInstallTotalBytes > (20L * 1024 * 1024)
                ? config.preInstallTotalBytes
                : 270L * 1024 * 1024;
            bool sawExtractionStart = false;

            Dictionary<string, PreInstallFileInfo> preMap = new Dictionary<string, PreInstallFileInfo>(StringComparer.OrdinalIgnoreCase);
            if (config.preInstallFiles != null)
            {
                for (int i = 0; i < config.preInstallFiles.Count; i++)
                {
                    PreInstallFileInfo item = config.preInstallFiles[i];
                    if (item != null && !string.IsNullOrEmpty(item.relPath))
                    {
                        preMap[item.relPath] = item;
                    }
                }
            }

            string msgWaitingOld = GetStr(config, "stageWaitingOldExit", "ממתין לסגירה בטוחה של הגרסה הקודמת...");
            string msgRemovingOld = GetStr(config, "stageRemovingOld", "מסיר את קבצי הגרסה הקודמת...");
            string msgExtracting = GetStr(config, "stageExtracting", "מחלץ ומתקין את קבצי הגרסה החדשה...");
            string msgStartingNew = GetStr(config, "stageStartingNew", "מפעיל את הגרסה החדשה...");
            string msgCompleted = GetStr(config, "stageCompleted", "העדכון הושלם בהצלחה!");
            string slowHint = GetStr(config, "slowHint", "התהליך עשוי להימשך מספר שניות, נא להמתין...");

            string stepBackup = GetStr(config, "stepBackup", "שלב 1 מתוך 4 · גיבוי וסגירה בטוחה");
            string stepInstall = GetStr(config, "stepInstall", "שלב 2 מתוך 4 · התקנת קבצי המערכת");
            string stepBoot = GetStr(config, "stepBoot", "שלב 3 מתוך 4 · הפעלת המערכת ומסד הנתונים");
            string stepUi = GetStr(config, "stepUi", "שלב 4 מתוך 4 · פתיחת ממשק הספרייה");
            string stepDone = GetStr(config, "stepDone", "התוכנה מוכנה לעבודה");

            while (!state.ShouldStop)
            {
                try
                {
                    double elapsedSec = (DateTime.UtcNow - installStartUtc).TotalSeconds;
                    double candidatePercent = bestPercent;
                    string candidateMsg = "";
                    string candidateStep = "";

                    // 1. Check status file updates from old/new Electron main process
                    StatusPayload status = TryReadStatus(config.statusFilePath);
                    if (status != null)
                    {
                        if (status.serverPort > 0)
                        {
                            activePort = status.serverPort;
                        }
                        if (status.percent > candidatePercent)
                        {
                            candidatePercent = status.percent;
                        }
                        if (!string.IsNullOrEmpty(status.message))
                        {
                            candidateMsg = status.message;
                        }
                        if (!string.IsNullOrEmpty(status.stepLabel))
                        {
                            candidateStep = status.stepLabel;
                        }
                        if (string.Equals(status.phase, "window_ready", StringComparison.OrdinalIgnoreCase))
                        {
                            lock (state.SyncRoot)
                            {
                                state.TargetPercent = 100.0;
                                state.StatusMessage = string.IsNullOrEmpty(candidateMsg) ? msgCompleted : candidateMsg;
                                state.StepLabel = string.IsNullOrEmpty(candidateStep) ? stepDone : candidateStep;
                                if (!state.Completed)
                                {
                                    state.Completed = true;
                                    state.CompletedAtUtc = DateTime.UtcNow;
                                }
                            }
                            return;
                        }
                    }

                    // 2. Check if previous Electron process exited
                    if (!oldExited)
                    {
                        try
                        {
                            Process oldProc = Process.GetProcessById(config.oldProcessId);
                            if (oldProc == null || oldProc.HasExited)
                            {
                                oldExited = true;
                            }
                        }
                        catch
                        {
                            oldExited = true;
                        }
                    }

                    bool hasNewBootPhase = status != null && (
                        string.Equals(status.phase, "booting", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(status.phase, "db_init", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(status.phase, "server_listening", StringComparison.OrdinalIgnoreCase)
                    );

                    if (!oldExited)
                    {
                        if (candidatePercent < 20.0 && status == null)
                        {
                            candidatePercent = Math.Min(20.0, 8.0 + elapsedSec * 2.5);
                            candidateMsg = msgWaitingOld;
                            candidateStep = stepBackup;
                        }
                    }
                    else if (!hasNewBootPhase)
                    {
                        // 3. Old process exited -> measure real NSIS file extraction on disk
                        if (candidatePercent < 24.0)
                        {
                            candidatePercent = 24.0;
                        }

                        long updatedBytes = 0;
                        long unchangedBytes = 0;
                        int changedCount = 0;
                        bool appAsarUpdated = false;
                        bool hasInstallDir = !string.IsNullOrEmpty(config.installDir) && Directory.Exists(config.installDir);
                        if (hasInstallDir)
                        {
                            MeasureInstallDirProgress(
                                config.installDir,
                                installStartUtc,
                                preMap,
                                out updatedBytes,
                                out unchangedBytes,
                                out changedCount,
                                out appAsarUpdated
                            );
                        }

                        if (updatedBytes >= 2L * 1024 * 1024 || appAsarUpdated)
                        {
                            sawExtractionStart = true;
                            double byteRatio = Math.Min(1.0, (double)updatedBytes / (double)expectedBytes);
                            double countRatio = preMap.Count > 0 ? Math.Min(1.0, (double)changedCount / (double)preMap.Count) : byteRatio;
                            double ratio = Math.Max(byteRatio, countRatio * 0.92);
                            double extractPct = 34.0 + ratio * 42.0; // 34% -> 76%
                            if (extractPct > candidatePercent)
                            {
                                candidatePercent = extractPct;
                            }
                            long updatedMb = Math.Max(1, updatedBytes / (1024L * 1024L));
                            long expectedMb = Math.Max(updatedMb, expectedBytes / (1024L * 1024L));
                            candidateMsg = string.Format("{0} ({1} / {2} מ\"ב)", msgExtracting, updatedMb, expectedMb);
                            candidateStep = stepInstall;

                            if ((ratio >= 0.85 || appAsarUpdated) && !IsNsisRunning())
                            {
                                if (candidatePercent < 78.0) candidatePercent = 78.0;
                                candidateMsg = msgStartingNew;
                                candidateStep = stepBoot;
                            }
                        }
                        else if (!sawExtractionStart)
                        {
                            if (hasInstallDir && config.preInstallTotalBytes > 0)
                            {
                                double removedRatio = Math.Max(0.0, Math.Min(1.0, 1.0 - ((double)unchangedBytes / (double)config.preInstallTotalBytes)));
                                double removePct = 24.0 + removedRatio * 10.0;
                                if (removePct > candidatePercent) candidatePercent = removePct;
                            }
                            else
                            {
                                double fallbackWaitPct = Math.Min(32.0, 24.0 + elapsedSec * 1.2);
                                if (fallbackWaitPct > candidatePercent) candidatePercent = fallbackWaitPct;
                            }
                            candidateMsg = msgRemovingOld;
                            candidateStep = stepInstall;
                        }
                    }

                    // 4. Probe local server TCP port once old process has exited and install progressed
                    if (oldExited && (hasNewBootPhase || sawExtractionStart || elapsedSec >= 8.0))
                    {
                        if (IsLocalPortListening(activePort))
                        {
                            if (tcpFirstSeenUtc == DateTime.MinValue)
                            {
                                tcpFirstSeenUtc = DateTime.UtcNow;
                            }
                            if (candidatePercent < 96.0)
                            {
                                candidatePercent = 96.0;
                            }
                            if (string.IsNullOrEmpty(candidateMsg))
                            {
                                candidateMsg = msgStartingNew;
                            }
                            if (string.IsNullOrEmpty(candidateStep))
                            {
                                candidateStep = stepUi;
                            }

                            // Fallback finish if status file did not emit window_ready within 1.8s after TCP is up
                            if ((DateTime.UtcNow - tcpFirstSeenUtc).TotalMilliseconds >= 1800)
                            {
                                lock (state.SyncRoot)
                                {
                                    state.TargetPercent = 100.0;
                                    state.StatusMessage = msgCompleted;
                                    state.StepLabel = stepDone;
                                    if (!state.Completed)
                                    {
                                        state.Completed = true;
                                        state.CompletedAtUtc = DateTime.UtcNow;
                                    }
                                }
                                return;
                            }
                        }
                    }

                    if (candidatePercent > bestPercent + 0.05)
                    {
                        bestPercent = candidatePercent;
                        lastProgressAdvanceUtc = DateTime.UtcNow;
                    }

                    if ((DateTime.UtcNow - lastProgressAdvanceUtc).TotalSeconds >= 12.0)
                    {
                        candidateStep = slowHint;
                    }

                    lock (state.SyncRoot)
                    {
                        if (bestPercent > state.TargetPercent)
                        {
                            state.TargetPercent = bestPercent;
                        }
                        if (!string.IsNullOrEmpty(candidateMsg))
                        {
                            state.StatusMessage = candidateMsg;
                        }
                        if (!string.IsNullOrEmpty(candidateStep))
                        {
                            state.StepLabel = candidateStep;
                        }
                    }
                }
                catch
                {
                }

                Thread.Sleep(250);
            }
        }

        private static void MeasureInstallDirProgress(
            string installDir,
            DateTime installStartUtc,
            Dictionary<string, PreInstallFileInfo> preMap,
            out long updatedBytes,
            out long unchangedBytes,
            out int changedCount,
            out bool appAsarUpdated)
        {
            updatedBytes = 0;
            unchangedBytes = 0;
            changedCount = 0;
            appAsarUpdated = false;
            DateTime cutoffUtc = installStartUtc.AddSeconds(-3);
            string normalizedRoot = installDir.TrimEnd('\\', '/');
            try
            {
                ScanFolder(normalizedRoot, normalizedRoot, cutoffUtc, preMap, ref updatedBytes, ref unchangedBytes, ref changedCount, ref appAsarUpdated, 0);
            }
            catch
            {
            }
        }

        private static long ToUnixMs(DateTime dtUtc)
        {
            return (long)(dtUtc - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
        }

        private static void ScanFolder(
            string rootDir,
            string dir,
            DateTime cutoffUtc,
            Dictionary<string, PreInstallFileInfo> preMap,
            ref long updatedBytes,
            ref long unchangedBytes,
            ref int changedCount,
            ref bool appAsarUpdated,
            int depth)
        {
            if (depth > 2) return;
            try
            {
                string[] files = Directory.GetFiles(dir);
                for (int i = 0; i < files.Length; i++)
                {
                    try
                    {
                        FileInfo fi = new FileInfo(files[i]);
                        string rel = fi.FullName.Length > rootDir.Length + 1
                            ? fi.FullName.Substring(rootDir.Length + 1).Replace('\\', '/')
                            : fi.Name;

                        bool isUpdated = fi.LastWriteTimeUtc >= cutoffUtc || fi.CreationTimeUtc >= cutoffUtc;
                        if (!isUpdated && preMap != null && preMap.Count > 0)
                        {
                            PreInstallFileInfo prev;
                            if (!preMap.TryGetValue(rel, out prev))
                            {
                                isUpdated = true;
                            }
                            else
                            {
                                long curMtimeMs = ToUnixMs(fi.LastWriteTimeUtc);
                                if (prev.size != fi.Length || Math.Abs(curMtimeMs - prev.mtimeMs) > 1500)
                                {
                                    isUpdated = true;
                                }
                            }
                        }

                        if (isUpdated)
                        {
                            updatedBytes += fi.Length;
                            changedCount++;
                            if (string.Equals(rel, "resources/app.asar", StringComparison.OrdinalIgnoreCase))
                            {
                                appAsarUpdated = true;
                            }
                        }
                        else
                        {
                            unchangedBytes += fi.Length;
                        }
                    }
                    catch
                    {
                    }
                }

                string[] subDirs = Directory.GetDirectories(dir);
                for (int j = 0; j < subDirs.Length; j++)
                {
                    ScanFolder(rootDir, subDirs[j], cutoffUtc, preMap, ref updatedBytes, ref unchangedBytes, ref changedCount, ref appAsarUpdated, depth + 1);
                }
            }
            catch
            {
            }
        }

        private static bool IsNsisRunning()
        {
            try
            {
                Process[] procs = Process.GetProcesses();
                for (int i = 0; i < procs.Length; i++)
                {
                    try
                    {
                        string name = procs[i].ProcessName;
                        if (name.StartsWith("Otzar-Sefarim-Setup", StringComparison.OrdinalIgnoreCase) ||
                            name.StartsWith("Au_", StringComparison.OrdinalIgnoreCase) ||
                            name.StartsWith("Un_", StringComparison.OrdinalIgnoreCase))
                        {
                            return true;
                        }
                    }
                    catch
                    {
                    }
                }
            }
            catch
            {
            }
            return false;
        }

        private static bool IsLocalPortListening(int port)
        {
            try
            {
                using (TcpClient tcp = new TcpClient())
                {
                    IAsyncResult iar = tcp.BeginConnect("127.0.0.1", port, null, null);
                    bool signaled = iar.AsyncWaitHandle.WaitOne(220, false);
                    if (signaled && tcp.Connected)
                    {
                        tcp.EndConnect(iar);
                        return true;
                    }
                }
            }
            catch
            {
            }
            return false;
        }

        private static string EscXml(string value)
        {
            if (string.IsNullOrEmpty(value)) return "";
            return value
                .Replace("&", "&amp;")
                .Replace("<", "&lt;")
                .Replace(">", "&gt;")
                .Replace("\"", "&quot;")
                .Replace("'", "&apos;");
        }

        private static Window BuildWindow(SplashConfig config)
        {
            bool isDark = config.darkMode;
            string theme = string.IsNullOrEmpty(config.themePreset) ? "default" : config.themePreset;
            string version = string.IsNullOrEmpty(config.targetVersion) ? "" : config.targetVersion.Trim().TrimStart('v', 'V');

            string accent = isDark ? "#F97316" : "#EA580C";
            string surface = isDark ? "#1E293B" : "#FFF7ED";
            string surfaceBorder = isDark ? "#334155" : "#FED7AA";
            if (theme == "classic-blue")
            {
                accent = isDark ? "#60A5FA" : "#1D4ED8";
                surface = isDark ? "#1E293B" : "#EFF6FF";
                surfaceBorder = isDark ? "#334155" : "#BFDBFE";
            }
            else if (theme == "forest-green")
            {
                accent = isDark ? "#34D399" : "#047857";
                surface = isDark ? "#1E293B" : "#ECFDF5";
                surfaceBorder = isDark ? "#334155" : "#A7F3D0";
            }

            string bg = isDark ? "#0F172A" : "#FFFFFF";
            string border = isDark ? "#334155" : "#E2E8F0";
            string text = isDark ? "#F8FAFC" : "#1E293B";
            string textMuted = isDark ? "#94A3B8" : "#64748B";
            string progressBg = isDark ? "#334155" : "#E2E8F0";
            string ctrlHoverBg = isDark ? "#334155" : "#F1F5F9";

            string windowTitle = EscXml(GetStr(config, "windowTitle", "אוצר ספרים - עדכון מערכת"));
            string brandLine = EscXml(GetStr(config, "brandLine", "עדכון מערכת · אוצר ספרים"));
            string defaultHeadline = string.IsNullOrEmpty(version)
                ? "מעדכן את התוכנה לגרסה חדשה"
                : string.Format("מעדכן את התוכנה לגרסה v{0}", version);
            string headlineText = EscXml(GetStr(config, "headline", defaultHeadline));
            string extractingText = EscXml(GetStr(config, "extractingMessage", "מכין את תהליך העדכון..."));
            string stepText = EscXml(GetStr(config, "stepBackup", "שלב 1 מתוך 4 · גיבוי וסגירה בטוחה"));
            string footerSafety = EscXml(GetStr(config, "footerSafety", "מסד הנתונים, הברקודים וההגדרות שמורים בבטחה"));
            string versionBadge = EscXml(string.IsNullOrEmpty(version) ? "" : ("v" + version));

            string xaml = @"<Window xmlns=""http://schemas.microsoft.com/winfx/2006/xaml/presentation""
        xmlns:x=""http://schemas.microsoft.com/winfx/2006/xaml""
        Title=""" + windowTitle + @"""
        Width=""532"" Height=""342""
        WindowStartupLocation=""CenterScreen""
        WindowStyle=""None""
        AllowsTransparency=""True""
        Background=""Transparent""
        ResizeMode=""CanMinimize""
        ShowInTaskbar=""True""
        Topmost=""False""
        FlowDirection=""RightToLeft""
        FontFamily=""Segoe UI, Tahoma, Arial"">
    <Window.Resources>
        <Style x:Key=""CtrlBtn"" TargetType=""Button"">
            <Setter Property=""Width"" Value=""28""/>
            <Setter Property=""Height"" Value=""28""/>
            <Setter Property=""Background"" Value=""Transparent""/>
            <Setter Property=""BorderThickness"" Value=""0""/>
            <Setter Property=""Foreground"" Value=""" + textMuted + @"""/>
            <Setter Property=""Cursor"" Value=""Hand""/>
            <Setter Property=""Template"">
                <Setter.Value>
                    <ControlTemplate TargetType=""Button"">
                        <Border x:Name=""Bd"" CornerRadius=""7"" Background=""{TemplateBinding Background}"">
                            <ContentPresenter HorizontalAlignment=""Center"" VerticalAlignment=""Center""/>
                        </Border>
                        <ControlTemplate.Triggers>
                            <Trigger Property=""IsMouseOver"" Value=""True"">
                                <Setter TargetName=""Bd"" Property=""Background"" Value=""" + ctrlHoverBg + @"""/>
                            </Trigger>
                        </ControlTemplate.Triggers>
                    </ControlTemplate>
                </Setter.Value>
            </Setter>
        </Style>
    </Window.Resources>
    <Border x:Name=""MainCard"" CornerRadius=""16"" Background=""" + bg + @""" BorderBrush=""" + border + @""" BorderThickness=""1.5"" Margin=""12"">
        <Border.Effect>
            <DropShadowEffect BlurRadius=""24"" ShadowDepth=""4"" Opacity=""0.32""/>
        </Border.Effect>
        <Grid Margin=""24,20,24,22"">
            <Grid.RowDefinitions>
                <RowDefinition Height=""Auto""/>
                <RowDefinition Height=""*""/>
                <RowDefinition Height=""Auto""/>
            </Grid.RowDefinitions>

            <Grid Grid.Row=""0"">
                <Grid.ColumnDefinitions>
                    <ColumnDefinition Width=""*""/>
                    <ColumnDefinition Width=""Auto""/>
                </Grid.ColumnDefinitions>

                <StackPanel Grid.Column=""0"" Orientation=""Horizontal"" VerticalAlignment=""Center"">
                    <Border Width=""46"" Height=""46"" CornerRadius=""12"" Background=""" + surface + @""" BorderBrush=""" + surfaceBorder + @""" BorderThickness=""1"" Margin=""0,0,14,0"">
                        <Path Data=""M 4,6 L 14,6 C 18,6 20,8 20,12 L 20,28 C 18,26 16,25 14,25 L 4,25 Z M 36,6 L 26,6 C 22,6 20,8 20,12 L 20,28 C 22,26 24,25 26,25 L 36,25 Z""
                              Stroke=""" + accent + @""" StrokeThickness=""2.2"" Stretch=""Uniform"" Width=""24"" Height=""24"" HorizontalAlignment=""Center"" VerticalAlignment=""Center""/>
                    </Border>
                    <StackPanel VerticalAlignment=""Center"">
                        <TextBlock Text=""" + brandLine + @""" FontSize=""12.5"" FontWeight=""SemiBold"" Foreground=""" + textMuted + @""" Margin=""0,0,0,2""/>
                        <TextBlock Text=""" + headlineText + @""" FontSize=""18"" FontWeight=""Bold"" Foreground=""" + text + @"""/>
                    </StackPanel>
                </StackPanel>

                <StackPanel Grid.Column=""1"" Orientation=""Horizontal"" VerticalAlignment=""Top"" Margin=""0,-2,-2,0"">
                    <Button x:Name=""MinimizeBtn"" Style=""{StaticResource CtrlBtn}"" ToolTip=""מזער חלון"">
                        <Path Data=""M 0,5 L 10,5"" Stroke=""" + textMuted + @""" StrokeThickness=""1.6"" Width=""10"" Height=""10""/>
                    </Button>
                    <Button x:Name=""CloseBtn"" Style=""{StaticResource CtrlBtn}"" Margin=""4,0,0,0"" ToolTip=""הסתר חלון (העדכון ימשיך ברקע)"">
                        <Path Data=""M 1,1 L 9,9 M 9,1 L 1,9"" Stroke=""" + textMuted + @""" StrokeThickness=""1.6"" Width=""10"" Height=""10""/>
                    </Button>
                </StackPanel>
            </Grid>

            <Border Grid.Row=""1"" Margin=""0,18,0,0"" CornerRadius=""12"" Background=""" + surface + @""" BorderBrush=""" + border + @""" BorderThickness=""1"" Padding=""16,14"">
                <Grid VerticalAlignment=""Center"">
                    <Grid.RowDefinitions>
                        <RowDefinition Height=""Auto""/>
                        <RowDefinition Height=""Auto""/>
                        <RowDefinition Height=""Auto""/>
                    </Grid.RowDefinitions>

                    <Grid Grid.Row=""0"">
                        <Grid.ColumnDefinitions>
                            <ColumnDefinition Width=""*""/>
                            <ColumnDefinition Width=""Auto""/>
                        </Grid.ColumnDefinitions>
                        <TextBlock x:Name=""StatusText"" Grid.Column=""0"" Text=""" + extractingText + @"""
                                   FontSize=""13.5"" FontWeight=""SemiBold"" Foreground=""" + text + @""" TextWrapping=""Wrap"" VerticalAlignment=""Center"" Margin=""0,0,10,0""/>
                        <TextBlock x:Name=""PercentText"" Grid.Column=""1"" Text=""8%"" FlowDirection=""LeftToRight""
                                   FontSize=""15"" FontWeight=""Bold"" Foreground=""" + accent + @""" VerticalAlignment=""Center""/>
                    </Grid>

                    <Border x:Name=""ProgressTrack"" Grid.Row=""1"" Margin=""0,12,0,0"" Height=""8"" CornerRadius=""4"" Background=""" + progressBg + @""" ClipToBounds=""True"">
                        <Grid>
                            <Border x:Name=""ProgressFill"" Height=""8"" CornerRadius=""4"" Background=""" + accent + @""" HorizontalAlignment=""Left"" Width=""24""/>
                        </Grid>
                    </Border>

                    <TextBlock x:Name=""StepLabelText"" Grid.Row=""2"" Margin=""0,10,0,0"" Text=""" + stepText + @"""
                               FontSize=""11.5"" Foreground=""" + textMuted + @""" TextTrimming=""CharacterEllipsis""/>
                </Grid>
            </Border>

            <Grid Grid.Row=""2"" Margin=""0,14,0,0"">
                <TextBlock Text=""" + footerSafety + @""" FontSize=""11.5"" Foreground=""" + textMuted + @""" HorizontalAlignment=""Left"" VerticalAlignment=""Center""/>
                <TextBlock Text=""" + versionBadge + @""" FlowDirection=""LeftToRight"" FontSize=""11.5"" FontWeight=""SemiBold"" Foreground=""" + textMuted + @""" HorizontalAlignment=""Right"" VerticalAlignment=""Center""/>
            </Grid>
        </Grid>
    </Border>
</Window>";

            XmlReader reader = XmlReader.Create(new StringReader(xaml));
            Window win = (Window)XamlReader.Load(reader);
            TryApplyExecutableIcon(win);
            return win;
        }

        private static void TryApplyExecutableIcon(Window win)
        {
            try
            {
                string exePath = Assembly.GetExecutingAssembly().Location;
                if (string.IsNullOrEmpty(exePath) || !File.Exists(exePath)) return;
                using (System.Drawing.Icon ico = System.Drawing.Icon.ExtractAssociatedIcon(exePath))
                {
                    if (ico != null)
                    {
                        win.Icon = Imaging.CreateBitmapSourceFromHIcon(
                            ico.Handle,
                            Int32Rect.Empty,
                            System.Windows.Media.Imaging.BitmapSizeOptions.FromEmptyOptions()
                        );
                    }
                }
            }
            catch
            {
            }
        }
    }
}
