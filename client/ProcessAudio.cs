// Windows per-process WASAPI loopback. Output is signed 16-bit stereo PCM, 48 kHz.
// Only the Electron parent starts this helper. Closing its input pipe ends capture.
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

[ComVisible(true), Guid("41D949AB-9862-444A-80F6-C261334DA5EB"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface ICompletion {
    void ActivateCompleted(IActivation operation);
}
[ComImport, Guid("72A22D78-CDE4-431D-B8CC-843A71199B6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IActivation {
    void GetActivateResult(out int hr, [MarshalAs(UnmanagedType.IUnknown)] out object result);
}
[ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioClient {
    void Initialize(int mode, uint flags, long duration, long periodicity, ref Format format, IntPtr guid);
    void GetBufferSize(out uint frames);
    void GetStreamLatency(out long latency);
    void GetCurrentPadding(out uint frames);
    void IsFormatSupported();
    void GetMixFormat();
    void GetDevicePeriod();
    void Start();
    void Stop();
    void Reset();
    void SetEventHandle(IntPtr handle);
    void GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object result);
}
[ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ICapture {
    void GetBuffer(out IntPtr data, out int frames, out int flags, IntPtr position, IntPtr timestamp);
    void ReleaseBuffer(int frames);
    void GetNextPacketSize(out int frames);
}
[StructLayout(LayoutKind.Sequential, Pack=2)]
struct Format {
    public ushort encoding, channels;
    public uint rate, bytesPerSecond;
    public ushort align, bits, extra;
}
[StructLayout(LayoutKind.Explicit, Size=24)]
struct Variant {
    [FieldOffset(0)] public ushort type;
    [FieldOffset(8)] public int length;
    [FieldOffset(16)] public IntPtr data;
}
[ComVisible(true), Guid("94ea2b94-e9cc-49e0-c0ff-ee64ca8f5b90"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IAgileObject {}
[ComVisible(true), ClassInterface(ClassInterfaceType.None)]
public sealed class Capture : ICompletion, IAgileObject {
    [DllImport("Mmdevapi.dll", ExactSpelling=true, CharSet=CharSet.Unicode)]
    static extern int ActivateAudioInterfaceAsync(string device, ref Guid iid, ref Variant args,
                                                 ICompletion callback, out IActivation operation);
    readonly ManualResetEvent ready = new ManualResetEvent(false);
    IAudioClient client;
    Exception failure;

    public void ActivateCompleted(IActivation operation) {
        try {
            int hr;
            object result;
            operation.GetActivateResult(out hr, out result);
            Marshal.ThrowExceptionForHR(hr);
            client = (IAudioClient)result;
        } catch (Exception ex) { failure = ex; }
        finally { ready.Set(); }
    }

    void Run(int pid, bool exclude) {
        var process = Process.GetProcessById(pid);
        var iid = typeof(IAudioClient).GUID;
        var parameters = new int[] { 1, pid, exclude ? 1 : 0 };
        var pinned = GCHandle.Alloc(parameters, GCHandleType.Pinned);
        try {
            var args = new Variant { type=65, length=12, data=pinned.AddrOfPinnedObject() };
            IActivation op;
            Marshal.ThrowExceptionForHR(ActivateAudioInterfaceAsync(@"VAD\Process_Loopback", ref iid, ref args, this, out op));
            if (!ready.WaitOne(6000)) throw new TimeoutException();
            GC.KeepAlive(op);
            if (failure != null) throw failure;
        } finally { pinned.Free(); }
        var format = new Format { encoding=1, channels=2, rate=48000, bytesPerSecond=192000, align=4, bits=16 };
        const uint loopback=0x20000, eventDriven=0x40000, convert=0x80000000;
        client.Initialize(0, loopback | eventDriven | convert, 200000, 0, ref format, IntPtr.Zero);
        var signal = new AutoResetEvent(false);
        client.SetEventHandle(signal.SafeWaitHandle.DangerousGetHandle());
        object result;
        iid = typeof(ICapture).GUID;
        client.GetService(ref iid, out result);
        var capture = (ICapture)result;
        var output = Console.OpenStandardOutput();
        var buffer = new byte[192000];
        client.Start();
        Console.Error.WriteLine("ready");
        while (!process.HasExited) {
            if (!signal.WaitOne(200)) continue;
            int frames, flags;
            IntPtr data;
            capture.GetNextPacketSize(out frames);
            while (frames > 0) {
                capture.GetBuffer(out data, out frames, out flags, IntPtr.Zero, IntPtr.Zero);
                int bytes = checked(frames * 4);
                try {
                    if ((flags & 2)!=0) Array.Clear(buffer, 0, bytes);
                    else Marshal.Copy(data, buffer, 0, bytes);
                } finally { capture.ReleaseBuffer(frames); }
                output.Write(buffer, 0, bytes);
                capture.GetNextPacketSize(out frames);
            }
        }
        client.Stop();
        GC.KeepAlive(signal);
    }
    [MTAThread]
    static int Main(string[] args) {
        try {
            if (args.Length != 2 || (args[0]!="include" && args[0]!="exclude")) return 2;
            var watcher = new Thread(() => { Console.OpenStandardInput().ReadByte(); Environment.Exit(0); });
            watcher.IsBackground=true;
            watcher.Start();
            new Capture().Run(int.Parse(args[1]),args[0]=="exclude");
            return 0;
        } catch(Exception e) { Console.Error.WriteLine(e.Message); return 1; }
    }
}
