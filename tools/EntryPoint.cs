// Separate signing candidate. The identical PE is installed as Start Vivienne.exe.
// .NET Framework x64. The publisher pin is a public certificate SHA-256, never a key.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;

[assembly: AssemblyTitle("Vivienne Setup")]
[assembly: AssemblyProduct("Vivienne")]
[assembly: AssemblyVersion("2026.12.18.4")]
[assembly: AssemblyFileVersion("2026.12.18.4")]
[assembly: AssemblyInformationalVersion("2026.12.18.4")]

internal static class EntryPoint {
    static readonly Assembly Image = Assembly.GetExecutingAssembly();
    static readonly string Self = Image.Location;
    static readonly string[] Resources = { "Setup.cjs", "app.tar.gz", "Models.ps1", "PRIVACY.txt", "release.json" };

    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    struct FileInfoW {
        public uint size;
        [MarshalAs(UnmanagedType.LPWStr)] public string path;
        public IntPtr file, knownSubject;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct TrustData {
        public uint size;
        public IntPtr policy, sip;
        public uint ui, revocation, choice;
        public IntPtr file;
        public uint action;
        public IntPtr state, url;
        public uint flags, context;
        public IntPtr signature;
    }
    [DllImport("wintrust.dll", ExactSpelling=true)]
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    static extern int WinVerifyTrust(IntPtr hwnd, ref Guid policy, ref TrustData data);

    static bool Trusted(string fileName) {
        Guid policy = new Guid("00AAC56B-CD44-11D0-8CC2-00C04FC295EE");
        FileInfoW file = new FileInfoW { size=(uint)Marshal.SizeOf(typeof(FileInfoW)), path=fileName };
        IntPtr ptr = Marshal.AllocHGlobal((int)file.size);
        Marshal.StructureToPtr(file, ptr, false);
        try {
            // WTD_UI_NONE, WHOLECHAIN, FILE, cached URL retrieval only, exclude root from revocation.
            TrustData data = new TrustData { size=(uint)Marshal.SizeOf(typeof(TrustData)),
                ui=2, revocation=1, choice=1, file=ptr, flags=0x1000 | 0x80 };
            if (WinVerifyTrust(new IntPtr(-1), ref policy, ref data) != 0) return false;
            if (Pins.Publisher.Length != 64) return false;
            using (var cert = new X509Certificate2(X509Certificate.CreateFromSignedFile(fileName)))
            using (var hash = SHA256.Create()) {
                return Hex(hash.ComputeHash(cert.RawData)) == Pins.Publisher && cert.Subject != cert.Issuer;
            }
        } finally {
            Marshal.DestroyStructure(ptr, typeof(FileInfoW));
            Marshal.FreeHGlobal(ptr);
        }
    }

    static string Hex(byte[] bytes) { return BitConverter.ToString(bytes).Replace("-", ""); }
    static void Ordinary(string path) {
        if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0) throw new IOException();
    }

    static FileStream Hold(string path, string expected) {
        Ordinary(path);
        FileStream f = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.Read);
        try {
            using (var hash = SHA256.Create())
                if (Hex(hash.ComputeHash(f)) != expected) throw new InvalidDataException();
            return f;
        } catch { f.Dispose(); throw; }
    }

    static int Run(string cwd, bool install) {
        string node = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe");
        Ordinary(node);
        var start = new ProcessStartInfo(node, install ? "Setup.cjs" : "Local.cjs");
        start.WorkingDirectory = cwd;
        start.UseShellExecute = false;
        start.EnvironmentVariables.Remove("NODE_OPTIONS");
        start.EnvironmentVariables.Remove("NODE_PATH");
        if (install) start.EnvironmentVariables["VIVIENNE_SETUP_IMAGE"] = Self;
        using (Process p = Process.Start(start)) {
            p.WaitForExit();
            return p.ExitCode;
        }
    }

    static int Install() {
        string tmp = Path.Combine(Path.GetTempPath(), "VivienneSetup-" + Guid.NewGuid().ToString("N"));
        if (Directory.Exists(tmp)) throw new IOException();
        Directory.CreateDirectory(tmp);
        Ordinary(tmp);
        var locked = new List<FileStream>();
        var created = new List<string>();
        try {
            foreach (string name in Resources) {
                string output = Path.Combine(tmp, name);
                using (Stream input = Image.GetManifestResourceStream(name))
                using (FileStream dest = File.Open(output, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                    created.Add(output);
                    input.CopyTo(dest);
                }
                locked.Add(Hold(output, Pins.Resources[name]));
            }
            return Run(tmp, true);
        } finally {
            foreach (FileStream f in locked) f.Dispose();
            foreach (string path in created) File.Delete(path);
            Directory.Delete(tmp, false);
        }
    }

    static int Main(string[] args) {
        try {
            if (!Trusted(Self)) {
                Console.Error.WriteLine("BLOCKED: trusted Vivienne publisher signature required.");
                return 20;
            }
            if (args.Length == 1 && args[0] == "--verify-only") return 0;
            if (args.Length != 0) return 21;
            string root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                                       "VivienneCommunity");
            string app = Path.Combine(root, "app");
            if (Path.GetFileName(Self) == "VivienneSetup.exe") return Install();
            if (!String.Equals(Self, Path.Combine(app, "Start Vivienne.exe"), StringComparison.OrdinalIgnoreCase)
                || File.Exists(Path.Combine(root, "install.lock"))) return 22;
            Ordinary(root); Ordinary(app); Ordinary(Path.Combine(app, "build"));
            using (Hold(Path.Combine(app, "Local.cjs"), Pins.Launcher))
            using (Hold(Path.Combine(app, "build", "PRIVACY.txt"), Pins.Resources["PRIVACY.txt"]))
                return Run(app, false);
        } catch {
            Console.Error.WriteLine("BLOCKED: signing preview verification or setup failed.");
            return 23;
        }
    }
}
