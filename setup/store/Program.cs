using System;
using System.Diagnostics;
using System.IO;

namespace ConnCli
{
    /* The same three lines as build/conn.cmd: run the app beside this file as
       node, on the command-line client, with whatever was typed. */
    static class Program
    {
        static int Main()
        {
            string app = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, ".."));
            string script = Path.Combine(app, "resources", "app.asar.unpacked", "cli", "conn.js");
            var start = new ProcessStartInfo(Path.Combine(app, "conn.exe"), "\"" + script + "\" " + Typed(Environment.CommandLine))
            {
                UseShellExecute = false,
            };
            start.EnvironmentVariables["ELECTRON_RUN_AS_NODE"] = "1";
            // Ctrl+C reaches both; this one waits for the client to end.
            Console.CancelKeyPress += (sender, e) => e.Cancel = true;
            using (var client = Process.Start(start))
            {
                client.WaitForExit();
                return client.ExitCode;
            }
        }

        // The command line after the program's own name, quoted as it was typed.
        static string Typed(string line)
        {
            line = line.TrimStart();
            int end = line.StartsWith("\"") ? line.IndexOf('"', 1) + 1 : line.IndexOf(' ');
            return end <= 0 ? "" : line.Substring(end).TrimStart();
        }
    }
}
