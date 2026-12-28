using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shell;

namespace ConnSetup
{
    /// <summary>A button: what it says and what it does.</summary>
    class Choice
    {
        public readonly string Words;
        public readonly Action Run;
        public Choice(string words, Action run) { Words = words; Run = run; }
    }

    /// <summary>
    /// The Conn installer window for Windows: it asks, downloads the release,
    /// checks it, and runs the real installer silently behind this window.
    /// setup/linux/conn-setup.py is the same window for Linux.
    /// </summary>
    class Setup
    {
        [STAThread]
        static void Main()
        {
            // .NET 4.6 offers GitHub older versions first unless it is told.
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            var app = new Application();
            app.Run(new Setup().window);
        }

        static Stream Resource(string name) => Assembly.GetExecutingAssembly().GetManifestResourceStream(name);

        readonly Window window;
        readonly TextBlock heading, sub, say, foot;
        readonly Button main, other;
        readonly StackPanel options;
        readonly CheckBox shortcut, command, menu;
        readonly Border track, fill;
        readonly Grid first;
        readonly Bot bot;
        Action onMain, onOther;

        Release release;
        string here;
        CancellationTokenSource stop;
        bool busy, quitting, waiting;

        T Find<T>(string name) => (T)window.FindName(name);

        Setup()
        {
            using (var xaml = Resource("Window.xaml")) window = (Window)XamlReader.Load(xaml);
            using (var icon = Resource("conn.ico"))
                window.Icon = BitmapFrame.Create(icon, BitmapCreateOptions.None, BitmapCacheOption.OnLoad);
            heading = Find<TextBlock>("Heading");
            sub = Find<TextBlock>("Sub");
            say = Find<TextBlock>("Say");
            foot = Find<TextBlock>("Foot");
            main = Find<Button>("MainButton");
            other = Find<Button>("OtherButton");
            options = Find<StackPanel>("Options");
            shortcut = Find<CheckBox>("Shortcut");
            command = Find<CheckBox>("Command");
            menu = Find<CheckBox>("Menu");
            track = Find<Border>("Track");
            fill = Find<Border>("Fill");
            first = Find<Grid>("First");
            bot = new Bot(window);

            main.Click += (s, e) => onMain?.Invoke();
            other.Click += (s, e) => onOther?.Invoke();
            Find<Button>("MinButton").Click += (s, e) => window.WindowState = WindowState.Minimized;
            Find<Button>("CloseButton").Click += (s, e) => window.Close();
            window.Closing += OnClosing;
            window.SourceInitialized += (s, e) => RoundCorners();
            CompositionTarget.Rendering += (s, e) => { if (waiting) Sweep(); };
            // Not from here: until the window is up there is no message loop, and
            // an await would come back on another thread.
            window.Loaded += (s, e) => LookUp();
        }

        // What is on screen, all of it, so no state can leave something behind.
        void Show(string title, string words, string line, Choice does = null, Choice or = null,
            bool choices = false, bool bar = false, bool commands = false, string note = "", string mood = "idle",
            bool working = false, bool enabled = true)
        {
            heading.Text = title;
            sub.Text = words;
            say.Text = line;
            foot.Text = note;
            foot.Visibility = Seen(note != "");
            options.Visibility = Seen(choices);
            track.Visibility = Seen(bar);
            first.Visibility = Seen(commands);
            main.Visibility = Seen(does != null);
            other.Visibility = Seen(or != null);
            main.Content = does?.Words;
            other.Content = or?.Words;
            onMain = does?.Run;
            onOther = or?.Run;
            main.IsEnabled = enabled;
            // Enter does the obvious thing.
            main.IsDefault = enabled;
            window.TaskbarItemInfo.ProgressState = bar ? TaskbarItemProgressState.Normal
                : mood == "sad" ? TaskbarItemProgressState.Error : TaskbarItemProgressState.None;
            waiting = false;
            bot.Mood(mood, working);
        }

        static Visibility Seen(bool yes) => yes ? Visibility.Visible : Visibility.Collapsed;

        async void LookUp()
        {
            Show("Install Conn", "A team of agents on your machine, with a browser they can drive.", "Hi, I'm Conn.",
                new Choice("Looking up the release", null), enabled: false);
            try
            {
                if (!Environment.Is64BitOperatingSystem) throw new Problem("Conn needs 64-bit Windows.");
                release = await Task.Run(() => Release.Latest());
                if (release.Installer == null) throw new Problem($"Version {release.Version} has no Windows installer yet. Try again later.");
                here = Computer.Installed;
                Ready();
            }
            catch (Exception e) { Failed(e, LookUp); }
        }

        void Ready()
        {
            var size = $"Version {release.Version}, {Release.Mb(release.Installer.Size)} MB download";
            // The installer has to close a running Conn, so say it here, before.
            if (here != null && Computer.Running) size += ". Conn closes while it updates.";
            if (here == null)
                Show("Install Conn", "A team of agents on your machine, with a browser they can drive.",
                    "Hi, I'm Conn. Shall I move in?", new Choice("Install", Start), choices: true, note: size);
            else if (here == release.Version)
                Show("Conn is up to date", $"Version {here} is already on this computer.", "I'm already here!",
                    new Choice("Open Conn", Open), new Choice("Install again", Start), commands: true, mood: "happy");
            else
                Show("Update Conn", $"You have version {here}. Your chats and settings stay.", "I've learned some new things.",
                    new Choice("Update", Start), note: size);
        }

        async void Start()
        {
            stop = new CancellationTokenSource();
            busy = true;
            Progress(0);
            Show("Downloading", "Starting", "On my way. You can keep working.", null, new Choice("Cancel", () => stop.Cancel()),
                bar: true, commands: true, working: true);

            var clock = Stopwatch.StartNew();
            long from = -1, size = release.Installer.Size;
            var shown = TimeSpan.Zero;
            void Tell(long have)
            {
                if (have < 0) { window.Dispatcher.BeginInvoke((Action)Checking); return; }
                if (from < 0) from = have;
                if (have != size && clock.Elapsed - shown < TimeSpan.FromMilliseconds(100)) return;
                shown = clock.Elapsed;
                var speed = (have - from) / Math.Max(0.001, clock.Elapsed.TotalSeconds);
                window.Dispatcher.BeginInvoke((Action)(() => Downloaded(have, size, speed)));
            }

            string file;
            try
            {
                file = await Task.Run(() => release.Fetch(Tell, stop.Token));
            }
            catch (Exception e)
            {
                busy = false;
                if (quitting) window.Close();
                else if (e is OperationCanceledException) Ready();
                else Failed(e, Start);
                return;
            }
            Install(file);
        }

        void Downloaded(long have, long size, double speed)
        {
            if (stop.IsCancellationRequested) return;
            Progress((double)have / size);
            var words = $"{Release.Mb(have)} of {Release.Mb(size)} MB";
            if (speed > 1e4) words += $", {speed / 1e6:0.0} MB/s, {Left((size - have) / speed)}";
            sub.Text = words;
            bot.LookAt(1, 0.1 + 0.2 * have / size);
        }

        void Checking()
        {
            sub.Text = "Checking the file";
            other.Visibility = Visibility.Collapsed;
        }

        async void Install(string file)
        {
            busy = true;
            Show("Installing", "This takes a minute.", "Unpacking my things.", bar: true, commands: true, working: true);
            waiting = true;
            window.TaskbarItemInfo.ProgressState = TaskbarItemProgressState.Indeterminate;
            // An update keeps the choices made the first time.
            var desktop = here != null || shortcut.IsChecked == true;
            try
            {
                if (here == null) Computer.Choose(command.IsChecked == true, menu.IsChecked == true);
                await Task.Run(() => Computer.Install(file, desktop));
            }
            catch (Exception e)
            {
                busy = false;
                Failed(e, () => Install(file));
                return;
            }
            busy = false;
            Release.CleanUp();
            Show("Conn is ready", here != null || command.IsChecked == true
                    ? "Find it in the Start menu, or use it from a new terminal." : "Find it in the Start menu.",
                "I'm in! Let's build something.", new Choice("Open Conn", Open), new Choice("Close", window.Close),
                commands: here != null || command.IsChecked == true, mood: "happy");
            window.Activate();
        }

        void Open()
        {
            try { Computer.Open(); }
            catch (Exception e) { Failed(e, Open); return; }
            window.Close();
        }

        void Failed(Exception why, Action again) =>
            Show("That didn't work", why is Problem ? why.Message : $"{why.GetType().Name}: {why.Message}", "Hmm. Shall we try that again?",
                new Choice("Try again", again), new Choice("Get it from GitHub", () => Process.Start(Release.Page)), mood: "sad");

        // ------------------------------------------------------ the window

        void Progress(double part)
        {
            ((TranslateTransform)fill.RenderTransform).X = 0;
            fill.Width = track.ActualWidth * part;
            window.TaskbarItemInfo.ProgressValue = part;
        }

        // The bar while the installer runs, which does not say how far it is.
        void Sweep()
        {
            var width = track.ActualWidth;
            fill.Width = width * 0.3;
            var t = Environment.TickCount % 1800 / 1800.0;
            ((TranslateTransform)fill.RenderTransform).X = SystemParameters.ClientAreaAnimation ? width * (1.3 * t - 0.3) : width * 0.35;
        }

        static string Left(double seconds) => seconds < 60 ? $"{Math.Max(1, Math.Round(seconds))} s left" : $"{Math.Round(seconds / 60)} min left";

        // Closing during a download stops it. An install that has started is
        // left to finish, since half of one is worse than either.
        void OnClosing(object sender, CancelEventArgs e)
        {
            if (!busy) return;
            e.Cancel = true;
            if (other.Visibility == Visibility.Visible)
            {
                quitting = true;
                stop.Cancel();
            }
            else sub.Text = "Nearly there. This window can close when the install is done.";
        }

        [DllImport("dwmapi.dll")]
        static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);

        // Windows 11 rounds a window that asks. Windows 10 does not know the
        // question and says so in the return value, which is fine.
        void RoundCorners()
        {
            var round = 2;
            DwmSetWindowAttribute(new WindowInteropHelper(window).Handle, 33, ref round, sizeof(int));
        }
    }

    /// <summary>Conn's bot. It watches the pointer, blinks, and hops when it is done.</summary>
    class Bot
    {
        readonly FrameworkElement body, eyes, happy, sad;
        readonly TranslateTransform move, look;
        readonly ScaleTransform lids, light;
        readonly Stopwatch clock = Stopwatch.StartNew();
        readonly bool moves = SystemParameters.ClientAreaAnimation;
        bool busy;
        double hopAt = -10;
        Vector target;

        public Bot(Window window)
        {
            body = (FrameworkElement)window.FindName("Bot");
            move = (TranslateTransform)window.FindName("BotMove");
            look = (TranslateTransform)window.FindName("Look");
            lids = (ScaleTransform)window.FindName("Lids");
            light = (ScaleTransform)window.FindName("Light");
            eyes = (FrameworkElement)window.FindName("Eyes");
            happy = (FrameworkElement)window.FindName("Happy");
            sad = (FrameworkElement)window.FindName("Sad");
            window.MouseMove += OnMouse;
            CompositionTarget.Rendering += (s, e) => Draw();
        }

        public void Mood(string mood, bool working)
        {
            busy = working;
            happy.Visibility = mood == "happy" ? Visibility.Visible : Visibility.Collapsed;
            sad.Visibility = mood == "sad" ? Visibility.Visible : Visibility.Collapsed;
            eyes.Visibility = mood is "happy" or "sad" ? Visibility.Collapsed : Visibility.Visible;
            if (mood == "happy") hopAt = clock.Elapsed.TotalSeconds;
        }

        public void LookAt(double x, double y)
        {
            var far = Math.Max(1, Math.Sqrt(x * x + y * y));
            target = new Vector(x / far * 4, y / far * 3);
        }

        void OnMouse(object sender, MouseEventArgs e)
        {
            var at = e.GetPosition(body);
            LookAt((at.X - body.ActualWidth / 2) / 260, (at.Y - body.ActualHeight / 2) / 160);
        }

        void Draw()
        {
            var ease = moves ? 0.16 : 1;
            look.X += (target.X - look.X) * ease;
            look.Y += (target.Y - look.Y) * ease;
            if (!moves) return;
            var now = clock.Elapsed.TotalSeconds;
            var hop = (now - hopAt) / 0.9;
            move.Y = hop < 1 ? -Math.Abs(Math.Sin(hop * 2 * Math.PI)) * 16 * (1 - hop) : busy ? Math.Sin(now * 3) * 2.5 : 0;
            light.ScaleX = light.ScaleY = busy ? 1 + Math.Sin(now * 6) * 0.18 : 1;
            lids.ScaleY = now % 4.2 < 0.13 ? 0.1 : 1;
        }
    }
}
