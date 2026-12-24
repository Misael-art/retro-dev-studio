// Read-only adapter for the pinned SMSForge Emulicious build. Runs in the playing JVM.
import java.io.OutputStream;
import java.lang.reflect.Method;
import java.util.concurrent.atomic.AtomicLong;
import platform.debugger.SystemDebugger;
import java.nio.file.*;
import java.util.Base64;
import java.util.jar.*;

import platform.Emulicious;
import system.MasterSystem;

public final class SmsSessionObserver {
    private static final Path SAMPLE = Path.of("studio-sample.json");

    // Package this class using the managed JRE, including on hosts with only ECJ.
    public static void main(String[] args) throws Exception {
        Manifest manifest = new Manifest();
        manifest.getMainAttributes().putValue("Manifest-Version", "1.0");
        manifest.getMainAttributes().putValue("Premain-Class", "SmsSessionObserver");
        try (OutputStream out = Files.newOutputStream(Path.of("studio-observer.jar"));
             JarOutputStream jar = new JarOutputStream(out, manifest)) {
            try (DirectoryStream<Path> files = Files.newDirectoryStream(Path.of("classes"), "SmsSessionObserver*.class")) {
                for (Path file : files) {
                    jar.putNextEntry(new JarEntry(file.getFileName().toString()));
                    Files.copy(file, jar);
                    jar.closeEntry();
                }
            }
        }
    }

    public static void premain(String args) {
        Thread observer = new Thread(() -> {
            try { observe(); }
            catch (Exception | LinkageError error) {
                System.err.println("Studio telemetry: " + error);
                try { Files.writeString(Path.of("observer-unavailable"), "O observador encerrou. Consulte o log do Emulicious."); }
                catch (java.io.IOException ioError) { System.err.println(ioError); }
            }
        }, "retrodev-sms-observer");
        observer.setDaemon(true);
        observer.start();
    }

    private static String bytes(int[] data, int size) {
        if (data.length < size) throw new IllegalStateException("SMS memory size");
        byte[] copy = new byte[size];
        for (int i = 0; i < size; ++i) copy[i] = (byte)data[i];
        return Base64.getEncoder().encodeToString(copy);
    }

    private static final class Frames implements SystemDebugger.SystemListener {
        final AtomicLong completed = new AtomicLong();
        public void frameFinished() { completed.incrementAndGet(); }
        public void reset() {}
        public void changeOccurred() {}
        public void executingInstruction() {}
        public void instructionExecuted() {}
        public void memoryChanged(int address) {}
        public void callExecuted(int from, int to) {}
        public void stackReadOccurred(int address) {}
        public void stackWriteOccurred(int address, int value) {}
        public void interruptTaken(int from, int to) {}
        public void interruptExited(int address) {}
    }

    private static void observe() throws Exception {
        Path expected = Path.of(System.getenv("RDS_SMS_CARTRIDGE")).toRealPath();
        Method system = Emulicious.class.getDeclaredMethod("getEmulatedSystem");
        Method enable = Emulicious.class.getDeclaredMethod("enableDebugger");
        system.setAccessible(true);
        enable.setAccessible(true);
        Frames frames = new Frames();
        SystemDebugger linked = null;
        long previous = -1, previousTime = 0;
        MasterSystem previousSystem = null;
        while (true) {
            Thread.sleep(500);
            if (!Emulicious.isReady() || Emulicious.getROMfile() == null ||
                !Files.isSameFile(expected, Emulicious.getROMfile().toPath()) ||
                !(system.invoke(null) instanceof MasterSystem sms)) {
                Files.deleteIfExists(SAMPLE);
                previousSystem = null;
                continue;
            }
            SystemDebugger debugger = (SystemDebugger)enable.invoke(null);
            if (debugger == null) continue;
            if (linked != debugger || previousSystem != sms) {
                if (linked != null) linked.removeSystemListener(frames);
                frames = new Frames();
                debugger.addSystemListener(frames);
                linked = debugger;
                previousSystem = sms;
                previous = -1;
            }
            long frame = frames.completed.get();
            long time = System.nanoTime();
            String ram = bytes(sms.getRAM(), 8192);
            String vram = bytes(sms.getVRAM(), 16384);
            int[] palette = new int[32];
            for (int i = 0; i < palette.length; ++i) palette[i] = sms.getPaletteByte(i);
            if (frames.completed.get() != frame || system.invoke(null) != sms) continue;
            String fps = previous >= 0 && frame >= previous
                ? Double.toString((frame - previous) * 1e9 / (time - previousTime)) : "null";
            previousSystem = sms;
            previous = frame;
            previousTime = time;
            String json = "{\"frame\":" + frame + ",\"fps\":" + fps +
                ",\"running\":" + Emulicious.isRunning() + ",\"ram\":\"" + ram +
                "\",\"vram\":\"" + vram + "\",\"palette\":\"" + bytes(palette,32) + "\"}";
            Path tmp = Path.of("studio-sample.tmp");
            Files.writeString(tmp, json);
            Files.move(tmp, SAMPLE, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        }
    }
}
