using System;
using System.Diagnostics;
using System.IO;
using System.Threading;

internal static class Program
{
    private static Process child;
    private static bool stopping;
    private static readonly string LogDirectory = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "FepoRag");

    private static void Log(string message)
    {
        Console.WriteLine(message);
        try
        {
            Directory.CreateDirectory(LogDirectory);
            File.AppendAllText(Path.Combine(LogDirectory, "launcher.log"),
                DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + message + Environment.NewLine);
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    private static int Run(string root, string executable, string arguments, bool worktrees)
    {
        var info = new ProcessStartInfo(executable, arguments);
        info.WorkingDirectory = root;
        info.UseShellExecute = false;
        if (worktrees) info.EnvironmentVariables["CRONOS_WORKTREES"] = "1";
        info.EnvironmentVariables["FEPORAG_REPO_ROOT"] = root;
        using (child = Process.Start(info))
        {
            child.WaitForExit();
            int exitCode = child.ExitCode;
            child = null;
            if (stopping) throw new OperationCanceledException();
            return exitCode;
        }
    }

    private static bool TaskExists(string name)
    {
        var info = new ProcessStartInfo("schtasks.exe", "/Query /TN \"" + name + "\"");
        info.UseShellExecute = false;
        info.CreateNoWindow = true;
        info.RedirectStandardOutput = true;
        info.RedirectStandardError = true;
        using (var task = Process.Start(info))
        {
            task.StandardOutput.ReadToEnd();
            task.StandardError.ReadToEnd();
            task.WaitForExit();
            return task.ExitCode == 0;
        }
    }

    private static void StartServices(string root)
    {
        if (!TaskExists("FepoRag Telegram Bot") || !TaskExists("FepoRag Studio Watchdog"))
        {
            Log("Instalando o bot do Telegram e o monitor.");
            if (Run(root, "powershell.exe", "-NoProfile -File tools\\studio-launcher\\install-watchdog.ps1", false) != 0)
                throw new Exception("Falha ao instalar o bot e o monitor.");
        }
        if (Run(root, "schtasks.exe", "/Run /TN \"FepoRag Telegram Bot\"", false) != 0 ||
            Run(root, "schtasks.exe", "/Run /TN \"FepoRag Studio Watchdog\"", false) != 0)
            throw new Exception("Falha ao iniciar o bot ou o monitor.");
        Log("Bot do Telegram e monitor iniciados.");
    }

    private static int Main(string[] args)
    {
        Console.Title = "FepoRag Studio - Agencia";
        string root = Environment.GetEnvironmentVariable("FEPORAG_REPO_ROOT");
        if (String.IsNullOrWhiteSpace(root))
            root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "FepoRag");
        root = Path.GetFullPath(root);
        if (Array.IndexOf(args, "--check") >= 0)
        {
            Console.WriteLine(root);
            return File.Exists(Path.Combine(root, "apps", "director-bot", "package.json")) ? 0 : 1;
        }
        bool created;
        using (var mutex = new Mutex(true, @"Local\FepoRagStudioLauncher", out created))
        {
            if (!created)
            {
                Console.WriteLine("A agencia ja esta aberta. Pressione uma tecla para fechar.");
                Console.ReadKey(true);
                return 1;
            }
            Console.CancelKeyPress += delegate(object sender, ConsoleCancelEventArgs e)
            {
                e.Cancel = true;
                stopping = true;
                try { if (child != null && !child.HasExited) child.Kill(); }
                catch (InvalidOperationException) { }
            };
            int result = 1;
            try
            {
                if (!File.Exists(Path.Combine(root, "apps", "director-bot", "package.json")))
                    throw new DirectoryNotFoundException("Projeto nao encontrado em " + root);
                Log("Preparando FepoRag Studio em " + root);
                string shell = Environment.GetEnvironmentVariable("ComSpec") ?? "cmd.exe";
                string[] builds = {
                    "npm --workspace=@feporag/studio-core run build",
                    "npm --workspace=@feporag/studio-jev run build",
                    "npm --prefix apps/director-bot run build"
                };
                foreach (string build in builds)
                {
                    Log("Executando " + build);
                    result = Run(root, shell, "/d /c " + build, false);
                    if (result != 0) throw new Exception("Falha na compilacao: " + build);
                }
                StartServices(root);
                Log("Cronos iniciado com worktrees. Use Ctrl+C para encerrar.");
                result = Run(root, "node.exe", "apps/director-bot/dist/cronos-dispatcher.js --watch", true);
                Log("Cronos encerrado. Codigo " + result);
            }
            catch (OperationCanceledException)
            {
                Log("Agencia encerrada pelo operador.");
                return 0;
            }
            catch (Exception error)
            {
                Log("Falha: " + error.Message);
                result = 1;
            }
            if (result != 0)
            {
                Console.WriteLine("Pressione uma tecla para fechar esta janela.");
                Console.ReadKey(true);
            }
            return result;
        }
    }
}
