using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Security.Cryptography;
using System.Threading;
using System.Web.Script.Serialization;

namespace ConnSetup
{
    /// <summary>Something to tell the person, in words they can use.</summary>
    class Problem : Exception
    {
        public Problem(string words, Exception inner = null) : base(words, inner) { }
    }

    class Asset
    {
        public string Name, Url, Sha256;
        public long Size;
    }

    /// <summary>The newest release on GitHub, and its Windows installer on disk.</summary>
    class Release
    {
        public const string Page = "https://github.com/umarbashirr/Conn/releases/latest";
        static readonly string Api = Environment.GetEnvironmentVariable("CONN_SETUP_API")
            ?? "https://api.github.com/repos/umarbashirr/Conn/releases/latest";
        static readonly string Cache = Path.Combine(Path.GetTempPath(), "conn-setup");
        const string Stopped = "The download stopped. Try again and it carries on from here.";

        public string Version;
        public Asset Installer;

        static HttpWebRequest Request(string url)
        {
            var req = WebRequest.CreateHttp(url);
            req.UserAgent = "conn-setup";
            req.Timeout = req.ReadWriteTimeout = 30000;
            return req;
        }

        public static Release Latest()
        {
            IDictionary<string, object> json;
            try
            {
                using (var res = Request(Api).GetResponse())
                using (var text = new StreamReader(res.GetResponseStream()))
                    json = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(text.ReadToEnd());
            }
            catch (Exception e) when (e is WebException || e is IOException || e is ArgumentException)
            {
                throw new Problem("Could not reach GitHub. Check your connection and try again.", e);
            }
            var assets = ((System.Collections.IEnumerable)json["assets"]).Cast<IDictionary<string, object>>().Select(a => new Asset
            {
                Name = Path.GetFileName((string)a["name"]),
                Url = (string)a["browser_download_url"],
                Size = Convert.ToInt64(a["size"]),
                Sha256 = a.TryGetValue("digest", out var d) && d is string s && s.StartsWith("sha256:") ? s.Substring(7) : null,
            });
            return new Release
            {
                Version = ((string)json["tag_name"]).TrimStart('v'),
                // x64 in the name, so this never picks conn-setup.exe itself.
                Installer = assets.FirstOrDefault(a => a.Name.EndsWith("x64.exe", StringComparison.OrdinalIgnoreCase)),
            };
        }

        /// <summary>
        /// Download the installer, carrying on from where an earlier try stopped.
        /// progress gets bytes so far, or -1 once it is checking the file.
        /// </summary>
        public string Fetch(Action<long> progress, CancellationToken cancel)
        {
            if (Installer.Sha256 == null)
                throw new Problem("GitHub lists no checksum for this file, so it was not installed. Try again later.");
            Directory.CreateDirectory(Cache);
            var path = Path.Combine(Cache, Installer.Name);
            var part = path + ".part";
            var have = File.Exists(part) ? new FileInfo(part).Length : 0;
            if (have > Installer.Size) { File.Delete(part); have = 0; }
            if (new DriveInfo(Path.GetPathRoot(Cache)).AvailableFreeSpace < Installer.Size - have)
                throw new Problem($"There is not enough free space. The download needs {Mb(Installer.Size)} MB.");

            if (have < Installer.Size)
            {
                try
                {
                    var req = Request(Installer.Url);
                    if (have > 0) req.AddRange(have);
                    using (var res = (HttpWebResponse)req.GetResponse())
                    {
                        if (res.StatusCode != HttpStatusCode.PartialContent) have = 0;
                        using (var from = res.GetResponseStream())
                        using (var to = new FileStream(part, have > 0 ? FileMode.Append : FileMode.Create))
                        {
                            var buffer = new byte[256 * 1024];
                            int n;
                            while ((n = from.Read(buffer, 0, buffer.Length)) > 0)
                            {
                                // Closing the response would first read the rest of it.
                                if (cancel.IsCancellationRequested) { req.Abort(); cancel.ThrowIfCancellationRequested(); }
                                to.Write(buffer, 0, n);
                                have += n;
                                progress(have);
                            }
                        }
                    }
                }
                catch (Exception e) when (e is WebException || e is IOException)
                {
                    cancel.ThrowIfCancellationRequested();
                    throw new Problem(Stopped, e);
                }
                if (have != Installer.Size) throw new Problem(Stopped);
            }

            progress(-1);
            string sum;
            using (var sha = SHA256.Create())
            using (var file = File.OpenRead(part))
                sum = BitConverter.ToString(sha.ComputeHash(file)).Replace("-", "");
            if (!sum.Equals(Installer.Sha256, StringComparison.OrdinalIgnoreCase))
            {
                File.Delete(part);
                throw new Problem("The download arrived damaged, so it was thrown away. Try again.");
            }
            File.Delete(path);
            File.Move(part, path);
            return path;
        }

        public static void CleanUp()
        {
            try { Directory.Delete(Cache, true); } catch (Exception e) when (e is IOException || e is UnauthorizedAccessException) { }
        }

        public static long Mb(long size) => (long)Math.Round(size / 1e6);
    }
}
