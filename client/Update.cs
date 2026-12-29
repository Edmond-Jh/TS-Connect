// Runs from a unique staging directory beside the portable installation.
using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Threading;
using System.Windows.Forms;

static class Update {
    const string Name = "TS Connect.exe";
    static string Validate(string digest, string version) {
        string stage = AppDomain.CurrentDomain.BaseDirectory;
        string folder = Path.Combine(stage,"TS Connect");
        using (var stream = File.Open("update.zip", FileMode.Open, FileAccess.Read, FileShare.Read))
        using (var sha = SHA256.Create()) {
            var actual = BitConverter.ToString(sha.ComputeHash(stream)).Replace("-","").ToLowerInvariant();
            if (actual != digest) throw new InvalidDataException("Invalid package checksum.");
            stream.Position = 0;
            using (var zip = new ZipArchive(stream, ZipArchiveMode.Read)) {
                long total=0;
                foreach (var file in zip.Entries) {
                    var path = Path.GetFullPath(Path.Combine(stage,file.FullName));
                    if (!path.StartsWith(folder+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase)
                        || file.FullName.Contains(":") || (total+=file.Length)>1200000000)
                        throw new InvalidDataException("Invalid release contents.");
                }
                zip.ExtractToDirectory(stage);
            }
        }
        var app = Path.Combine(folder,"resources","app");
        if (!File.Exists(Path.Combine(folder,Name)) || !File.Exists(Path.Combine(app,"main.js"))
            || !File.ReadAllText(Path.Combine(app,"package.json")).Replace(" ","").Contains("\"version\":\""+version+"\""))
            throw new InvalidDataException("Wrong client version.");
        return folder;
    }
    static void Move(string from,string to) {
        for(int i=0;;i++) {
            try { Directory.Move(from,to); return; }
            catch(IOException) { if(i>=30)throw; }
            catch(UnauthorizedAccessException) { if(i>=30)throw; }
            Thread.Sleep(300);
        }
    }
    static Process Launch(string dir) {
        return Process.Start(new ProcessStartInfo(Path.Combine(dir,Name)) { WorkingDirectory=dir, UseShellExecute=false });
    }
    static int Main(string[] args) {
        bool ready=false;
        try {
            Directory.SetCurrentDirectory(AppDomain.CurrentDomain.BaseDirectory);
            if(args.Length==3 && args[0]=="--verify"){
                Validate(args[1],args[2]);
                return 0;
            }
            if(args.Length!=4)return 2;
            var parent=Process.GetProcessById(int.Parse(args[0]));
            var target=Path.GetFullPath(args[1]);
            if(!String.Equals(parent.MainModule.FileName,Path.Combine(target,Name),StringComparison.OrdinalIgnoreCase)
                || !File.Exists(Path.Combine(target,"resources","app","main.js"))
                || !String.Equals(Directory.GetParent(target).FullName,Directory.GetParent(Directory.GetCurrentDirectory()).FullName,StringComparison.OrdinalIgnoreCase))return 2;
            var extracted=Validate(args[2],args[3]);
            File.Delete("update.zip");
            var backup=target+".previous-"+DateTime.Now.ToString("yyyyMMdd-HHmmss");
            Console.WriteLine("READY");
            ready=true;
            if(!parent.WaitForExit(60000))return 3;
            try {
                Move(target,backup);
                Move(extracted,target);
                var next=Launch(target);
                if(next.WaitForExit(5000) && next.ExitCode!=0)throw new IOException("Client startup failed.");
            } catch {
                if(Directory.Exists(backup)){
                    if(Directory.Exists(target))Move(target,extracted);
                    Move(backup,target);
                }
                Launch(target);
                throw;
            }
            return 0;
        }catch(Exception e){
            if(ready)MessageBox.Show("Could not complete the update. Check your previous installation.\n"+e.Message,"TS Connect");
            else Console.Error.WriteLine(e.Message);
            return 1;
        }
    }
}
