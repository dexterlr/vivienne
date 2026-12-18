// Unsigned preview only. Never compile this file into the publisher-verified installer.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;

[assembly: AssemblyTitle("Vivienne Setup - Unsigned Preview")]
[assembly: AssemblyProduct("Vivienne")]
[assembly: AssemblyDescription("Unsigned test preview for Windows x64")]
[assembly: AssemblyVersion("2026.12.18.4")]
[assembly: AssemblyFileVersion("2026.12.18.4")]
[assembly: AssemblyInformationalVersion("2026.12.18.4")]

internal static class Preview {
    const string Installer = "VivienneSetup-Preview.exe";
    static readonly Assembly Image = Assembly.GetExecutingAssembly();
    static readonly string Self = Image.Location;

    static void Ordinary(string name) {
        if ((File.GetAttributes(name) & FileAttributes.ReparsePoint) != 0)
            throw new IOException();
    }

    static string Digest(Stream input) {
        using (var hash = SHA256.Create())
            return BitConverter.ToString(hash.ComputeHash(input)).Replace("-", "");
    }

    static void CheckResources() {
        if (Image.GetManifestResourceNames().Length != PreviewFiles.Resources.Count)
            throw new InvalidDataException();
        foreach (var file in PreviewFiles.Resources) {
            using (Stream input = Image.GetManifestResourceStream(file.Key))
                if (Digest(input) != file.Value) throw new InvalidDataException();
        }
    }

    // Refuse changed shipped files and links. Node dependencies, data and
    // per-install Next keys are outside these build-time checks.
    static int Start(string dir, bool setup) {
        var files = setup ? PreviewFiles.Resources : PreviewFiles.Program;
        var held = new List<FileStream>();
        try {
            foreach (var file in files) {
                string full = dir;
                foreach (string part in file.Key.Split('/')) {
                    full = Path.Combine(full, part);
                    Ordinary(full);
                }
                var stream = File.Open(full, FileMode.Open, FileAccess.Read, FileShare.Read);
                held.Add(stream);
                if (Digest(stream) != file.Value) throw new InvalidDataException();
            }
            string node = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe");
            if (!File.Exists(node)) {
                Console.Error.WriteLine("Install Node.js x64 24 or later with npm in Program Files before continuing.");
                return 24;
            }
            Ordinary(node);
            var start = new ProcessStartInfo(node, setup ? "Setup.cjs" : "Local.cjs");
            start.UseShellExecute = false;
            start.WorkingDirectory = dir;
            start.EnvironmentVariables.Clear();
            foreach (string name in new [] {"SystemRoot","WINDIR","SystemDrive","COMSPEC","PROCESSOR_ARCHITECTURE",
                "NUMBER_OF_PROCESSORS","PATHEXT","ProgramFiles","ProgramFiles(x86)","ProgramW6432",
                "LOCALAPPDATA","APPDATA","USERPROFILE","TEMP","TMP"}) {
                string value = Environment.GetEnvironmentVariable(name);
                if (!String.IsNullOrEmpty(value)) start.EnvironmentVariables[name] = value;
            }
            start.EnvironmentVariables["PATH"] = Path.GetDirectoryName(node) + ";" + Environment.SystemDirectory;
            if (setup) start.EnvironmentVariables["VIVIENNE_SETUP_IMAGE"] = Self;
            using (Process child = Process.Start(start)) {
                child.WaitForExit();
                return child.ExitCode;
            }
        } finally {
            foreach (var stream in held) stream.Dispose();
        }
    }

    static int Install() {
        string folder = Path.Combine(Path.GetTempPath(), "ViviennePreview-" + Guid.NewGuid().ToString("N"));
        if (Directory.Exists(folder)) throw new IOException();
        Directory.CreateDirectory(folder);
        Ordinary(folder);
        var created = new List<string>();
        try {
            foreach (string name in PreviewFiles.Resources.Keys) {
                string dest = Path.Combine(folder, name);
                using (Stream input = Image.GetManifestResourceStream(name))
                using (var output = File.Open(dest, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                    created.Add(dest);
                    input.CopyTo(output);
                }
            }
            return Start(folder, true);
        } finally {
            foreach (var file in created) File.Delete(file);
            Directory.Delete(folder, false);
        }
    }

    static int Main(string[] args) {
        try {
            Console.WriteLine("Vivienne | UNSIGNED PREVIEW | Publisher not verified. Use fictional data only.");
            Ordinary(Self);
            CheckResources();
            if (args.Length == 1 && args[0] == "--check-preview") {
                Console.WriteLine("Embedded preview files match. No publisher signature was checked.");
                return 0;
            }
            if (args.Length != 0) return 21;
            string local = Environment.GetEnvironmentVariable("LOCALAPPDATA");
            if (String.IsNullOrEmpty(local) || local.Length < 3 || local[1] != ':' || local[2] != '\\' ||
                !String.Equals(Path.GetFullPath(local), local, StringComparison.OrdinalIgnoreCase)) return 22;
            for (var d = new DirectoryInfo(local); d != null; d = d.Parent) Ordinary(d.FullName);
            if (Path.GetFileName(Self) == Installer) return Install();
            string root = Path.Combine(local, "ViviennePreview");
            string app = Path.Combine(root, "app");
            if (!String.Equals(Self, Path.Combine(app, "Start Vivienne.exe"), StringComparison.OrdinalIgnoreCase) ||
                File.Exists(Path.Combine(root, "install.lock"))) {
                Console.Error.WriteLine("Use the original preview filename or close setup before starting.");
                return 22;
            }
            Ordinary(root);
            Ordinary(app);
            string marker = Path.Combine(root, ".vivienne-preview");
            Ordinary(marker);
            if (File.ReadAllText(marker) != "Vivienne unsigned preview v1\n") return 22;
            return Start(app, false);
        } catch {
            Console.Error.WriteLine("BLOCKED: preview files, path or setup failed verification.");
            return 23;
        }
    }
}
