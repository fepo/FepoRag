using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Management;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;

internal static class Watchdog
{
    private static readonly string Data = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "FepoRag");

    private static readonly object LogLock = new object();

    private static void LogBot(string line)
    {
        lock (LogLock)
        {
            File.AppendAllText(Path.Combine(Data, "telegram-bot.log"),
                DateTime.Now.ToString("s") + " " + line + Environment.NewLine);
        }
    }

    private static int RunBot(string root, string node)
    {
        Directory.CreateDirectory(Data);
        var info = new ProcessStartInfo(node, "\"" + Path.Combine(root, "apps", "director-bot", "dist", "bot.js") + "\"");
        info.WorkingDirectory = root;
        info.UseShellExecute = false;
        info.CreateNoWindow = true;
        info.RedirectStandardOutput = true;
        info.RedirectStandardError = true;
        info.EnvironmentVariables["FEPORAG_REPO_ROOT"] = root;
        using (var bot = new Process())
        {
            bot.StartInfo = info;
            bot.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e) { if (e.Data != null) LogBot(e.Data); };
            bot.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e) { if (e.Data != null) LogBot(e.Data); };
            bot.Start();
            bot.BeginOutputReadLine();
            bot.BeginErrorReadLine();
            bot.WaitForExit();
            return bot.ExitCode;
        }
    }

    private static string FindWatcher()
    {
        var launchers = new HashSet<int>();
        foreach (var process in Process.GetProcessesByName("FepoRag Agencia"))
        {
            using (process) launchers.Add(process.Id);
        }
        if (launchers.Count == 0) return "";
        using (var search = new ManagementObjectSearcher(
            "SELECT ProcessId, ParentProcessId, CommandLine FROM Win32_Process WHERE Name = 'node.exe'"))
        using (var results = search.Get())
        {
            foreach (ManagementObject item in results)
            {
                using (item)
                {
                    string command = Convert.ToString(item["CommandLine"]);
                    if (!launchers.Contains(Convert.ToInt32(item["ParentProcessId"])) ||
                        !command.Contains("cronos-dispatcher") || !command.Contains("--watch")) continue;
                    using (var process = Process.GetProcessById(Convert.ToInt32(item["ProcessId"])))
                        return process.Id + ":" + process.StartTime.ToUniversalTime().Ticks;
                }
            }
        }
        return "";
    }

    private static Dictionary<string, string> ReadSettings(string root)
    {
        var values = new Dictionary<string, string>();
        foreach (string file in new[] { Path.Combine(root, "apps", "director-bot", ".env"), Path.Combine(root, ".env") })
        {
            if (!File.Exists(file)) continue;
            foreach (string line in File.ReadAllLines(file))
            {
                string trimmed = line.Trim();
                int equals = trimmed.IndexOf('=');
                if (trimmed.StartsWith("#") || equals <= 0) continue;
                string key = trimmed.Substring(0, equals).Trim();
                if (values.ContainsKey(key)) continue;
                values[key] = trimmed.Substring(equals + 1).Trim().Trim('"', '\'');
            }
        }
        return values;
    }

    private static void Notify(string root)
    {
        var settings = ReadSettings(root);
        string token = Environment.GetEnvironmentVariable("TELEGRAM_BOT_TOKEN");
        string chat = Environment.GetEnvironmentVariable("DIRECTOR_TELEGRAM_ID");
        if (String.IsNullOrWhiteSpace(token)) settings.TryGetValue("TELEGRAM_BOT_TOKEN", out token);
        if (String.IsNullOrWhiteSpace(chat)) settings.TryGetValue("DIRECTOR_TELEGRAM_ID", out chat);
        if (String.IsNullOrWhiteSpace(token) || String.IsNullOrWhiteSpace(chat))
            throw new InvalidOperationException("Telegram nao configurado");
        string message = "FepoRag Studio parou. O Cronos nao esta mais ativo. Verifique a janela da agencia. Horario " + DateTime.Now.ToString("dd/MM/yyyy HH:mm:ss");
        using (var client = new WebClient())
        {
            client.Headers[HttpRequestHeader.ContentType] = "application/x-www-form-urlencoded";
            string body = "chat_id=" + Uri.EscapeDataString(chat) + "&text=" + Uri.EscapeDataString(message);
            string response = client.UploadString("https://api.telegram.org/bot" + token + "/sendMessage", "POST", body);
            if (!Regex.IsMatch(response, "\\\"ok\\\"\\s*:\\s*true")) throw new InvalidOperationException("Telegram recusou a mensagem");
        }
    }

    private static int Main(string[] args)
    {
        string root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "FepoRag");
        for (int i = 0; i + 1 < args.Length; i++) if (args[i] == "--repo") root = args[i + 1];
        try
        {
            if (Array.IndexOf(args, "--bot") >= 0)
            {
                int nodeIndex = Array.IndexOf(args, "--node");
                if (nodeIndex < 0 || nodeIndex + 1 >= args.Length) return 1;
                return RunBot(root, args[nodeIndex + 1]);
            }
            string watcher = FindWatcher();
            if (Array.IndexOf(args, "--check") >= 0)
            {
                var settings = ReadSettings(root);
                Console.WriteLine("Cronos=" + (watcher.Length > 0 ? "ativo" : "ausente") +
                    " Telegram=" + (settings.ContainsKey("TELEGRAM_BOT_TOKEN") && settings.ContainsKey("DIRECTOR_TELEGRAM_ID") ? "configurado" : "verificar"));
                return 0;
            }
            Directory.CreateDirectory(Data);
            string state = Path.Combine(Data, "watchdog-state.txt");
            string previous = File.Exists(state) ? File.ReadAllText(state).Trim() : "";
            if (previous.Length > 0 && previous != watcher) Notify(root);
            File.WriteAllText(state, watcher, Encoding.UTF8);
            return 0;
        }
        catch (Exception error)
        {
            try
            {
                Directory.CreateDirectory(Data);
                File.AppendAllText(Path.Combine(Data, "watchdog.log"), DateTime.Now.ToString("s") + " Falha no monitor: " + error.GetType().Name + Environment.NewLine);
            }
            catch (IOException) { }
            return 1;
        }
    }
}
