using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using Microsoft.Win32;

namespace ConnSetup
{
    /// <summary>What is on this computer, and putting Conn there.</summary>
    static class Computer
    {
        const string Uninstall = @"Software\Microsoft\Windows\CurrentVersion\Uninstall";
        // build/installer.nsh reads these, now and on every later update.
        const string Choices = @"Software\Conn Setup";

        /// <summary>The version already installed, or null.</summary>
        public static string Installed => Entry(k => k.GetValue("DisplayVersion") as string);

        static string App
        {
            get
            {
                var icon = Entry(k => k.GetValue("DisplayIcon") as string);
                var exe = icon == null ? null : Regex.Replace(icon, @",\d+$", "").Trim('"');
                if (exe != null && Path.GetFileName(exe).Equals("conn.exe", StringComparison.OrdinalIgnoreCase)) return exe;
                return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Programs\conn\conn.exe");
            }
        }

        // "Conn 1.2.3" and nothing else: plenty of programs start with "Conn".
        static string Entry(Func<RegistryKey, string> read)
        {
            foreach (var hive in new[] { Registry.CurrentUser, Registry.LocalMachine })
                using (var root = hive.OpenSubKey(Uninstall))
                    foreach (var name in root?.GetSubKeyNames() ?? new string[0])
                        using (var key = root.OpenSubKey(name))
                            if (key?.GetValue("DisplayName") is string shown && Regex.IsMatch(shown, @"^Conn \d")) return read(key);
            return null;
        }

        public static bool Running
        {
            get
            {
                return Process.GetProcessesByName("conn").Any(p =>
                {
                    try { return p.MainModule.FileName.Equals(App, StringComparison.OrdinalIgnoreCase); }
                    catch (Exception e) when (e is Win32Exception || e is InvalidOperationException) { return false; }
                });
            }
        }

        public static void Choose(bool command, bool menu)
        {
            using (var key = Registry.CurrentUser.CreateSubKey(Choices))
            {
                key.SetValue("NoCommand", command ? 0 : 1, RegistryValueKind.DWord);
                key.SetValue("NoMenu", menu ? 0 : 1, RegistryValueKind.DWord);
            }
        }

        /// <summary>Run the downloaded installer with no window of its own.</summary>
        public static void Install(string file, bool shortcut)
        {
            using (var run = Process.Start(new ProcessStartInfo(file, shortcut ? "/S" : "/S --no-desktop-shortcut") { UseShellExecute = false }))
            {
                run.WaitForExit();
                if (run.ExitCode != 0) throw new Problem($"The install stopped with code {run.ExitCode}. Close Conn if it is open, then try again.");
            }
            if (!File.Exists(App)) throw new Problem("The install finished, but Conn is not where it should be. Security software may have removed it.");
        }

        public static void Open() => Process.Start(new ProcessStartInfo(App)
        {
            UseShellExecute = false,
            WorkingDirectory = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
        });
    }
}
